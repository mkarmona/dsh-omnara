import type { TimelineEvent } from './event-projection.js';
export interface TrimToBudgetOptions<T> {
    /** Canonical JSON byte ceiling for the candidate result. */
    maxBytes: number;
    /** Serialize candidate items plus their pagination cursor for size measurement. */
    serialize: (items: T[], cursor: number | undefined) => unknown;
    /** Cursor sequence exposed for the kept items (front trim -> first, back trim -> last). */
    cursorOf: (items: T[]) => number | undefined;
    /** Drop leading items first (backward pagination). */
    popFront?: boolean;
    /** Drop trailing items first (forward pagination); default when popFront is unset. */
    popBack?: boolean;
    /** Text projected from one item for byte-budget shortening. */
    textOf?: (item: T) => string;
    /** Return a copy of an item with its text clipped to at most targetBytes UTF-8 bytes. */
    shortenLast?: (item: T, targetBytes: number) => T;
    /**
     * Optional reasoning-aware shrinker: returns a smaller item that satisfies
     * `fits` or undefined when the item cannot fit even after shrinking.
     */
    shrinkLastToFit?: (item: T, fits: (candidate: T) => boolean) => T | undefined;
    /** Optional pre-drop shrinker (for example drop supplemental reasoning before dropping an item). */
    shrinkBeforeDrop?: (item: T) => T | undefined;
}
/**
 * Find the longest prefix of `value` whose UTF-8 byte-bounded truncation
 * satisfies `fits`, measured against actual serialized bytes (escape-aware).
 */
export declare function fitSerializedString(value: string, fits: (candidate: string) => boolean): string | undefined;
/**
 * Trim a paginated item list to a canonical JSON byte budget without opening a
 * gap. Items are dropped from the configured end until either the result fits
 * or one item remains, then the remaining item's text is shortened; the last
 * resort drops even that item when its text is exhausted or cannot shrink.
 */
export declare function trimToBudget<T>(items: T[], options: TrimToBudgetOptions<T>): T[];
/** Clip an event's text to targetBytes and mark the item as truncated. */
export declare function shortenEventText<T extends {
    text: string;
    truncated: boolean;
}>(item: T, targetBytes: number): T;
/**
 * Drop an event's supplemental reasoning (flagging it truncated) so the answer
 * text can survive a byte budget. Returns undefined when there is nothing to
 * drop. Shared by `src/tools/timeline.ts` and `src/tools/timeline-filter.ts`.
 */
export declare function dropEventReasoning(event: TimelineEvent): TimelineEvent | undefined;
/**
 * Return a copy of `event` that satisfies `fits`, dropping supplemental
 * reasoning first and then shrinking the answer text on a UTF-8 byte boundary.
 * Returns undefined when no candidate fits.
 */
export declare function shrinkTimelineEventToFit(event: TimelineEvent, fits: (candidate: TimelineEvent) => boolean): TimelineEvent | undefined;
//# sourceMappingURL=response-budget.d.ts.map