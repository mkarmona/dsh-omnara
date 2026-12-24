import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { FILE_DIGEST_HEADER, MAX_MEMORY_FILE_BYTES, sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import { jsonByteLength, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { presentersFor } from '../presentation.js';
import {
  MUTATION_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  explicitId,
  moreResultsLine,
  nextCursorOf,
  normalizeToolError,
  nullableStringSchema,
  paginationQuery,
  parseCursor,
  parsePageLimit,
  redactDeep,
  renderTextBlock,
  resolveOrgId,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';

const MEMORY_STORE_ACTIONS = ['list', 'list_org', 'get', 'create', 'update', 'delete'] as const;
const MEMORY_FILE_ACTIONS = ['list', 'read', 'write', 'delete'] as const;
const MEMORY_ACCESS_LEVELS = ['read', 'read_write'] as const;
const METADATA_TEXT_MAX_BYTES = 1_024;
const MAX_FILTER_TEXT_BYTES = 1_024;
const MAX_STORE_NAME_CHARS = 64;
const MAX_NAME_FILTER_CHARS = 200;
const MAX_PATH_CHARS = 1_024;
const FILE_SIZE_LIMIT_LABEL = '10,485,760 bytes (10 MiB)';

/**
 * Mirrors the SDK request-side Zod `.max()` length checks (UTF-16 code units)
 * while retaining the stricter Unicode code-point limit. A string can satisfy
 * the code-point limit and still exceed the SDK's UTF-16 limit when it contains
 * astral characters (emoji count as two UTF-16 code units each), so both bounds
 * are enforced before any credential resolution or network call.
 */
function exceedsCharLimit(value: string, limit: number): boolean {
  return value.length > limit || Array.from(value).length > limit;
}

type MemoryStoreAction = (typeof MEMORY_STORE_ACTIONS)[number];
type MemoryFileAction = (typeof MEMORY_FILE_ACTIONS)[number];
type MemoryStoreAccess = (typeof MEMORY_ACCESS_LEVELS)[number];

interface MemoryStoreSummary {
  id: string;
  projectId: string;
  name: string;
  description: string;
  agentAccess: MemoryStoreAccess;
  createdAt: string;
  updatedAt: string;
}

interface MemoryStoreListBase {
  orgId: string;
  stores: MemoryStoreSummary[];
  nextCursor: string | null;
  truncated: boolean;
}

type MemoryStoreListResult =
  | (MemoryStoreListBase & { action: 'list'; projectId: string })
  | (MemoryStoreListBase & { action: 'list_org' });

interface MemoryStoreItemBase {
  orgId: string;
  projectId: string;
  store: MemoryStoreSummary;
  truncated: boolean;
}

type MemoryStoreItemResult =
  | (MemoryStoreItemBase & { action: 'get' })
  | (MemoryStoreItemBase & { action: 'create' })
  | (MemoryStoreItemBase & { action: 'update' });

interface MemoryStoreDeleteResult {
  action: 'delete';
  orgId: string;
  projectId: string;
  memoryStoreId: string;
  deleted: true;
}

type MemoryStoreResult =
  | MemoryStoreListResult
  | MemoryStoreItemResult
  | MemoryStoreDeleteResult;

interface MemoryFileSummary {
  path: string;
  type: 'file' | 'directory';
  sizeBytes?: number;
  modifiedAt: string;
}

interface MemoryFileListResult {
  action: 'list';
  orgId: string;
  projectId: string;
  memoryStoreId: string;
  files: MemoryFileSummary[];
  nextCursor: string | null;
  truncated: boolean;
}

interface MemoryFileReadResult {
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
  truncated: boolean;
}

interface MemoryFileWriteResult {
  action: 'write';
  orgId: string;
  projectId: string;
  memoryStoreId: string;
  path: string;
  digest: string;
  bytesWritten: number;
}

interface MemoryFileDeleteResult {
  action: 'delete';
  orgId: string;
  projectId: string;
  memoryStoreId: string;
  path: string;
  deleted: true;
}

type MemoryFileResult =
  | MemoryFileListResult
  | MemoryFileReadResult
  | MemoryFileWriteResult
  | MemoryFileDeleteResult;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function invalid(message: string): OmnaraInvalidArgumentError {
  return new OmnaraInvalidArgumentError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value === 'bigint') {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    return Number(value);
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
  if (!Number.isSafeInteger(value)) return undefined;
  return value;
}

function boundText(value: string, maxBytes: number): { text: string; truncated: boolean } {
  return truncateToBytes(redactSecrets(value), maxBytes);
}

function boundString(value: string, maxBytes: number): string {
  return boundText(value, maxBytes).text;
}

function baseContentType(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const [first] = value.split(';');
  const normalized = first?.trim().toLowerCase();
  return normalized !== undefined && normalized.length > 0 ? normalized : undefined;
}

function isTextContentType(value: string | undefined): boolean {
  const base = baseContentType(value);
  if (base === undefined) return false;
  return (
    base.startsWith('text/') ||
    base === 'application/json' ||
    base.endsWith('+json') ||
    base === 'application/xml' ||
    base.endsWith('+xml') ||
    base === 'application/yaml' ||
    base.endsWith('+yaml')
  );
}

function parseStoreAction(args: { action?: unknown }): MemoryStoreAction {
  if (
    args.action === 'list' ||
    args.action === 'list_org' ||
    args.action === 'get' ||
    args.action === 'create' ||
    args.action === 'update' ||
    args.action === 'delete'
  ) {
    return args.action;
  }
  throw invalid('action must be "list", "list_org", "get", "create", "update", or "delete".');
}

function parseFileAction(args: { action?: unknown }): MemoryFileAction {
  if (
    args.action === 'list' ||
    args.action === 'read' ||
    args.action === 'write' ||
    args.action === 'delete'
  ) {
    return args.action;
  }
  throw invalid('action must be "list", "read", "write", or "delete".');
}

function rejectUnsupported(
  args: Record<string, unknown>,
  allowed: readonly string[],
  action: string,
): void {
  for (const key of Object.keys(args)) {
    if (allowed.includes(key) || args[key] === undefined) continue;
    throw invalid(`"${key}" is not supported for memory action "${action}".`);
  }
}

const MEMORY_STORE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;

function parseStoreName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid('name is required for create and must be a non-empty memory store name.');
  }
  if (exceedsCharLimit(value, MAX_STORE_NAME_CHARS)) {
    throw invalid(`name must be at most ${MAX_STORE_NAME_CHARS} characters.`);
  }
  if (!MEMORY_STORE_NAME_PATTERN.test(value)) {
    throw invalid(
      'name must use lowercase ASCII segments separated by single hyphens (for example "project-notes").',
    );
  }
  return value;
}

function parseNameFilter(value: unknown): string | undefined {
  if (value === undefined) return undefined;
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

function parseDescription(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalid('description must be a string when provided.');
  // The SDK bounds descriptions by Unicode code points (an explicit
  // `Array.from(...).length <= 1024` refine, not Zod `.max()`), so only the
  // code-point bound applies here.
  if (Array.from(value).length > 1_024) {
    throw invalid('description must be at most 1024 characters.');
  }
  return value;
}

function parseAccess(value: unknown): MemoryStoreAccess | undefined {
  if (value === undefined) return undefined;
  if (value === 'read' || value === 'read_write') return value;
  throw invalid('agentAccess must be "read" or "read_write" when provided.');
}

function parseRequiredPath(value: unknown, label = 'path'): string {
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

function parseListPathFilter(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid('path filter must be a non-empty string when provided.');
  }
  if (exceedsCharLimit(value, MAX_PATH_CHARS)) {
    throw invalid(`path filter must be at most ${MAX_PATH_CHARS} characters.`);
  }
  if (value.includes('\0')) throw invalid('path filter must not contain NUL bytes.');
  return value;
}

function parseExpectedDigest(value: unknown, required: boolean): string | undefined {
  if (value === undefined) {
    if (required) {
      throw invalid(
        'expectedDigest is required for delete; read the file first to obtain its current digest.',
      );
    }
    return undefined;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid('expectedDigest must be a non-empty digest string from a previous read or write.');
  }
  if (!SHA256_DIGEST_PATTERN.test(value)) {
    throw invalid(
      'expectedDigest must be a sha256 digest: sha256: followed by 64 lowercase hex characters.',
    );
  }
  return value;
}

function parseContent(value: unknown): string {
  if (typeof value !== 'string') {
    throw invalid('content is required for write and must be a UTF-8 text string.');
  }
  return value;
}

function mapStore(raw: unknown, maxEventTextBytes: number): { store: MemoryStoreSummary; capped: boolean } {
  const source = isRecord(raw) ? raw : {};
  const id = boundText(asString(source.id) ?? '', METADATA_TEXT_MAX_BYTES);
  const projectId = boundText(asString(source.project_id) ?? '', METADATA_TEXT_MAX_BYTES);
  const name = boundText(asString(source.name) ?? '', METADATA_TEXT_MAX_BYTES);
  const description = boundText(asString(source.description) ?? '', maxEventTextBytes);
  const createdAt = boundText(asString(source.created_at) ?? '', METADATA_TEXT_MAX_BYTES);
  const updatedAt = boundText(asString(source.updated_at) ?? '', METADATA_TEXT_MAX_BYTES);
  const agentAccess: MemoryStoreAccess = source.agent_access === 'read_write' ? 'read_write' : 'read';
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
    capped:
      id.truncated ||
      projectId.truncated ||
      name.truncated ||
      description.truncated ||
      createdAt.truncated ||
      updatedAt.truncated,
  };
}

function capStoreItemResult<T extends MemoryStoreItemResult>(
  result: T,
  maxBytes: number,
): T {
  if (jsonByteLength(result) <= maxBytes) return result;
  let store = result.store;
  let truncated = true;
  const build = (): T => ({ ...result, store, truncated: true }) as T;
  while (store.description.length > 0 && jsonByteLength(build()) > maxBytes) {
    const overflow = jsonByteLength(build()) - maxBytes;
    const currentBytes = utf8ByteLength(store.description);
    const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
    const next = truncateToBytes(store.description, targetBytes).text;
    const description =
      next.length < store.description.length ? next : store.description.slice(0, -1);
    store = { ...store, description };
    truncated = true;
  }
  return { ...result, store, truncated } as T;
}

function capStoreListResult<T extends MemoryStoreListResult>(
  result: T,
  maxBytes: number,
): T {
  if (jsonByteLength(result) <= maxBytes) return result;
  let stores = [...result.stores];
  const build = (items: MemoryStoreSummary[]): T =>
    ({
      ...result,
      stores: items,
      nextCursor: items.length === result.stores.length ? result.nextCursor : null,
      truncated: true,
    }) as T;
  while (stores.length > 0 && jsonByteLength(build(stores)) > maxBytes) {
    if (stores.length === 1) {
      let last = stores[0]!;
      while (last.description.length > 0) {
        const overflow = jsonByteLength(build([last])) - maxBytes;
        const currentBytes = utf8ByteLength(last.description);
        const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
        const next = truncateToBytes(last.description, targetBytes).text;
        const description =
          next.length < last.description.length ? next : last.description.slice(0, -1);
        last = { ...last, description };
        if (jsonByteLength(build([last])) <= maxBytes) break;
      }
      stores = jsonByteLength(build([last])) <= maxBytes ? [last] : [];
      break;
    }
    stores = stores.slice(0, -1);
  }
  return build(stores);
}

function mapFile(raw: unknown, maxEventTextBytes: number): { file: MemoryFileSummary; capped: boolean } {
  const source = isRecord(raw) ? raw : {};
  const path = boundText(asString(source.path) ?? '', METADATA_TEXT_MAX_BYTES);
  const modifiedAt = boundText(asString(source.modified_at) ?? '', METADATA_TEXT_MAX_BYTES);
  const type: 'file' | 'directory' = source.type === 'directory' ? 'directory' : 'file';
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

function capFileListResult(
  result: MemoryFileListResult,
  maxBytes: number,
): MemoryFileListResult {
  if (jsonByteLength(result) <= maxBytes) return result;
  let files = [...result.files];
  const build = (items: MemoryFileSummary[]): MemoryFileListResult => ({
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

function capReadResult(result: MemoryFileReadResult, maxBytes: number): MemoryFileReadResult {
  if (jsonByteLength(result) <= maxBytes) return result;
  if (typeof result.text !== 'string') return result;
  let text = result.text;
  let candidate: MemoryFileReadResult = { ...result, text, truncated: true };
  while (jsonByteLength(candidate) > maxBytes && text.length > 0) {
    const overflow = jsonByteLength(candidate) - maxBytes;
    const currentBytes = utf8ByteLength(text);
    const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
    const next = truncateToBytes(text, targetBytes);
    text = next.text.length < text.length ? next.text : text.slice(0, text.length - 1);
    candidate = { ...result, text, truncated: true };
  }
  return candidate;
}

function sizeOfData(data: unknown): number | undefined {
  if (typeof data === 'string') return utf8ByteLength(data);
  if (data instanceof Blob) return data.size;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return undefined;
}

async function decodeTextData(data: unknown): Promise<string | undefined> {
  if (typeof data === 'string') return data;
  if (data instanceof Blob) {
    try {
      return await data.text();
    } catch {
      return undefined;
    }
  }
  if (data instanceof ArrayBuffer) return textDecoder.decode(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return textDecoder.decode(
      new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength),
    );
  }
  return undefined;
}

function renderStoreList(value: MemoryStoreListResult, maxChars: number): RenderBlock[] {
  const scope =
    value.action === 'list_org'
      ? `organization ${value.orgId}`
      : `project ${value.projectId ?? ''} in organization ${value.orgId}`;
  const lines = [`Omnara memory stores in ${scope} (${value.stores.length}):`];
  if (value.stores.length === 0) lines.push('No memory stores found.');
  for (const store of value.stores) {
    const description = store.description.length > 0 ? ` — ${store.description}` : '';
    lines.push(`- ${store.id} ${store.name} (${store.agentAccess})${description}`);
  }
  if (value.truncated) lines.push('Output truncated by response bounds or additional pages.');
  if (value.nextCursor !== null) {
    lines.push(moreResultsLine('omnara_memory_stores', value.nextCursor));
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderStoreItem(value: MemoryStoreItemResult, maxChars: number): RenderBlock[] {
  const verb = value.action === 'create' ? 'Created' : value.action === 'update' ? 'Updated' : 'Omnara';
  const store = value.store;
  const lines = [
    `${verb} memory store ${store.id} (${store.name}) — agent access: ${store.agentAccess}`,
    `- organization: ${value.orgId}, project: ${value.projectId}`,
    `- description: ${store.description || 'none'}`,
    `- created: ${store.createdAt}, updated: ${store.updatedAt}`,
  ];
  if (value.truncated) lines.push('Output truncated by response bounds.');
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderStoreDelete(value: MemoryStoreDeleteResult, maxChars: number): RenderBlock[] {
  return renderTextBlock(
    `Destructive action: permanently deleted Omnara memory store ${value.memoryStoreId} from project ${value.projectId} in organization ${value.orgId}.`,
    maxChars,
  );
}

function renderFileList(value: MemoryFileListResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Omnara memory files in store ${value.memoryStoreId} (project ${value.projectId}) (${value.files.length}):`,
  ];
  if (value.files.length === 0) lines.push('No memory files found.');
  for (const file of value.files) {
    const size = file.sizeBytes !== undefined ? ` (${file.sizeBytes} bytes)` : '';
    lines.push(`- [${file.type}] ${file.path}${size} — modified ${file.modifiedAt}`);
  }
  if (value.truncated) lines.push('Output truncated by response bounds or additional pages.');
  if (value.nextCursor !== null) {
    lines.push(moreResultsLine('omnara_memory_files', value.nextCursor));
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderFileRead(value: MemoryFileReadResult, maxChars: number): RenderBlock[] {
  const lines = [
    `Omnara memory file ${value.path} in store ${value.memoryStoreId} — digest: ${value.digest ?? 'unavailable'} (${value.contentType ?? 'unknown type'})`,
    `- organization: ${value.orgId}, project: ${value.projectId}`,
    `- size: ${value.sizeBytes !== undefined ? `${value.sizeBytes} bytes` : 'unknown'}`,
  ];
  if (value.binary) {
    lines.push('Binary content: preview omitted; metadata and digest only.');
  } else {
    lines.push(value.truncated ? 'Text preview (truncated):' : 'Text preview:');
    lines.push(value.text !== undefined && value.text.length > 0 ? value.text : '(empty)');
  }
  if (value.truncated) {
    lines.push('Preview truncated by maxEventTextBytes or maxResponseBytes.');
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderFileWrite(value: MemoryFileWriteResult, maxChars: number): RenderBlock[] {
  return renderTextBlock(
    `Wrote Omnara memory file ${value.path} in store ${value.memoryStoreId} (${value.bytesWritten} UTF-8 bytes) — digest: ${value.digest}`,
    maxChars,
  );
}

function renderFileDelete(value: MemoryFileDeleteResult, maxChars: number): RenderBlock[] {
  return renderTextBlock(
    `Destructive action: permanently deleted Omnara memory file ${value.path} from store ${value.memoryStoreId} in project ${value.projectId} (organization ${value.orgId}).`,
    maxChars,
  );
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
  } as const;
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
  } as const;
}

/** Register the Batch 4b memory store and memory file tools and return their disposer. */
export function registerMemoryTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const storesTool = defineTool({
    name: 'omnara_memory_stores',
    description:
      'Lists, reads, creates, updates, or deletes Omnara memory stores for an organization or project. Store lists are paginated with cursor and limit. Deleting a store is destructive and permanently removes it; mutations ask for approval in ask-mutating mode.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...MEMORY_STORE_ACTIONS],
        description:
          'list lists project stores; list_org lists stores across readable projects (organization-only); get reads one store (requires memoryStoreId); create creates a store (requires name); update changes description or agentAccess (requires memoryStoreId); delete deletes the store (requires memoryStoreId).',
      },
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      memoryStoreId: {
        type: 'string',
        description: 'Memory store ID (mst_...).',
      },
      name: {
        type: 'string',
        description:
          'Store name (lowercase ASCII segments separated by single hyphens) or a case-insensitive glob filter with * and ?.',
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
        description: "Opaque cursor from a previous response's nextCursor.",
      },
      limit: {
        type: 'integer',
        description: 'Page size from 1 to 100 (default 50).',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: (args) =>
      isRecord(args) &&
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
        const result = value as MemoryStoreResult;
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
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'name', 'cursor', 'limit'],
            action,
          );
          const nameFilter = parseNameFilter(args.name);
          const cursor = parseCursor(args.cursor);
          const limit = parsePageLimit(args.limit);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
          const response = await omnaraSdk.listMemoryStores({
            client,
            path: { orgID: orgId, projectID: projectId },
            query: {
              ...(nameFilter !== undefined ? { name: nameFilter } : {}),
              ...paginationQuery(cursor, limit),
            },
            ...signalOption,
          });
          const mapped = (response.data.data ?? []).map((item) =>
            mapStore(item, config.maxEventTextBytes),
          );
          const nextCursor = nextCursorOf(response.data.next_cursor);
          const result: MemoryStoreListResult = {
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
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'name', 'cursor', 'limit'],
            action,
          );
          const nameFilter = parseNameFilter(args.name);
          const cursor = parseCursor(args.cursor);
          const limit = parsePageLimit(args.limit);
          const client = await service.resolveClient(ctx);
          const orgId = await resolveOrgId({
            client,
            config,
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
          const mapped = (response.data.data ?? []).map((item) =>
            mapStore(item, config.maxEventTextBytes),
          );
          const nextCursor = nextCursorOf(response.data.next_cursor);
          const result: MemoryStoreListResult = {
            action: 'list_org',
            orgId: redactSecrets(orgId),
            stores: mapped.map((item) => item.store),
            nextCursor,
            truncated: nextCursor !== null || mapped.some((item) => item.capped),
          };
          return redactDeep(capStoreListResult(result, config.maxResponseBytes));
        }

        if (action === 'get') {
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'memoryStoreId'],
            action,
          );
          const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
          if (memoryStoreId === undefined) {
            throw invalid('memoryStoreId is required for get.');
          }
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
          const response = await omnaraSdk.getMemoryStore({
            client,
            path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
            ...signalOption,
          });
          const mapped = mapStore(response.data, config.maxEventTextBytes);
          const result: MemoryStoreItemResult = {
            action: 'get',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            store: mapped.store,
            truncated: mapped.capped,
          };
          return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
        }

        if (action === 'create') {
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'name', 'description', 'agentAccess'],
            action,
          );
          const name = parseStoreName(args.name);
          const description = parseDescription(args.description);
          const agentAccess = parseAccess(args.agentAccess);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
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
          const result: MemoryStoreItemResult = {
            action: 'create',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            store: mapped.store,
            truncated: mapped.capped,
          };
          return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
        }

        if (action === 'update') {
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'memoryStoreId', 'description', 'agentAccess'],
            action,
          );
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
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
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
          const result: MemoryStoreItemResult = {
            action: 'update',
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            store: mapped.store,
            truncated: mapped.capped,
          };
          return redactDeep(capStoreItemResult(result, config.maxResponseBytes));
        }

        rejectUnsupported(
          args as Record<string, unknown>,
          ['action', 'orgId', 'projectId', 'memoryStoreId'],
          action,
        );
        const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
        if (memoryStoreId === undefined) {
          throw invalid('memoryStoreId is required for delete.');
        }
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
        await omnaraSdk.deleteMemoryStore({
          client,
          path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
          ...signalOption,
        });
        const result: MemoryStoreDeleteResult = {
          action: 'delete',
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          memoryStoreId: redactSecrets(memoryStoreId),
          deleted: true,
        };
        return redactDeep(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(
          error,
          'The memory store may already exist or have changed; refresh it with omnara_memory_stores before retrying.',
        );
      }
    },
  });

  const filesTool = defineTool({
    name: 'omnara_memory_files',
    description:
      'Lists, reads, writes, or deletes UTF-8 text files in an Omnara memory store entirely in memory with no local filesystem I/O. Reads return bounded UTF-8 text previews, or metadata and digest only for binary files; file lists are paginated with cursor and limit. Writes above 10,485,760 bytes (10 MiB) are refused before any API call; deleting a file is destructive and permanently removes it, and mutations ask for approval in ask-mutating mode.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...MEMORY_FILE_ACTIONS],
        description:
          'All actions require memoryStoreId. list lists files and directories; read reads one file (requires path); write stores text (requires path and content; optional expectedDigest for optimistic concurrency); delete deletes one file (requires path and expectedDigest).',
      },
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      memoryStoreId: {
        type: 'string',
        description: 'Memory store ID (mst_...).',
      },
      path: {
        type: 'string',
        description:
          'Store-relative file path (no leading slash); for list, an optional directory path filter.',
      },
      content: {
        type: 'string',
        description: 'UTF-8 text to write (write only).',
      },
      expectedDigest: {
        type: 'string',
        description:
          'SHA-256 digest from a previous read or write (sha256:<64 lowercase hex characters>).',
      },
      cursor: {
        type: 'string',
        description: "Opaque cursor from a previous response's nextCursor.",
      },
      limit: {
        type: 'integer',
        description: 'Page size from 1 to 100 (default 50).',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: (args) =>
      isRecord(args) && (args.action === 'list' || args.action === 'read'),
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
        const result = value as MemoryFileResult;
        if (result.action === 'list') return renderFileList(result, config.maxRenderTextChars);
        if (result.action === 'read') return renderFileRead(result, config.maxRenderTextChars);
        if (result.action === 'write') return renderFileWrite(result, config.maxRenderTextChars);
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
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'memoryStoreId', 'path', 'cursor', 'limit'],
            action,
          );
          const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
          if (memoryStoreId === undefined) {
            throw invalid('memoryStoreId is required for list.');
          }
          const pathFilter = parseListPathFilter(args.path);
          const cursor = parseCursor(args.cursor);
          const limit = parsePageLimit(args.limit);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
          const response = await omnaraSdk.listMemoryFiles({
            client,
            path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
            query: {
              ...(pathFilter !== undefined ? { path: pathFilter } : {}),
              ...paginationQuery(cursor, limit),
            },
            ...signalOption,
          });
          const mapped = (response.data.data ?? []).map((item) =>
            mapFile(item, config.maxEventTextBytes),
          );
          const nextCursor = nextCursorOf(response.data.next_cursor);
          const result: MemoryFileListResult = {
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
          rejectUnsupported(
            args as Record<string, unknown>,
            ['action', 'orgId', 'projectId', 'memoryStoreId', 'path'],
            action,
          );
          const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
          if (memoryStoreId === undefined) {
            throw invalid('memoryStoreId is required for read.');
          }
          const path = parseRequiredPath(args.path);
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
          const contentResponse = (await omnaraSdk.downloadMemoryFile({
            client,
            path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
            query: { path },
            parseAs: 'blob' as const,
            ...signalOption,
          })) as unknown as { data?: unknown; response?: Response };
          const headerType = contentResponse.response?.headers.get('content-type') ?? undefined;
          const headerDigest =
            contentResponse.response?.headers.get(FILE_DIGEST_HEADER) ?? undefined;
          const blobType =
            contentResponse.data instanceof Blob && contentResponse.data.type.length > 0
              ? contentResponse.data.type
              : undefined;
          const effectiveContentType = headerType ?? blobType;
          const textLike = isTextContentType(effectiveContentType);
          const digest =
            headerDigest !== undefined
              ? boundString(headerDigest, METADATA_TEXT_MAX_BYTES)
              : undefined;
          const sizeBytes = sizeOfData(contentResponse.data);
          const common = {
            action: 'read' as const,
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            memoryStoreId: redactSecrets(memoryStoreId),
            path: boundString(path, METADATA_TEXT_MAX_BYTES),
            ...(effectiveContentType !== undefined
              ? { contentType: boundString(effectiveContentType, METADATA_TEXT_MAX_BYTES) }
              : {}),
            ...(digest !== undefined ? { digest } : {}),
            ...(sizeBytes !== undefined && asNonNegativeInteger(sizeBytes) !== undefined
              ? { sizeBytes }
              : {}),
          };

          if (textLike) {
            const text = await decodeTextData(contentResponse.data);
            if (text === undefined) {
              throw new Error('Memory file content could not be decoded as UTF-8 text.');
            }
            const limited = truncateToBytes(redactSecrets(text), config.maxEventTextBytes);
            const result: MemoryFileReadResult = {
              ...common,
              binary: false,
              text: limited.text,
              truncated: limited.truncated,
            };
            return redactDeep(capReadResult(result, config.maxResponseBytes));
          }

          const result: MemoryFileReadResult = {
            ...common,
            binary: true,
            truncated: false,
          };
          return redactDeep(result);
        }

        if (action === 'write') {
          rejectUnsupported(
            args as Record<string, unknown>,
            [
              'action',
              'orgId',
              'projectId',
              'memoryStoreId',
              'path',
              'content',
              'expectedDigest',
            ],
            action,
          );
          const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
          if (memoryStoreId === undefined) {
            throw invalid('memoryStoreId is required for write.');
          }
          const path = parseRequiredPath(args.path);
          const content = parseContent(args.content);
          const expectedDigest = parseExpectedDigest(args.expectedDigest, false);
          const encoded = textEncoder.encode(content);
          if (encoded.length > MAX_MEMORY_FILE_BYTES) {
            throw invalid(
              `content is ${encoded.length} UTF-8 bytes, which exceeds the memory file limit of ${MAX_MEMORY_FILE_BYTES} bytes (${FILE_SIZE_LIMIT_LABEL}); shorten it before writing.`,
            );
          }
          const client = await service.resolveClient(ctx);
          const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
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
          const result: MemoryFileWriteResult = {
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

        rejectUnsupported(
          args as Record<string, unknown>,
          ['action', 'orgId', 'projectId', 'memoryStoreId', 'path', 'expectedDigest'],
          action,
        );
        const memoryStoreId = explicitId(args.memoryStoreId, 'memoryStoreId');
        if (memoryStoreId === undefined) {
          throw invalid('memoryStoreId is required for delete.');
        }
        const path = parseRequiredPath(args.path);
        const expectedDigest = parseExpectedDigest(args.expectedDigest, true);
        if (expectedDigest === undefined) {
          throw invalid(
            'expectedDigest is required for delete; read the file first to obtain its current digest.',
          );
        }
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
        await omnaraSdk.deleteMemoryFile({
          client,
          path: { orgID: orgId, projectID: projectId, memoryStoreID: memoryStoreId },
          query: { path, expected_digest: expectedDigest },
          ...signalOption,
        });
        const result: MemoryFileDeleteResult = {
          action: 'delete',
          orgId: redactSecrets(orgId),
          projectId: redactSecrets(projectId),
          memoryStoreId: redactSecrets(memoryStoreId),
          path: boundString(path, METADATA_TEXT_MAX_BYTES),
          deleted: true,
        };
        return redactDeep(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(
          error,
          'The memory file changed or the store is read-only; read the file again with omnara_memory_files to get the current digest and retry with expectedDigest.',
        );
      }
    },
  });

  const disposers = [ctx.tools.register(storesTool), ctx.tools.register(filesTool)];
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
