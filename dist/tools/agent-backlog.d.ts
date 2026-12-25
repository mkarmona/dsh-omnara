import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import type { DeliveryMode, InputState } from './agent-mappers.js';
declare const BACKLOG_ACTIONS: readonly ["list", "move", "promote", "demote", "cancel"];
declare const MUTATION_ACTIONS: readonly ["move", "promote", "demote", "cancel"];
declare const MOVE_POSITIONS: readonly ["front", "back", "before", "after"];
declare const BACKLOG_INPUT_KINDS: readonly ["content", "control", "interaction_response", "config_change"];
export declare const MAX_BACKLOG_INPUT_TEXT_CHARS = 512;
export type BacklogAction = (typeof BACKLOG_ACTIONS)[number];
export type BacklogMutationAction = (typeof MUTATION_ACTIONS)[number];
export type MovePosition = (typeof MOVE_POSITIONS)[number];
export interface BacklogInputSummary {
    id: string;
    state: InputState;
    deliveryMode: DeliveryMode;
    inputKind: (typeof BACKLOG_INPUT_KINDS)[number];
    queuedAt: string;
    scheduledFor?: string;
    text?: string;
}
export type BacklogResult = {
    action: 'list';
    orgId: string;
    projectId: string;
    agentId: string;
    inputs: BacklogInputSummary[];
    nextCursor: string | null;
    truncated: boolean;
} | {
    action: BacklogMutationAction;
    orgId: string;
    projectId: string;
    agentId: string;
    inputId: string;
    ok: boolean;
    position?: MovePosition;
    anchorInputId?: string;
    cancelOpenInteractions?: boolean;
};
export declare function mapBacklogInput(raw: unknown, maxTextChars?: number): BacklogInputSummary | undefined;
/** Register the omnara_agent_backlog tool and return its disposer. */
export declare function registerAgentBacklogTool(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=agent-backlog.d.ts.map