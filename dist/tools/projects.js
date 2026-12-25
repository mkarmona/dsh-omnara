import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, explicitId, assertNotAborted, nullableStringSchema, normalizeToolError, moreResultsLine, nextCursorOf, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveOrgId, resolveScope, validateScopeArgs, RESOURCE_SORTS, } from '../tool-helpers.js';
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
        description: 'List Omnara agent profiles, machine pools, or project machines for one organization or project. Returns a page of resource summaries and the cursor for the following page.',
        parameters: {
            resource: {
                type: 'string',
                enum: RESOURCE_KINDS,
                required: true,
                description: 'Resource to list: agent_profiles, machine_pools, or machines.',
            },
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; required for agent_profiles and machines; find one with omnara_list_projects.',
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
                description: "Include each profile's unarchived agent count (agent_profiles only).",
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
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const client = await service.resolveClient(ctx);
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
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