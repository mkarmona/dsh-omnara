import { EVENT_KINDS, jsonByteLength, projectAgentEvent, sliceCharsSafe, } from '../event-projection.js';
import { redactSecrets } from '../redact.js';
import { fitSerializedString, trimToBudget } from '../response-budget.js';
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
export const MAX_SCAN_PAGES = 10;
/** Hard cap on raw events inspected for one bounded scan. */
export const MAX_SCAN_EVENTS = 500;
/**
 * Page size for one scan request. Verified against `@omnara/sdk@0.1.67`:
 * `ListEventsData.query.limit` and `ListTurnEventsData.query.limit` are plain
 * `number` fields documented only as "Maximum number of events to return."
 * (no numeric ceiling in the SDK .d.ts); this repo caps generic pagination at
 * `PAGE_LIMIT_MAX = 100` and agent event reads at `MAX_EVENTS_HARD_MAX = 500`.
 * 100 is the conservative page ceiling and the scan budget trims below it.
 */
export const MAX_EVENTS_PER_SCAN_PAGE = 100;
/** Maximum `contains` needle length after trimming. */
export const MAX_CONTAINS_LENGTH = 200;
/** Maximum characters of a `contains` needle echoed by `describeTimelineFilter`. */
export const MAX_ECHO_CONTAINS_CHARS = 64;
/** Preset event kinds for `view: 'messages'`. */
export const MESSAGE_EVENT_KINDS = ['agent_input', 'model_output'];
/**
 * Default shared scan deadline in milliseconds. Mirrors `READ_TIMEOUT_MS`
 * (30_000) from `src/tool-helpers.ts` without importing the SDK-coupled module.
 */
export const DEFAULT_SCAN_DEADLINE_MS = 30_000;
/** Default response byte ceiling; mirrors `Config.maxResponseBytes`. */
export const DEFAULT_SCAN_MAX_BYTES = 131_072;
/** Default per-event projected text ceiling; mirrors `Config.maxEventTextBytes`. */
export const DEFAULT_MAX_EVENT_TEXT_BYTES = 65_536;
const FILTER_VIEWS = ['events', 'messages', 'turns', 'turn_events', 'event', 'trace'];
/**
 * Invalid timeline filter argument. Mirrors `OmnaraInvalidArgumentError`'s
 * `name` + `code` (which is what the tool harness and tests match on) without
 * importing the SDK-coupled `tool-helpers` module.
 */
export class TimelineFilterInvalidArgumentError extends Error {
    code = 'omnara_invalid_argument';
    constructor(message) {
        super(redactSecrets(message));
        this.name = 'OmnaraInvalidArgumentError';
    }
}
function parseEventKinds(value) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value)) {
        throw new TimelineFilterInvalidArgumentError('eventKinds must be an array of unique event kinds.');
    }
    if (value.length === 0) {
        throw new TimelineFilterInvalidArgumentError('eventKinds must contain at least one event kind.');
    }
    const seen = new Set();
    const kinds = [];
    for (const item of value) {
        if (typeof item !== 'string' || !EVENT_KINDS.includes(item)) {
            throw new TimelineFilterInvalidArgumentError('eventKinds must contain only agent_input, model_output, tool_result, or context_checkpoint.');
        }
        const kind = item;
        if (seen.has(kind)) {
            throw new TimelineFilterInvalidArgumentError('eventKinds must not contain duplicates.');
        }
        seen.add(kind);
        kinds.push(kind);
    }
    return kinds;
}
function parseContains(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string') {
        throw new TimelineFilterInvalidArgumentError(`contains must be a string of 1 to ${MAX_CONTAINS_LENGTH} characters.`);
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
        throw new TimelineFilterInvalidArgumentError('contains must not be blank or whitespace-only.');
    }
    if (trimmed.length > MAX_CONTAINS_LENGTH) {
        throw new TimelineFilterInvalidArgumentError(`contains must be 1 to ${MAX_CONTAINS_LENGTH} characters after trimming.`);
    }
    return trimmed;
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
export function validateTimelineFilterArgs(params) {
    const rawView = params.view;
    let view = 'events';
    if (rawView !== undefined) {
        if (typeof rawView !== 'string' || !FILTER_VIEWS.includes(rawView)) {
            throw new TimelineFilterInvalidArgumentError('view must be one of events, messages, turns, turn_events, event, or trace.');
        }
        view = rawView;
    }
    const eventKinds = parseEventKinds(params.eventKinds);
    const contains = parseContains(params.contains);
    if (view === 'messages') {
        if (eventKinds !== undefined) {
            throw new TimelineFilterInvalidArgumentError('eventKinds is not supported with the messages view; use the events view for custom eventKinds.');
        }
        return {
            eventKinds: [...MESSAGE_EVENT_KINDS],
            ...(contains !== undefined ? { contains } : {}),
        };
    }
    else if (view === 'turns' || view === 'event' || view === 'trace') {
        if (eventKinds !== undefined) {
            throw new TimelineFilterInvalidArgumentError('eventKinds is only supported with the events and turn_events views.');
        }
        if (contains !== undefined) {
            throw new TimelineFilterInvalidArgumentError('contains is only supported with the events, turn_events, and messages views.');
        }
    }
    return {
        ...(eventKinds !== undefined ? { eventKinds } : {}),
        ...(contains !== undefined ? { contains } : {}),
    };
}
/**
 * SECURITY CONTRACT: `event` MUST already be projected and redacted via
 * `projectAgentEvent()` (which runs `redactSecrets()` over every surfaced
 * field). `contains` matching is a case-insensitive substring test against the
 * already-redacted `event.text` — and `event.reasoning` ONLY when
 * `includeReasoning === true`. Never pass raw SDK events or unredacted strings
 * here: matching raw content would turn `contains` into a secret-oracle probe.
 */
export function matchesTimelineFilter(event, filter, includeReasoning = false) {
    if (filter.eventKinds !== undefined && !filter.eventKinds.includes(event.eventKind)) {
        return false;
    }
    if (filter.contains === undefined)
        return true;
    const needle = filter.contains.toLowerCase();
    if (event.text.toLowerCase().includes(needle))
        return true;
    if (includeReasoning &&
        event.reasoning !== undefined &&
        event.reasoning.toLowerCase().includes(needle)) {
        return true;
    }
    return false;
}
/**
 * Bound and redact a `contains` needle before echoing it in summaries: redact
 * first (so a clipped prefix can never be a partial secret), then clip on a
 * surrogate-safe boundary with an explicit ellipsis.
 */
function boundedContainsEcho(value) {
    const single = redactSecrets(value).replace(/\s+/gu, ' ').trim();
    if (single.length <= MAX_ECHO_CONTAINS_CHARS)
        return single;
    return `${sliceCharsSafe(single, MAX_ECHO_CONTAINS_CHARS - 1)}…`;
}
/**
 * Compact, redacted, bounded summary of a filter for call/result presentation.
 * Any `contains` value is `redactSecrets`-masked and `sliceCharsSafe`-clipped.
 */
export function describeTimelineFilter(filter) {
    const parts = [];
    if (filter.eventKinds !== undefined && filter.eventKinds.length > 0) {
        parts.push(`eventKinds: ${filter.eventKinds.join(', ')}`);
    }
    if (filter.contains !== undefined) {
        parts.push(`contains: "${boundedContainsEcho(filter.contains)}"`);
    }
    return parts.length > 0 ? parts.join('; ') : 'no filters';
}
function throwIfAborted(signal) {
    if (!signal?.aborted)
        return;
    const error = new Error('Operation aborted');
    error.name = 'AbortError';
    throw error;
}
function asCursor(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function advertisedCursorOf(page, direction) {
    return asCursor(direction === 'backward' ? page.nextBeforeSequence : page.nextAfterSequence);
}
/** Whether `next` strictly advances past the requested cursor in `direction`. */
function cursorAdvanced(direction, requested, next) {
    if (direction === 'backward') {
        // 0 is the "latest" sentinel: any positive older boundary advances.
        return requested === 0 ? next > 0 : next < requested;
    }
    return next > requested;
}
function dropReasoning(event) {
    if (event.reasoning === undefined)
        return undefined;
    const { reasoning: _dropped, ...rest } = event;
    return { ...rest, truncated: true };
}
function shrinkEventToFit(event, fits) {
    if (fits(event))
        return event;
    const withoutReasoning = event.reasoning !== undefined
        ? (() => {
            const { reasoning: _dropped, ...rest } = event;
            return { ...rest, truncated: true };
        })()
        : { ...event, truncated: true };
    if (fits(withoutReasoning))
        return withoutReasoning;
    const fitted = fitSerializedString(event.text, (text) => fits({ ...withoutReasoning, text }));
    if (fitted === undefined)
        return undefined;
    const result = { ...withoutReasoning, text: fitted, truncated: true };
    return fits(result) ? result : undefined;
}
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
export async function scanTimelineBounded(params) {
    const { fetchPage, limit, filter = {}, includeReasoning = false, direction = 'backward', startCursor, signal, } = params;
    const maxPages = params.maxPages ?? MAX_SCAN_PAGES;
    const maxScanEvents = params.maxScanEvents ?? MAX_SCAN_EVENTS;
    const maxBytes = params.maxBytes ?? DEFAULT_SCAN_MAX_BYTES;
    const maxEventTextBytes = params.maxEventTextBytes ?? DEFAULT_MAX_EVENT_TEXT_BYTES;
    const deadlineMs = params.deadlineMs ?? DEFAULT_SCAN_DEADLINE_MS;
    const now = params.now ?? (() => Date.now());
    if (!Number.isInteger(limit) || limit < 1) {
        throw new TimelineFilterInvalidArgumentError('limit must be a positive integer.');
    }
    if (!Number.isInteger(maxPages) || maxPages < 1) {
        throw new TimelineFilterInvalidArgumentError('maxPages must be a positive integer.');
    }
    if (!Number.isInteger(maxScanEvents) || maxScanEvents < 1) {
        throw new TimelineFilterInvalidArgumentError('maxScanEvents must be a positive integer.');
    }
    if (!Number.isInteger(maxBytes) || maxBytes < 1) {
        throw new TimelineFilterInvalidArgumentError('maxBytes must be a positive integer.');
    }
    const startBoundary = startCursor ?? 0;
    if (!Number.isSafeInteger(startBoundary) || startBoundary < 0) {
        throw new TimelineFilterInvalidArgumentError('startCursor must be a non-negative integer sequence.');
    }
    const deadlineAt = now() + Math.max(0, deadlineMs);
    const trackLatestOverall = direction === 'backward' && startBoundary === 0;
    let cursor = startBoundary;
    let scannedPages = 0;
    let scannedEvents = 0;
    let oldestInspected;
    let newestInspected;
    let maxObservedSequence;
    // Scan order: newest-first for backward, oldest-first for forward.
    const matched = [];
    let matchedBytes = 0;
    let stopReason = 'end_of_log';
    while (true) {
        if (scannedPages >= maxPages || scannedEvents >= maxScanEvents) {
            stopReason = 'scan_cap';
            break;
        }
        throwIfAborted(signal);
        if (now() >= deadlineAt) {
            stopReason = 'timeout_budget';
            break;
        }
        const remainingBudget = maxScanEvents - scannedEvents;
        const pageLimit = Math.min(MAX_EVENTS_PER_SCAN_PAGE, remainingBudget);
        const requestedCursor = cursor;
        const page = await fetchPage({
            direction,
            cursor: requestedCursor,
            limit: pageLimit,
            ...(signal !== undefined ? { signal } : {}),
        });
        throwIfAborted(signal);
        scannedPages += 1;
        // Defensive: page events are chronological (ascending); keep the scan-priority
        // end when a page over-returns so the newest events are never sliced off.
        const rawEvents = Array.isArray(page.events)
            ? direction === 'backward'
                ? page.events.slice(-pageLimit)
                : page.events.slice(0, pageLimit)
            : [];
        // Page events arrive chronologically (ascending); inspect newest-first when
        // scanning backward so `limit` keeps the most recent matches.
        const ordered = direction === 'backward' ? [...rawEvents].reverse() : rawEvents;
        let limitReached = false;
        let byteBudgetReached = false;
        for (const raw of ordered) {
            scannedEvents += 1;
            const event = projectAgentEvent(raw, maxEventTextBytes, { includeReasoning });
            const sequence = event.sequence;
            if (oldestInspected === undefined || sequence < oldestInspected) {
                oldestInspected = sequence;
            }
            if (newestInspected === undefined || sequence > newestInspected) {
                newestInspected = sequence;
            }
            if (trackLatestOverall &&
                (maxObservedSequence === undefined || sequence > maxObservedSequence)) {
                maxObservedSequence = sequence;
            }
            if (matchesTimelineFilter(event, filter, includeReasoning)) {
                matched.push(event);
                matchedBytes += jsonByteLength(event);
                if (matched.length >= limit) {
                    limitReached = true;
                    break;
                }
                if (matchedBytes > maxBytes) {
                    byteBudgetReached = true;
                    break;
                }
            }
        }
        if (limitReached) {
            stopReason = 'limit_reached';
            break;
        }
        if (byteBudgetReached) {
            stopReason = 'byte_budget';
            break;
        }
        if (matched.length > 0 && jsonByteLength(matched) > maxBytes) {
            stopReason = 'byte_budget';
            break;
        }
        const advertisedCursor = advertisedCursorOf(page, direction);
        if (direction === 'backward') {
            const continuation = page.hasMore !== false && advertisedCursor !== undefined;
            if (!continuation) {
                stopReason = page.hasMore === true ? 'cursor_stalled' : 'end_of_log';
                break;
            }
            if (rawEvents.length === 0) {
                stopReason = 'cursor_stalled';
                break;
            }
            if (!cursorAdvanced('backward', requestedCursor, advertisedCursor)) {
                stopReason = 'cursor_stalled';
                break;
            }
            cursor = advertisedCursor;
        }
        else {
            const continuation = page.hasMore === true ||
                (page.hasMore === undefined &&
                    advertisedCursor !== undefined &&
                    advertisedCursor > requestedCursor);
            if (!continuation) {
                stopReason = 'end_of_log';
                break;
            }
            if (rawEvents.length === 0) {
                stopReason = 'cursor_stalled';
                break;
            }
            if (advertisedCursor === undefined ||
                !cursorAdvanced('forward', requestedCursor, advertisedCursor)) {
                stopReason = 'cursor_stalled';
                break;
            }
            cursor = advertisedCursor;
        }
        if (scannedPages >= maxPages || scannedEvents >= maxScanEvents) {
            stopReason = 'scan_cap';
            break;
        }
    }
    const latestOverallSequence = trackLatestOverall && maxObservedSequence !== undefined ? maxObservedSequence : null;
    const chronological = direction === 'backward' ? [...matched].reverse() : [...matched];
    const buildResult = (events, meta) => ({
        events,
        latestOverallSequence,
        scannedEvents,
        scannedPages,
        partial: meta.partial,
        stopReason: meta.stopReason,
        ...(direction === 'backward'
            ? { nextBeforeSequence: meta.nextBeforeSequence ?? null }
            : {
                nextAfterSequence: meta.nextAfterSequence !== undefined ? meta.nextAfterSequence : startBoundary,
            }),
    });
    const isComplete = (reason) => reason === 'limit_reached' || reason === 'end_of_log';
    const plainCursor = (reason) => {
        if (direction === 'backward') {
            if (reason === 'end_of_log')
                return { nextBeforeSequence: null };
            return { nextBeforeSequence: oldestInspected ?? startBoundary };
        }
        if (reason === 'end_of_log')
            return { nextAfterSequence: null };
        return { nextAfterSequence: newestInspected ?? startBoundary };
    };
    const initial = buildResult(chronological, {
        stopReason,
        partial: !isComplete(stopReason),
        ...plainCursor(stopReason),
    });
    if (stopReason !== 'byte_budget' && jsonByteLength(initial) <= maxBytes) {
        return initial;
    }
    // Byte budget: keep the scan-priority end (newest for backward, oldest for
    // forward), shrink/drop safely, and re-include dropped matched events in the
    // continuation cursor so none are silently skipped.
    const cursorForKept = (items) => direction === 'backward'
        ? items[0]?.sequence
        : items[items.length - 1]?.sequence;
    const trimmed = trimToBudget(chronological, {
        maxBytes,
        ...(direction === 'backward' ? { popFront: true } : { popBack: true }),
        cursorOf: cursorForKept,
        serialize: (items, cursor) => buildResult(items, {
            stopReason: 'byte_budget',
            partial: true,
            ...(direction === 'backward'
                ? { nextBeforeSequence: cursor ?? (chronological[0]?.sequence ?? startBoundary) }
                : { nextAfterSequence: cursor ?? startBoundary }),
        }),
        shrinkLastToFit: shrinkEventToFit,
        shrinkBeforeDrop: dropReasoning,
    });
    const dropped = chronological.length - trimmed.length;
    let finalCursor;
    if (direction === 'backward') {
        if (dropped > 0) {
            const oldestKept = trimmed[0]?.sequence;
            const newestDropped = chronological[chronological.length - 1]?.sequence;
            finalCursor = {
                nextBeforeSequence: oldestKept ?? (newestDropped !== undefined ? newestDropped + 1 : startBoundary),
            };
        }
        else {
            finalCursor = plainCursor('byte_budget');
        }
    }
    else if (dropped > 0) {
        const newestKept = trimmed[trimmed.length - 1]?.sequence;
        const oldestDropped = chronological[0]?.sequence;
        finalCursor = {
            nextAfterSequence: newestKept ??
                (oldestDropped !== undefined ? Math.max(0, oldestDropped - 1) : startBoundary),
        };
    }
    else {
        finalCursor = plainCursor('byte_budget');
    }
    return buildResult(trimmed, {
        stopReason: 'byte_budget',
        partial: true,
        ...finalCursor,
    });
}
//# sourceMappingURL=timeline-filter.js.map