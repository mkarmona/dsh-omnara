import { jsonByteLength, truncateToBytes, utf8ByteLength } from './event-projection.js';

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
export function trimToBudget<T>(items: T[], options: TrimToBudgetOptions<T>): T[] {
  const { maxBytes, serialize, cursorOf, textOf, shortenLast } = options;
  const popFront = options.popFront === true && options.popBack !== true;
  let kept = [...items];
  const size = (candidate: T[]): number =>
    jsonByteLength(serialize(candidate, cursorOf(candidate)));
  const drop = (candidate: T[]): T[] =>
    popFront ? candidate.slice(1) : candidate.slice(0, -1);

  while (kept.length > 1 && size(kept) > maxBytes) {
    kept = drop(kept);
  }
  while (kept.length > 0 && size(kept) > maxBytes) {
    const index = popFront ? 0 : kept.length - 1;
    const item = kept[index];
    if (item === undefined) break;
    const text = textOf(item);
    if (text.length === 0) {
      kept = drop(kept);
      continue;
    }
    const overflow = size(kept) - maxBytes;
    const currentBytes = utf8ByteLength(text);
    const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
    const shortened = shortenLast(item, targetBytes);
    const shortenedBytes = utf8ByteLength(textOf(shortened));
    if (shortenedBytes >= currentBytes) {
      kept = drop(kept);
      continue;
    }
    const next = [...kept];
    next[index] = shortened;
    kept = next;
  }
  return kept;
}

/** Clip an event's text to targetBytes and mark the item as truncated. */
export function shortenEventText<T extends { text: string; truncated: boolean }>(
  item: T,
  targetBytes: number,
): T {
  return {
    ...item,
    text: truncateToBytes(item.text, targetBytes).text,
    truncated: true,
  };
}
