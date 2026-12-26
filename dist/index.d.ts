import type { Context, Inject } from '@deepseek-ai/cordis';
import { Config } from './config.js';
import type { Config as ConfigType } from './config.js';
export { Config };
export declare const name = "dsh-omnara";
export declare const inject: Inject;
/**
 * Mount the Omnara service, permission gate, auth tools, Batch 2
 * discovery/lifecycle tools, Batch 3 timeline/watch/wait tools, Batch 4
 * interactions/artifact tools, Batch 4b memory store/file tools, the agent backlog tool, and personal access token tools. Applying
 * opens zero timers, streams, or network listeners; every registration is
 * disposed with the owning Cordis fiber.
 */
export declare function apply(ctx: Context, config: ConfigType): void;
//# sourceMappingURL=index.d.ts.map