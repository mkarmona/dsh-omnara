import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { MUTATION_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { renderArchiveAgent, renderCancelAgent, renderLaunchAgent, renderSendMessage, } from './agent-mappers.js';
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
        description: 'Launch a new Omnara agent from an agent profile, optionally with a name and initial message. Returns the stable agent ID and whether an earlier request was replayed; prefer watch/notify + wait over bash sleep/polling.',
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
                required: true,
                description: 'Agent profile ID (aprf_...) to launch; list with omnara_list_resources resource "agent_profiles".',
            },
            name: {
                type: 'string',
                description: 'Optional agent name; omit to inherit the profile name.',
            },
            message: {
                type: 'string',
                description: 'Optional initial text message sent to the new agent.',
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
                const profile = explicitId(args.profile, 'profile') ?? args.profile;
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () => service.nextIdempotencyKey());
                const response = await omnaraSdk.createAgent({
                    client,
                    path: { orgID: orgId, projectID: projectId },
                    body: {
                        profile,
                        ...(args.name !== undefined ? { name: args.name } : {}),
                        ...(args.message !== undefined ? { message: args.message } : {}),
                    },
                    headers: { 'Idempotency-Key': idempotencyKey },
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const data = response.data;
                const agent = data.agent;
                const agentInput = 'agent_input' in data ? data.agent_input : undefined;
                const status = response.response !== undefined ? response.response.status : 0;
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