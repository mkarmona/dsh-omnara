import type { ContextFormed, UserMessage } from '@deepseek-ai/dsh-llm';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { LiveConfigValue } from './config.js';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        /** Opt-in host-side reactive wake message injected by the Omnara plugin. */
        'omnara-wake': {
            kind: 'omnara-wake';
        } & ContextFormed;
    }
}
export declare const NOTIFY_MODES: readonly ["off", "inject", "followup", "steer"];
export type NotifyMode = (typeof NOTIFY_MODES)[number];
export type ActiveNotifyMode = Exclude<NotifyMode, 'off'>;
export declare const NOTIFY_EVENTS: readonly ["model_output", "interaction", "tool_result_failed", "stream_error"];
export type NotifyEventKind = (typeof NOTIFY_EVENTS)[number];
/**
 * Default arm event set: terminal model_output answers, interactions, and
 * stream errors. `tool_result_failed` is opt-in only so recovered tool
 * failures (failed/denied/canceled tool_result events) never wake by default.
 */
export declare const DEFAULT_NOTIFY_EVENTS: readonly ["model_output", "interaction", "stream_error"];
export declare const WAKE_DEDUPE_LIMIT = 512;
export declare const MAX_WAKE_SNIPPET_CHARS = 200;
export declare const MAX_PENDING_SIGNALS = 64;
export declare const WAKE_RATE_WINDOW_MS = 3600000;
export declare const WAKE_UNTRUSTED_TAG = "[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]";
/** Terminal/attention-needed model_output stop reasons that wake by default. */
export declare const WAKE_TERMINAL_STOP_REASONS: readonly ["end_turn", "refusal", "content_filter", "error"];
/** Intermediate step stop reason re-enabled by includeIntermediateToolUse. */
export declare const WAKE_INTERMEDIATE_TOOL_STOP_REASON = "tool_use";
/**
 * Strict stop-reason whitelist for model_output wakes. Missing, empty, unknown,
 * and max_tokens stop reasons never wake by default; includeIntermediateToolUse
 * re-enables only tool_use (still never max_tokens or unknown reasons).
 */
export declare function isWakingModelOutputStopReason(stopReason: string | undefined, includeIntermediateToolUse?: boolean): boolean;
declare const WAKE_TARGET_METHODS: readonly ["inject", "followup", "steer"];
/** Structural dsh agent target: the subset of `Agent` the wake bridge calls. */
export type WakeAgentTarget = Pick<Agent, typeof WAKE_TARGET_METHODS[number]> & {
    readonly id: string;
};
/** Why the wake bridge is considering a host-side agent turn. */
export interface WakeSignal {
    agentId: string;
    kind: NotifyEventKind;
    /** Durable saved-event sequence for saved events; absent for ephemeral signals. */
    sequence?: number;
    /** Exclusive timeline cursor that reads the event detail via omnara_read_timeline. */
    afterSequence: number;
    /**
     * For `stream_error`: true when the SDK is retrying/reconnecting (stall or
     * transient transport failure) and the watch stays armed; absent/false for a
     * terminal stream failure that ends the watch.
     */
    recoverable?: boolean;
    /**
     * For recoverable `stream_error`: monotonic outage counter for the watch,
     * incremented only when entering `reconnecting` (never on retries within the
     * same outage), so independent outages separated by a healthy reconnect wake
     * separately while retries in one outage still dedupe.
     */
    reconnectEpoch?: number;
    /** For `stream_error`: retained buffered events awaiting delivery at signal time. */
    bufferedEvents?: number;
    /** Bounded untrusted summary snippet (redacted again before delivery). */
    summary?: string;
    stopReason?: string;
    toolCallId?: string;
    outcome?: string;
    interactionId?: string;
    interactionState?: string;
}
export interface WakeStatus {
    mode: NotifyMode;
    paused: boolean;
    pausedReason?: string;
    events?: NotifyEventKind[];
    includeIntermediateToolUse?: boolean;
    /** Historical baseline at arm/rearm start; durable <= this never wakes. */
    baselineSequence?: number;
    /** Highest saved-event sequence delivered via timeline/wait acknowledgement. */
    acknowledgedSequence?: number;
    pending: boolean;
    wakesSent: number;
}
export interface WakeBridgeConfig {
    notifyDebounceMs: LiveConfigValue<number>;
    maxAutoWakesPerHour: LiveConfigValue<number>;
    maxRenderTextChars: number;
}
export interface WakeMessageInput {
    text: string;
    agentId: string;
    mode: ActiveNotifyMode;
    /**
     * Deterministic, redacted, bounded one-line source summary used by the
     * default factory as the notice's `source.summary` (never raw content).
     */
    summary: string;
}
export type WakeMessageFactory = (input: WakeMessageInput) => UserMessage;
export interface WakeBridgeTimers {
    setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
    now?: () => number;
}
export interface WakeBridgeDeps extends WakeBridgeTimers {
    createMessage?: WakeMessageFactory;
    dedupeLimit?: number;
    subscribeAgentDisposed?: (listener: (disposedAgentId: string) => void) => () => void;
}
/**
 * Defensive ceiling for the redacted notice `source.summary`. The composed
 * shape is structurally bounded at 43 chars (`Omnara · ` + 12-char label + `…`
 * + ` · ` + the longest kind label `tool_result_failed`), so this ceiling only
 * guards future label growth; the structural bound is pinned in tests.
 */
export declare const MAX_WAKE_SUMMARY_CHARS = 72;
/** Metadata for wake signals dropped before delivery (pending cap overflow). */
export interface WakeBatchOverflow {
    dropped: number;
    oldestDroppedAfterSequence?: number;
    /** Durable saved-event portion of `dropped` (`model_output`/`tool_result_failed`). */
    droppedDurable?: number;
    /** Ephemeral portion of `dropped` (`interaction`/`stream_error`). */
    droppedEphemeral?: number;
    /** Oldest hidden durable saved-event cursor among dropped signals. */
    oldestDroppedDurableAfterSequence?: number;
}
/**
 * Deterministic, redacted, bounded wake message content tagged as untrusted
 * external data. When the batch hides events (pending cap or line budget), an
 * explicit overflow line carries the oldest hidden `afterSequence` cursor so
 * the model can replay every hidden event through `omnara_read_timeline`
 * instead of receiving a mid-line truncation.
 */
export declare function buildWakeMessageText(agentId: string, signals: readonly WakeSignal[], maxChars: number, overflow?: WakeBatchOverflow): string;
/** True when a value is a dsh agent target with wake methods the bridge can call. */
export declare function isWakeAgentTarget(value: unknown): value is WakeAgentTarget;
/**
 * Opt-in host-side reactive wake bridge. It is constructed idle (zero timers,
 * zero listeners) and only arms on an explicit `omnara_watch_agent` `start`
 * with `notify !== "off"`. Signals are filtered, deduped, trailing-debounced,
 * and rate-capped per arm before one bounded untrusted-data message is routed
 * to the in-process dsh Host agent loop via inject/followup/steer. Every timer,
 * listener, and target reference is cleared on disarm/stop/dispose.
 */
export declare class WakeBridge {
    private readonly config;
    private readonly arms;
    private readonly createMessage;
    private readonly dedupeLimit;
    private readonly subscribeAgentDisposed;
    private readonly now;
    private readonly scheduleTimeout;
    private readonly cancelTimeout;
    private disposed;
    constructor(config: WakeBridgeConfig, deps?: WakeBridgeDeps);
    status(agentId: string): WakeStatus;
    arm(params: {
        agentId: string;
        mode: ActiveNotifyMode;
        events?: readonly NotifyEventKind[];
        includeIntermediateToolUse?: boolean;
        baselineSequence?: number;
        acknowledgedSequence?: number;
        agent: WakeAgentTarget;
    }): WakeStatus;
    disarm(agentId: string): void;
    disarmAll(): void;
    dispose(): void;
    handleSignal(signal: WakeSignal): void;
    /**
     * Record saved-event sequences actually delivered to dsh (for example via
     * omnara_read_timeline or omnara_wait_for_update). Advances the active arm's
     * acknowledgedSequence watermark for status/replay bookkeeping, records each
     * sequence in the bounded dedupe/delivered sets, and drops only queued
     * durable signals whose exact sequence was delivered in this call. Sparse
     * views (single event, backward page, pop-front turn_events, capped pages)
     * therefore never suppress unread lower pending sequences. Ephemeral
     * interaction/stream_error signals are preserved. No-op when the arm is
     * absent, disposed, or has no valid sequences.
     */
    acknowledgeSavedEvents(agentId: string, sequences: readonly number[]): number;
    /** Remember one delivered durable sequence, FIFO-capped at `dedupeLimit`. */
    private recordDelivered;
    private recordSeen;
    private ensureRateBudget;
    private flushArm;
    private pauseArm;
}
export {};
//# sourceMappingURL=wake-bridge.d.ts.map