export declare const METADATA_TEXT_MAX_BYTES = 1024;
export declare function isRecord(value: unknown): value is Record<string, unknown>;
export declare function asString(value: unknown): string | undefined;
export declare function asNonNegativeInteger(value: unknown): number | undefined;
export declare function boundText(value: string, maxBytes: number): {
    text: string;
    truncated: boolean;
};
export declare function boundString(value: string, maxBytes: number): string;
export declare function baseContentType(value: string | undefined): string | undefined;
export declare function isTextContentType(value: string | undefined): boolean;
/**
 * Shrink a text-bearing read result until it fits `maxBytes` of canonical JSON.
 * Shared by artifact reads and memory file reads.
 */
export declare function capTextReadResult<T extends {
    text?: string;
    truncated: boolean;
}>(result: T, maxBytes: number): T;
export declare const TEXT_PREVIEW_FALLBACK: "extension_utf8";
export type PreviewFallback = typeof TEXT_PREVIEW_FALLBACK;
export declare function hasTextExtension(value: string | undefined): boolean;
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
export declare function readBlobPreview<T extends BlobReadFields>(options: ReadBlobPreviewOptions<T>): Promise<T>;
//# sourceMappingURL=binary-preview.d.ts.map