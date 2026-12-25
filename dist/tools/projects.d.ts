import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/**
 * Register the Batch 2 discovery tools and return a disposer that unregisters
 * exactly those registrations.
 */
export declare function registerProjectTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=projects.d.ts.map