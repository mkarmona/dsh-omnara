import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import type { AgentConfigSummary } from './config-mappers.js';
export interface AgentConfigGetResult extends AgentConfigSummary {
    action: 'get';
}
export interface AgentConfigUpdateResult extends AgentConfigSummary {
    action: 'update';
    agentId: string;
    inputId: string;
    inputState: string;
    eventId: string;
    idempotencyKey: string;
    expectedCurrentConfigId?: string;
}
/** Register the omnara_agent_config tool and return its disposer. */
export declare function registerAgentConfigTool(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=agent-config.d.ts.map