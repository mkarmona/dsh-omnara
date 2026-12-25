import { jsonByteLength, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { redactSecrets } from '../redact.js';
import { redactDeep } from '../tool-helpers.js';

export const METADATA_TEXT_MAX_BYTES = 1_024;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value === 'bigint') {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    return Number(value);
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
  if (!Number.isSafeInteger(value)) return undefined;
  return value;
}

export function boundText(value: string, maxBytes: number): { text: string; truncated: boolean } {
  return truncateToBytes(redactSecrets(value), maxBytes);
}

export function boundString(value: string, maxBytes: number): string {
  return boundText(value, maxBytes).text;
}

export function baseContentType(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const [first] = value.split(';');
  const normalized = first?.trim().toLowerCase();
  return normalized !== undefined && normalized.length > 0 ? normalized : undefined;
}

export function isTextContentType(value: string | undefined): boolean {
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

/**
 * Shrink a text-bearing read result until it fits `maxBytes` of canonical JSON.
 * Shared by artifact reads and memory file reads.
 */
export function capTextReadResult<T extends { text?: string; truncated: boolean }>(
  result: T,
  maxBytes: number,
): T {
  if (jsonByteLength(result) <= maxBytes) return result;
  if (typeof result.text !== 'string') return result;
  let text = result.text;
  let candidate = { ...result, text, truncated: true } as T;
  while (jsonByteLength(candidate) > maxBytes && text.length > 0) {
    const overflow = jsonByteLength(candidate) - maxBytes;
    const currentBytes = utf8ByteLength(text);
    const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
    const next = truncateToBytes(text, targetBytes);
    text = next.text.length < text.length ? next.text : text.slice(0, text.length - 1);
    candidate = { ...result, text, truncated: true } as T;
  }
  return candidate;
}

const textDecoder = new TextDecoder();
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true });
const textEncoder = new TextEncoder();

export const TEXT_PREVIEW_FALLBACK = 'extension_utf8' as const;
export type PreviewFallback = typeof TEXT_PREVIEW_FALLBACK;

const TEXT_EXTENSIONS = [
  '.md',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.ts',
  '.js',
  '.mjs',
  '.py',
  '.csv',
  '.tsv',
  '.xml',
  '.toml',
  '.html',
  '.css',
  '.sh',
  '.sql',
] as const;

export function hasTextExtension(value: string | undefined): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) return false;
  return TEXT_EXTENSIONS.some((extension) => normalized.endsWith(extension));
}

async function rawBytesOf(data: unknown): Promise<Uint8Array | undefined> {
  if (typeof data === 'string') return textEncoder.encode(data);
  if (data instanceof Blob) {
    try {
      return new Uint8Array(await data.arrayBuffer());
    } catch {
      return undefined;
    }
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  }
  return undefined;
}

/**
 * Decode bytes as strict UTF-8 only when NUL-free; any binary marker or invalid
 * sequence returns undefined so the caller keeps metadata-only output.
 */
async function decodeStrictUtf8Text(data: unknown): Promise<string | undefined> {
  const bytes = await rawBytesOf(data);
  if (bytes === undefined) return undefined;
  for (const byte of bytes) {
    if (byte === 0) return undefined;
  }
  try {
    return strictUtf8Decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

function sizeOfData(data: unknown): number | undefined {
  if (typeof data === 'string') return utf8ByteLength(data);
  if (data instanceof Blob) return data.size;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return undefined;
}

async function decodeBlobText(data: unknown, structured: boolean): Promise<string | undefined> {
  if (typeof data === 'string') return data;
  if (structured && (typeof data === 'number' || typeof data === 'boolean')) {
    return JSON.stringify(data);
  }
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
  if (structured && (isRecord(data) || Array.isArray(data))) {
    try {
      const text = JSON.stringify(data);
      return typeof text === 'string' ? text : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export interface BlobReadFields {
  binary: boolean;
  contentType?: string;
  digest?: string;
  sizeBytes?: number;
  text?: string;
  previewFallback?: 'extension_utf8';
  truncated: boolean;
}

export interface ReadBlobPreviewOptions<T extends BlobReadFields> {
  data: unknown;
  headerType?: string;
  headerDigest?: string;
  maxEventTextBytes: number;
  maxResponseBytes: number;
  /** Caller-specific metadata fields (already redacted) attached to the result. */
  base: Omit<T, keyof BlobReadFields>;
  /** Content type asserted by resource metadata; takes precedence over headers. */
  preferredContentType?: string;
  /** Digest asserted by resource metadata; takes precedence over headers. */
  preferredDigest?: string;
  /** Size asserted by resource metadata; disables the data-size fallback when given. */
  preferredSizeBytes?: number;
  /** Fall back to the raw payload byte size when metadata has no size. */
  fallbackToDataSize?: boolean;
  /** Use `Blob.type` when neither metadata nor headers declare a content type. */
  useBlobTypeFallback?: boolean;
  /** Decode primitives and structured payloads as JSON text (artifact behavior). */
  decodeStructured?: boolean;
  /** Throw this message when text-like content cannot be decoded (memory behavior). */
  failOnDecodeError?: string;
  /** Path or filename used only to detect known text extensions for an octet-stream UTF-8 fallback. */
  filenameHint?: string;
}

/**
 * Shared blob-read pipeline for artifact and memory file reads: classify the
 * content type (including `application/json` / `+json` previews), derive
 * digest/size metadata, decode text previews in memory only, redact before
 * byte-truncating, cap the canonical result, and deep redact the final object.
 * Never touches the local filesystem.
 */
export async function readBlobPreview<T extends BlobReadFields>(
  options: ReadBlobPreviewOptions<T>,
): Promise<T> {
  const blobType =
    options.data instanceof Blob && options.data.type.length > 0 ? options.data.type : undefined;
  const effectiveContentType =
    options.preferredContentType ??
    options.headerType ??
    (options.useBlobTypeFallback === true ? blobType : undefined);
  const textLike =
    isTextContentType(effectiveContentType) || isTextContentType(options.headerType);
  const headerDigest =
    options.headerDigest !== undefined
      ? boundString(options.headerDigest, METADATA_TEXT_MAX_BYTES)
      : undefined;
  const digest = options.preferredDigest ?? headerDigest;
  const dataSize = asNonNegativeInteger(sizeOfData(options.data));
  const sizeBytes =
    options.preferredSizeBytes ?? (options.fallbackToDataSize === false ? undefined : dataSize);
  const contentType =
    effectiveContentType !== undefined
      ? boundString(effectiveContentType, METADATA_TEXT_MAX_BYTES)
      : undefined;
  const common = {
    ...options.base,
    ...(contentType !== undefined ? { contentType } : {}),
    ...(digest !== undefined ? { digest } : {}),
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
  };

  if (!textLike) {
    const baseType = baseContentType(effectiveContentType);
    const octetOrEmpty = baseType === undefined || baseType === 'application/octet-stream';
    if (octetOrEmpty && hasTextExtension(options.filenameHint)) {
      const fallbackText = await decodeStrictUtf8Text(options.data);
      if (fallbackText !== undefined) {
        const limited = truncateToBytes(redactSecrets(fallbackText), options.maxEventTextBytes);
        const result = {
          ...common,
          binary: false,
          text: limited.text,
          previewFallback: TEXT_PREVIEW_FALLBACK,
          truncated: limited.truncated,
        } as T;
        return redactDeep(capTextReadResult(result, options.maxResponseBytes));
      }
    }
    return redactDeep({ ...common, binary: true, truncated: false } as T);
  }

  const decoded = await decodeBlobText(options.data, options.decodeStructured === true);
  if (decoded === undefined) {
    if (options.failOnDecodeError !== undefined) {
      throw new Error(options.failOnDecodeError);
    }
    return redactDeep({ ...common, binary: true, truncated: false } as T);
  }

  const limited = truncateToBytes(redactSecrets(decoded), options.maxEventTextBytes);
  const result = {
    ...common,
    binary: false,
    text: limited.text,
    truncated: limited.truncated,
  } as T;
  return redactDeep(capTextReadResult(result, options.maxResponseBytes));
}
