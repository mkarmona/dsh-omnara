import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, explicitId, assertNotAborted, nullableStringSchema, normalizeToolError, moreResultsLine, nextCursorOf, paginationQuery, parseCursor, parsePageLimit, parseWholeUtcHour, redactDeep, renderTextBlock, resolveOrgId, resolveScope, validateScopeArgs, RESOURCE_SORTS, OmnaraInvalidArgumentError, } from '../tool-helpers.js';
import { MAX_PROVIDER_OPTIONS_BYTES, parseOptionalJsonObject } from './config-mappers.js';
import { presentersFor } from '../presentation.js';
function mapProject(project) {
    return {
        id: redactSecrets(project.id),
        name: redactSecrets(project.name),
        canRead: project.access?.can_read === true,
        canManage: project.access?.can_manage === true,
        canOperate: project.access?.can_operate === true,
    };
}
function mapAgentProfile(profile) {
    return {
        id: redactSecrets(profile.id),
        name: redactSecrets(profile.name),
        currentConfigId: redactSecrets(profile.current_config_id),
        currentGeneration: profile.current_generation,
        updatedAt: redactSecrets(profile.updated_at),
        ...(profile.stats !== undefined ? { agentCount: profile.stats.agent_count } : {}),
    };
}
function mapMachinePool(pool) {
    return {
        id: redactSecrets(pool.id),
        name: redactSecrets(pool.name),
        provider: redactSecrets(pool.provider),
        description: redactSecrets(pool.description),
        ...(pool.management_kind !== undefined
            ? { managementKind: redactSecrets(pool.management_kind) }
            : {}),
        ...(pool.usage !== undefined
            ? {
                machines: pool.usage.machines,
                cpu: pool.usage.cpu,
                memoryMb: pool.usage.memory_mb,
            }
            : {}),
    };
}
function mapMachine(machine) {
    return {
        id: redactSecrets(machine.id),
        displayName: redactSecrets(machine.display_name),
        sourceKind: redactSecrets(machine.source_kind),
        provider: redactSecrets(machine.provider),
        lifecycleState: redactSecrets(machine.lifecycle_state),
        connectionState: redactSecrets(machine.connection_state),
        description: redactSecrets(machine.description),
        canManage: machine.access?.can_manage === true,
        ...(machine.machine_pool_id !== undefined && machine.machine_pool_id !== null
            ? { machinePoolId: redactSecrets(machine.machine_pool_id) }
            : {}),
    };
}
function optionalNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function optionalString(value) {
    return typeof value === 'string' ? redactSecrets(value) : undefined;
}
function mapMachineDetail(machine) {
    const lastObservedAt = optionalString(machine.last_observed_at ?? undefined);
    return {
        id: redactSecrets(machine.id),
        displayName: redactSecrets(machine.display_name),
        sourceKind: redactSecrets(machine.source_kind),
        provider: redactSecrets(machine.provider),
        lifecycleState: redactSecrets(machine.lifecycle_state),
        connectionState: redactSecrets(machine.connection_state),
        description: redactSecrets(machine.description),
        ...(machine.machine_pool_id !== undefined && machine.machine_pool_id !== null
            ? { machinePoolId: redactSecrets(machine.machine_pool_id) }
            : {}),
        ...(machine.connection_state_reason !== undefined
            ? { connectionStateReason: redactSecrets(machine.connection_state_reason) }
            : {}),
        ...(machine.cwd !== undefined ? { cwd: redactSecrets(machine.cwd) } : {}),
        ...(lastObservedAt !== undefined ? { lastObservedAt } : {}),
        ...(optionalString(machine.created_at) !== undefined
            ? { createdAt: optionalString(machine.created_at) }
            : {}),
        ...(optionalString(machine.updated_at) !== undefined
            ? { updatedAt: optionalString(machine.updated_at) }
            : {}),
    };
}
function mapMachinePoolDetail(pool) {
    const base = mapMachinePool(pool);
    const defaultCpu = optionalNumber(pool.default_machine_cpu ?? undefined);
    const defaultMemoryMb = optionalNumber(pool.default_machine_memory_mb ?? undefined);
    const maxTotalMachines = optionalNumber(pool.max_total_machines);
    return {
        ...base,
        ...(defaultCpu !== undefined ? { defaultCpu } : {}),
        ...(defaultMemoryMb !== undefined ? { defaultMemoryMb } : {}),
        ...(maxTotalMachines !== undefined ? { maxTotalMachines } : {}),
        ...(typeof pool.runtime_protection_enabled === 'boolean'
            ? { runtimeProtectionEnabled: pool.runtime_protection_enabled }
            : {}),
        ...(optionalString(pool.created_at) !== undefined
            ? { createdAt: optionalString(pool.created_at) }
            : {}),
        ...(optionalString(pool.updated_at) !== undefined
            ? { updatedAt: optionalString(pool.updated_at) }
            : {}),
    };
}
function renderProjects(value, maxChars) {
    const lines = [`Omnara projects in ${value.orgId} (${value.projects.length}):`];
    if (value.projects.length === 0)
        lines.push('No projects found.');
    for (const project of value.projects) {
        const flags = [
            project.canManage ? 'manage' : undefined,
            project.canOperate ? 'operate' : undefined,
        ].filter((flag) => flag !== undefined);
        lines.push(`- ${project.name} (${project.id})${flags.length > 0 ? ` [${flags.join(', ')}]` : ''}`);
    }
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_list_projects', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderResources(value, maxChars) {
    const lines = [];
    if ('action' in value && value.action === 'check_connection') {
        lines.push(`Machine pool connection check for provider ${value.provider} in ${value.orgId}: ${value.connected ? 'connected' : 'not connected'}.`);
        return renderTextBlock(lines.join('\n'), maxChars);
    }
    if ('action' in value && value.action === 'get') {
        if (value.resource === 'machines') {
            const item = value.item;
            lines.push(`Machine ${item.displayName} (${item.id}) in ${value.orgId}:`);
            lines.push(`- ${item.lifecycleState}/${item.connectionState}, source ${item.sourceKind}, provider ${item.provider}`);
            if (item.machinePoolId !== undefined)
                lines.push(`Pool: ${item.machinePoolId}`);
            if (item.cwd !== undefined)
                lines.push(`CWD: ${item.cwd}`);
            if (item.description.length > 0)
                lines.push(`Description: ${item.description}`);
            return renderTextBlock(lines.join('\n'), maxChars);
        }
        const item = value.item;
        lines.push(`Machine pool ${item.name} (${item.id}) in ${value.orgId}:`);
        lines.push(`- provider ${item.provider}${item.managementKind !== undefined ? `, management ${item.managementKind}` : ''}`);
        if (item.machines !== undefined) {
            lines.push(`Usage: ${item.machines} machine(s), ${item.cpu ?? 0} CPU, ${item.memoryMb ?? 0} MB`);
        }
        if (item.description.length > 0)
            lines.push(`Description: ${item.description}`);
        return renderTextBlock(lines.join('\n'), maxChars);
    }
    switch (value.resource) {
        case 'agent_profiles':
            lines.push(`Agent profiles in project ${value.projectId} (${value.items.length}):`);
            if (value.items.length === 0)
                lines.push('No agent profiles found.');
            for (const item of value.items) {
                lines.push(`- ${item.name} (${item.id})${item.agentCount !== undefined ? ` — ${item.agentCount} agent(s)` : ''}`);
            }
            break;
        case 'machine_pools':
            lines.push(`Machine pools in ${value.orgId} (${value.items.length}):`);
            if (value.items.length === 0)
                lines.push('No machine pools found.');
            for (const item of value.items) {
                const usage = item.machines !== undefined ? `, ${item.machines} machine(s)` : '';
                const description = item.description.length > 0 ? ` — ${item.description}` : '';
                lines.push(`- ${item.name} (${item.id}) — ${item.provider}${usage}${description}`);
            }
            break;
        case 'machines':
            lines.push(`Machines in project ${value.projectId} (${value.items.length}):`);
            if (value.items.length === 0)
                lines.push('No machines found.');
            for (const item of value.items) {
                const description = item.description.length > 0 ? ` — ${item.description}` : '';
                lines.push(`- ${item.displayName} (${item.id}) — ${item.lifecycleState}/${item.connectionState}${description}`);
            }
            break;
    }
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_list_resources', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
const RESOURCE_KINDS = ['agent_profiles', 'machine_pools', 'machines'];
/**
 * Register the Batch 2 discovery tools and return a disposer that unregisters
 * exactly those registrations.
 */
export function registerProjectTools(ctx, config, service) {
    const listProjectsTool = defineTool({
        name: 'omnara_list_projects',
        ...presentersFor('omnara_list_projects', config.maxRenderTextChars),
        description: 'List the Omnara projects visible to the configured credential in one organization, with access flags. Returns a page of projects and the cursor for the following page.',
        parameters: {
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            cursor: {
                type: 'string',
                description: 'Opaque cursor from a previous nextCursor.',
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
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
                    projects: {
                        type: 'array',
                        required: true,
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                id: { type: 'string', required: true },
                                name: { type: 'string', required: true },
                                canRead: { type: 'boolean', required: true },
                                canManage: { type: 'boolean', required: true },
                                canOperate: { type: 'boolean', required: true },
                            },
                        },
                    },
                    nextCursor: { ...nullableStringSchema(), required: true },
                },
            },
            render(_args, value) {
                return renderProjects(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                explicitId(args.orgId, 'orgId');
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const client = await service.resolveClient(ctx);
                const orgId = await resolveOrgId({
                    client,
                    config,
                    session: service.getSessionScope(),
                    ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const response = await omnaraSdk.listVisibleProjects({
                    client,
                    path: { orgID: orgId },
                    query: {
                        ...(cursor !== undefined ? { cursor } : {}),
                        ...(limit !== undefined ? { limit } : {}),
                    },
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const result = {
                    orgId: redactSecrets(orgId),
                    projects: response.data.data.map(mapProject),
                    nextCursor: nextCursorOf(response.data.next_cursor),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const listResourcesTool = defineTool({
        name: 'omnara_list_resources',
        ...presentersFor('omnara_list_resources', config.maxRenderTextChars),
        description: 'List Omnara agent profiles, machine pools, or project machines, read one machine or machine pool, or check a machine pool provider connection. List returns a page of summaries and a cursor; get/check_connection are read-only.',
        parameters: {
            action: {
                type: 'string',
                enum: ['list', 'get', 'check_connection'],
                description: 'Operation: list (default), get for one machine/machine_pool by ID, or check_connection for machine_pools (read-only provider credential check).',
            },
            resource: {
                type: 'string',
                enum: RESOURCE_KINDS,
                required: true,
                description: 'Resource: agent_profiles, machine_pools, or machines.',
            },
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; required for agent_profiles and machines lists; find one with omnara_list_projects.',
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
                description: 'Case-insensitive glob over resource names (* and ? wildcards). Omit to list all names.',
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: 'Sort order; prefix with - for descending. Defaults to newest first.',
            },
            includeStats: {
                type: 'boolean',
                description: "Include each profile's unarchived agent count (agent_profiles list only).",
            },
            statsSince: {
                type: 'string',
                description: 'Usage stats window start for agent_profiles with includeStats: true: ISO 8601 whole-UTC-hour timestamp (mapped to stats_since).',
            },
            machineId: {
                type: 'string',
                description: 'Machine ID (mch_...) for action get with resource machines.',
            },
            provider: {
                type: 'string',
                description: 'Provider name for action check_connection with resource machine_pools.',
            },
            providerAuthSecretId: {
                type: 'string',
                description: 'Provider auth secret ID (secret reference only, never a secret value) for action check_connection.',
            },
            providerConfig: {
                type: 'object',
                additionalProperties: true,
                description: 'Optional provider config JSON object for action check_connection (max 64 KiB).',
            },
            defaultMachineProviderOptions: {
                type: 'object',
                additionalProperties: true,
                description: 'Optional provider options JSON object for action check_connection (max 64 KiB).',
            },
            sourceKind: {
                type: 'string',
                enum: ['byo', 'pool'],
                description: 'Filter by machine source kind (machines only).',
            },
            machinePoolId: {
                type: 'string',
                description: 'Only machines provisioned by this machine pool (machines only).',
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            resource: { type: 'string', const: 'agent_profiles', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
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
                            resource: { type: 'string', const: 'machine_pools', required: true },
                            orgId: { type: 'string', required: true },
                            items: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        id: { type: 'string', required: true },
                                        name: { type: 'string', required: true },
                                        provider: { type: 'string', required: true },
                                        description: { type: 'string', required: true },
                                        managementKind: { type: 'string' },
                                        machines: { type: 'integer' },
                                        cpu: { type: 'number' },
                                        memoryMb: { type: 'number' },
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
                            resource: { type: 'string', const: 'machines', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            items: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        id: { type: 'string', required: true },
                                        displayName: { type: 'string', required: true },
                                        sourceKind: { type: 'string', required: true },
                                        provider: { type: 'string', required: true },
                                        lifecycleState: { type: 'string', required: true },
                                        connectionState: { type: 'string', required: true },
                                        description: { type: 'string', required: true },
                                        canManage: { type: 'boolean', required: true },
                                        machinePoolId: { type: 'string' },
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
                            resource: { type: 'string', const: 'machines', required: true },
                            action: { type: 'string', const: 'get', required: true },
                            orgId: { type: 'string', required: true },
                            item: {
                                type: 'object',
                                required: true,
                                additionalProperties: false,
                                properties: {
                                    id: { type: 'string', required: true },
                                    displayName: { type: 'string', required: true },
                                    sourceKind: { type: 'string', required: true },
                                    provider: { type: 'string', required: true },
                                    lifecycleState: { type: 'string', required: true },
                                    connectionState: { type: 'string', required: true },
                                    description: { type: 'string', required: true },
                                    machinePoolId: { type: 'string' },
                                    connectionStateReason: { type: 'string' },
                                    cwd: { type: 'string' },
                                    lastObservedAt: { type: 'string' },
                                    createdAt: { type: 'string' },
                                    updatedAt: { type: 'string' },
                                },
                            },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            resource: { type: 'string', const: 'machine_pools', required: true },
                            action: { type: 'string', const: 'get', required: true },
                            orgId: { type: 'string', required: true },
                            item: {
                                type: 'object',
                                required: true,
                                additionalProperties: false,
                                properties: {
                                    id: { type: 'string', required: true },
                                    name: { type: 'string', required: true },
                                    provider: { type: 'string', required: true },
                                    description: { type: 'string', required: true },
                                    managementKind: { type: 'string' },
                                    machines: { type: 'integer' },
                                    cpu: { type: 'number' },
                                    memoryMb: { type: 'number' },
                                    defaultCpu: { type: 'number' },
                                    defaultMemoryMb: { type: 'number' },
                                    maxTotalMachines: { type: 'number' },
                                    runtimeProtectionEnabled: { type: 'boolean' },
                                    createdAt: { type: 'string' },
                                    updatedAt: { type: 'string' },
                                },
                            },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            resource: { type: 'string', const: 'machine_pools', required: true },
                            action: { type: 'string', const: 'check_connection', required: true },
                            orgId: { type: 'string', required: true },
                            provider: { type: 'string', required: true },
                            connected: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderResources(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const action = args.action ?? 'list';
                if (action !== 'list' && action !== 'get' && action !== 'check_connection') {
                    throw new OmnaraInvalidArgumentError('action must be one of list, get, or check_connection.');
                }
                if (args.includeStats !== undefined && typeof args.includeStats !== 'boolean') {
                    throw new OmnaraInvalidArgumentError('includeStats must be a boolean.');
                }
                let statsSince;
                if (args.statsSince !== undefined) {
                    if (action !== 'list' ||
                        args.resource !== 'agent_profiles' ||
                        args.includeStats !== true) {
                        throw new OmnaraInvalidArgumentError('statsSince is only supported for agent_profiles lists with includeStats: true.');
                    }
                    statsSince = parseWholeUtcHour(args.statsSince, 'statsSince');
                }
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'get') {
                    if (args.cursor !== undefined)
                        throw new OmnaraInvalidArgumentError('cursor is only supported for action list.');
                    if (args.limit !== undefined)
                        throw new OmnaraInvalidArgumentError('limit is only supported for action list.');
                    if (args.name !== undefined)
                        throw new OmnaraInvalidArgumentError('name is only supported for action list.');
                    if (args.sort !== undefined)
                        throw new OmnaraInvalidArgumentError('sort is only supported for action list.');
                    if (args.includeStats !== undefined)
                        throw new OmnaraInvalidArgumentError('includeStats is only supported for action list.');
                    if (args.sourceKind !== undefined)
                        throw new OmnaraInvalidArgumentError('sourceKind is only supported for action list.');
                    if (args.provider !== undefined || args.providerAuthSecretId !== undefined || args.providerConfig !== undefined || args.defaultMachineProviderOptions !== undefined) {
                        throw new OmnaraInvalidArgumentError('provider, providerAuthSecretId, providerConfig, and defaultMachineProviderOptions are only supported for action check_connection.');
                    }
                    if (args.resource === 'agent_profiles') {
                        throw new OmnaraInvalidArgumentError('action get is only supported for machines or machine_pools.');
                    }
                    if (args.resource === 'machines') {
                        const machineId = explicitId(args.machineId, 'machineId');
                        if (machineId === undefined) {
                            throw new OmnaraInvalidArgumentError('machineId is required for action get with resource machines.');
                        }
                        if (args.machinePoolId !== undefined) {
                            throw new OmnaraInvalidArgumentError('machinePoolId is not supported for action get with resource machines.');
                        }
                        const client = await service.resolveClient(ctx);
                        const orgId = await resolveOrgId({
                            client,
                            config,
                            session: service.getSessionScope(),
                            ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                            ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                        });
                        const response = await omnaraSdk.getMachine({
                            client,
                            path: { orgID: orgId, machineID: machineId },
                            ...signal,
                        });
                        const result = {
                            resource: 'machines',
                            action: 'get',
                            orgId: redactSecrets(orgId),
                            item: mapMachineDetail(response.data),
                        };
                        return redactDeep(result);
                    }
                    const poolId = explicitId(args.machinePoolId, 'machinePoolId');
                    if (poolId === undefined) {
                        throw new OmnaraInvalidArgumentError('machinePoolId is required for action get with resource machine_pools.');
                    }
                    if (args.machineId !== undefined) {
                        throw new OmnaraInvalidArgumentError('machineId is not supported for action get with resource machine_pools.');
                    }
                    const client = await service.resolveClient(ctx);
                    const orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                    const response = await omnaraSdk.getMachinePool({
                        client,
                        path: { orgID: orgId, poolID: poolId },
                        ...signal,
                    });
                    const result = {
                        resource: 'machine_pools',
                        action: 'get',
                        orgId: redactSecrets(orgId),
                        item: mapMachinePoolDetail(response.data),
                    };
                    return redactDeep(result);
                }
                if (action === 'check_connection') {
                    if (args.resource !== 'machine_pools') {
                        throw new OmnaraInvalidArgumentError('action check_connection is only supported with resource machine_pools.');
                    }
                    if (args.cursor !== undefined)
                        throw new OmnaraInvalidArgumentError('cursor is only supported for action list.');
                    if (args.limit !== undefined)
                        throw new OmnaraInvalidArgumentError('limit is only supported for action list.');
                    if (args.name !== undefined)
                        throw new OmnaraInvalidArgumentError('name is only supported for action list.');
                    if (args.sort !== undefined)
                        throw new OmnaraInvalidArgumentError('sort is only supported for action list.');
                    if (args.includeStats !== undefined)
                        throw new OmnaraInvalidArgumentError('includeStats is only supported for action list.');
                    if (args.sourceKind !== undefined)
                        throw new OmnaraInvalidArgumentError('sourceKind is only supported for action list.');
                    if (args.machineId !== undefined)
                        throw new OmnaraInvalidArgumentError('machineId is only supported for action get.');
                    if (args.machinePoolId !== undefined)
                        throw new OmnaraInvalidArgumentError('machinePoolId is only supported for action list or get.');
                    const provider = explicitId(args.provider, 'provider');
                    if (provider === undefined) {
                        throw new OmnaraInvalidArgumentError('provider is required for action check_connection.');
                    }
                    const providerAuthSecretId = explicitId(args.providerAuthSecretId, 'providerAuthSecretId');
                    if (providerAuthSecretId === undefined) {
                        throw new OmnaraInvalidArgumentError('providerAuthSecretId is required for action check_connection.');
                    }
                    const providerConfig = parseOptionalJsonObject(args.providerConfig, 'providerConfig', MAX_PROVIDER_OPTIONS_BYTES);
                    const defaultMachineProviderOptions = parseOptionalJsonObject(args.defaultMachineProviderOptions, 'defaultMachineProviderOptions', MAX_PROVIDER_OPTIONS_BYTES);
                    const client = await service.resolveClient(ctx);
                    const orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                    await omnaraSdk.checkMachinePoolConnection({
                        client,
                        path: { orgID: orgId },
                        body: {
                            provider,
                            provider_auth_secret_id: providerAuthSecretId,
                            ...(providerConfig !== undefined ? { provider_config: providerConfig } : {}),
                            ...(defaultMachineProviderOptions !== undefined
                                ? { default_machine_provider_options: defaultMachineProviderOptions }
                                : {}),
                        },
                        ...signal,
                    });
                    const result = {
                        resource: 'machine_pools',
                        action: 'check_connection',
                        orgId: redactSecrets(orgId),
                        provider: redactSecrets(provider),
                        connected: true,
                    };
                    return redactDeep(result);
                }
                if (args.machineId !== undefined) {
                    throw new OmnaraInvalidArgumentError('machineId is only supported for action get.');
                }
                if (args.provider !== undefined ||
                    args.providerAuthSecretId !== undefined ||
                    args.providerConfig !== undefined ||
                    args.defaultMachineProviderOptions !== undefined) {
                    throw new OmnaraInvalidArgumentError('provider, providerAuthSecretId, providerConfig, and defaultMachineProviderOptions are only supported for action check_connection.');
                }
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const client = await service.resolveClient(ctx);
                const baseQuery = {
                    ...paginationQuery(cursor, limit),
                    ...(args.name !== undefined ? { name: args.name } : {}),
                    ...(args.sort !== undefined ? { sort: args.sort } : {}),
                };
                if (args.resource === 'machine_pools') {
                    const orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                    const response = await omnaraSdk.listMachinePools({
                        client,
                        path: { orgID: orgId },
                        query: baseQuery,
                        ...signal,
                    });
                    const result = {
                        resource: 'machine_pools',
                        orgId: redactSecrets(orgId),
                        items: response.data.data.map(mapMachinePool),
                        nextCursor: nextCursorOf(response.data.next_cursor),
                    };
                    return redactDeep(result);
                }
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                if (args.resource === 'agent_profiles') {
                    const response = await omnaraSdk.listAgentProfiles({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: {
                            ...baseQuery,
                            ...(args.includeStats !== undefined ? { include_stats: args.includeStats } : {}),
                            ...(statsSince !== undefined ? { stats_since: statsSince } : {}),
                        },
                        ...signal,
                    });
                    const result = {
                        resource: 'agent_profiles',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        items: response.data.data.map(mapAgentProfile),
                        nextCursor: nextCursorOf(response.data.next_cursor),
                    };
                    return redactDeep(result);
                }
                const response = await omnaraSdk.listVisibleProjectMachines({
                    client,
                    path: { orgID: orgId, projectID: projectId },
                    query: {
                        ...baseQuery,
                        ...(args.sourceKind !== undefined ? { source_kind: args.sourceKind } : {}),
                        ...(args.machinePoolId !== undefined ? { machine_pool_id: args.machinePoolId } : {}),
                    },
                    ...signal,
                });
                const result = {
                    resource: 'machines',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    items: response.data.data.map(mapMachine),
                    nextCursor: nextCursorOf(response.data.next_cursor),
                };
                return redactDeep(result);
            }
            catch (error) {
                throw normalizeToolError(error);
            }
        },
    });
    const disposers = [ctx.tools.register(listProjectsTool), ctx.tools.register(listResourcesTool)];
    return () => {
        for (const dispose of disposers.reverse())
            dispose();
    };
}
//# sourceMappingURL=projects.js.map