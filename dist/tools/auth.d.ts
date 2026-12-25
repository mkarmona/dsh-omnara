import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { AuthStatusResult, LoginStartResult, LogoutResult } from '../auth.js';
import type { OmnaraService } from '../service.js';
export declare function formatAuthStatusText(value: AuthStatusResult): string;
export declare function formatLoginStartText(value: LoginStartResult): string;
export declare function formatLogoutText(value: LogoutResult): string;
/**
 * Register the four Batch 1 auth tools and return a disposer that unregisters
 * exactly those registrations.
 */
export declare function registerAuthTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=auth.d.ts.map