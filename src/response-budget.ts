import { jsonByteLength, truncateToBytes, utf8ByteLength } from './event-projection.js';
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
export function fitSerializedString(
  value: string,
  fits: (candidate: string) => boolean,
): string | undefined {
  if (fits(value)) return value;
  if (!fits('')) return undefined;
  let lo = 0;
  let hi = utf8ByteLength(value);
  let best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = truncateToBytes(value, mid).text;
    if (fits(candidate)) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/**
 * Trim a paginated item list to a canonical JSON byte budget without opening a
 * gap. Items are dropped from the configured end until either the result fits
 * or one item remains, then the remaining item's text is shortened; the last
 * resort drops even that item when its text is exhausted or cannot shrink.
 */
export function trimToBudget<T>(items: T[], options: TrimToBudgetOptions<T>): T[] {
  const { maxBytes, serialize, cursorOf } = options;
  const popFront = options.popFront === true && options.popBack !== true;
  let kept = [...items];
  const size = (candidate: T[]): number =>
    jsonByteLength(serialize(candidate, cursorOf(candidate)));
  const drop = (candidate: T[]): T[] =>
    popFront ? candidate.slice(1) : candidate.slice(0, -1);

  while (kept.length > 1 && size(kept) > maxBytes) {
    const dropIndex = popFront ? 0 : kept.length - 1;
    const candidate = kept[dropIndex];
    if (candidate !== undefined && options.shrinkBeforeDrop !== undefined) {
      const shrunk = options.shrinkBeforeDrop(candidate);
      if (shrunk !== undefined && shrunk !== candidate) {
        const next = [...kept];
        next[dropIndex] = shrunk;
        kept = next;
        continue;
      }
    }
    kept = drop(kept);
  }
  while (kept.length > 0 && size(kept) > maxBytes) {
    const index = popFront ? 0 : kept.length - 1;
    const item = kept[index];
    if (item === undefined) break;
    const replace = (candidate: T): T[] => {
      const next = [...kept];
      next[index] = candidate;
      return next;
    };
    if (options.shrinkLastToFit !== undefined) {
      const shrunk = options.shrinkLastToFit(item, (candidate) =>
        size(replace(candidate)) <= maxBytes,
      );
      if (shrunk === undefined || shrunk === item) {
        kept = drop(kept);
        continue;
      }
      kept = replace(shrunk);
      continue;
    }
    const textOf = options.textOf;
    const shortenLast = options.shortenLast;
    if (textOf === undefined || shortenLast === undefined) break;
    const text = textOf(item);
    if (text.length === 0) {
      kept = drop(kept);
      continue;
    }
    const currentBytes = utf8ByteLength(text);
    const fits = (targetBytes: number): T | undefined => {
      const candidate = shortenLast(item, targetBytes);
      return size(replace(candidate)) <= maxBytes ? candidate : undefined;
    };
    let best = fits(currentBytes);
    if (best === undefined) {
      let lo = 0;
      let hi = Math.max(0, currentBytes - 1);
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = fits(mid);
        if (candidate !== undefined) {
          best = candidate;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
    }
    if (best === undefined) {
      kept = drop(kept);
      continue;
    }
    kept = replace(best);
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

/**
 * Drop an event's supplemental reasoning (flagging it truncated) so the answer
 * text can survive a byte budget. Returns undefined when there is nothing to
 * drop. Shared by `src/tools/timeline.ts` and `src/tools/timeline-filter.ts`.
 */
export function dropEventReasoning(event: TimelineEvent): TimelineEvent | undefined {
  if (event.reasoning === undefined) return undefined;
  const { reasoning: _dropped, ...rest } = event;
  return { ...rest, truncated: true };
}

/**
 * Return a copy of `event` that satisfies `fits`, dropping supplemental
 * reasoning first and then shrinking the answer text on a UTF-8 byte boundary.
 * Returns undefined when no candidate fits.
 */
export function shrinkTimelineEventToFit(
  event: TimelineEvent,
  fits: (candidate: TimelineEvent) => boolean,
): TimelineEvent | undefined {
  if (fits(event)) return event;
  const withoutReasoning: TimelineEvent =
    event.reasoning !== undefined
      ? (() => {
          const { reasoning: _dropped, ...rest } = event;
          return { ...rest, truncated: true };
        })()
      : { ...event, truncated: true };
  if (fits(withoutReasoning)) return withoutReasoning;
  const fitted = fitSerializedString(event.text, (text) =>
    fits({ ...withoutReasoning, text }),
  );
  if (fitted === undefined) return undefined;
  const result: TimelineEvent = { ...withoutReasoning, text: fitted, truncated: true };
  return fits(result) ? result : undefined;
}
