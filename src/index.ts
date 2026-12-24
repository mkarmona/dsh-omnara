import type { Context, Inject } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { Config, assertSecureUrls } from './config.js';
import type { Config as ConfigType } from './config.js';
import { OmnaraService } from './service.js';
import { registerPermissionGate } from './permissions.js';
import { registerAuthTools } from './tools/auth.js';
import { registerProjectTools } from './tools/projects.js';
import { registerAgentTools } from './tools/agents.js';
import { registerEventTools } from './tools/events.js';

export { Config };

export const name = 'dsh-omnara';
export const inject: Inject = ['tools', 'credentials'];

/**
 * Mount the Omnara service, permission gate, auth tools, Batch 2
 * discovery/lifecycle tools, and Batch 3 timeline/watch/wait tools. Applying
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
    const disposeProjects = registerProjectTools(ctx, config, service);
    const disposeAgents = registerAgentTools(ctx, config, service);
    const disposeEvents = registerEventTools(ctx, config, service);
    const disposeAuth = registerAuthTools(ctx, config, service);
    return () => {
      disposeAuth();
      disposeEvents();
      disposeAgents();
      disposeProjects();
      disposeGate();
      service.dispose();
    };
  });
}
