import { jsonByteLength, truncateToBytes, utf8ByteLength } from './event-projection.js';
/**
 * Trim a paginated item list to a canonical JSON byte budget without opening a
 * gap. Items are dropped from the configured end until either the result fits
 * or one item remains, then the remaining item's text is shortened; the last
 * resort drops even that item when its text is exhausted or cannot shrink.
 */
export function trimToBudget(items, options) {
    const { maxBytes, serialize, cursorOf, textOf, shortenLast } = options;
    const popFront = options.popFront === true && options.popBack !== true;
    let kept = [...items];
    const size = (candidate) => jsonByteLength(serialize(candidate, cursorOf(candidate)));
    const drop = (candidate) => popFront ? candidate.slice(1) : candidate.slice(0, -1);
    while (kept.length > 1 && size(kept) > maxBytes) {
        kept = drop(kept);
    }
    while (kept.length > 0 && size(kept) > maxBytes) {
        const index = popFront ? 0 : kept.length - 1;
        const item = kept[index];
        if (item === undefined)
            break;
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
export function shortenEventText(item, targetBytes) {
    return {
        ...item,
        text: truncateToBytes(item.text, targetBytes).text,
        truncated: true,
    };
}
//# sourceMappingURL=response-budget.js.map