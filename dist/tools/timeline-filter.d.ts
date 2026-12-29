import type { EventKind, TimelineEvent } from '../event-projection.js';
/**
 * Pure bounded scanner + redacted filter engine for `omnara_read_timeline`.
 *
 * Purity contract: this module has zero Cordis / `@deepseek-ai/dsh-tools` /
 * `@omnara/sdk` / `src/tool-helpers.ts` coupling, no module-level side effects,
 * no timers, and no I/O. Every network fetch, clock read, and abort signal is
 * injected by the caller so the scanner is directly unit-testable and never
 * touches credentials or SDK clients.
 */
/** Hard cap on pages fetched for one bounded scan (R1-R7 latency bound). */
export declare const MAX_SCAN_PAGES = 10;
/** Hard cap on raw events inspected for one bounded scan. */
export declare const MAX_SCAN_EVENTS = 500;
/**
 * Page size for one scan request. Verified against `@omnara/sdk@0.1.67`:
 * `ListEventsData.query.limit` and `ListTurnEventsData.query.limit` are plain
 * `number` fields documented only as "Maximum number of events to return."
 * (no numeric ceiling in the SDK .d.ts); this repo caps generic pagination at
 * `PAGE_LIMIT_MAX = 100` and agent event reads at `MAX_EVENTS_HARD_MAX = 500`.
 * 100 is the conservative page ceiling and the scan budget trims below it.
 */
export declare const MAX_EVENTS_PER_SCAN_PAGE = 100;
/** Maximum `contains` needle length after trimming. */
export declare const MAX_CONTAINS_LENGTH = 200;
/** Maximum characters of a `contains` needle echoed by `describeTimelineFilter`. */
export declare const MAX_ECHO_CONTAINS_CHARS = 64;
/** Preset event kinds for `view: 'messages'`. */
export declare const MESSAGE_EVENT_KINDS: readonly ["agent_input", "model_output"];
/**
 * Default shared scan deadline in milliseconds. Mirrors `READ_TIMEOUT_MS`
 * (30_000) from `src/tool-helpers.ts` without importing the SDK-coupled module.
 */
export declare const DEFAULT_SCAN_DEADLINE_MS = 30000;
/** Default response byte ceiling; mirrors `Config.maxResponseBytes`. */
export declare const DEFAULT_SCAN_MAX_BYTES = 131072;
/** Default per-event projected text ceiling; mirrors `Config.maxEventTextBytes`. */
export declare const DEFAULT_MAX_EVENT_TEXT_BYTES = 65536;
export type TimelineScanStopReason = 'limit_reached' | 'end_of_log' | 'scan_cap' | 'timeout_budget' | 'byte_budget' | 'cursor_stalled';
export type TimelineScanDirection = 'backward' | 'forward';
/** Validated, normalized filter criteria. */
export interface TimelineFilterArgs {
    eventKinds?: readonly EventKind[];
    contains?: string;
}
/** Raw pre-network filter parameters (with the requested view). */
export interface TimelineFilterValidationParams {
    view?: string;
    eventKinds?: unknown;
    contains?: unknown;
}
/** One page request passed to the injected `fetchPage`. */
export interface TimelineScanPageRequest {
    direction: TimelineScanDirection;
    /**
     * Cursor for this page: `before_sequence` when scanning backward (`0` means
     * latest), `after_sequence` when scanning forward (`0` means beginning).
     */
    cursor: number;
    /** Bounded page size: `min(MAX_EVENTS_PER_SCAN_PAGE, remaining scan budget)`. */
    limit: number;
    /** Caller abort signal, forwarded to the SDK request by `fetchPage`. */
    signal?: AbortSignal;
}
/** Raw SDK-shaped page returned by the injected `fetchPage`. */
export interface TimelineScanRawPage {
    /** Raw durable events, chronological (ascending sequence) within the page. */
    events: readonly unknown[];
    /** `next_before_sequence` from `listEvents` / `listTurnEvents` (backward). */
    nextBeforeSequence?: number | null;
    /** `next_after_sequence` from `listEvents` (forward). */
    nextAfterSequence?: number | null;
    /** `has_more` from `listEvents` when the endpoint exposes it. */
    hasMore?: boolean;
}
export type FetchTimelinePage = (request: TimelineScanPageRequest) => Promise<TimelineScanRawPage> | TimelineScanRawPage;
export interface TimelineScanMeta {
    /**
     * Highest sequence observed on the newest page when scanning backward from
     * the head of the log (`before_sequence: 0` / omitted); `null` when unknown
     * (forward scans, explicit non-zero backward cursors, empty log).
     */
    latestOverallSequence: number | null;
    /** Raw events inspected (projected) across all fetched pages. */
    scannedEvents: number;
    /** Pages actually fetched. */
    scannedPages: number;
    /** True when the scan stopped before answering the whole filter request. */
    partial: boolean;
    stopReason: TimelineScanStopReason;
    /**
     * Gap-free backward continuation boundary (exclusive): pass it as
     * `beforeSequence`. `null` means no older events remain.
     */
    nextBeforeSequence?: number | null;
    /**
     * Gap-free forward continuation boundary (exclusive): pass it as
     * `afterSequence`. `null` on forward `end_of_log` (no newer events remain).
     */
    nextAfterSequence?: number | null;
}
export interface TimelineScanResult extends TimelineScanMeta {
    /** Matched events in chronological order (newest last). */
    events: TimelineEvent[];
}
export interface TimelineScanParams {
    fetchPage: FetchTimelinePage;
    limit: number;
    filter?: TimelineFilterArgs;
    includeReasoning?: boolean;
    direction?: TimelineScanDirection;
    startCursor?: number;
    signal?: AbortSignal;
    now?: () => number;
    deadlineMs?: number;
    maxPages?: number;
    maxScanEvents?: number;
    maxBytes?: number;
    maxEventTextBytes?: number;
}
/**
 * Invalid timeline filter argument. Mirrors `OmnaraInvalidArgumentError`'s
 * `name` + `code` (which is what the tool harness and tests match on) without
 * importing the SDK-coupled `tool-helpers` module.
 */
export declare class TimelineFilterInvalidArgumentError extends Error {
    readonly code = "omnara_invalid_argument";
    constructor(message: string);
}
/**
 * Strict pre-network validation for the optional timeline filters. Errors are
 * non-echoing: rejected values (including secret-bearing `contains` needles)
 * are never interpolated into the message.
 *
 * `view: 'messages'` materializes the conversation preset
 * (`MESSAGE_EVENT_KINDS`, i.e. `agent_input` + `model_output`) into the
 * returned filter; callers MUST pass the returned filter to the scanner rather
 * than reconstructing one from raw args.
 */
export declare function validateTimelineFilterArgs(params: TimelineFilterValidationParams): TimelineFilterArgs;
/**
 * SECURITY CONTRACT: `event` MUST already be projected and redacted via
 * `projectAgentEvent()` (which runs `redactSecrets()` over every surfaced
 * field). `contains` matching is a case-insensitive substring test against the
 * already-redacted `event.text` — and `event.reasoning` ONLY when
 * `includeReasoning === true`. Never pass raw SDK events or unredacted strings
 * here: matching raw content would turn `contains` into a secret-oracle probe.
 */
export declare function matchesTimelineFilter(event: TimelineEvent, filter: TimelineFilterArgs, includeReasoning?: boolean): boolean;
/**
 * Compact, redacted, bounded summary of a filter for call/result presentation.
 * Any `contains` value is `redactSecrets`-masked and `sliceCharsSafe`-clipped.
 */
export declare function describeTimelineFilter(filter: TimelineFilterArgs): string;
/**
 * Bounded, gap-free scan over an agent event log through an injected page
 * fetcher. Every raw event is projected + redacted with `projectAgentEvent()`
 * BEFORE filter matching, so `contains` can never probe raw secrets.
 *
 * Backward scans start at the newest events (`before_sequence: 0` or an
 * explicit cursor); forward scans start at the oldest (`after_sequence: 0` or
 * an explicit cursor). Matched events are returned chronologically (newest
 * last). Continuation cursors always point at the inspected boundary so a
 * follow-up scan never skips an uninspected or dropped matched event.
 */
export declare function scanTimelineBounded(params: TimelineScanParams): Promise<TimelineScanResult>;
//# sourceMappingURL=timeline-filter.d.ts.map