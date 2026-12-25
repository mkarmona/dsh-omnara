import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, OmnaraInvalidArgumentError, RESOURCE_SORTS, assertNotAborted, explicitId, nextCursorOf, nullableStringSchema, normalizeToolError, paginationQuery, parseCursor, parsePageLimit, redactDeep, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { mapAgentActivity, mapAgentSummary, mapSubagentSummary, renderAgentList, renderGetAgent, } from './agent-mappers.js';
import { presentersFor } from '../presentation.js';
const ACTIVITY_STATES = ['running', 'idle', 'waiting_on_interaction', 'archived'];
const SUBAGENT_UNSUPPORTED_FILTERS = [
    'name',
    'agentProfileId',
    'includeSubagents',
    'includeArchived',
    'activityState',
    'sort',
];
/** Register the Batch 2 agent read tools and return their combined disposer. */
export function registerAgentReadTools(ctx, config, service) {
    const listAgentsTool = defineTool({
        name: 'omnara_list_agents',
        ...presentersFor('omnara_list_agents', config.maxRenderTextChars),
        description: 'List Omnara agents in a project, or the direct subagents of one agent, with lifecycle and activity summaries. Returns a page of agents and the cursor for the following page.',
        parameters: {
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            parentAgentId: {
                type: 'string',
                description: 'List direct subagents of this agent instead of top-level agents. Only cursor and limit may accompany it.',
            },
            cursor: {
                type: 'string',
                description: 'Opaque cursor from a previous nextCursor.',
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
            name: {
                type: 'string',
                description: 'Case-insensitive glob over agent names (* and ? wildcards).',
            },
            agentProfileId: {
                type: 'string',
                description: 'Return only agents launched from this agent profile.',
            },
            includeSubagents: {
                type: 'boolean',
                description: 'Include subagents alongside top-level agents.',
            },
            includeArchived: {
                type: 'boolean',
                description: 'Include archived agents.',
            },
            activityState: {
                type: 'string',
                enum: ACTIVITY_STATES,
                description: 'Return only agents whose current activity state matches.',
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: 'Sort order; prefix with - for descending. Defaults to newest first.',
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    orgId: { type: 'string', required: true },
                    projectId: { type: 'string', required: true },
                    scope: { type: 'string', enum: ['agents', 'subagents'], required: true },
                    agents: {
                        type: 'array',
                        required: true,
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                id: { type: 'string', required: true },
                                name: { type: 'string', required: true },
                                state: { type: 'string', enum: ['active', 'archived'], required: true },
                                activityState: { type: 'string', enum: ACTIVITY_STATES },
                                lastActivityAt: { type: 'string' },
                                parentAgentId: { type: 'string' },
                                agentProfileId: { type: 'string' },
                                subagentKey: { type: 'string' },
                                hasSubagents: { type: 'boolean' },
                                createdAt: { type: 'string', required: true },
                                updatedAt: { type: 'string', required: true },
                                archivedAt: { type: 'string' },
                            },
                        },
                    },
                    nextCursor: { ...nullableStringSchema(), required: true },
                },
            },
            render(_args, value) {
                return renderAgentList(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const parentAgentId = explicitId(args.parentAgentId, 'parentAgentId');
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                const pagination = paginationQuery(cursor, limit);
                if (parentAgentId !== undefined) {
                    for (const filter of SUBAGENT_UNSUPPORTED_FILTERS) {
                        if (args[filter] !== undefined) {
                            throw new OmnaraInvalidArgumentError(`${filter} cannot be used with parentAgentId; subagent listings support only cursor and limit.`);
                        }
                    }
                    const response = await omnaraSdk.listAgentSubagents({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentID: parentAgentId },
                        query: pagination,
                        ...signal,
                    });
                    const result = {
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        scope: 'subagents',
                        agents: response.data.data.map(mapSubagentSummary),
                        nextCursor: nextCursorOf(response.data.next_cursor),
                    };
                    return redactDeep(result);
                }
                const response = await omnaraSdk.listAgents({
                    client,
                    path: { orgID: orgId, projectID: projectId },
                    query: {
                        ...pagination,
                        ...(args.name !== undefined ? { name: args.name } : {}),
                        ...(args.agentProfileId !== undefined
                            ? { agent_profile_id: args.agentProfileId }
                            : {}),
                        ...(args.includeSubagents !== undefined
                            ? { include_subagents: args.includeSubagents }
                            : {}),
                        ...(args.includeArchived !== undefined
                            ? { include_archived: args.includeArchived }
                            : {}),
                        ...(args.activityState !== undefined
                            ? { activity_state: args.activityState }
                            : {}),
                        ...(args.sort !== undefined ? { sort: args.sort } : {}),
                    },
                    ...signal,
                });
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    scope: 'agents',
                    agents: response.data.data.map(mapAgentSummary),
                    nextCursor: nextCursorOf(response.data.next_cursor),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const getAgentTool = defineTool({
        name: 'omnara_get_agent',
        ...presentersFor('omnara_get_agent', config.maxRenderTextChars),
        description: 'Read one Omnara agent by ID with its lifecycle state, activity, pending interactions, and machine count. Optionally includes bounded model usage totals.',
        parameters: {
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            agentId: {
                type: 'string',
                required: true,
                description: 'Agent ID (agt_...) to read; find one with omnara_list_agents.',
            },
            includeUsage: {
                type: 'boolean',
                description: 'Include bounded all-time model usage totals for the agent.',
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    orgId: { type: 'string', required: true },
                    projectId: { type: 'string', required: true },
                    managed: { type: 'boolean', required: true },
                    machineCount: { type: 'integer', required: true },
                    agentId: { type: 'string', required: true },
                    agentName: { type: 'string', required: true },
                    agentState: { type: 'string', enum: ['active', 'archived'], required: true },
                    agentProfileId: { type: 'string' },
                    parentAgentId: { type: 'string' },
                    subagentKey: { type: 'string' },
                    modelProvider: { type: 'string' },
                    modelName: { type: 'string' },
                    createdAt: { type: 'string', required: true },
                    updatedAt: { type: 'string', required: true },
                    archivedAt: { type: 'string' },
                    activity: {
                        type: 'object',
                        additionalProperties: false,
                        required: true,
                        properties: {
                            state: { type: 'string', enum: ACTIVITY_STATES },
                            lastActivityAt: { type: 'string' },
                            openQuestions: { type: 'integer', required: true },
                            openPermissionRequests: { type: 'integer', required: true },
                            runningProcesses: { type: 'integer', required: true },
                            workingSubagents: { type: 'integer', required: true },
                        },
                    },
                    usage: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            modelCalls: { type: 'number', required: true },
                            inputTokens: { type: 'number', required: true },
                            outputTokens: { type: 'number', required: true },
                            effectiveUsd: { type: 'string', required: true },
                        },
                    },
                },
            },
            render(_args, value) {
                return renderGetAgent(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const agentId = explicitId(args.agentId, 'agentId') ?? args.agentId;
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                const path = { orgID: orgId, projectID: projectId, agentID: agentId };
                const response = await omnaraSdk.getAgent({ client, path, ...signal });
                const data = response.data;
                const agent = data.agent;
                let usage;
                if (args.includeUsage === true) {
                    const usageResponse = await omnaraSdk.getAgentUsage({ client, path, ...signal });
                    const totals = usageResponse.data.totals;
                    usage = {
                        modelCalls: typeof totals?.model_calls === 'number' ? totals.model_calls : 0,
                        inputTokens: typeof totals?.tokens?.input_tokens_total === 'number'
                            ? totals.tokens.input_tokens_total
                            : 0,
                        outputTokens: typeof totals?.tokens?.output_tokens_total === 'number'
                            ? totals.tokens.output_tokens_total
                            : 0,
                        effectiveUsd: redactSecrets(typeof totals?.cost?.effective_usd === 'string' ? totals.cost.effective_usd : '0'),
                    };
                }
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    managed: data.managed === true,
                    machineCount: Array.isArray(data.machine_ids) ? data.machine_ids.length : 0,
                    agentId: redactSecrets(agent.id),
                    agentName: redactSecrets(agent.name),
                    agentState: redactSecrets(agent.state),
                    ...(agent.agent_profile_id !== undefined
                        ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
                        : {}),
                    ...(agent.parent_agent_id !== undefined
                        ? { parentAgentId: redactSecrets(agent.parent_agent_id) }
                        : {}),
                    ...(agent.subagent_key !== undefined
                        ? { subagentKey: redactSecrets(agent.subagent_key) }
                        : {}),
                    ...(agent.model?.provider_config !== undefined
                        ? { modelProvider: redactSecrets(agent.model.provider_config) }
                        : {}),
                    ...(agent.model?.name !== undefined
                        ? { modelName: redactSecrets(agent.model.name) }
                        : {}),
                    createdAt: redactSecrets(agent.created_at),
                    updatedAt: redactSecrets(agent.updated_at),
                    ...(agent.archived_at !== undefined
                        ? { archivedAt: redactSecrets(agent.archived_at) }
                        : {}),
                    activity: mapAgentActivity(agent),
                    ...(usage !== undefined ? { usage } : {}),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const disposers = [ctx.tools.register(listAgentsTool), ctx.tools.register(getAgentTool)];
    return () => {
        for (const dispose of disposers.reverse())
            dispose();
    };
}
//# sourceMappingURL=agents-read.js.map