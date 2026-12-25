import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { presentersFor } from '../presentation.js';
import { MUTATION_TIMEOUT_MS, assertNotAborted, explicitId, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveOrgId, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { isRecord } from './binary-preview.js';
import { MEMORY_ACCESS_LEVELS, MEMORY_STORE_ACTIONS, capStoreItemResult, capStoreListResult, invalid, mapStore, parseAccess, parseDescription, parseNameFilter, parseStoreAction, parseStoreName, rejectUnsupported, } from './memory-mappers.js';
function renderStoreList(value, maxChars) {
    const scope = value.action === 'list_org'
        ? `organization ${value.orgId}`
        : `project ${value.projectId ?? ''} in organization ${value.orgId}`;
    const lines = [`Omnara memory stores in ${scope} (${value.stores.length}):`];
    if (value.stores.length === 0)
        lines.push('No memory stores found.');
    for (const store of value.stores) {
        const description = store.description.length > 0 ? ` — ${store.description}` : '';
        lines.push(`- ${store.id} ${store.name} (${store.agentAccess})${description}`);
    }
    if (value.truncated)
        lines.push('Output truncated by response bounds or additional pages.');
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_memory_stores', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderStoreItem(value, maxChars) {
    const verb = value.action === 'create' ? 'Created' : value.action === 'update' ? 'Updated' : 'Omnara';
    const store = value.store;
    const lines = [
        `${verb} memory store ${store.id} (${store.name}) — agent access: ${store.agentAccess}`,
        `- organization: ${value.orgId}, project: ${value.projectId}`,
        `- description: ${store.description || 'none'}`,
        `- created: ${store.createdAt}, updated: ${store.updatedAt}`,
    ];
    if (value.truncated)
        lines.push('Output truncated by response bounds.');
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderStoreDelete(value, maxChars) {
    return renderTextBlock(`Destructive action: permanently deleted Omnara memory store ${value.memoryStoreId} from project ${value.projectId} in organization ${value.orgId}.`, maxChars);
}
function storeSummarySchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            id: { type: 'string', required: true },
            projectId: { type: 'string', required: true },
            name: { type: 'string', required: true },
            description: { type: 'string', required: true },
            agentAccess: { type: 'string', enum: [...MEMORY_ACCESS_LEVELS], required: true },
            createdAt: { type: 'string', required: true },
            updatedAt: { type: 'string', required: true },
        },
    };
}
export function registerMemoryStoreTool(ctx, config, service) {
    const storesTool = defineTool({
        name: 'omnara_memory_stores',
        description: 'Lists, reads, creates, updates, or deletes Omnara memory stores for an organization or project. Store lists are paginated with cursor and limit. Deleting a store is destructive and permanently removes it and asks for approval in the default ask-destructive mode; other mutations ask in ask-mutating mode.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: [...MEMORY_STORE_ACTIONS],
                description: 'list lists project stores; list_org lists stores across readable projects (organization-only); get reads one store (requires memoryStoreId); create creates a store (requires name); update changes description or agentAccess (requires memoryStoreId); delete deletes the store (requires memoryStoreId).',
            },
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            memoryStoreId: {
                type: 'string',
                description: 'Memory store ID (mst_...).',
            },
            name: {
                type: 'string',
                description: 'Store name (lowercase ASCII segments separated by single hyphens) or a case-insensitive glob filter with * and ?.',
            },
            description: {
                type: 'string',
                description: 'Store description.',
            },
            agentAccess: {
                type: 'string',
                enum: [...MEMORY_ACCESS_LEVELS],
                description: 'Agent access level (read or read_write).',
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
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: (args) => isRecord(args) &&
            (args.action === 'list' || args.action === 'list_org' || args.action === 'get'),
        ...presentersFor('omnara_memory_stores', config.maxRenderTextChars),
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'list', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            stores: { type: 'array', required: true, items: storeSummarySchema() },
                            nextCursor: { ...nullableStringSchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'list_org', required: true },
                            orgId: { type: 'string', required: true },
                            stores: { type: 'array', required: true, items: storeSummarySchema() },
                            nextCursor: { ...nullableStringSchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'get', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            store: { ...storeSummarySchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'create', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            store: { ...storeSummarySchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'update', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            store: { ...storeSummarySchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'delete', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            memoryStoreId: { type: 'string', required: true },
                            deleted: { type: 'boolean', const: true, required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                const result = value;
                if (result.action === 'list' || result.action === 'list_org') {
                    return renderStoreList(result, config.maxRenderTextChars);
                }
                if (result.action === 'delete') {
                    return renderStoreDelete(result, config.maxRenderTextChars);
                }
                return renderStoreItem(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const action = parseStoreAction(args);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'list') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'name', 'cursor', 'limit'], action);
                    const nameFilter = parseNameFilter(args.name);
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listMemoryStores({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: {
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...paginationQuery(cursor, limit),
                        },
                        ...signalOption,
                    });
                    const mapped = (response.data.data ?? []).map((item) => mapStore(item, config.maxEventTextBytes));
                    const nextCursor = nextCursorOf(response.data.next_cursor);
                    const result = {
                        action: 'list',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        stores: mapped.map((item) => item.store),
                        nextCursor,
                        truncated: nextCursor !== null || mapped.some((item) => item.capped),
                    };
                    return redactDeep(capStoreListResult(result, config.maxResponseBytes));
                }
                if (action === 'list_org') {
                    rejectUnsupported(args, ['action', 'orgId', 'name', 'cursor', 'limit'], action);
                    const nameFilter = parseNameFilter(args.name);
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
                    const response = await omnaraSdk.listOrgMemoryStores({
                        client,
                        path: { orgID: orgId },
                        query: {
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...paginationQuery(cursor, limit),
                        },
                        ...signalOption,
                    });
                    const mapped = (response.data.data ?? []).map((item) => mapStore(item, config.maxEventTextBytes));
                    const nextCursor = nextCursorOf(response.data.next_cursor);
                    const result = {
                        action: 'list_org',
                        orgId: redactSecrets(orgId),
                        stores: mapped.map((item) => item.store),
                        nextCursor,
                        truncated: nextCursor !== null || mapped.some((item) => item.capped),
                    };
                    return redactDeep(capStoreListResult(result, config.maxResponseBytes));
                }
                if (action === 'get') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId'], action);
                    const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                    if (memoryStoreId === undefined) {
                        throw invalid('memoryStoreId is required for get.');
                    }
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.getMemoryStore({
                        client,
                        path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                        ...signalOption,
                    });
                    const mapped = mapStore(response.data, config.maxEventTextBytes);
                    const result = {
                        action: 'get',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        store: mapped.store,
                        truncated: mapped.capped,
                    };
                    return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
                }
                if (action === 'create') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'name', 'description', 'agentAccess'], action);
                    const name = parseStoreName(args.name);
                    const description = parseDescription(args.description);
                    const agentAccess = parseAccess(args.agentAccess);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.createMemoryStore({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        body: {
                            name,
                            ...(description !== undefined ? { description } : {}),
                            ...(agentAccess !== undefined ? { agent_access: agentAccess } : {}),
                        },
                        ...signalOption,
                    });
                    const mapped = mapStore(response.data, config.maxEventTextBytes);
                    const result = {
                        action: 'create',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        store: mapped.store,
                        truncated: mapped.capped,
                    };
                    return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
                }
                if (action === 'update') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId', 'description', 'agentAccess'], action);
                    const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                    if (memoryStoreId === undefined) {
                        throw invalid('memoryStoreId is required for update.');
                    }
                    const description = parseDescription(args.description);
                    const agentAccess = parseAccess(args.agentAccess);
                    if (description === undefined && agentAccess === undefined) {
                        throw invalid('update requires at least one of description or agentAccess.');
                    }
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.updateMemoryStore({
                        client,
                        path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                        body: {
                            ...(description !== undefined ? { description } : {}),
                            ...(agentAccess !== undefined ? { agent_access: agentAccess } : {}),
                        },
                        ...signalOption,
                    });
                    const mapped = mapStore(response.data, config.maxEventTextBytes);
                    const result = {
                        action: 'update',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        store: mapped.store,
                        truncated: mapped.capped,
                    };
                    return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
                }
                rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId'], action);
                const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                if (memoryStoreId === undefined) {
                    throw invalid('memoryStoreId is required for delete.');
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                await omnaraSdk.deleteMemoryStore({
                    client,
                    path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                    ...signalOption,
                });
                const result = {
                    action: 'delete',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    memoryStoreId: redactSecrets(memoryStoreId),
                    deleted: true,
                };
                return redactDeep(result);
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error, 'The memory store may already exist or have changed; refresh it with omnara_memory_stores before retrying.');
            }
        },
    });
    return ctx.tools.register(storesTool);
}
//# sourceMappingURL=memory-stores.js.map