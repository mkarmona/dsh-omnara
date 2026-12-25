import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/**
 * Register the Batch 3 timeline, watch, and wait tools and return their shared
 * disposer. Implementation lives in `tools/timeline.ts` and `tools/watch.ts`.
 */
export declare function registerEventTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=events.d.ts.map