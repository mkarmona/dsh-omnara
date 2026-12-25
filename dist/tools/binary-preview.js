import { jsonByteLength, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { redactSecrets } from '../redact.js';
import { redactDeep } from '../tool-helpers.js';
export const METADATA_TEXT_MAX_BYTES = 1_024;
export function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function asString(value) {
    return typeof value === 'string' ? value : undefined;
}
export function asNonNegativeInteger(value) {
    if (typeof value === 'bigint') {
        if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
            return undefined;
        return Number(value);
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
        return undefined;
    if (!Number.isSafeInteger(value))
        return undefined;
    return value;
}
export function boundText(value, maxBytes) {
    return truncateToBytes(redactSecrets(value), maxBytes);
}
export function boundString(value, maxBytes) {
    return boundText(value, maxBytes).text;
}
export function baseContentType(value) {
    if (value === undefined)
        return undefined;
    const [first] = value.split(';');
    const normalized = first?.trim().toLowerCase();
    return normalized !== undefined && normalized.length > 0 ? normalized : undefined;
}
export function isTextContentType(value) {
    const base = baseContentType(value);
    if (base === undefined)
        return false;
    return (base.startsWith('text/') ||
        base === 'application/json' ||
        base.endsWith('+json') ||
        base === 'application/xml' ||
        base.endsWith('+xml') ||
        base === 'application/yaml' ||
        base.endsWith('+yaml'));
}
/**
 * Shrink a text-bearing read result until it fits `maxBytes` of canonical JSON.
 * Shared by artifact reads and memory file reads.
 */
export function capTextReadResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    if (typeof result.text !== 'string')
        return result;
    let text = result.text;
    let candidate = { ...result, text, truncated: true };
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
const textDecoder = new TextDecoder();
function sizeOfData(data) {
    if (typeof data === 'string')
        return utf8ByteLength(data);
    if (data instanceof Blob)
        return data.size;
    if (data instanceof ArrayBuffer)
        return data.byteLength;
    if (ArrayBuffer.isView(data))
        return data.byteLength;
    return undefined;
}
async function decodeBlobText(data, structured) {
    if (typeof data === 'string')
        return data;
    if (structured && (typeof data === 'number' || typeof data === 'boolean')) {
        return JSON.stringify(data);
    }
    if (data instanceof Blob) {
        try {
            return await data.text();
        }
        catch {
            return undefined;
        }
    }
    if (data instanceof ArrayBuffer)
        return textDecoder.decode(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) {
        return textDecoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
    if (structured && (isRecord(data) || Array.isArray(data))) {
        try {
            const text = JSON.stringify(data);
            return typeof text === 'string' ? text : undefined;
        }
        catch {
            return undefined;
        }
    }
    return undefined;
}
/**
 * Shared blob-read pipeline for artifact and memory file reads: classify the
 * content type (including `application/json` / `+json` previews), derive
 * digest/size metadata, decode text previews in memory only, redact before
 * byte-truncating, cap the canonical result, and deep redact the final object.
 * Never touches the local filesystem.
 */
export async function readBlobPreview(options) {
    const blobType = options.data instanceof Blob && options.data.type.length > 0 ? options.data.type : undefined;
    const effectiveContentType = options.preferredContentType ??
        options.headerType ??
        (options.useBlobTypeFallback === true ? blobType : undefined);
    const textLike = isTextContentType(effectiveContentType) || isTextContentType(options.headerType);
    const headerDigest = options.headerDigest !== undefined
        ? boundString(options.headerDigest, METADATA_TEXT_MAX_BYTES)
        : undefined;
    const digest = options.preferredDigest ?? headerDigest;
    const dataSize = asNonNegativeInteger(sizeOfData(options.data));
    const sizeBytes = options.preferredSizeBytes ?? (options.fallbackToDataSize === false ? undefined : dataSize);
    const contentType = effectiveContentType !== undefined
        ? boundString(effectiveContentType, METADATA_TEXT_MAX_BYTES)
        : undefined;
    const common = {
        ...options.base,
        ...(contentType !== undefined ? { contentType } : {}),
        ...(digest !== undefined ? { digest } : {}),
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
    };
    if (!textLike) {
        return redactDeep({ ...common, binary: true, truncated: false });
    }
    const decoded = await decodeBlobText(options.data, options.decodeStructured === true);
    if (decoded === undefined) {
        if (options.failOnDecodeError !== undefined) {
            throw new Error(options.failOnDecodeError);
        }
        return redactDeep({ ...common, binary: true, truncated: false });
    }
    const limited = truncateToBytes(redactSecrets(decoded), options.maxEventTextBytes);
    const result = {
        ...common,
        binary: false,
        text: limited.text,
        truncated: limited.truncated,
    };
    return redactDeep(capTextReadResult(result, options.maxResponseBytes));
}
//# sourceMappingURL=binary-preview.js.map