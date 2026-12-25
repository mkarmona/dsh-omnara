import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/** Register the Batch 4b memory store and memory file tools and return their disposer. */
export declare function registerMemoryTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=memory.d.ts.map