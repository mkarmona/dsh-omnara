import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/** Register the Batch 2 agent lifecycle tools and return their combined disposer. */
export declare function registerAgentLifecycleTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=agents-lifecycle.d.ts.map