import type { Context, Inject } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { Config, assertSecureUrls } from './config.js';
import type { Config as ConfigType } from './config.js';
import { OmnaraService } from './service.js';
import { registerPermissionGate } from './permissions.js';
import { registerAuthTools } from './tools/auth.js';

export { Config };

export const name = 'dsh-omnara';
export const inject: Inject = ['tools', 'credentials'];

/**
 * Mount the Omnara service, permission gate, and Batch 1 auth tools. Applying
 * opens zero timers, streams, or network listeners; every registration is
 * disposed with the owning Cordis fiber.
 */
export function apply(ctx: Context, config: ConfigType): void {
  assertSecureUrls(config);
  credentialRef(config.credentialRefName);
  const service = new OmnaraService(config);
  ctx.provide('omnara', service);
  ctx.effect(() => {
    const disposeGate = registerPermissionGate(ctx, config);
    const disposeTools = registerAuthTools(ctx, config, service);
    return () => {
      disposeTools();
      disposeGate();
      service.dispose();
    };
  });
}
