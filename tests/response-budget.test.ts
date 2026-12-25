import { describe, expect, it } from 'vitest';
import { jsonByteLength, truncateToBytes } from '../src/event-projection.js';
import { trimToBudget } from '../src/response-budget.js';

interface BudgetItem {
  sequence: number;
  text: string;
  truncated?: boolean;
}

function sequenceItems(sequences: number[], textLength = 100): BudgetItem[] {
  return sequences.map((sequence) => ({ sequence, text: `${sequence}-${'x'.repeat(textLength)}` }));
}

describe('trimToBudget cursor invariants', () => {
  it('drops trailing items for forward pagination and keeps a non-skipping cursor', () => {
    const items = sequenceItems([1, 2, 3, 4, 5, 6, 7, 8]);
    const kept = trimToBudget(items, {
      maxBytes: 420,
      popBack: true,
      cursorOf: (list) => list.at(-1)?.sequence,
      serialize: (list, cursor) => ({
        items: list,
        nextAfterSequence: cursor ?? 0,
        truncated: true,
      }),
      textOf: (item) => item.text,
      shortenLast: (item, targetBytes) => ({
        ...item,
        text: item.text.slice(0, targetBytes),
        truncated: true,
      }),
    });
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(items.length);
    expect(kept.map((item) => item.sequence)).toEqual(
      Array.from({ length: kept.length }, (_, index) => index + 1),
    );
    const cursor = kept.at(-1)?.sequence ?? 0;
    expect(cursor).toBe(kept.length);
    expect(
      jsonByteLength({
        items: kept,
        nextAfterSequence: cursor,
        truncated: true,
      }),
    ).toBeLessThanOrEqual(420);
    const remaining = items.filter((item) => item.sequence > cursor);
    expect([...kept, ...remaining].map((item) => item.sequence)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it('drops leading items for backward pagination and never skips newer results', () => {
    const items = sequenceItems([11, 12, 13, 14, 15, 16]);
    const kept = trimToBudget(items, {
      maxBytes: 420,
      popFront: true,
      cursorOf: (list) => list[0]?.sequence,
      serialize: (list, cursor) => ({
        items: list,
        nextBeforeSequence: cursor ?? null,
        truncated: true,
      }),
      textOf: (item) => item.text,
      shortenLast: (item, targetBytes) => ({
        ...item,
        text: item.text.slice(0, targetBytes),
        truncated: true,
      }),
    });
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(items.length);
    expect(kept.map((item) => item.sequence)).toEqual(
      Array.from({ length: kept.length }, (_, index) => 17 - kept.length + index),
    );
    expect(kept.at(-1)?.sequence).toBe(16);
    const cursor = kept[0]?.sequence ?? 0;
    expect(cursor).toBe(17 - kept.length);
    expect(
      jsonByteLength({
        items: kept,
        nextBeforeSequence: cursor,
        truncated: true,
      }),
    ).toBeLessThanOrEqual(420);
    const older = items.filter((item) => item.sequence < cursor);
    expect([...older, ...kept].map((item) => item.sequence)).toEqual([
      11, 12, 13, 14, 15, 16,
    ]);
  });

  it('shortens the remaining item instead of dropping the page to zero items', () => {
    const items: BudgetItem[] = [{ sequence: 5, text: 'z'.repeat(800) }];
    const kept = trimToBudget(items, {
      maxBytes: 300,
      popBack: true,
      cursorOf: (list) => list.at(-1)?.sequence,
      serialize: (list, cursor) => ({ items: list, cursor, truncated: true }),
      textOf: (item) => item.text,
      shortenLast: (item, targetBytes) => ({
        ...item,
        text: 'z'.repeat(targetBytes),
        truncated: true,
      }),
    });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.sequence).toBe(5);
    expect(kept[0]?.truncated).toBe(true);
    expect(kept[0]?.text.length ?? 0).toBeGreaterThan(100);
    expect(kept[0]?.text.length ?? 0).toBeLessThan(800);
    expect(
      jsonByteLength({ items: kept, cursor: 5, truncated: true }),
    ).toBeLessThanOrEqual(300);
  });

  it('drops the final item when its text is exhausted and still over budget', () => {
    const items: BudgetItem[] = [{ sequence: 9, text: '' }];
    const kept = trimToBudget(items, {
      maxBytes: 50,
      popBack: true,
      cursorOf: (list) => list.at(-1)?.sequence,
      serialize: (list, cursor) => ({ items: list, cursor, truncated: true }),
      textOf: (item) => item.text,
      shortenLast: (item) => item,
    });
    expect(kept).toEqual([]);
  });
});


describe('v0.5.0 review round 1 serialized-size budget fitting', () => {
  it('fits escape-heavy control chars by actual serialized bytes without wiping the answer', () => {
    const items: BudgetItem[] = [{ sequence: 1, text: '\u0001'.repeat(400) }];
    const kept = trimToBudget(items, {
      maxBytes: 500,
      popBack: true,
      cursorOf: (list) => list.at(-1)?.sequence,
      serialize: (list, cursor) => ({ items: list, cursor, truncated: true }),
      textOf: (item) => item.text,
      shortenLast: (item, targetBytes) => ({
        ...item,
        text: truncateToBytes(item.text, targetBytes).text,
        truncated: true,
      }),
    });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.text.length ?? 0).toBeGreaterThan(0);
    expect(kept[0]?.truncated).toBe(true);
    expect(
      jsonByteLength({ items: kept, cursor: 1, truncated: true }),
    ).toBeLessThanOrEqual(500);
  });

  it('prefers the reasoning-aware shrinker over dropping the final item', () => {
    interface ReasonItem {
      sequence: number;
      text: string;
      reasoning?: string;
      truncated: boolean;
    }
    const items: ReasonItem[] = [
      { sequence: 2, text: '', reasoning: '\n'.repeat(2_000), truncated: false },
    ];
    const kept = trimToBudget(items, {
      maxBytes: 300,
      popBack: true,
      cursorOf: (list) => list.at(-1)?.sequence,
      serialize: (list, cursor) => ({ items: list, cursor, truncated: true }),
      shrinkLastToFit: (item, fits) => {
        if (item.reasoning === undefined) return undefined;
        const { reasoning: _dropped, ...rest } = item;
        const candidate = { ...rest, truncated: true };
        return fits(candidate) ? candidate : undefined;
      },
    });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.sequence).toBe(2);
    expect(kept[0]?.reasoning).toBeUndefined();
    expect(kept[0]?.truncated).toBe(true);
  });
});
