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
    textOf: (item: T) => string;
    /** Return a copy of an item with its text clipped to at most targetBytes UTF-8 bytes. */
    shortenLast: (item: T, targetBytes: number) => T;
}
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
//# sourceMappingURL=response-budget.d.ts.map