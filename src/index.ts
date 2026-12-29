import type { Context, Inject } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { CONFIG_FALLBACKS, Config, assertSecureUrls, readLiveConfigValue } from './config.js';
import type { Config as ConfigType, LiveConfig } from './config.js';
import { OmnaraService } from './service.js';
import type { OmnaraServiceDeps } from './service.js';
import { registerPermissionGate } from './permissions.js';
import { registerAuthTools } from './tools/auth.js';
import { registerProjectTools } from './tools/projects.js';
import { registerAgentTools } from './tools/agents.js';
import { registerEventTools } from './tools/events.js';
import { registerInteractionTools } from './tools/interactions.js';
import { registerArtifactTools } from './tools/artifacts.js';
import { registerMemoryTools } from './tools/memory.js';
import { registerTokenTool } from './tools/tokens.js';
import { registerAgentConfigTool } from './tools/agent-config.js';
import { registerAgentProfileTools } from './tools/agent-profiles.js';
import { registerSkillTools } from './tools/skills.js';
import { registerCronTriggerTools } from './tools/cron-triggers.js';
import { registerUsageTool } from './tools/usage.js';
import { registerOmnaraCommand } from './commands.js';

export { Config };

export const name = 'dsh-omnara';
export const inject: Inject = ['tools', 'credentials'];

/**
 * Mount the Omnara service, permission gate, auth tools, Batch 2
 * discovery/lifecycle tools, Batch 3 timeline/watch/wait tools, Batch 4
 * interactions/artifact tools, Batch 4b memory store/file tools, the agent backlog tool, and personal access token tools. Applying
 * opens zero timers, streams, or network listeners; every registration is
 * disposed with the owning Cordis fiber.
 */
export function apply(ctx: Context, config: LiveConfig): void {
  // Read one boot-time plain-string URL snapshot; backend switching is reload-gated.
  const apiBaseUrl = readLiveConfigValue(config.apiBaseUrl) ?? CONFIG_FALLBACKS.apiBaseUrl;
  const issuerUrl = readLiveConfigValue(config.issuerUrl) ?? CONFIG_FALLBACKS.issuerUrl;
  assertSecureUrls({ apiBaseUrl, issuerUrl, allowInsecureHttp: config.allowInsecureHttp });
  const bootConfig = Object.freeze({ ...config, apiBaseUrl, issuerUrl }) as ConfigType;
  credentialRef(bootConfig.credentialRefName);
  const serviceDeps: OmnaraServiceDeps = {
    subscribeAgentDisposed: (listener) => {
      const dispose = ctx.on('agent/disposed', ({ agent }) => {
        listener(String(agent.id));
      });
      return () => {
        dispose();
      };
    },
  };
  const service = new OmnaraService(bootConfig, serviceDeps);
  ctx.provide('omnara', service);
  ctx.effect(() => {
    const disposeGate = registerPermissionGate(ctx, bootConfig);
    const disposeProjects = registerProjectTools(ctx, bootConfig, service);
    const disposeAgents = registerAgentTools(ctx, bootConfig, service);
    const disposeEvents = registerEventTools(ctx, bootConfig, service);
    const disposeInteractions = registerInteractionTools(ctx, bootConfig, service);
    const disposeArtifacts = registerArtifactTools(ctx, bootConfig, service);
    const disposeMemory = registerMemoryTools(ctx, bootConfig, service);
    const disposeAuth = registerAuthTools(ctx, bootConfig, service);
    const disposeTokens = registerTokenTool(ctx, bootConfig, service);
    const disposeAgentConfig = registerAgentConfigTool(ctx, bootConfig, service);
    const disposeAgentProfiles = registerAgentProfileTools(ctx, bootConfig, service);
    const disposeSkills = registerSkillTools(ctx, bootConfig, service);
    const disposeCronTriggers = registerCronTriggerTools(ctx, bootConfig, service);
    const disposeUsage = registerUsageTool(ctx, bootConfig, service);
    return () => {
      disposeUsage();
      disposeCronTriggers();
      disposeSkills();
      disposeAgentProfiles();
      disposeAgentConfig();
      disposeTokens();
      disposeAuth();
      disposeMemory();
      disposeArtifacts();
      disposeInteractions();
      disposeEvents();
      disposeAgents();
      disposeProjects();
      disposeGate();
      service.dispose();
    };
  });
  // `/omnara` is optional: only hosts that compose `@deepseek-ai/dsh-commands`
  // activate this child fiber; headless/ACP profiles skip it gracefully.
  if (typeof (ctx as { inject?: unknown }).inject === 'function') {
    ctx.inject(['commands'], (commandCtx) => {
      commandCtx.effect(() => registerOmnaraCommand(commandCtx, ctx, bootConfig, service));
    });
  }
}
