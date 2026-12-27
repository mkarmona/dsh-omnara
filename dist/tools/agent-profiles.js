import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { MAX_ERROR_TEXT_CHARS, OmnaraApiError, boundErrorText } from '../client.js';
import { MUTATION_TIMEOUT_MS, READ_TIMEOUT_MS, RESOURCE_SORTS, OmnaraInvalidArgumentError, assertNotAborted, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, parseWholeUtcHour, redactDeep, renderTextBlock, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { mapAgentConfigSummary, parseConfigSource } from './config-mappers.js';
import { presentersFor } from '../presentation.js';
const PROFILE_ACTIONS = ['list', 'get', 'create', 'update', 'rename', 'delete'];
const MAX_PROFILE_NAME_CHARS = 120;
const MAX_NAME_FILTER_CHARS = 256;
const PROFILE_ID_PATTERN = /^aprf_[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const CONFIG_ID_PATTERN = /^acfg_[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const ALL_ARG_KEYS = [
    'action',
    'orgId',
    'projectId',
    'agentProfileId',
    'name',
    'configId',
    'configSource',
    'expectedCurrentConfigId',
    'idempotencyKey',
    'cursor',
    'limit',
    'sort',
    'includeStats',
    'statsSince',
];
const ALLOWED_ARG_KEYS = {
    list: [
        'action',
        'orgId',
        'projectId',
        'name',
        'cursor',
        'limit',
        'sort',
        'includeStats',
        'statsSince',
    ],
    get: ['action', 'orgId', 'projectId', 'agentProfileId'],
    create: [
        'action',
        'orgId',
        'projectId',
        'name',
        'configId',
        'configSource',
        'idempotencyKey',
    ],
    update: [
        'action',
        'orgId',
        'projectId',
        'agentProfileId',
        'configId',
        'configSource',
        'expectedCurrentConfigId',
    ],
    rename: ['action', 'orgId', 'projectId', 'agentProfileId', 'name'],
    delete: ['action', 'orgId', 'projectId', 'agentProfileId'],
};
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function parseAction(value) {
    if (typeof value === 'string' && PROFILE_ACTIONS.includes(value)) {
        return value;
    }
    throw invalid('action must be one of list, get, create, update, rename, or delete.');
}
/** Reject unknown and cross-action arguments before any credential or network work. */
function rejectIrrelevantArgs(args, action) {
    const allowed = ALLOWED_ARG_KEYS[action];
    for (const key of Object.keys(args)) {
        if (!ALL_ARG_KEYS.includes(key)) {
            throw invalid(`unknown argument "${redactSecrets(key).slice(0, 64)}" is not supported for omnara_agent_profiles.`);
        }
        if (allowed.includes(key))
            continue;
        if (args[key] !== undefined) {
            throw invalid(`"${key}" is not supported for action "${action}".`);
        }
    }
}
/** Validate a prefixed Omnara ID without echoing the rejected value. */
function requirePrefixedId(value, label, prefix, hint) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`${label} is required and must be a non-empty ${prefix}_... ID (${hint}).`);
    }
    const pattern = prefix === 'aprf' ? PROFILE_ID_PATTERN : CONFIG_ID_PATTERN;
    if (!pattern.test(value)) {
        throw invalid(`${label} must be a ${prefix}_... ID (${hint}); the provided value is not a valid ID.`);
    }
    return value;
}
function parseLiteralName(value, action) {
    if (typeof value !== 'string') {
        throw invalid(`name is required for ${action} and must be a non-empty literal profile name.`);
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
        throw invalid(`name is required for ${action} and must not be empty or whitespace.`);
    }
    if (Array.from(trimmed).length > MAX_PROFILE_NAME_CHARS) {
        throw invalid(`name must be at most ${MAX_PROFILE_NAME_CHARS} characters for ${action}.`);
    }
    if (trimmed.includes('\0'))
        throw invalid('name must not contain NUL bytes.');
    return trimmed;
}
function parseNameFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('name filter must be a non-empty string when provided for action list.');
    }
    const trimmed = value.trim();
    if (Array.from(trimmed).length > MAX_NAME_FILTER_CHARS) {
        throw invalid(`name filter must be at most ${MAX_NAME_FILTER_CHARS} characters.`);
    }
    if (trimmed.includes('\0'))
        throw invalid('name filter must not contain NUL bytes.');
    return trimmed;
}
/** Enforce exactly one of configId or configSource for create/update. */
function parseConfigInput(args) {
    const hasConfigId = args.configId !== undefined;
    const hasConfigSource = args.configSource !== undefined;
    if (hasConfigId && hasConfigSource) {
        throw invalid('Provide exactly one of configId or configSource; both were provided.');
    }
    if (!hasConfigId && !hasConfigSource) {
        throw invalid('Provide exactly one of configId or configSource.');
    }
    if (hasConfigId) {
        return {
            configId: requirePrefixedId(args.configId, 'configId', 'acfg', 'from omnara_agent_config or a previous create configSource call'),
        };
    }
    const parsed = parseConfigSource(args.configSource, 'configSource');
    if (parsed === undefined)
        throw invalid('Provide exactly one of configId or configSource.');
    return { configSource: parsed };
}
function isAbortError(error) {
    return error instanceof Error && error.name === 'AbortError';
}
/** Append the created-config reuse note to an already-normalized error. */
function appendCreatedConfigNote(normalized, note) {
    if (normalized instanceof OmnaraApiError) {
        const suffix = ` ${note}`;
        const budget = Math.max(1, MAX_ERROR_TEXT_CHARS - suffix.length);
        return new OmnaraApiError(normalized.status, `${boundErrorText(normalized.message, budget)}${suffix}`, normalized.code, normalized.retryAfterMs, normalized.issues, normalized.currentDigest);
    }
    const suffix = ` ${note}`;
    const budget = Math.max(1, MAX_ERROR_TEXT_CHARS - suffix.length);
    const wrapped = new Error(`${boundErrorText(normalized.message, budget)}${suffix}`);
    wrapped.name = normalized.name;
    const code = normalized.code;
    if (typeof code === 'string')
        wrapped.code = code;
    return wrapped;
}
function createdConfigReuseNote(action, createdConfigId) {
    const safeId = redactSecrets(createdConfigId);
    return `A config was created first (${safeId}); reuse configId "${safeId}" with action "${action}" to retry without recompiling.`;
}
function profileConflictHint(expectedCurrentConfigId) {
    return `Profile config changed concurrently (expectedCurrentConfigId ${redactSecrets(expectedCurrentConfigId)}); read it with action "get" and retry with expectedCurrentConfigId set to its currentConfigId.`;
}
function finiteGeneration(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}
function mapProfileSummary(profile) {
    const agentCount = profile.stats?.agent_count;
    return {
        id: redactSecrets(typeof profile.id === 'string' ? profile.id : ''),
        name: redactSecrets(typeof profile.name === 'string' ? profile.name : ''),
        currentConfigId: redactSecrets(typeof profile.current_config_id === 'string' ? profile.current_config_id : ''),
        currentGeneration: finiteGeneration(profile.current_generation),
        updatedAt: redactSecrets(typeof profile.updated_at === 'string' ? profile.updated_at : ''),
        ...(typeof agentCount === 'number' && Number.isFinite(agentCount)
            ? { agentCount: Math.trunc(agentCount) }
            : {}),
    };
}
function mapProfileDetail(profile) {
    const config = profile.current_config !== null &&
        typeof profile.current_config === 'object' &&
        !Array.isArray(profile.current_config)
        ? profile.current_config
        : {};
    return {
        agentProfileId: redactSecrets(typeof profile.id === 'string' ? profile.id : ''),
        name: redactSecrets(typeof profile.name === 'string' ? profile.name : ''),
        currentConfigId: redactSecrets(typeof profile.current_config_id === 'string' ? profile.current_config_id : ''),
        currentGeneration: finiteGeneration(profile.current_generation),
        createdAt: redactSecrets(typeof profile.created_at === 'string' ? profile.created_at : ''),
        updatedAt: redactSecrets(typeof profile.updated_at === 'string' ? profile.updated_at : ''),
        currentConfig: mapAgentConfigSummary(config, { includeSource: false }),
    };
}
function configSummaryOutputProperties() {
    return {
        agentConfigId: { type: 'string', required: true },
        orgId: { type: 'string', required: true },
        projectId: { type: 'string', required: true },
        sourceFormat: { type: 'string', enum: ['yaml', 'json'] },
        effectiveDefinitionHash: { type: 'string', required: true },
        instructionHash: { type: 'string' },
        modelProvider: { type: 'string' },
        modelName: { type: 'string' },
        providerModelSlug: { type: 'string' },
        contextWindowTokens: { type: 'integer' },
        supportsTools: { type: 'boolean' },
        supportsReasoning: { type: 'boolean' },
        toolCount: { type: 'integer' },
        toolNames: { type: 'array', items: { type: 'string' } },
        omittedTools: { type: 'integer' },
        createdAt: { type: 'string', required: true },
    };
}
function profileDetailOutputSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        required: true,
        properties: {
            agentProfileId: { type: 'string', required: true },
            name: { type: 'string', required: true },
            currentConfigId: { type: 'string', required: true },
            currentGeneration: { type: 'integer', required: true },
            createdAt: { type: 'string', required: true },
            updatedAt: { type: 'string', required: true },
            currentConfig: {
                type: 'object',
                additionalProperties: false,
                required: true,
                properties: configSummaryOutputProperties(),
            },
        },
    };
}
function outputBase(action) {
    return {
        action: { type: 'string', const: action, required: true },
        orgId: { type: 'string', required: true },
        projectId: { type: 'string', required: true },
    };
}
function renderProfileDetail(profile) {
    const lines = [`Config: ${profile.currentConfigId} (generation ${profile.currentGeneration})`];
    if (profile.currentConfig.modelProvider !== undefined || profile.currentConfig.modelName !== undefined) {
        lines.push(`Model: ${profile.currentConfig.modelProvider ?? '?'}/${profile.currentConfig.modelName ?? '?'}`);
    }
    lines.push(`Config hash: ${profile.currentConfig.effectiveDefinitionHash}`);
    lines.push(`Updated: ${profile.updatedAt}`);
    return lines;
}
function renderAgentProfiles(value, maxChars) {
    let lines;
    switch (value.action) {
        case 'list': {
            lines = [`Agent profiles in project ${value.projectId} (${value.items.length}):`];
            if (value.items.length === 0)
                lines.push('No agent profiles found.');
            for (const item of value.items) {
                const agents = item.agentCount !== undefined ? ` · ${item.agentCount} agent(s)` : '';
                lines.push(`- ${item.name} (${item.id}) — config ${item.currentConfigId} gen ${item.currentGeneration}${agents}`);
            }
            if (value.nextCursor !== null) {
                lines.push(moreResultsLine('omnara_agent_profiles', value.nextCursor));
            }
            break;
        }
        case 'get':
            lines = [
                `Agent profile ${value.profile.name} (${value.profile.agentProfileId}) in project ${value.projectId}:`,
                ...renderProfileDetail(value.profile),
            ];
            break;
        case 'create': {
            lines = [
                `${value.replayed ? 'Replayed' : 'Created'} agent profile ${value.profile.name} (${value.profile.agentProfileId}) with config ${value.profile.currentConfigId}.`,
            ];
            if (value.createdConfigId !== undefined) {
                lines.push(`Compiled config: ${value.createdConfigId}`);
            }
            if (value.profile.currentConfig.modelProvider !== undefined || value.profile.currentConfig.modelName !== undefined) {
                lines.push(`Model: ${value.profile.currentConfig.modelProvider ?? '?'}/${value.profile.currentConfig.modelName ?? '?'}`);
            }
            lines.push(`Retry key: ${value.idempotencyKey}`);
            break;
        }
        case 'update':
            lines = [
                `Updated agent profile ${value.profile.name} (${value.profile.agentProfileId}) to config ${value.profile.currentConfigId} (generation ${value.profile.currentGeneration}).`,
            ];
            break;
        case 'rename':
            lines = [
                `Renamed agent profile ${value.profile.agentProfileId} to ${value.profile.name}.`,
            ];
            break;
        case 'delete':
            lines = [
                `Deleted agent profile ${value.agentProfileId} in project ${value.projectId}.`,
            ];
            break;
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
/** Register the omnara_agent_profiles tool and return its disposer. */
export function registerAgentProfileTools(ctx, config, service) {
    const agentProfilesTool = defineTool({
        name: 'omnara_agent_profiles',
        ...presentersFor('omnara_agent_profiles', config.maxRenderTextChars),
        description: "Manage Omnara agent profiles (admin boundary for profiles only): list/get/create/update/rename/delete one profile; create/update compile inline configSource or reuse a configId (acfg_...); delete asks first. Usage is available via omnara_usage target agent_profile. Peer messaging lives in AgentConfigDefinition.agents inside configSource and is passed verbatim: nothing here sets all_project_agents or widens messaging; budgets are never sent on create.",
        parameters: {
            action: {
                type: 'string',
                enum: PROFILE_ACTIONS,
                required: true,
                description: "list, get (by agentProfileId), create (name + configId or configSource), update (configId or configSource + expectedCurrentConfigId), rename, or delete (destructive; asks first).",
            },
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            agentProfileId: {
                type: 'string',
                description: "Agent profile ID (aprf_...) for get/update/rename/delete; rejected for list/create.",
            },
            name: {
                type: 'string',
                description: "create/rename: literal profile name (trimmed, 1-120 chars); list: case-insensitive name glob (* and ?); rejected on get/update/delete.",
            },
            configId: {
                type: 'string',
                description: "Existing config ID (acfg_...) for create/update; exactly one of configId or configSource; rejected on other actions.",
            },
            configSource: {
                type: 'object',
                additionalProperties: false,
                description: "create/update: { source, sourceFormat } compiled first with createAgentConfig; exactly one of configId or configSource; max 1 MiB. Peer messaging lives in AgentConfigDefinition.agents inside source and is passed verbatim: nothing here sets all_project_agents or widens messaging.",
                properties: {
                    source: {
                        type: 'json',
                        required: true,
                        description: "YAML/JSON config text, or JSON object when sourceFormat is \"json\".",
                    },
                    sourceFormat: {
                        type: 'string',
                        enum: ['yaml', 'json'],
                        required: true,
                        description: "Encoding: \"yaml\" or \"json\".",
                    },
                },
            },
            expectedCurrentConfigId: {
                type: 'string',
                description: "update: required optimistic concurrency guard (matches currentConfigId); 409 on mismatch; rejected on other actions.",
            },
            idempotencyKey: {
                type: 'string',
                description: "create only: optional 1-255 char key (reuse on retry after disconnect); generated when omitted; rejected on other actions.",
            },
            cursor: {
                type: 'string',
                description: 'Cursor from nextCursor.',
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: "list only: sort order; prefix with - for descending (default newest first).",
            },
            includeStats: {
                type: 'boolean',
                description: "list only: include each profile's unarchived agent count (agentCount).",
            },
            statsSince: {
                type: 'string',
                description: "list with includeStats: true: whole-UTC-hour ISO 8601 window start (stats_since).",
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: (args) => typeof args === 'object' &&
            args !== null &&
            (args.action === 'list' ||
                args.action === 'get'),
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('list'),
                            items: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        id: { type: 'string', required: true },
                                        name: { type: 'string', required: true },
                                        currentConfigId: { type: 'string', required: true },
                                        currentGeneration: { type: 'integer', required: true },
                                        updatedAt: { type: 'string', required: true },
                                        agentCount: { type: 'integer' },
                                    },
                                },
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('get'),
                            profile: profileDetailOutputSchema(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('create'),
                            profile: profileDetailOutputSchema(),
                            replayed: { type: 'boolean', required: true },
                            idempotencyKey: { type: 'string', required: true },
                            configCreated: { type: 'boolean' },
                            createdConfigId: { type: 'string' },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('update'),
                            profile: profileDetailOutputSchema(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('rename'),
                            profile: profileDetailOutputSchema(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('delete'),
                            agentProfileId: { type: 'string', required: true },
                            deleted: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderAgentProfiles(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            let conflictHint;
            let partialNote;
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const rawArgs = args;
                const action = parseAction(args.action);
                rejectIrrelevantArgs(rawArgs, action);
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'list') {
                    const nameFilter = parseNameFilter(args.name);
                    if (args.includeStats !== undefined && typeof args.includeStats !== 'boolean') {
                        throw invalid('includeStats must be a boolean for action list.');
                    }
                    let statsSince;
                    if (args.statsSince !== undefined) {
                        if (args.includeStats !== true) {
                            throw invalid('statsSince requires includeStats: true for action list.');
                        }
                        statsSince = parseWholeUtcHour(args.statsSince, 'statsSince');
                    }
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listAgentProfiles({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: {
                            ...paginationQuery(cursor, limit),
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...(args.sort !== undefined ? { sort: args.sort } : {}),
                            ...(args.includeStats !== undefined ? { include_stats: args.includeStats } : {}),
                            ...(statsSince !== undefined ? { stats_since: statsSince } : {}),
                        },
                        ...signal,
                    });
                    const data = response.data;
                    const result = {
                        action: 'list',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        items: Array.isArray(data?.data) ? data.data.map(mapProfileSummary) : [],
                        nextCursor: nextCursorOf(data?.next_cursor),
                    };
                    return redactDeep(result);
                }
                if (action === 'get') {
                    const agentProfileId = requirePrefixedId(args.agentProfileId, 'agentProfileId', 'aprf', 'from action list or omnara_list_resources agent_profiles');
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.getAgentProfile({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentProfileID: agentProfileId },
                        ...signal,
                    });
                    const result = {
                        action: 'get',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        profile: mapProfileDetail(response.data),
                    };
                    return redactDeep(result);
                }
                if (action === 'create') {
                    const name = parseLiteralName(args.name, 'create');
                    const configInput = parseConfigInput(rawArgs);
                    const idempotencyKey = resolveIdempotencyKey(args.idempotencyKey, () => service.nextIdempotencyKey());
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    let configId = configInput.configId;
                    let createdConfigId;
                    if (configInput.configSource !== undefined) {
                        const configResponse = await omnaraSdk.createAgentConfig({
                            client,
                            path: { orgID: orgId, projectID: projectId },
                            body: {
                                source: configInput.configSource.sdk.source,
                                source_format: configInput.configSource.sdk.source_format,
                            },
                            ...signal,
                        });
                        if (typeof configResponse.data?.id !== 'string' || configResponse.data.id.length === 0) {
                            throw invalid('createAgentConfig returned no config ID; nothing was created and the profile was not created. Retry the call.');
                        }
                        createdConfigId = configResponse.data.id;
                        configId = createdConfigId;
                    }
                    if (configId === undefined) {
                        throw invalid('Provide exactly one of configId or configSource.');
                    }
                    let response;
                    try {
                        response = await omnaraSdk.createAgentProfile({
                            client,
                            path: { orgID: orgId, projectID: projectId },
                            body: { name, config: configId },
                            headers: { 'Idempotency-Key': idempotencyKey },
                            ...signal,
                        });
                    }
                    catch (error) {
                        if (isAbortError(error))
                            throw error;
                        if (createdConfigId !== undefined) {
                            partialNote = createdConfigReuseNote('create', createdConfigId);
                        }
                        throw error;
                    }
                    const status = response.response !== undefined && typeof response.response.status === 'number'
                        ? response.response.status
                        : 0;
                    const result = {
                        action: 'create',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        profile: mapProfileDetail(response.data),
                        replayed: status === 200,
                        idempotencyKey: redactSecrets(idempotencyKey),
                        ...(createdConfigId !== undefined
                            ? { configCreated: true, createdConfigId: redactSecrets(createdConfigId) }
                            : {}),
                    };
                    return redactDeep(result);
                }
                if (action === 'update') {
                    const agentProfileId = requirePrefixedId(args.agentProfileId, 'agentProfileId', 'aprf', 'from action list or omnara_list_resources agent_profiles');
                    const expectedCurrentConfigId = requirePrefixedId(args.expectedCurrentConfigId, 'expectedCurrentConfigId', 'acfg', 'from action get currentConfigId');
                    const configInput = parseConfigInput(rawArgs);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    let configId = configInput.configId;
                    let createdConfigId;
                    if (configInput.configSource !== undefined) {
                        const configResponse = await omnaraSdk.createAgentConfig({
                            client,
                            path: { orgID: orgId, projectID: projectId },
                            body: {
                                source: configInput.configSource.sdk.source,
                                source_format: configInput.configSource.sdk.source_format,
                            },
                            ...signal,
                        });
                        if (typeof configResponse.data?.id !== 'string' || configResponse.data.id.length === 0) {
                            throw invalid('createAgentConfig returned no config ID; the profile config was not changed. Retry the call.');
                        }
                        createdConfigId = configResponse.data.id;
                        configId = createdConfigId;
                    }
                    if (configId === undefined) {
                        throw invalid('Provide exactly one of configId or configSource.');
                    }
                    let response;
                    try {
                        conflictHint = profileConflictHint(expectedCurrentConfigId);
                        response = await omnaraSdk.updateAgentProfile({
                            client,
                            path: { orgID: orgId, projectID: projectId, agentProfileID: agentProfileId },
                            body: {
                                config: configId,
                                expected_current_config_id: expectedCurrentConfigId,
                            },
                            ...signal,
                        });
                    }
                    catch (error) {
                        if (isAbortError(error))
                            throw error;
                        if (createdConfigId !== undefined) {
                            partialNote = createdConfigReuseNote('update', createdConfigId);
                        }
                        throw error;
                    }
                    const result = {
                        action: 'update',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        profile: mapProfileDetail(response.data),
                    };
                    return redactDeep(result);
                }
                if (action === 'rename') {
                    const agentProfileId = requirePrefixedId(args.agentProfileId, 'agentProfileId', 'aprf', 'from action list or omnara_list_resources agent_profiles');
                    const name = parseLiteralName(args.name, 'rename');
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.renameAgentProfile({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentProfileID: agentProfileId },
                        body: { name },
                        ...signal,
                    });
                    const result = {
                        action: 'rename',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        profile: mapProfileDetail(response.data),
                    };
                    return redactDeep(result);
                }
                const agentProfileId = requirePrefixedId(args.agentProfileId, 'agentProfileId', 'aprf', 'from action list or omnara_list_resources agent_profiles');
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                await omnaraSdk.deleteAgentProfile({
                    client,
                    path: { orgID: orgId, projectID: projectId, agentProfileID: agentProfileId },
                    ...signal,
                });
                const result = {
                    action: 'delete',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    agentProfileId: redactSecrets(agentProfileId),
                    deleted: true,
                };
                return redactDeep(result);
            }
            catch (error) {
                if (isAbortError(error))
                    throw error;
                const normalized = normalizeToolError(error, conflictHint);
                throw partialNote !== undefined
                    ? appendCreatedConfigNote(normalized, partialNote)
                    : normalized;
            }
        },
    });
    return ctx.tools.register(agentProfilesTool);
}
//# sourceMappingURL=agent-profiles.js.map