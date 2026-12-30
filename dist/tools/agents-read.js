import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, OmnaraInvalidArgumentError, RESOURCE_SORTS, assertNotAborted, explicitId, nextCursorOf, nullableStringSchema, normalizeToolError, paginationQuery, parseCursor, parsePageLimit, parseUsageWindow, redactDeep, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { mapAgentActivity, mapAgentSummary, mapAncestorSummary, mapSubagentSummary, mapUsageSummary, renderAgentList, renderGetAgent, } from './agent-mappers.js';
import { presentersFor } from '../presentation.js';
const ACTIVITY_STATES = ['running', 'idle', 'waiting_on_interaction', 'archived'];
const SUBAGENT_UNSUPPORTED_FILTERS = [
    'name',
    'agentProfileId',
    'includeArchived',
    'activityState',
    'sort',
    'includeUsage',
];
const MAX_AGENT_ANCESTORS = 100;
/** Register the Batch 2 agent read tools and return their combined disposer. */
export function registerAgentReadTools(ctx, config, service) {
    const listAgentsTool = defineTool({
        name: 'omnara_list_agents',
        ...presentersFor('omnara_list_agents', config.maxRenderTextChars),
        description: "List project agents or direct subagents of one agent with lifecycle/activity summaries; returns a page and next cursor.",
        parameters: {
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            parentAgentId: {
                type: 'string',
                description: "List direct subagents instead of top-level agents; only cursor and limit apply (includeSubagents: true is accepted as a no-op); other filters reject.",
            },
            cursor: {
                type: 'string',
                description: "Cursor from nextCursor.",
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
            name: {
                type: 'string',
                description: "Case-insensitive glob over names (* and ?).",
            },
            agentProfileId: {
                type: 'string',
                description: "Only agents launched from this agent profile.",
            },
            includeSubagents: {
                type: 'boolean',
                description: "Include subagents alongside top-level agents; with parentAgentId, true is accepted as a no-op (subagent listings always return that parent's subagents) and false is rejected.",
            },
            includeArchived: {
                type: 'boolean',
                description: 'Include archived agents.',
            },
            activityState: {
                type: 'string',
                enum: ACTIVITY_STATES,
                description: 'Return only agents whose current activity state matches; archived implies includeArchived: true unless includeArchived is passed explicitly.',
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: "Sort order; prefix with - for descending (default newest first).",
            },
            includeUsage: {
                type: 'boolean',
                description: "Include bounded per-agent all-time usage totals (model calls, tokens, effective USD); unsupported with parentAgentId.",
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
                if (args.includeUsage !== undefined && typeof args.includeUsage !== 'boolean') {
                    throw new OmnaraInvalidArgumentError('includeUsage must be a boolean.');
                }
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                if (parentAgentId !== undefined) {
                    if (args.includeSubagents !== undefined) {
                        if (typeof args.includeSubagents !== 'boolean') {
                            throw new OmnaraInvalidArgumentError('includeSubagents must be a boolean.');
                        }
                        if (!args.includeSubagents) {
                            throw new OmnaraInvalidArgumentError("includeSubagents: false contradicts listing a parent agent's subagents; omit includeSubagents or pass true.");
                        }
                    }
                    for (const filter of SUBAGENT_UNSUPPORTED_FILTERS) {
                        if (args[filter] !== undefined) {
                            throw new OmnaraInvalidArgumentError(`${filter} cannot be used with parentAgentId; subagent listings support only cursor and limit.`);
                        }
                    }
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                const pagination = paginationQuery(cursor, limit);
                if (parentAgentId !== undefined) {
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
                            : args.activityState === 'archived'
                                ? { include_archived: true }
                                : {}),
                        ...(args.activityState !== undefined
                            ? { activity_state: args.activityState }
                            : {}),
                        ...(args.sort !== undefined ? { sort: args.sort } : {}),
                        ...(args.includeUsage !== undefined ? { include_usage: args.includeUsage } : {}),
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
        description: "Read one Omnara agent by ID with lifecycle/activity state, pending interactions, machine count, and optional bounded usage.",
        parameters: {
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            agentId: {
                type: 'string',
                required: true,
                description: "Agent ID (agt_...); list with omnara_list_agents.",
            },
            includeUsage: {
                type: 'boolean',
                description: "Include bounded model usage totals (all-time unless since/until narrow the window).",
            },
            since: {
                type: 'string',
                description: "Usage start (includeUsage only): whole-UTC-hour ISO 8601 timestamp with timezone (e.g. 2026-01-01T00:00:00Z).",
            },
            until: {
                type: 'string',
                description: "Usage end, exclusive (includeUsage only): whole-UTC-hour ISO 8601 timestamp later than since.",
            },
            includeSubagents: {
                type: 'boolean',
                description: "With includeUsage: include subagent usage at every depth (default false).",
            },
            includeAncestors: {
                type: 'boolean',
                description: "Include ancestor chain from top-level root to this agent's immediate parent.",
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
                    currentConfigId: { type: 'string' },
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
                    ancestors: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                id: { type: 'string', required: true },
                                name: { type: 'string', required: true },
                                state: { type: 'string', enum: ['active', 'archived'], required: true },
                                activityState: { type: 'string', enum: ACTIVITY_STATES },
                                parentAgentId: { type: 'string' },
                                agentProfileId: { type: 'string' },
                                subagentKey: { type: 'string' },
                                hasSubagents: { type: 'boolean', required: true },
                                createdAt: { type: 'string', required: true },
                                updatedAt: { type: 'string', required: true },
                                archivedAt: { type: 'string' },
                            },
                        },
                    },
                    ancestorsOmitted: { type: 'integer' },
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
                if (args.includeUsage !== undefined && typeof args.includeUsage !== 'boolean') {
                    throw new OmnaraInvalidArgumentError('includeUsage must be a boolean.');
                }
                if (args.includeAncestors !== undefined && typeof args.includeAncestors !== 'boolean') {
                    throw new OmnaraInvalidArgumentError('includeAncestors must be a boolean.');
                }
                if (args.includeSubagents !== undefined && typeof args.includeSubagents !== 'boolean') {
                    throw new OmnaraInvalidArgumentError('includeSubagents must be a boolean.');
                }
                if (args.includeUsage !== true &&
                    (args.since !== undefined || args.until !== undefined || args.includeSubagents !== undefined)) {
                    throw new OmnaraInvalidArgumentError('since, until, and includeSubagents require includeUsage: true.');
                }
                const usageWindow = parseUsageWindow(args.since, args.until);
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                const path = { orgID: orgId, projectID: projectId, agentID: agentId };
                const response = await omnaraSdk.getAgent({
                    client,
                    path,
                    query: args.includeAncestors !== undefined
                        ? { include_ancestors: args.includeAncestors }
                        : undefined,
                    ...signal,
                });
                const data = response.data;
                const agent = data.agent;
                let usage;
                if (args.includeUsage === true) {
                    const usageResponse = await omnaraSdk.getAgentUsage({
                        client,
                        path,
                        query: {
                            ...(usageWindow.since !== undefined ? { since: usageWindow.since } : {}),
                            ...(usageWindow.until !== undefined ? { until: usageWindow.until } : {}),
                            ...(args.includeSubagents !== undefined
                                ? { include_subagents: args.includeSubagents }
                                : {}),
                        },
                        ...signal,
                    });
                    usage = mapUsageSummary(usageResponse.data.totals);
                }
                const rawAncestors = Array.isArray(data.ancestors) ? data.ancestors : [];
                const mappedAncestors = rawAncestors
                    .slice(0, MAX_AGENT_ANCESTORS)
                    .flatMap((node) => node !== null && typeof node === 'object'
                    ? [mapAncestorSummary(node)]
                    : []);
                const ancestorsOmitted = rawAncestors.length > MAX_AGENT_ANCESTORS
                    ? rawAncestors.length - MAX_AGENT_ANCESTORS
                    : undefined;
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
                    ...(agent.current_config_id !== undefined
                        ? { currentConfigId: redactSecrets(agent.current_config_id) }
                        : {}),
                    createdAt: redactSecrets(agent.created_at),
                    updatedAt: redactSecrets(agent.updated_at),
                    ...(agent.archived_at !== undefined
                        ? { archivedAt: redactSecrets(agent.archived_at) }
                        : {}),
                    activity: mapAgentActivity(agent),
                    ...(usage !== undefined ? { usage } : {}),
                    ...(mappedAncestors.length > 0 ? { ancestors: mappedAncestors } : {}),
                    ...(ancestorsOmitted !== undefined ? { ancestorsOmitted } : {}),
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