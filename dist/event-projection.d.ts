export declare const EVENT_KINDS: readonly ["agent_input", "model_output", "tool_result", "context_checkpoint"];
export type EventKind = (typeof EVENT_KINDS)[number];
/** Previews are internal-only and never durable; keep per-delta work bounded. */
export declare const MAX_DELTA_PREVIEW_BYTES = 4096;
/** Strict, bounded projection of one durable saved agent event. */
export interface TimelineEvent {
    id: string;
    sequence: number;
    eventKind: EventKind;
    agentId: string;
    turnId?: string;
    turnSequence?: number;
    createdAt: string;
    text: string;
    /** Optional redacted, byte-bounded internal reasoning (only with includeReasoning). */
    reasoning?: string;
    truncated: boolean;
    artifactId?: string;
    blockCount: number;
    toolCallId?: string;
    toolOutcome?: string;
    inputKind?: string;
}
export interface ProjectBlocksOptions {
    /** Include `reasoning` content blocks separately instead of omitting them. Default false. */
    includeReasoning?: boolean;
}
export interface ProjectedBlocks {
    text: string;
    reasoning?: string;
    truncated: boolean;
    artifactId?: string;
    blockCount: number;
}
/** Incrementally accumulated, byte-bounded ephemeral delta preview state. */
export interface DeltaPreviewBuffer {
    text: string;
    bytes: number;
    truncated: boolean;
}
/** Deterministic JSON serialization with sorted object keys. */
export declare function canonicalJson(value: unknown): string;
/** UTF-8 byte length of a string without allocating a Node Buffer. */
export declare function utf8ByteLength(text: string): number;
/** UTF-8 byte length of the canonical JSON encoding of a value. */
export declare function jsonByteLength(value: unknown): number;
/**
 * Slice at most maxChars UTF-16 code units without splitting a surrogate pair
 * (returns a shorter prefix when the boundary lands inside an astral code point).
 */
export declare function sliceCharsSafe(text: string, maxChars: number): string;
/** Explicit ellipsis appended when a bounded preview snippet trims trailing text. */
export declare const SNIPPET_ELLIPSIS = "\u2026";
/**
 * Bound one preview snippet to maxChars UTF-16 code units, trimming on the
 * latest word or sentence/clause boundary inside the kept prefix and appending
 * an explicit ellipsis (`…`) whenever text is removed. Short text is returned
 * verbatim; text without any boundary is hard-cut on a safe code-point
 * boundary. The result never exceeds maxChars code units and never contains a
 * lone surrogate.
 */
export declare function trimSnippetToBoundary(text: string, maxChars: number): string;
/** Truncate text to at most maxBytes UTF-8 bytes without splitting a code point. */
export declare function truncateToBytes(text: string, maxBytes: number): {
    text: string;
    truncated: boolean;
};
/**
 * Incrementally append one ephemeral delta to a bounded preview buffer. Work
 * is proportional to the incoming delta (never to the accumulated preview),
 * and redaction/projection is deferred to any future surfacing path because
 * previews are never emitted or persisted.
 */
export declare function appendDeltaPreview(existing: DeltaPreviewBuffer | undefined, delta: string, maxBytes: number): DeltaPreviewBuffer;
/**
 * Project raw content blocks into bounded, redacted event text. Answer text
 * (and `error` blocks) come first with real newlines preserved; `reasoning`
 * scratchpad content blocks are omitted by default and only returned in the
 * separate `reasoning` field when `includeReasoning` is true, so internal
 * reasoning can never crowd out or masquerade as the answer.
 */
export declare function projectBlocks(blocks: unknown, maxEventTextBytes: number, options?: ProjectBlocksOptions): ProjectedBlocks;
/** Project one durable saved event into a bounded, redacted timeline entry. */
export declare function projectAgentEvent(raw: unknown, maxEventTextBytes: number, options?: ProjectBlocksOptions): TimelineEvent;
/** One media_ref artifact reference found in a durable timeline event. */
export interface ArtifactReference {
    artifactId: string;
    sequence: number;
    eventId: string;
    eventKind: EventKind;
    blockIndex: number;
    createdAt: string;
    excludeFromModelContext?: boolean;
}
/**
 * Collect every media_ref artifact reference from one raw durable event in
 * block order. Values are redacted and bounded to the same projection rules as
 * timeline events; malformed or non-string artifact IDs are skipped.
 */
export declare function artifactReferencesOfEvent(raw: unknown): ArtifactReference[];
//# sourceMappingURL=event-projection.d.ts.map