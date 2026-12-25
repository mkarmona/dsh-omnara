import { jsonByteLength, truncateToBytes, utf8ByteLength, } from '../event-projection.js';
import { OmnaraInvalidArgumentError } from '../tool-helpers.js';
import { METADATA_TEXT_MAX_BYTES, asNonNegativeInteger, asString, boundText, isRecord, } from './binary-preview.js';
export const MEMORY_STORE_ACTIONS = ['list', 'list_org', 'get', 'create', 'update', 'delete'];
export const MEMORY_FILE_ACTIONS = ['list', 'read', 'write', 'delete'];
export const MEMORY_ACCESS_LEVELS = ['read', 'read_write'];
export const MAX_FILTER_TEXT_BYTES = 1_024;
export const MAX_STORE_NAME_CHARS = 64;
export const MAX_NAME_FILTER_CHARS = 200;
export const MAX_PATH_CHARS = 1_024;
export const FILE_SIZE_LIMIT_LABEL = '10,485,760 bytes (10 MiB)';
/**
 * Mirrors the SDK request-side Zod `.max()` length checks (UTF-16 code units)
 * while retaining the stricter Unicode code-point limit. A string can satisfy
 * the code-point limit and still exceed the SDK's UTF-16 limit when it contains
 * astral characters (emoji count as two UTF-16 code units each), so both bounds
 * are enforced before any credential resolution or network call.
 */
export function exceedsCharLimit(value, limit) {
    return value.length > limit || Array.from(value).length > limit;
}
export function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
export function parseStoreAction(args) {
    if (args.action === 'list' ||
        args.action === 'list_org' ||
        args.action === 'get' ||
        args.action === 'create' ||
        args.action === 'update' ||
        args.action === 'delete') {
        return args.action;
    }
    throw invalid('action must be "list", "list_org", "get", "create", "update", or "delete".');
}
export function parseFileAction(args) {
    if (args.action === 'list' ||
        args.action === 'read' ||
        args.action === 'write' ||
        args.action === 'delete') {
        return args.action;
    }
    throw invalid('action must be "list", "read", "write", or "delete".');
}
export function rejectUnsupported(args, allowed, action) {
    for (const key of Object.keys(args)) {
        if (allowed.includes(key) || args[key] === undefined)
            continue;
        throw invalid(`"${key}" is not supported for memory action "${action}".`);
    }
}
export const MEMORY_STORE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export function parseStoreName(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('name is required for create and must be a non-empty memory store name.');
    }
    if (exceedsCharLimit(value, MAX_STORE_NAME_CHARS)) {
        throw invalid(`name must be at most ${MAX_STORE_NAME_CHARS} characters.`);
    }
    if (!MEMORY_STORE_NAME_PATTERN.test(value)) {
        throw invalid('name must use lowercase ASCII segments separated by single hyphens (for example "project-notes").');
    }
    return value;
}
export function parseNameFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('name filter must be a non-empty string when provided.');
    }
    if (exceedsCharLimit(value, MAX_NAME_FILTER_CHARS)) {
        throw invalid(`name filter must be at most ${MAX_NAME_FILTER_CHARS} characters.`);
    }
    if (utf8ByteLength(value) > MAX_FILTER_TEXT_BYTES) {
        throw invalid(`name filter must be at most ${MAX_FILTER_TEXT_BYTES} UTF-8 bytes.`);
    }
    return value;
}
export function parseDescription(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string')
        throw invalid('description must be a string when provided.');
    // The SDK bounds descriptions by Unicode code points (an explicit
    // `Array.from(...).length <= 1024` refine, not Zod `.max()`), so only the
    // code-point bound applies here.
    if (Array.from(value).length > 1_024) {
        throw invalid('description must be at most 1024 characters.');
    }
    return value;
}
export function parseAccess(value) {
    if (value === undefined)
        return undefined;
    if (value === 'read' || value === 'read_write')
        return value;
    throw invalid('agentAccess must be "read" or "read_write" when provided.');
}
export function parseRequiredPath(value, label = 'path') {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`${label} is required and must be a non-empty path relative to the memory store root.`);
    }
    if (exceedsCharLimit(value, MAX_PATH_CHARS)) {
        throw invalid(`${label} must be at most ${MAX_PATH_CHARS} characters.`);
    }
    if (value.startsWith('/')) {
        throw invalid(`${label} must be relative to the memory store root (no leading slash).`);
    }
    if (value.includes('\0')) {
        throw invalid(`${label} must not contain NUL bytes.`);
    }
    const segments = value.split('/');
    if (segments.some((segment) => segment.length === 0)) {
        throw invalid(`${label} must not contain empty path segments.`);
    }
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        throw invalid(`${label} must not contain "." or ".." path segments.`);
    }
    return value;
}
export function parseListPathFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('path filter must be a non-empty string when provided.');
    }
    if (exceedsCharLimit(value, MAX_PATH_CHARS)) {
        throw invalid(`path filter must be at most ${MAX_PATH_CHARS} characters.`);
    }
    if (value.includes('\0'))
        throw invalid('path filter must not contain NUL bytes.');
    return value;
}
export function parseExpectedDigest(value, required) {
    if (value === undefined) {
        if (required) {
            throw invalid('expectedDigest is required for delete; read the file first to obtain its current digest.');
        }
        return undefined;
    }
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('expectedDigest must be a non-empty digest string from a previous read or write.');
    }
    if (!SHA256_DIGEST_PATTERN.test(value)) {
        throw invalid('expectedDigest must be a sha256 digest: sha256: followed by 64 lowercase hex characters.');
    }
    return value;
}
export function parseContent(value) {
    if (typeof value !== 'string') {
        throw invalid('content is required for write and must be a UTF-8 text string.');
    }
    return value;
}
export function mapStore(raw, maxEventTextBytes) {
    const source = isRecord(raw) ? raw : {};
    const id = boundText(asString(source.id) ?? '', METADATA_TEXT_MAX_BYTES);
    const projectId = boundText(asString(source.project_id) ?? '', METADATA_TEXT_MAX_BYTES);
    const name = boundText(asString(source.name) ?? '', METADATA_TEXT_MAX_BYTES);
    const description = boundText(asString(source.description) ?? '', maxEventTextBytes);
    const createdAt = boundText(asString(source.created_at) ?? '', METADATA_TEXT_MAX_BYTES);
    const updatedAt = boundText(asString(source.updated_at) ?? '', METADATA_TEXT_MAX_BYTES);
    const agentAccess = source.agent_access === 'read_write' ? 'read_write' : 'read';
    return {
        store: {
            id: id.text,
            projectId: projectId.text,
            name: name.text,
            description: description.text,
            agentAccess,
            createdAt: createdAt.text,
            updatedAt: updatedAt.text,
        },
        capped: id.truncated ||
            projectId.truncated ||
            name.truncated ||
            description.truncated ||
            createdAt.truncated ||
            updatedAt.truncated,
    };
}
export function capStoreItemResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let store = result.store;
    let truncated = true;
    const build = () => ({ ...result, store, truncated: true });
    while (store.description.length > 0 && jsonByteLength(build()) > maxBytes) {
        const overflow = jsonByteLength(build()) - maxBytes;
        const currentBytes = utf8ByteLength(store.description);
        const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
        const next = truncateToBytes(store.description, targetBytes).text;
        const description = next.length < store.description.length ? next : store.description.slice(0, -1);
        store = { ...store, description };
        truncated = true;
    }
    return { ...result, store, truncated };
}
export function capStoreListResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let stores = [...result.stores];
    const build = (items) => ({
        ...result,
        stores: items,
        nextCursor: items.length === result.stores.length ? result.nextCursor : null,
        truncated: true,
    });
    while (stores.length > 0 && jsonByteLength(build(stores)) > maxBytes) {
        if (stores.length === 1) {
            let last = stores[0];
            while (last.description.length > 0) {
                const overflow = jsonByteLength(build([last])) - maxBytes;
                const currentBytes = utf8ByteLength(last.description);
                const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
                const next = truncateToBytes(last.description, targetBytes).text;
                const description = next.length < last.description.length ? next : last.description.slice(0, -1);
                last = { ...last, description };
                if (jsonByteLength(build([last])) <= maxBytes)
                    break;
            }
            stores = jsonByteLength(build([last])) <= maxBytes ? [last] : [];
            break;
        }
        stores = stores.slice(0, -1);
    }
    return build(stores);
}
export function mapFile(raw) {
    const source = isRecord(raw) ? raw : {};
    const path = boundText(asString(source.path) ?? '', METADATA_TEXT_MAX_BYTES);
    const modifiedAt = boundText(asString(source.modified_at) ?? '', METADATA_TEXT_MAX_BYTES);
    const type = source.type === 'directory' ? 'directory' : 'file';
    const sizeBytes = type === 'file' ? asNonNegativeInteger(source.size_bytes) : undefined;
    const representedSize = type === 'file' && sizeBytes === undefined;
    return {
        file: {
            path: path.text,
            type,
            ...(sizeBytes !== undefined ? { sizeBytes } : {}),
            modifiedAt: modifiedAt.text,
        },
        capped: path.truncated || modifiedAt.truncated || representedSize,
    };
}
export function capFileListResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let files = [...result.files];
    const build = (items) => ({
        ...result,
        files: items,
        nextCursor: items.length === result.files.length ? result.nextCursor : null,
        truncated: true,
    });
    while (files.length > 0 && jsonByteLength(build(files)) > maxBytes) {
        files = files.slice(0, -1);
    }
    return build(files);
}
//# sourceMappingURL=memory-mappers.js.map