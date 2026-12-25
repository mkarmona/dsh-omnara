import { OmnaraInvalidArgumentError } from '../tool-helpers.js';
export declare const MEMORY_STORE_ACTIONS: readonly ["list", "list_org", "get", "create", "update", "delete"];
export declare const MEMORY_FILE_ACTIONS: readonly ["list", "read", "write", "delete"];
export declare const MEMORY_ACCESS_LEVELS: readonly ["read", "read_write"];
export declare const MAX_FILTER_TEXT_BYTES = 1024;
export declare const MAX_STORE_NAME_CHARS = 64;
export declare const MAX_NAME_FILTER_CHARS = 200;
export declare const MAX_PATH_CHARS = 1024;
export declare const FILE_SIZE_LIMIT_LABEL = "10,485,760 bytes (10 MiB)";
/**
 * Mirrors the SDK request-side Zod `.max()` length checks (UTF-16 code units)
 * while retaining the stricter Unicode code-point limit. A string can satisfy
 * the code-point limit and still exceed the SDK's UTF-16 limit when it contains
 * astral characters (emoji count as two UTF-16 code units each), so both bounds
 * are enforced before any credential resolution or network call.
 */
export declare function exceedsCharLimit(value: string, limit: number): boolean;
export type MemoryStoreAction = (typeof MEMORY_STORE_ACTIONS)[number];
export type MemoryFileAction = (typeof MEMORY_FILE_ACTIONS)[number];
export type MemoryStoreAccess = (typeof MEMORY_ACCESS_LEVELS)[number];
export interface MemoryStoreSummary {
    id: string;
    projectId: string;
    name: string;
    description: string;
    agentAccess: MemoryStoreAccess;
    createdAt: string;
    updatedAt: string;
}
export interface MemoryStoreListBase {
    orgId: string;
    stores: MemoryStoreSummary[];
    nextCursor: string | null;
    truncated: boolean;
}
export type MemoryStoreListResult = (MemoryStoreListBase & {
    action: 'list';
    projectId: string;
}) | (MemoryStoreListBase & {
    action: 'list_org';
});
export interface MemoryStoreItemBase {
    orgId: string;
    projectId: string;
    store: MemoryStoreSummary;
    truncated: boolean;
}
export type MemoryStoreItemResult = (MemoryStoreItemBase & {
    action: 'get';
}) | (MemoryStoreItemBase & {
    action: 'create';
}) | (MemoryStoreItemBase & {
    action: 'update';
});
export interface MemoryStoreDeleteResult {
    action: 'delete';
    orgId: string;
    projectId: string;
    memoryStoreId: string;
    deleted: true;
}
export type MemoryStoreResult = MemoryStoreListResult | MemoryStoreItemResult | MemoryStoreDeleteResult;
export interface MemoryFileSummary {
    path: string;
    type: 'file' | 'directory';
    sizeBytes?: number;
    modifiedAt: string;
}
export interface MemoryFileListResult {
    action: 'list';
    orgId: string;
    projectId: string;
    memoryStoreId: string;
    files: MemoryFileSummary[];
    nextCursor: string | null;
    truncated: boolean;
}
export interface MemoryFileReadResult {
    action: 'read';
    orgId: string;
    projectId: string;
    memoryStoreId: string;
    path: string;
    binary: boolean;
    contentType?: string;
    digest?: string;
    sizeBytes?: number;
    text?: string;
    previewFallback?: 'extension_utf8';
    truncated: boolean;
}
export interface MemoryFileWriteResult {
    action: 'write';
    orgId: string;
    projectId: string;
    memoryStoreId: string;
    path: string;
    digest: string;
    bytesWritten: number;
}
export interface MemoryFileDeleteResult {
    action: 'delete';
    orgId: string;
    projectId: string;
    memoryStoreId: string;
    path: string;
    deleted: true;
}
export type MemoryFileResult = MemoryFileListResult | MemoryFileReadResult | MemoryFileWriteResult | MemoryFileDeleteResult;
export declare function invalid(message: string): OmnaraInvalidArgumentError;
export declare function parseStoreAction(args: {
    action?: unknown;
}): MemoryStoreAction;
export declare function parseFileAction(args: {
    action?: unknown;
}): MemoryFileAction;
export declare function rejectUnsupported(args: Record<string, unknown>, allowed: readonly string[], action: string): void;
export declare const MEMORY_STORE_NAME_PATTERN: RegExp;
export declare const SHA256_DIGEST_PATTERN: RegExp;
export declare function parseStoreName(value: unknown): string;
export declare function parseNameFilter(value: unknown): string | undefined;
export declare function parseDescription(value: unknown): string | undefined;
export declare function parseAccess(value: unknown): MemoryStoreAccess | undefined;
export declare function parseRequiredPath(value: unknown, label?: string): string;
export declare function parseListPathFilter(value: unknown): string | undefined;
export declare function parseExpectedDigest(value: unknown, required: boolean): string | undefined;
export declare function parseContent(value: unknown): string;
export declare function mapStore(raw: unknown, maxEventTextBytes: number): {
    store: MemoryStoreSummary;
    capped: boolean;
};
export declare function capStoreItemResult<T extends MemoryStoreItemResult>(result: T, maxBytes: number): T;
export declare function capStoreListResult<T extends MemoryStoreListResult>(result: T, maxBytes: number): T;
export declare function mapFile(raw: unknown): {
    file: MemoryFileSummary;
    capped: boolean;
};
export declare function capFileListResult(result: MemoryFileListResult, maxBytes: number): MemoryFileListResult;
//# sourceMappingURL=memory-mappers.d.ts.map