import type { RenderBlock } from '../tool-helpers.js';
import type { NotifyMode } from '../wake-bridge.js';
import type { WatchSkipReason } from './watch.js';
export type AgentState = 'active' | 'archived';
export type ActivityState = 'running' | 'idle' | 'waiting_on_interaction' | 'archived';
export type InputState = 'scheduled' | 'received' | 'resolved' | 'canceled';
export type DeliveryMode = 'queued' | 'steering' | 'immediate';
export interface AgentUsageSummary {
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    effectiveUsd: string;
}
export interface AgentSummary {
    id: string;
    name: string;
    state: AgentState;
    activityState?: ActivityState;
    lastActivityAt?: string;
    parentAgentId?: string;
    agentProfileId?: string;
    subagentKey?: string;
    hasSubagents?: boolean;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string;
    usage?: AgentUsageSummary;
}
export interface AgentAncestorSummary {
    id: string;
    name: string;
    state: AgentState;
    activityState?: ActivityState;
    parentAgentId?: string;
    agentProfileId?: string;
    subagentKey?: string;
    hasSubagents: boolean;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string;
}
export interface AgentListResult {
    orgId: string;
    projectId: string;
    scope: 'agents' | 'subagents';
    agents: AgentSummary[];
    nextCursor: string | null;
}
export interface AgentActivitySummary {
    state?: ActivityState;
    lastActivityAt?: string;
    openQuestions: number;
    openPermissionRequests: number;
    runningProcesses: number;
    workingSubagents: number;
}
export interface GetAgentResult {
    orgId: string;
    projectId: string;
    managed: boolean;
    machineCount: number;
    agentId: string;
    agentName: string;
    agentState: AgentState;
    agentProfileId?: string;
    parentAgentId?: string;
    subagentKey?: string;
    modelProvider?: string;
    modelName?: string;
    currentConfigId?: string;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string;
    activity: AgentActivitySummary;
    usage?: AgentUsageSummary;
    ancestors?: AgentAncestorSummary[];
    ancestorsOmitted?: number;
}
export interface LaunchAgentResult {
    orgId: string;
    projectId: string;
    agentId: string;
    agentName: string;
    agentState: AgentState;
    agentProfileId?: string;
    createdAt: string;
    updatedAt: string;
    inputId?: string;
    currentConfigId?: string;
    agentConfigId?: string;
    configSourceFormat?: 'yaml' | 'json';
    toolCount?: number;
    toolNames?: string[];
    omittedTools?: number;
    budgetCount?: number;
    budgetIntervals?: string[];
    idempotencyKey: string;
    replayed: boolean;
    watchStarted?: boolean;
    watchNotify?: NotifyMode;
    watchArmedNotify?: NotifyMode;
    watchAlreadyActive?: boolean;
    watchSkipped?: WatchSkipReason;
    watchBaselineSequence?: number;
    watchHint?: string;
}
export interface SendMessageResult {
    orgId: string;
    projectId: string;
    agentId: string;
    inputId: string;
    inputState: InputState;
    deliveryMode: DeliveryMode;
    queuedAt: string;
    scheduledFor?: string;
    idempotencyKey: string;
    replayed: boolean;
    watchStarted?: boolean;
    watchNotify?: NotifyMode;
    watchArmedNotify?: NotifyMode;
    watchAlreadyActive?: boolean;
    watchSkipped?: WatchSkipReason;
    watchBaselineSequence?: number;
    watchHint?: string;
}
export type CancelAgentResult = {
    orgId: string;
    projectId: string;
    agentId: string;
    target: 'agent';
    runtimeCancelRequested: boolean;
    affected: boolean;
    eventId?: string;
} | {
    orgId: string;
    projectId: string;
    agentId: string;
    target: 'backlog_input';
    inputId: string;
    ok: boolean;
};
export interface ArchiveAgentResult {
    orgId: string;
    projectId: string;
    agentId: string;
    agentName: string;
    agentState: AgentState;
    archivedAt?: string;
}
export declare function mapUsageSummary(totals: unknown): AgentUsageSummary;
export declare function mapAgentSummary(agent: {
    id: string;
    name: string;
    state: string;
    activity?: {
        state: string;
        last_activity_at: string;
    };
    parent_agent_id?: string;
    agent_profile_id?: string;
    subagent_key?: string;
    created_at: string;
    updated_at: string;
    archived_at?: string;
    usage?: unknown;
}): AgentSummary;
export declare function mapSubagentSummary(node: {
    id: string;
    name: string;
    state: string;
    activity?: {
        state: string;
        last_activity_at: string;
    };
    parent_agent_id?: string;
    agent_profile_id?: string;
    subagent_key?: string;
    has_subagents: boolean;
    created_at: string;
    updated_at: string;
    archived_at?: string;
}): AgentSummary;
export declare function mapAncestorSummary(node: {
    id: string;
    name: string;
    state: string;
    activity?: {
        state: string;
    };
    parent_agent_id?: string;
    agent_profile_id?: string;
    subagent_key?: string;
    has_subagents: boolean;
    created_at: string;
    updated_at: string;
    archived_at?: string;
}): AgentAncestorSummary;
export declare function mapAgentActivity(agent: {
    activity?: {
        state?: string;
        last_activity_at?: string;
        open_interactions?: {
            question_count?: number;
            permission_request_count?: number;
        };
        running_processes?: {
            count?: number;
        };
        working_subagents?: {
            count?: number;
        };
    };
}): AgentActivitySummary;
export declare function renderAgentList(value: AgentListResult, maxChars: number): RenderBlock[];
export declare function renderGetAgent(value: GetAgentResult, maxChars: number): RenderBlock[];
export declare function renderLaunchAgent(value: LaunchAgentResult, maxChars: number): RenderBlock[];
export declare function renderSendMessage(value: SendMessageResult, maxChars: number): RenderBlock[];
export declare function renderCancelAgent(value: CancelAgentResult, maxChars: number): RenderBlock[];
export declare function renderArchiveAgent(value: ArchiveAgentResult, maxChars: number): RenderBlock[];
//# sourceMappingURL=agent-mappers.d.ts.map