import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { Config, assertSecureUrls } from './config.js';
import { OmnaraService } from './service.js';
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
export const inject = ['tools', 'credentials'];
/**
 * Mount the Omnara service, permission gate, auth tools, Batch 2
 * discovery/lifecycle tools, Batch 3 timeline/watch/wait tools, Batch 4
 * interactions/artifact tools, Batch 4b memory store/file tools, the agent backlog tool, and personal access token tools. Applying
 * opens zero timers, streams, or network listeners; every registration is
 * disposed with the owning Cordis fiber.
 */
export function apply(ctx, config) {
    assertSecureUrls(config);
    credentialRef(config.credentialRefName);
    const serviceDeps = {
        subscribeAgentDisposed: (listener) => {
            const dispose = ctx.on('agent/disposed', ({ agent }) => {
                listener(String(agent.id));
            });
            return () => {
                dispose();
            };
        },
    };
    const service = new OmnaraService(config, serviceDeps);
    ctx.provide('omnara', service);
    ctx.effect(() => {
        const disposeGate = registerPermissionGate(ctx, config);
        const disposeProjects = registerProjectTools(ctx, config, service);
        const disposeAgents = registerAgentTools(ctx, config, service);
        const disposeEvents = registerEventTools(ctx, config, service);
        const disposeInteractions = registerInteractionTools(ctx, config, service);
        const disposeArtifacts = registerArtifactTools(ctx, config, service);
        const disposeMemory = registerMemoryTools(ctx, config, service);
        const disposeAuth = registerAuthTools(ctx, config, service);
        const disposeTokens = registerTokenTool(ctx, config, service);
        const disposeAgentConfig = registerAgentConfigTool(ctx, config, service);
        const disposeAgentProfiles = registerAgentProfileTools(ctx, config, service);
        const disposeSkills = registerSkillTools(ctx, config, service);
        const disposeCronTriggers = registerCronTriggerTools(ctx, config, service);
        const disposeUsage = registerUsageTool(ctx, config, service);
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
    if (typeof ctx.inject === 'function') {
        ctx.inject(['commands'], (commandCtx) => {
            commandCtx.effect(() => registerOmnaraCommand(commandCtx, ctx, config, service));
        });
    }
}
//# sourceMappingURL=index.js.map