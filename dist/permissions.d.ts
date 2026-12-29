import type { Context } from '@deepseek-ai/cordis';
import type { Config, PermissionMode } from './config.js';
export type PermissionDecision = 'allow' | 'ask';
/**
 * Classify one tool call for the configured permission mode. Only omnara
 * tools are policy subjects here; non-omnara tools always read as allowed and
 * the gate delegates them to the next waterfall listener. Shipped tools and
 * actions are explicitly enumerated; unknown or unlisted omnara tools/actions
 * fail closed to `ask` in the approval modes.
 */
export declare function classifyPermission(toolName: string, args: unknown, mode: PermissionMode, options?: {
    allowArchiveWithoutAsk?: boolean;
    allowCronDeleteWithoutAsk?: boolean;
}): PermissionDecision;
/** True when a memory delete action needs an explicit destructive warning. */
export declare function isDestructiveMemoryAction(toolName: string, args: unknown): boolean;
/** True for destructive/irreversible actions (archive, permanent delete, token revoke). */
export declare function isDestructiveAction(toolName: string, args: unknown): boolean;
/**
 * Register the `tools/pre-execute` waterfall gate. Non-omnara calls pass
 * through unchanged; Omnara calls either delegate as allowed or return an
 * `ask` decision that dsh denies automatically when no approval service is
 * available (fail closed).
 */
export declare function registerPermissionGate(ctx: Pick<Context, 'on'>, config: Pick<Config, 'permissionMode' | 'allowArchiveWithoutAsk' | 'allowCronDeleteWithoutAsk'>): () => void;
//# sourceMappingURL=permissions.d.ts.map