import type { Context, Inject } from '@deepseek-ai/cordis';
import { Config } from './config.js';
import type { Config as ConfigType } from './config.js';

export { Config };

export const name = 'dsh-omnara';
export const inject: Inject = ['tools', 'credentials'];

/**
 * Batch 0 scaffold entry point. It registers no tools, listeners, streams, or
 * timers; later batches add the credential seam, permission gate, and tools.
 */
export function apply(_ctx: Context, _config: ConfigType): void {}
