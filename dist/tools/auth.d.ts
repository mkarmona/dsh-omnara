import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { AuthStatusResult, LoginPollResult, LoginStartResult, LogoutResult, PendingLoginSummary } from '../auth.js';
import type { OmnaraService } from '../service.js';
export declare const SIGN_IN_HELP_LINE = "Sign-in help: /omnara login \u2192 approve in browser \u2192 /omnara poll (works even when interactive tool approvals are disabled because the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials (or use omnara_login_start / omnara_login_poll tools). A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).";
/** Return a safe https approval URI or undefined when it cannot be rendered safely. */
export declare function safeApprovalUri(uri: string): string | undefined;
export declare function formatPendingLoginsText(pending: readonly PendingLoginSummary[] | undefined): string;
export declare function formatAuthStatusText(value: AuthStatusResult): string;
export declare function formatLoginStartText(value: LoginStartResult): string;
export declare function formatLoginPollText(value: LoginPollResult): string;
export declare function formatLogoutText(value: LogoutResult): string;
/**
 * Register the four Batch 1 auth tools and return a disposer that unregisters
 * exactly those registrations.
 */
export declare function registerAuthTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=auth.d.ts.map