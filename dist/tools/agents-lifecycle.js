import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { NOTIFY_EVENTS } from '../wake-bridge.js';
import { redactSecrets } from '../redact.js';
import { MUTATION_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { renderArchiveAgent, renderCancelAgent, renderLaunchAgent, renderSendMessage, } from './agent-mappers.js';
import { MAX_CONFIG_TOOL_NAMES, parseConfigSource, parseLaunchBudgets, parseLaunchInitialInput, parseLaunchTools, } from './config-mappers.js';
import { presentersFor } from '../presentation.js';
import { parseWatchOption, resolveWatchFieldsForTool } from './watch.js';
const DELIVERY_MODES = ['queued', 'steering'];
const WATCH_NOTIFY_OPTIONS = ['off', 'followup', 'inject', 'steer'];
const WATCH_SKIP_REASONS = ['max_active_streams', 'no_agent_context', 'watch_error'];
function watchParameterSchema(successNoun) {
    return {
        type: 'object',
        additionalProperties: false,
        description: `Optional opt-in host SSE watch started ONLY after the ${successNoun} succeeds; omitted = no watch. Requires explicit notify ('off' passive watch, 'followup'|'inject'|'steer' wake); never defaults to followup. Failure to start a watch never fails the ${successNoun} (see watchSkipped).`,
        properties: {
            notify: {
                type: 'string',
                enum: WATCH_NOTIFY_OPTIONS,
                required: true,
                description: "Required explicit mode: off = passive watch (no wake); followup or steer wakes an idle dsh agent and may spend tokens; inject queues silent model-facing context at the next step and never wakes an idle driver.",
            },
            notifyEvents: {
                type: 'array',
                items: { type: 'string', enum: NOTIFY_EVENTS },
                description: "Wake kinds: model_output, interaction, tool_result_failed, or stream_error; default model_output, interaction, and stream_error; tool_result_failed is opt-in. Requires non-off notify.",
            },
            includeIntermediateToolUse: {
                type: 'boolean',
                description: "Also wake on intermediate model_output stop_reason \"tool_use\" steps; default false; requires non-off notify.",
            },
        },
    };
}
/**
 * Convert schema-level argument failures that mention `watch` into the typed
 * `OmnaraInvalidArgumentError` produced by parseWatchOption, so every invalid
 * watch shape fails closed with one consistent error before network access.
 */
function withWatchArgumentErrors(tool) {
    const execute = tool.execute;
    return {
        ...tool,
        async execute(args, exec) {
            try {
                return await execute(args, exec);
            }
            catch (error) {
                if (error instanceof ToolArgsError) {
                    const record = args !== null && typeof args === 'object'
                        ? args
                        : undefined;
                    if (record !== undefined && 'watch' in record) {
                        parseWatchOption(record.watch);
                    }
                }
                throw error;
            }
        },
    };
}
const WATCH_OUTPUT_PROPERTIES = {
    watchStarted: { type: 'boolean' },
    watchNotify: { type: 'string', enum: WATCH_NOTIFY_OPTIONS },
    watchArmedNotify: { type: 'string', enum: WATCH_NOTIFY_OPTIONS },
    watchAlreadyActive: { type: 'boolean' },
    watchSkipped: { type: 'string', enum: WATCH_SKIP_REASONS },
    watchBaselineSequence: { type: 'integer' },
    watchHint: { type: 'string' },
};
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
    const launchAgentTool = withWatchArgumentErrors(defineTool({
        name: 'omnara_launch_agent',
        ...presentersFor('omnara_launch_agent', config.maxRenderTextChars),
        description: "Launch an Omnara agent from exactly one of profile, config, or inline configSource, with optional name, message or text initialInput, integration tools, and budgets; returns stable agent/config IDs and replay status; prefer watch/notify + wait over bash sleep/polling.",
        parameters: {
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            profile: {
                type: 'string',
                description: "Agent profile ID (aprf_...) to launch; exclusive with config/configSource; list via omnara_list_resources agent_profiles.",
            },
            config: {
                type: 'string',
                description: "Existing config ID (acfg_...) to launch; exclusive with profile/configSource; from omnara_get_agent currentConfigId.",
            },
            configSource: {
                type: 'object',
                additionalProperties: false,
                description: "Inline source { source, sourceFormat } stored/compiled with launch; exclusive with profile/config. JSON objects only with sourceFormat \"json\"; max 1 MiB; server diagnostics return as 422 field issues.",
                properties: {
                    source: { type: 'json', required: true, description: "YAML/JSON config text, or JSON object when sourceFormat is \"json\"." },
                    sourceFormat: {
                        type: 'string',
                        enum: ['yaml', 'json'],
                        required: true,
                        description: "Encoding: \"yaml\" or \"json\".",
                    },
                },
            },
            name: {
                type: 'string',
                description: "Optional name; omit to inherit the profile name.",
            },
            message: {
                type: 'string',
                description: "Optional initial text message; mutually exclusive with initialInput.",
            },
            initialInput: {
                type: 'object',
                additionalProperties: false,
                description: "Optional text-only initial queued input { text } (max 1 MiB); mutually exclusive with message. Attachments/media blocks unsupported by the SDK create shape.",
                properties: {
                    text: { type: 'string', required: true, description: "Initial text content." },
                },
            },
            tools: {
                type: 'object',
                additionalProperties: true,
                description: "Optional integration tool definitions keyed by int__<integration>__<operation>, list_interaction_handlers, or set_interaction_handler; values are tool definition objects.",
            },
            budgets: {
                type: 'array',
                description: "Optional launch budgets, one per interval (day/week/month/lifetime), each with positive decimal USD amountUsd.",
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
                description: "Optional 1-255 char caller key; reuse on retry after disconnect to return the same agent instead of launching another.",
            },
            watch: watchParameterSchema('launch'),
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
                    ...WATCH_OUTPUT_PROPERTIES,
                },
            },
            render(_args, value) {
                return renderLaunchAgent(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const watchOption = parseWatchOption(args.watch);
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
                if (watchOption !== undefined) {
                    Object.assign(result, await resolveWatchFieldsForTool({
                        option: watchOption,
                        service,
                        client,
                        orgId,
                        projectId,
                        agentId: agent.id,
                        redactedAgentId: result.agentId,
                        execAgent: exec.agent,
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                        successNoun: 'launch',
                    }));
                }
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    }));
    const sendMessageTool = withWatchArgumentErrors(defineTool({
        name: 'omnara_send_message',
        ...presentersFor('omnara_send_message', config.maxRenderTextChars),
        description: "Send a text message to an Omnara agent; returns stable input ID, delivery state, and replay status. Optionally schedule up to 90 days ahead with scheduledFor, or cancel open interactions on steering with cancelOpenInteractions; prefer watch/notify + wait over bash sleep/polling.",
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
                description: "Agent ID (agt_...) to message.",
            },
            message: {
                type: 'string',
                required: true,
                description: "Plain-text message content.",
            },
            deliveryMode: {
                type: 'string',
                enum: DELIVERY_MODES,
                description: "queued waits for the agent to be free; steering reaches it at its next model call. Default queued.",
            },
            scheduledFor: {
                type: 'string',
                description: "Optional ISO 8601 timestamp with timezone up to 90 days ahead; omitted sends immediately.",
            },
            cancelOpenInteractions: {
                type: 'boolean',
                description: "Steering-only: requires deliveryMode \"steering\" and no scheduledFor; atomically cancels open interactions tied to unfinished tool calls before sending.",
            },
            idempotencyKey: {
                type: 'string',
                description: "Optional 1-255 char caller key; reuse on retry after disconnect so the message is not sent twice.",
            },
            watch: watchParameterSchema('send'),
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
                    ...WATCH_OUTPUT_PROPERTIES,
                },
            },
            render(_args, value) {
                return renderSendMessage(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const watchOption = parseWatchOption(args.watch);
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
                if (watchOption !== undefined) {
                    Object.assign(result, await resolveWatchFieldsForTool({
                        option: watchOption,
                        service,
                        client,
                        orgId,
                        projectId,
                        agentId: input.agent_id ?? agentId,
                        redactedAgentId: result.agentId,
                        execAgent: exec.agent,
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                        successNoun: 'message',
                    }));
                }
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    }));
    const cancelAgentTool = defineTool({
        name: 'omnara_cancel_agent',
        ...presentersFor('omnara_cancel_agent', config.maxRenderTextChars),
        description: "Cancel an Omnara agent, or one queued backlog input when inputId is given; returns the server-reported affected result.",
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
                description: 'Agent ID (agt_...) whose work should be canceled.',
            },
            inputId: {
                type: 'string',
                description: "Queued/scheduled input ID (ain_...); cancels only that input instead of the agent.",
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
        description: "Archive an Omnara agent so it leaves default listings; returns its archived state.",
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