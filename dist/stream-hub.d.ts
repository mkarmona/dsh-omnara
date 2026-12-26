import type { AgentEventStreamConnectionState, AgentEventStreamFrame, OmnaraClient } from '@omnara/sdk';
import type { Config } from './config.js';
import type { TimelineEvent } from './event-projection.js';
import type { WakeSignal } from './wake-bridge.js';
export { EVENT_KINDS, MAX_DELTA_PREVIEW_BYTES, appendDeltaPreview, canonicalJson, jsonByteLength, projectAgentEvent, projectBlocks, sliceCharsSafe, truncateToBytes, utf8ByteLength, } from './event-projection.js';
export type { DeltaPreviewBuffer, EventKind, TimelineEvent } from './event-projection.js';
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'error';
export type StatusConnectionState = ConnectionState | 'not_started';
export declare const MAX_WAIT_TIMEOUT_MS = 120000;
/** Retained durable-event/delta ring cap independent of the maxEventsPerRead page size (up to 500). */
export declare const RETAINED_EVENT_CAP = 200;
/** Result of a bounded StreamHub wait. */
export interface WaitResult {
    agentId: string;
    status: 'update' | 'timeout';
    reason: 'saved_event' | 'tool_call_update' | 'interaction_update' | 'reconnected' | 'timeout' | 'watch_stopped' | 'stream_error' | 'not_watching' | 'budget_too_small';
    events: TimelineEvent[];
    nextSequence: number;
    lastSavedSequence: number;
    truncated: boolean;
    watchActive: boolean;
    connectionState: StatusConnectionState;
    needsAuthoritativeRefresh: boolean;
    pendingInteraction: boolean;
    waitedMs: number;
}
export interface AgentStreamStatus {
    agentId: string;
    orgId?: string;
    projectId?: string;
    active: boolean;
    connectionState: StatusConnectionState;
    lastSavedSequence: number;
    bufferedEvents: number;
    deltaPreviewCount: number;
    needsAuthoritativeRefresh: boolean;
    pendingInteraction: boolean;
    lastActivityAt?: string;
    lastError?: string;
    activeStreams: number;
    maxActiveStreams: number;
    idleTtlMs: number;
}
export interface StartWatchResult {
    alreadyActive: boolean;
    status: AgentStreamStatus;
}
export interface StopWatchResult {
    stopped: boolean;
    status: AgentStreamStatus;
}
/** Typed refusal when maxActiveStreams would be exceeded. */
export declare class OmnaraStreamLimitError extends Error {
    readonly code = "omnara_stream_limit";
    constructor(message: string);
}
export interface OpenEventStreamOptions {
    client: OmnaraClient;
    path: {
        orgID: string;
        projectID: string;
        agentID: string;
    };
    query?: {
        after_sequence?: number;
        stream_deltas?: boolean;
    };
    headers?: {
        'Last-Event-ID'?: number;
    };
    signal?: AbortSignal;
    onConnectionStateChange?: (state: AgentEventStreamConnectionState) => void;
}
export type OpenEventStreamFn = (options: OpenEventStreamOptions) => AsyncGenerator<AgentEventStreamFrame>;
export interface StreamHubTimers {
    setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
}
export interface StreamHubDeps extends StreamHubTimers {
    openAgentEventStream?: OpenEventStreamFn;
    now?: () => number;
    /** Receives filtered wake-bridge signals (never deltas, heartbeats, or own echoes). */
    onWakeSignal?: (signal: WakeSignal) => void;
    /** Fires when a watch stops, is idle-evicted, is disposed, or an inactive state is replaced on restart (not on terminal stream error itself). */
    onWatchStopped?: (agentId: string) => void;
}
export type StreamHubConfig = Pick<Config, 'maxEventsPerRead' | 'maxEventTextBytes' | 'maxResponseBytes' | 'maxActiveStreams' | 'streamIdleTtlMs' | 'streamDeltas' | 'defaultWaitTimeoutMs'>;
/**
 * In-process per-agent SSE hub. Constructing it opens no streams and no
 * timers; a watch only starts on an explicit startWatch call and every timer,
 * listener, and AbortController is cleared on stop, eviction, or dispose.
 */
export declare class StreamHub {
    private readonly config;
    private readonly states;
    /** Durable cursor/ring/refresh snapshots retained after a watch stops so an implicit-baseline restart never gaps; explicit afterSequence starts clean. */
    private readonly retained;
    private readonly openStream;
    private readonly now;
    private readonly onWakeSignal;
    private readonly onWatchStopped;
    private readonly scheduleTimeout;
    private readonly cancelTimeout;
    constructor(config: StreamHubConfig, deps?: StreamHubDeps);
    activeCount(): number;
    /**
     * Raw agent IDs currently held in live or retained state. Callers that
     * display them must redact and bound the result.
     */
    listAgentIds(): string[];
    status(agentId: string): AgentStreamStatus;
    ensureCapacity(agentId: string): void;
    /** Durable ring/delta retention cap: min(maxEventsPerRead, RETAINED_EVENT_CAP). */
    private retainedEventCap;
    /** Total live/errored state cap; errored watches are retained only within this bound. */
    private maxStateEntries;
    /**
     * Evict the oldest inactive (errored) watch states until a new state slot is
     * available. Eviction disarms the corresponding wake arm and drops its ring
     * buffer and delta previews.
     */
    private enforceInactiveStateBound;
    private evictInactiveState;
    startWatch(params: {
        client: OmnaraClient;
        orgId: string;
        projectId: string;
        agentId: string;
        afterSequence?: number;
        /** Caller-supplied override: true discards the retained ring and starts clean. */
        explicitAfterSequence?: boolean;
    }): StartWatchResult;
    stopWatch(agentId: string): StopWatchResult;
    waitForUpdate(params: {
        agentId: string;
        afterSequence?: number;
        timeoutMs?: number;
        signal?: AbortSignal;
    }): Promise<WaitResult>;
    dispose(): void;
    private storeRetained;
    private stopState;
    private statusFromState;
    private isActive;
    private pump;
    private failState;
    private handleConnectionState;
    private applyFrame;
    private applySavedEvent;
    private emitSavedEventWake;
    private applyToolCallUpdate;
    private applyDelta;
    private touch;
    private armIdleTimer;
    private clearIdleTimer;
    private emitWake;
    private notifyWatchStopped;
    private notifyWaiters;
    private buildWaitResult;
    private capWaitResult;
}
//# sourceMappingURL=stream-hub.d.ts.map