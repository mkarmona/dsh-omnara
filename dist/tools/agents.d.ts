import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/**
 * Register the Batch 2 agent tools (read + lifecycle) plus the backlog tool and return a combined
 * disposer that unregisters exactly those registrations.
 */
export declare function registerAgentTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=agents.d.ts.map