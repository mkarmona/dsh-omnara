import type { Context } from '@deepseek-ai/cordis';
import type { OmnaraClient } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { DEFAULT_NOTIFY_EVENTS } from '../wake-bridge.js';
import type { ActiveNotifyMode, NotifyEventKind, NotifyMode, WakeAgentTarget, WakeStatus } from '../wake-bridge.js';
export { DEFAULT_NOTIFY_EVENTS };
export type WatchSkipReason = 'max_active_streams' | 'no_agent_context' | 'watch_error';
export type WatchStartOutcome = {
    kind: 'started';
    baselineSequence: number;
} | {
    kind: 'already_active';
} | {
    kind: 'skipped';
    reason: WatchSkipReason;
};
export interface WatchOption {
    notify: NotifyMode;
    notifyEvents?: NotifyEventKind[];
    includeIntermediateToolUse?: boolean;
}
export interface WatchResultFields {
    watchStarted: boolean;
    watchNotify: NotifyMode;
    watchAlreadyActive?: boolean;
    watchSkipped?: WatchSkipReason;
    watchBaselineSequence?: number;
    watchHint: string;
}
export declare function parseNotify(notify: unknown): NotifyMode;
export declare function parseNotifyEvents(notifyEvents: unknown): NotifyEventKind[] | undefined;
export declare function parseIncludeIntermediateToolUse(value: unknown): boolean | undefined;
/**
 * Strict validation for the opt-in `watch` object on send/launch tools. The
 * notify mode is required and never defaults; invalid shapes fail closed
 * before any network mutation.
 */
export declare function parseWatchOption(value: unknown): WatchOption | undefined;
export declare function resolveLatestSavedSequence(params: {
    client: OmnaraClient;
    orgId: string;
    projectId: string;
    agentId: string;
    signal?: AbortSignal;
}): Promise<number>;
export declare function requireWakeAgent(agent: unknown, mode: ActiveNotifyMode): WakeAgentTarget;
export interface StartHostWatchParams {
    config: Config;
    service: OmnaraService;
    client: OmnaraClient;
    orgId: string;
    projectId: string;
    agentId: string;
    notify: NotifyMode;
    notifyEvents?: NotifyEventKind[];
    includeIntermediateToolUse?: boolean;
    wakeAgent?: WakeAgentTarget;
    signal?: AbortSignal;
}
/**
 * Start the host SSE watch + optional wake arm shared by `omnara_watch_agent`
 * and the opt-in send/launch `watch` option. Expected skips never throw and
 * leave no partial watch or wake arm behind.
 */
export declare function startHostWatchForAgent(params: StartHostWatchParams): Promise<WatchStartOutcome>;
export declare function resolveWatchFieldsForTool(params: {
    option: WatchOption;
    config: Config;
    service: OmnaraService;
    client: OmnaraClient;
    orgId: string;
    projectId: string;
    agentId: string;
    redactedAgentId: string;
    execAgent: unknown;
    signal?: AbortSignal;
    successNoun: 'message' | 'launch';
}): Promise<WatchResultFields>;
export type ActiveWakeReconcileAction = 'disarm' | 'rearm' | 'unchanged' | 'reject';
export interface ActiveWakeReconcileResult {
    action: ActiveWakeReconcileAction;
    events?: NotifyEventKind[];
    includeIntermediateToolUse?: boolean;
    reason?: string;
}
/**
 * Decide how `start` should reconcile an already-active watch's wake arm.
 * Pure so the active-watch rules stay explicit and directly testable.
 */
export declare function reconcileActiveWakeArm(params: {
    agentId: string;
    notify: NotifyMode;
    notifyProvided: boolean;
    notifyEvents: readonly NotifyEventKind[] | undefined;
    includeIntermediateToolUse?: boolean;
    currentWake: WakeStatus;
}): ActiveWakeReconcileResult;
/** Register the Batch 3 watch tool and return its disposer. */
export declare function registerWatchAgentTool(ctx: Context, config: Config, service: OmnaraService): () => void;
/** Register the Batch 3 wait tool and return its disposer. */
export declare function registerWaitForUpdateTool(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=watch.d.ts.map