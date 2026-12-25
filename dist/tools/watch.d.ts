import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import type { NotifyEventKind, NotifyMode, WakeStatus } from '../wake-bridge.js';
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