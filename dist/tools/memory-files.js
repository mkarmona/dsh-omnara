import { defineTool } from '@deepseek-ai/dsh-tools';
import { FILE_DIGEST_HEADER, MAX_MEMORY_FILE_BYTES, sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { presentersFor } from '../presentation.js';
import { MUTATION_TIMEOUT_MS, assertNotAborted, explicitId, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { METADATA_TEXT_MAX_BYTES, asString, boundString, isRecord, readBlobPreview, } from './binary-preview.js';
import { FILE_SIZE_LIMIT_LABEL, MEMORY_FILE_ACTIONS, capFileListResult, invalid, mapFile, parseContent, parseExpectedDigest, parseFileAction, parseListPathFilter, parseRequiredPath, rejectUnsupported, } from './memory-mappers.js';
const textEncoder = new TextEncoder();
function renderFileList(value, maxChars) {
    const lines = [
        `Omnara memory files in store ${value.memoryStoreId} (project ${value.projectId}) (${value.files.length}):`,
    ];
    if (value.files.length === 0)
        lines.push('No memory files found.');
    for (const file of value.files) {
        const size = file.sizeBytes !== undefined ? ` (${file.sizeBytes} bytes)` : '';
        lines.push(`- [${file.type}] ${file.path}${size} — modified ${file.modifiedAt}`);
    }
    if (value.truncated)
        lines.push('Output truncated by response bounds or additional pages.');
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_memory_files', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderFileRead(value, maxChars) {
    const lines = [
        `Omnara memory file ${value.path} in store ${value.memoryStoreId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
        `- organization: ${value.orgId}, project: ${value.projectId}`,
        `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
    ];
    if (value.binary) {
        lines.push('Binary content: preview omitted; metadata and digest only.');
    }
    else if (value.previewFallback === 'extension_utf8') {
        lines.push(value.truncated
            ? 'Text preview (extension fallback, truncated):'
            : 'Text preview (extension fallback):');
        lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
    }
    else {
        lines.push(value.truncated ? 'Text preview (truncated):' : 'Text preview:');
        lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
    }
    if (value.truncated) {
        lines.push('Preview truncated by maxEventTextBytes or maxResponseBytes.');
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderFileWrite(value, maxChars) {
    return renderTextBlock(`Wrote Omnara memory file ${value.path} in store ${value.memoryStoreId} (${value.bytesWritten} UTF-8 bytes) — digest: ${value.digest}`, maxChars);
}
function renderFileDelete(value, maxChars) {
    return renderTextBlock(`Destructive action: permanently deleted Omnara memory file ${value.path} from store ${value.memoryStoreId} in project ${value.projectId} (organization ${value.orgId}).`, maxChars);
}
function fileSummarySchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            path: { type: 'string', required: true },
            type: { type: 'string', enum: ['file', 'directory'], required: true },
            sizeBytes: { type: 'integer' },
            modifiedAt: { type: 'string', required: true },
        },
    };
}
export function registerMemoryFileTool(ctx, config, service) {
    const filesTool = defineTool({
        name: 'omnara_memory_files',
        description: 'Lists, reads, writes, or deletes UTF-8 text files in an Omnara memory store entirely in memory with no local filesystem I/O. Reads return bounded UTF-8 text previews, or metadata and digest only for binary files; file lists are paginated with cursor and limit. Writes above 10,485,760 bytes (10 MiB) are refused before any API call; deleting a file is destructive and permanently removes it and asks for approval in the default ask-destructive mode; other mutations ask in ask-mutating mode.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: [...MEMORY_FILE_ACTIONS],
                description: 'All actions require memoryStoreId. list lists files and directories; read reads one file (requires path); write stores text (requires path and content; optional expectedDigest for optimistic concurrency); delete deletes one file (requires path and expectedDigest).',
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
            path: {
                type: 'string',
                description: 'Store-relative file path (no leading slash); for list, an optional directory path filter.',
            },
            content: {
                type: 'string',
                description: 'UTF-8 text to write (write only).',
            },
            expectedDigest: {
                type: 'string',
                description: 'SHA-256 digest from a previous read or write (sha256:<64 lowercase hex characters>).',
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
        isConcurrencySafe: (args) => isRecord(args) && (args.action === 'list' || args.action === 'read'),
        ...presentersFor('omnara_memory_files', config.maxRenderTextChars),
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
                            memoryStoreId: { type: 'string', required: true },
                            files: { type: 'array', required: true, items: fileSummarySchema() },
                            nextCursor: { ...nullableStringSchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'read', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            memoryStoreId: { type: 'string', required: true },
                            path: { type: 'string', required: true },
                            binary: { type: 'boolean', required: true },
                            contentType: { type: 'string' },
                            digest: { type: 'string' },
                            sizeBytes: { type: 'integer' },
                            text: { type: 'string' },
                            previewFallback: { type: 'string', enum: ['extension_utf8'] },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'write', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            memoryStoreId: { type: 'string', required: true },
                            path: { type: 'string', required: true },
                            digest: { type: 'string', required: true },
                            bytesWritten: { type: 'integer', required: true },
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
                            path: { type: 'string', required: true },
                            deleted: { type: 'boolean', const: true, required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                const result = value;
                if (result.action === 'list')
                    return renderFileList(result, config.maxRenderTextChars);
                if (result.action === 'read')
                    return renderFileRead(result, config.maxRenderTextChars);
                if (result.action === 'write')
                    return renderFileWrite(result, config.maxRenderTextChars);
                return renderFileDelete(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const action = parseFileAction(args);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'list') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId', 'path', 'cursor', 'limit'], action);
                    const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                    if (memoryStoreId === undefined) {
                        throw invalid('memoryStoreId is required for list.');
                    }
                    const pathFilter = parseListPathFilter(args.path);
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listMemoryFiles({
                        client,
                        path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                        query: {
                            ...(pathFilter !== undefined ? { path: pathFilter } : {}),
                            ...paginationQuery(cursor, limit),
                        },
                        ...signalOption,
                    });
                    const mapped = (response.data.data ?? []).map((item) => mapFile(item));
                    const nextCursor = nextCursorOf(response.data.next_cursor);
                    const result = {
                        action: 'list',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        memoryStoreId: redactSecrets(memoryStoreId),
                        files: mapped.map((item) => item.file),
                        nextCursor,
                        truncated: nextCursor !== null || mapped.some((item) => item.capped),
                    };
                    return redactDeep(capFileListResult(result, config.maxResponseBytes));
                }
                if (action === 'read') {
                    rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId', 'path'], action);
                    const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                    if (memoryStoreId === undefined) {
                        throw invalid('memoryStoreId is required for read.');
                    }
                    const path = parseRequiredPath(args.path);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const contentResponse = (await omnaraSdk.downloadMemoryFile({
                        client,
                        path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                        query: { path },
                        parseAs: 'blob',
                        ...signalOption,
                    }));
                    const headerType = contentResponse.response?.headers.get('content-type') ?? undefined;
                    const headerDigest = contentResponse.response?.headers.get(FILE_DIGEST_HEADER) ?? undefined;
                    return await readBlobPreview({
                        data: contentResponse.data,
                        ...(headerType !== undefined ? { headerType } : {}),
                        ...(headerDigest !== undefined ? { headerDigest } : {}),
                        maxEventTextBytes: config.maxEventTextBytes,
                        maxResponseBytes: config.maxResponseBytes,
                        base: {
                            action: 'read',
                            orgId: redactSecrets(orgId),
                            projectId: redactSecrets(projectId),
                            memoryStoreId: redactSecrets(memoryStoreId),
                            path: boundString(path, METADATA_TEXT_MAX_BYTES),
                        },
                        filenameHint: path,
                        useBlobTypeFallback: true,
                        failOnDecodeError: 'Memory file content could not be decoded as UTF-8 text.',
                    });
                }
                if (action === 'write') {
                    rejectUnsupported(args, [
                        'action',
                        'orgId',
                        'projectId',
                        'memoryStoreId',
                        'path',
                        'content',
                        'expectedDigest',
                    ], action);
                    const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                    if (memoryStoreId === undefined) {
                        throw invalid('memoryStoreId is required for write.');
                    }
                    const path = parseRequiredPath(args.path);
                    const content = parseContent(args.content);
                    const expectedDigest = parseExpectedDigest(args.expectedDigest, false);
                    // UTF-8 bytes are always at least the UTF-16 code-unit length, so an
                    // obviously oversized payload fails closed before allocating/encoding it.
                    if (content.length > MAX_MEMORY_FILE_BYTES) {
                        throw invalid(`content is at least ${content.length} UTF-8 bytes, which exceeds the memory file limit of ${MAX_MEMORY_FILE_BYTES} bytes (${FILE_SIZE_LIMIT_LABEL}); shorten it before writing.`);
                    }
                    const encoded = textEncoder.encode(content);
                    if (encoded.length > MAX_MEMORY_FILE_BYTES) {
                        throw invalid(`content is ${encoded.length} UTF-8 bytes, which exceeds the memory file limit of ${MAX_MEMORY_FILE_BYTES} bytes (${FILE_SIZE_LIMIT_LABEL}); shorten it before writing.`);
                    }
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.writeMemoryFile({
                        client,
                        path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                        query: {
                            path,
                            ...(expectedDigest !== undefined ? { expected_digest: expectedDigest } : {}),
                        },
                        body: new Blob([encoded], { type: 'application/octet-stream' }),
                        ...signalOption,
                    });
                    const result = {
                        action: 'write',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        memoryStoreId: redactSecrets(memoryStoreId),
                        path: boundString(asString(response.data?.path) ?? path, METADATA_TEXT_MAX_BYTES),
                        digest: boundString(asString(response.data?.digest) ?? '', METADATA_TEXT_MAX_BYTES),
                        bytesWritten: encoded.length,
                    };
                    return redactDeep(result);
                }
                rejectUnsupported(args, ['action', 'orgId', 'projectId', 'memoryStoreId', 'path', 'expectedDigest'], action);
                const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
                if (memoryStoreId === undefined) {
                    throw invalid('memoryStoreId is required for delete.');
                }
                const path = parseRequiredPath(args.path);
                const expectedDigest = parseExpectedDigest(args.expectedDigest, true);
                if (expectedDigest === undefined) {
                    throw invalid('expectedDigest is required for delete; read the file first to obtain its current digest.');
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                await omnaraSdk.deleteMemoryFile({
                    client,
                    path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
                    query: { path, expected_digest: expectedDigest },
                    ...signalOption,
                });
                const result = {
                    action: 'delete',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    memoryStoreId: redactSecrets(memoryStoreId),
                    path: boundString(path, METADATA_TEXT_MAX_BYTES),
                    deleted: true,
                };
                return redactDeep(result);
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error, 'The memory file changed or the store is read-only; read the file again with omnara_memory_files to get the current digest and retry with expectedDigest.');
            }
        },
    });
    return ctx.tools.register(filesTool);
}
//# sourceMappingURL=memory-files.js.map