import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
/** Register the read-only omnara_skills tool and return its disposer. */
export declare function registerSkillTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=skills.d.ts.map