import type { Context, Inject } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { Config, assertSecureUrls } from './config.js';
import type { Config as ConfigType } from './config.js';

export { Config };

export const name = 'dsh-omnara';
export const inject: Inject = ['tools', 'credentials'];

/**
 * Batch 0 scaffold entry point. It registers no tools, listeners, streams, or
 * timers; later batches add the credential seam, permission gate, and tools.
 */
export function apply(_ctx: Context, config: ConfigType): void {
  assertSecureUrls(config);
  credentialRef(config.credentialRefName);
}
