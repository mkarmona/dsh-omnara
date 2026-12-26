import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { MUTATION_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { renderArchiveAgent, renderCancelAgent, renderLaunchAgent, renderSendMessage, } from './agent-mappers.js';
import { MAX_CONFIG_TOOL_NAMES, parseConfigSource, parseLaunchBudgets, parseLaunchInitialInput, parseLaunchTools, } from './config-mappers.js';
import { presentersFor } from '../presentation.js';
const DELIVERY_MODES = ['queued', 'steering'];
const MAX_SCHEDULED_FOR_AHEAD_MS = 90 * 24 * 60 * 60 * 1000;
const ISO_TIMESTAMP_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/u;
function parseScheduledFor(value, nowMs) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string') {
        throw new OmnaraInvalidArgumentError('scheduledFor must be an ISO 8601 timestamp string with a timezone (for example 2026-01-01T00:00:00Z).');
    }
    const trimmed = value.trim();
    const match = ISO_TIMESTAMP_WITH_ZONE.exec(trimmed);
    if (match === null) {
        throw new OmnaraInvalidArgumentError('scheduledFor must be an ISO 8601 timestamp with a timezone (for example 2026-01-01T00:00:00Z).');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const zone = match[7] ?? 'Z';
    const offsetHour = match[8] !== undefined ? Number(match[8]) : 0;
    const offsetMinute = match[9] !== undefined ? Number(match[9]) : 0;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (month < 1 ||
        month > 12 ||
        day < 1 ||
        day > daysInMonth ||
        hour > 23 ||
        minute > 59 ||
        second > 59 ||
        (zone !== 'Z' && (offsetHour > 23 || offsetMinute > 59))) {
        throw new OmnaraInvalidArgumentError('scheduledFor must be a valid ISO 8601 calendar timestamp.');
    }
    const timestamp = Date.parse(trimmed);
    if (!Number.isFinite(timestamp)) {
        throw new OmnaraInvalidArgumentError('scheduledFor must be a valid ISO 8601 timestamp.');
    }
    if (timestamp <= nowMs) {
        throw new OmnaraInvalidArgumentError('scheduledFor must be a future timestamp.');
    }
    if (timestamp - nowMs > MAX_SCHEDULED_FOR_AHEAD_MS) {
        throw new OmnaraInvalidArgumentError('scheduledFor must be at most 90 days ahead.');
    }
    return trimmed;
}
function parseCancelOpenInteractions(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'boolean') {
        throw new OmnaraInvalidArgumentError('cancelOpenInteractions must be a boolean.');
    }
    return value;
}
/** Register the Batch 2 agent lifecycle tools and return their combined disposer. */
export function registerAgentLifecycleTools(ctx, config, service) {
    const launchAgentTool = defineTool({
        name: 'omnara_launch_agent',
        ...presentersFor('omnara_launch_agent', config.maxRenderTextChars),
        description: 'Launch a new Omnara agent from an agent profile, an existing config, or inline YAML/JSON config source (mutually exclusive), optionally with name, message or text initialInput, integration tools, and budgets. Returns the stable agent ID, config IDs, and whether an earlier request was replayed; prefer watch/notify + wait over bash sleep/polling.',
        parameters: {
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            profile: {
                type: 'string',
                description: 'Agent profile ID (aprf_...) to launch; mutually exclusive with config and configSource. List with omnara_list_resources resource "agent_profiles".',
            },
            config: {
                type: 'string',
                description: 'Existing agent config ID (acfg_...) to launch directly; mutually exclusive with profile and configSource. Find one via omnara_get_agent currentConfigId.',
            },
            configSource: {
                type: 'object',
                additionalProperties: false,
                description: 'Inline config source { source, sourceFormat } stored and compiled atomically with launch; mutually exclusive with profile and config. JSON objects are accepted only when sourceFormat is "json"; max 1 MiB. Server diagnostics return via 422 field issues.',
                properties: {
                    source: { type: 'json', required: true, description: 'YAML/JSON config text, or a JSON object when sourceFormat is "json".' },
                    sourceFormat: {
                        type: 'string',
                        enum: ['yaml', 'json'],
                        required: true,
                        description: 'Encoding of source: "yaml" or "json".',
                    },
                },
            },
            name: {
                type: 'string',
                description: 'Optional agent name; omit to inherit the profile name.',
            },
            message: {
                type: 'string',
                description: 'Optional initial text message sent to the new agent; mutually exclusive with initialInput.',
            },
            initialInput: {
                type: 'object',
                additionalProperties: false,
                description: 'Optional text-only initial queued input { text } committed atomically with launch (max 1 MiB UTF-8); mutually exclusive with message. Attachments and media blocks are not supported by the SDK create shape.',
                properties: {
                    text: { type: 'string', required: true, description: 'Initial text message content.' },
                },
            },
            tools: {
                type: 'object',
                additionalProperties: true,
                description: 'Optional agent-local integration tool definitions keyed by int__<integration>__<operation>, list_interaction_handlers, or set_interaction_handler; each value is a tool definition object.',
            },
            budgets: {
                type: 'array',
                description: 'Optional budgets created atomically with launch, one per interval (day, week, month, lifetime), each with a positive decimal USD amountUsd.',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        interval: {
                            type: 'string',
                            enum: ['day', 'week', 'month', 'lifetime'],
                            required: true,
                        },
                        amountUsd: { type: 'string', required: true },
                    },
                },
            },
            idempotencyKey: {
                type: 'string',
                description: 'Optional 1-255 character caller key. Reuse the same key when retrying after a disconnect so the same agent is returned instead of launching another.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    orgId: { type: 'string', required: true },
                    projectId: { type: 'string', required: true },
                    agentId: { type: 'string', required: true },
                    agentName: { type: 'string', required: true },
                    agentState: { type: 'string', enum: ['active', 'archived'], required: true },
                    agentProfileId: { type: 'string' },
                    createdAt: { type: 'string', required: true },
                    updatedAt: { type: 'string', required: true },
                    inputId: { type: 'string' },
                    currentConfigId: { type: 'string' },
                    agentConfigId: { type: 'string' },
                    configSourceFormat: { type: 'string', enum: ['yaml', 'json'] },
                    toolCount: { type: 'integer' },
                    toolNames: { type: 'array', items: { type: 'string' } },
                    omittedTools: { type: 'integer' },
                    budgetCount: { type: 'integer' },
                    budgetIntervals: { type: 'array', items: { type: 'string' } },
                    idempotencyKey: { type: 'string', required: true },
                    replayed: { type: 'boolean', required: true },
                },
            },
            render(_args, value) {
                return renderLaunchAgent(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const profile = explicitId(args.profile, 'profile');
                const configId = explicitId(args.config, 'config');
                const parsedConfigSource = parseConfigSource(args.configSource);
                const sourceCount = [profile, configId, parsedConfigSource].filter((value) => value !== undefined).length;
                if (sourceCount !== 1) {
                    throw new OmnaraInvalidArgumentError('Launch requires exactly one of profile, config, or configSource; they are mutually exclusive.');
                }
                if (args.message !== undefined && typeof args.message !== 'string') {
                    throw new OmnaraInvalidArgumentError('message must be a string.');
                }
                if (args.message !== undefined && args.initialInput !== undefined) {
                    throw new OmnaraInvalidArgumentError('message and initialInput are mutually exclusive.');
                }
                const parsedTools = parseLaunchTools(args.tools);
                const parsedBudgets = parseLaunchBudgets(args.budgets);
                const parsedInitialInput = parseLaunchInitialInput(args.initialInput);
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () => service.nextIdempotencyKey());
                const response = await omnaraSdk.createAgent({
                    client,
                    path: { orgID: orgId, projectID: projectId },
                    body: {
                        ...(profile !== undefined ? { profile } : {}),
                        ...(configId !== undefined ? { config: configId } : {}),
                        ...(parsedConfigSource !== undefined ? { config_source: parsedConfigSource.sdk } : {}),
                        ...(args.name !== undefined ? { name: args.name } : {}),
                        ...(args.message !== undefined ? { message: args.message } : {}),
                        ...(parsedInitialInput !== undefined ? { initial_input: parsedInitialInput.sdk } : {}),
                        ...(parsedTools !== undefined ? { tools: parsedTools.sdk } : {}),
                        ...(parsedBudgets !== undefined ? { budgets: parsedBudgets.sdk } : {}),
                    },
                    headers: { 'Idempotency-Key': idempotencyKey },
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const data = response.data;
                const agent = data.agent;
                const agentInput = 'agent_input' in data ? data.agent_input : undefined;
                const agentConfig = 'agent_config' in data ? data.agent_config : undefined;
                const status = response.response !== undefined ? response.response.status : 0;
                const toolNames = parsedTools?.toolNames.slice(0, MAX_CONFIG_TOOL_NAMES);
                const omittedTools = parsedTools !== undefined && parsedTools.toolCount > MAX_CONFIG_TOOL_NAMES
                    ? parsedTools.toolCount - MAX_CONFIG_TOOL_NAMES
                    : undefined;
                const configSourceFormat = agentConfig?.source_format === 'yaml' || agentConfig?.source_format === 'json'
                    ? agentConfig.source_format
                    : parsedConfigSource?.sourceFormat;
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(agent.id),
                    agentName: redactSecrets(agent.name),
                    agentState: redactSecrets(agent.state),
                    ...(agent.agent_profile_id !== undefined
                        ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
                        : {}),
                    createdAt: redactSecrets(agent.created_at),
                    updatedAt: redactSecrets(agent.updated_at),
                    ...(agentInput !== undefined && agentInput !== null
                        ? { inputId: redactSecrets(agentInput.id) }
                        : {}),
                    ...(agent.current_config_id !== undefined
                        ? { currentConfigId: redactSecrets(agent.current_config_id) }
                        : {}),
                    ...(agentConfig !== undefined
                        ? { agentConfigId: redactSecrets(agentConfig.id) }
                        : {}),
                    ...(configSourceFormat !== undefined ? { configSourceFormat } : {}),
                    ...(toolNames !== undefined
                        ? { toolCount: parsedTools?.toolCount, toolNames }
                        : {}),
                    ...(omittedTools !== undefined ? { omittedTools } : {}),
                    ...(parsedBudgets !== undefined
                        ? { budgetCount: parsedBudgets.count, budgetIntervals: parsedBudgets.intervals }
                        : {}),
                    idempotencyKey: redactSecrets(idempotencyKey),
                    replayed: status === 200,
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const sendMessageTool = defineTool({
        name: 'omnara_send_message',
        ...presentersFor('omnara_send_message', config.maxRenderTextChars),
        description: 'Send a text message to an Omnara agent and return the stable input ID, delivery state, and whether the request was replayed; optionally schedule delivery up to 90 days ahead with scheduledFor, or cancel open interactions on a steering send with cancelOpenInteractions; prefer watch/notify + wait over bash sleep/polling.',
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
                description: 'Agent ID (agt_...) that receives the message.',
            },
            message: {
                type: 'string',
                required: true,
                description: 'Plain-text message content to send.',
            },
            deliveryMode: {
                type: 'string',
                enum: DELIVERY_MODES,
                description: 'queued waits for the agent to be free; steering reaches it at its next model call. Defaults to queued.',
            },
            scheduledFor: {
                type: 'string',
                description: 'Optional ISO 8601 timestamp with timezone for future delivery, at most 90 days ahead; omitted sends immediately.',
            },
            cancelOpenInteractions: {
                type: 'boolean',
                description: 'Optional steering-only flag: only valid with deliveryMode "steering" and when scheduledFor is omitted; atomically cancels open interactions tied to unfinished tool calls before sending.',
            },
            idempotencyKey: {
                type: 'string',
                description: 'Optional 1-255 character caller key. Reuse the same key when retrying after a disconnect so the message is not sent twice.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    orgId: { type: 'string', required: true },
                    projectId: { type: 'string', required: true },
                    agentId: { type: 'string', required: true },
                    inputId: { type: 'string', required: true },
                    inputState: {
                        type: 'string',
                        enum: ['scheduled', 'received', 'resolved', 'canceled'],
                        required: true,
                    },
                    deliveryMode: {
                        type: 'string',
                        enum: ['queued', 'steering', 'immediate'],
                        required: true,
                    },
                    queuedAt: { type: 'string', required: true },
                    scheduledFor: { type: 'string' },
                    idempotencyKey: { type: 'string', required: true },
                    replayed: { type: 'boolean', required: true },
                },
            },
            render(_args, value) {
                return renderSendMessage(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const agentId = explicitId(args.agentId, 'agentId') ?? args.agentId;
                const scheduledFor = parseScheduledFor(args.scheduledFor, Date.now());
                const cancelOpenInteractions = parseCancelOpenInteractions(args.cancelOpenInteractions);
                if (cancelOpenInteractions !== undefined) {
                    if (args.deliveryMode !== 'steering') {
                        throw new OmnaraInvalidArgumentError('cancelOpenInteractions requires deliveryMode "steering".');
                    }
                    if (scheduledFor !== undefined) {
                        throw new OmnaraInvalidArgumentError('cancelOpenInteractions is only valid when scheduledFor is omitted.');
                    }
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () => service.nextIdempotencyKey());
                const response = await omnaraSdk.createAgentInput({
                    client,
                    path: { orgID: orgId, projectID: projectId, agentID: agentId },
                    body: {
                        content_blocks: [{ type: 'text', text: args.message }],
                        ...(args.deliveryMode !== undefined ? { delivery_mode: args.deliveryMode } : {}),
                        ...(scheduledFor !== undefined ? { scheduled_for: scheduledFor } : {}),
                        ...(cancelOpenInteractions !== undefined
                            ? { cancel_open_interactions: cancelOpenInteractions }
                            : {}),
                    },
                    headers: { 'Idempotency-Key': idempotencyKey },
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const input = response.data.agent_input;
                const status = response.response !== undefined ? response.response.status : 0;
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(input.agent_id ?? agentId),
                    inputId: redactSecrets(input.id),
                    inputState: redactSecrets(input.state),
                    deliveryMode: redactSecrets(input.delivery_mode),
                    queuedAt: redactSecrets(input.queued_at),
                    ...(typeof input.scheduled_for === 'string'
                        ? { scheduledFor: redactSecrets(input.scheduled_for) }
                        : {}),
                    idempotencyKey: redactSecrets(idempotencyKey),
                    replayed: status === 200,
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const cancelAgentTool = defineTool({
        name: 'omnara_cancel_agent',
        ...presentersFor('omnara_cancel_agent', config.maxRenderTextChars),
        description: 'Request cancellation of an Omnara agent, or cancel one queued backlog input when an input ID is supplied. Returns what the server reported as affected.',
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
                description: 'Agent ID (agt_...) whose work should be canceled.',
            },
            inputId: {
                type: 'string',
                description: 'Queued or scheduled input ID (ain_...). When set, cancels only that input instead of the agent.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            target: { type: 'string', const: 'agent', required: true },
                            runtimeCancelRequested: { type: 'boolean', required: true },
                            affected: { type: 'boolean', required: true },
                            eventId: { type: 'string' },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            target: { type: 'string', const: 'backlog_input', required: true },
                            inputId: { type: 'string', required: true },
                            ok: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderCancelAgent(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const agentId = explicitId(args.agentId, 'agentId') ?? args.agentId;
                const inputId = explicitId(args.inputId, 'inputId');
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (inputId !== undefined) {
                    const response = await omnaraSdk.cancelQueuedBacklogInput({
                        client,
                        path: {
                            orgID: orgId,
                            projectID: projectId,
                            agentID: agentId,
                            inputID: inputId,
                        },
                        ...signal,
                    });
                    const result = {
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        target: 'backlog_input',
                        inputId: redactSecrets(inputId),
                        ok: response.data.ok === true,
                    };
                    return redactDeep(result);
                }
                const response = await omnaraSdk.cancelAgent({
                    client,
                    path: { orgID: orgId, projectID: projectId, agentID: agentId },
                    ...signal,
                });
                const data = response.data;
                const eventId = data.event !== null &&
                    data.event !== undefined &&
                    typeof data.event.id === 'string'
                    ? redactSecrets(data.event.id)
                    : undefined;
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(agentId),
                    target: 'agent',
                    runtimeCancelRequested: data.runtime_cancel_requested === true,
                    affected: data.affected === true,
                    ...(eventId !== undefined ? { eventId } : {}),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const archiveAgentTool = defineTool({
        name: 'omnara_archive_agent',
        ...presentersFor('omnara_archive_agent', config.maxRenderTextChars),
        description: 'Archive an Omnara agent so it no longer appears in default listings. Returns the archived agent state.',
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
                description: 'Agent ID (agt_...) to archive.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    orgId: { type: 'string', required: true },
                    projectId: { type: 'string', required: true },
                    agentId: { type: 'string', required: true },
                    agentName: { type: 'string', required: true },
                    agentState: { type: 'string', enum: ['active', 'archived'], required: true },
                    archivedAt: { type: 'string' },
                },
            },
            render(_args, value) {
                return renderArchiveAgent(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const agentId = explicitId(args.agentId, 'agentId') ?? args.agentId;
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const response = await omnaraSdk.archiveAgent({
                    client,
                    path: { orgID: orgId, projectID: projectId, agentID: agentId },
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const agent = response.data.agent;
                const result = {
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentId: redactSecrets(agent.id),
                    agentName: redactSecrets(agent.name),
                    agentState: redactSecrets(agent.state),
                    ...(agent.archived_at !== undefined
                        ? { archivedAt: redactSecrets(agent.archived_at) }
                        : {}),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const disposers = [
        ctx.tools.register(launchAgentTool),
        ctx.tools.register(sendMessageTool),
        ctx.tools.register(cancelAgentTool),
        ctx.tools.register(archiveAgentTool),
    ];
    return () => {
        for (const dispose of disposers.reverse())
            dispose();
    };
}
//# sourceMappingURL=agents-lifecycle.js.map