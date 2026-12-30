import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jsonByteLength, projectAgentEvent } from '../src/event-projection.js';
import { registerEphemeralSecret } from '../src/redact.js';
import type { EventKind, TimelineEvent } from '../src/event-projection.js';
import {
  MAX_CONTAINS_LENGTH,
  MAX_ECHO_CONTAINS_CHARS,
  MAX_EVENTS_PER_SCAN_PAGE,
  MAX_SCAN_EVENTS,
  MAX_SCAN_PAGES,
  MESSAGE_EVENT_KINDS,
  describeTimelineFilter,
  matchesTimelineFilter,
  scanTimelineBounded,
  validateTimelineFilterArgs,
} from '../src/tools/timeline-filter.js';
import type {
  FetchTimelinePage,
  TimelineFilterArgs,
  TimelineScanPageRequest,
  TimelineScanRawPage,
} from '../src/tools/timeline-filter.js';

const AGT = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const CREATED = '2026-12-29T00:00:00.000Z';

interface RawEvent {
  id: string;
  sequence: number;
  event_kind: EventKind;
  agent_id: string;
  created_at: string;
  content_blocks: Array<{ type: string; text?: string }>;
}

function rawEvent(
  sequence: number,
  kind: EventKind,
  text: string,
  blocks?: Array<{ type: string; text?: string }>,
): RawEvent {
  return {
    id: `evt_${String(sequence).padStart(26, '0')}`,
    sequence,
    event_kind: kind,
    agent_id: AGT,
    created_at: CREATED,
    content_blocks: blocks ?? [{ type: 'text', text }],
  };
}

function projected(sequence: number, kind: EventKind, text: string): TimelineEvent {
  return projectAgentEvent(rawEvent(sequence, kind, text), 4_096);
}

interface PagerOptions {
  intercept?: (
    request: TimelineScanPageRequest,
    index: number,
    base: TimelineScanRawPage,
  ) => TimelineScanRawPage;
}

/** Realistic in-memory pager mirroring the @omnara/sdk@0.1.67 event cursors. */
function createLogPager(rawEvents: readonly RawEvent[], options: PagerOptions = {}) {
  const sorted = [...rawEvents].sort((a, b) => a.sequence - b.sequence);
  const requests: TimelineScanPageRequest[] = [];
  const fetchPage: FetchTimelinePage = async (request) => {
    const index = requests.length;
    requests.push(request);
    const cursor = request.cursor ?? 0;
    let page: TimelineScanRawPage;
    if (request.direction === 'backward') {
      const eligible = sorted.filter((event) => cursor === 0 || event.sequence < cursor);
      const slice = eligible.slice(Math.max(0, eligible.length - request.limit));
      const oldest = slice[0];
      if (oldest === undefined) {
        page = { events: [], nextBeforeSequence: null, hasMore: false };
      } else {
        const hasOlder = sorted.some((event) => event.sequence < oldest.sequence);
        const more = slice.length === request.limit && hasOlder;
        page = {
          events: slice,
          nextBeforeSequence: more ? oldest.sequence : null,
          hasMore: more,
        };
      }
    } else {
      const eligible = sorted.filter((event) => event.sequence > cursor);
      const slice = eligible.slice(0, request.limit);
      const newest = slice[slice.length - 1];
      const newestSequence = newest === undefined ? cursor : newest.sequence;
      const hasMore =
        slice.length === request.limit &&
        sorted.some((event) => event.sequence > newestSequence);
      page = { events: slice, nextAfterSequence: newestSequence, hasMore };
    }
    return options.intercept ? options.intercept(request, index, page) : page;
  };
  return { fetchPage, requests };
}

const MESSAGES: TimelineFilterArgs = { eventKinds: [...MESSAGE_EVENT_KINDS] };

function conversationLog(count: number): RawEvent[] {
  const events: RawEvent[] = [];
  for (let sequence = 1; sequence <= count; sequence += 1) {
    if (sequence === 1) events.push(rawEvent(sequence, 'agent_input', 'first question'));
    else if (sequence === 2) events.push(rawEvent(sequence, 'model_output', 'first answer'));
    else if (sequence === 4) events.push(rawEvent(sequence, 'agent_input', 'second question'));
    else if (sequence === 6) events.push(rawEvent(sequence, 'model_output', 'second answer'));
    else if (sequence === 8) events.push(rawEvent(sequence, 'agent_input', 'third question'));
    else events.push(rawEvent(sequence, 'tool_result', `tool output ${sequence}`));
  }
  return events;
}

describe('constants', () => {
  it('exports the documented scan and filter caps', () => {
    expect(MAX_SCAN_PAGES).toBe(10);
    expect(MAX_SCAN_EVENTS).toBe(500);
    expect(MAX_CONTAINS_LENGTH).toBe(200);
    expect(MAX_EVENTS_PER_SCAN_PAGE).toBe(100);
    expect(MESSAGE_EVENT_KINDS).toEqual(['agent_input', 'model_output']);
    expect(MAX_ECHO_CONTAINS_CHARS).toBeLessThanOrEqual(MAX_CONTAINS_LENGTH);
  });
});

describe('timeline-filter module purity', () => {
  const source = readFileSync(
    join(import.meta.dirname, '..', 'src', 'tools', 'timeline-filter.ts'),
    'utf8',
  );

  it('imports only pure local helpers (no Cordis, dsh-tools, SDK, node, or config)', () => {
    const specifiers = [...source.matchAll(/from ['"]([^'"]+)['"]/gu)].map((match) => match[1]);
    expect([...new Set(specifiers)].sort()).toEqual([
      '../event-projection.js',
      '../redact.js',
      '../response-budget.js',
    ]);
    expect(source).not.toMatch(/import\(/u);
    expect(source).not.toMatch(/\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b/u);
    expect(source).not.toMatch(/\bprocess\./u);
  });
});

describe('validateTimelineFilterArgs', () => {
  it('returns an empty filter when no filters are supplied', () => {
    expect(validateTimelineFilterArgs({})).toEqual({});
    expect(validateTimelineFilterArgs({ view: 'events' })).toEqual({});
    expect(
      validateTimelineFilterArgs({
        view: 'turns',
        eventKinds: undefined,
        contains: undefined,
      }),
    ).toEqual({});
  });

  it('accepts unique valid event kinds on events and turn_events views', () => {
    expect(
      validateTimelineFilterArgs({ view: 'events', eventKinds: ['model_output', 'agent_input'] }),
    ).toEqual({ eventKinds: ['model_output', 'agent_input'] });
    expect(validateTimelineFilterArgs({ view: 'turn_events', eventKinds: ['tool_result'] })).toEqual(
      { eventKinds: ['tool_result'] },
    );
    expect(
      validateTimelineFilterArgs({
        eventKinds: ['agent_input', 'model_output', 'tool_result', 'context_checkpoint'],
      }),
    ).toEqual({
      eventKinds: ['agent_input', 'model_output', 'tool_result', 'context_checkpoint'],
    });
  });

  it('trims contains and keeps it on events, turn_events, and messages views', () => {
    expect(validateTimelineFilterArgs({ view: 'events', contains: '  Message  ' })).toEqual({
      contains: 'Message',
    });
    expect(validateTimelineFilterArgs({ view: 'turn_events', contains: ' ok ' })).toEqual({
      contains: 'ok',
    });
    expect(validateTimelineFilterArgs({ view: 'messages', contains: 'ok' })).toEqual({
      eventKinds: ['agent_input', 'model_output'],
      contains: 'ok',
    });
    expect(validateTimelineFilterArgs({ contains: 'ok' })).toEqual({ contains: 'ok' });
  });

  it('materializes the messages view preset eventKinds', () => {
    expect(validateTimelineFilterArgs({ view: 'messages' })).toEqual({
      eventKinds: ['agent_input', 'model_output'],
    });
    expect(validateTimelineFilterArgs({ view: 'messages', eventKinds: undefined })).toEqual({
      eventKinds: ['agent_input', 'model_output'],
    });
  });

  it('accepts contains at exactly 200 characters after trimming', () => {
    expect(validateTimelineFilterArgs({ contains: ` ${'x'.repeat(MAX_CONTAINS_LENGTH)} ` })).toEqual(
      { contains: 'x'.repeat(MAX_CONTAINS_LENGTH) },
    );
  });

  it.each([
    ['non-array string', 'model_output'],
    ['null', null],
    ['number', 7],
    ['object', { kind: 'model_output' }],
  ])('rejects %s eventKinds', (_label, eventKinds) => {
    expect(() => validateTimelineFilterArgs({ eventKinds })).toThrow(
      /eventKinds must be an array of unique event kinds\./u,
    );
  });

  it('rejects an empty eventKinds array', () => {
    expect(() => validateTimelineFilterArgs({ eventKinds: [] })).toThrow(
      /eventKinds must contain at least one event kind\./u,
    );
  });

  it('rejects unknown eventKinds members', () => {
    expect(() =>
      validateTimelineFilterArgs({ eventKinds: ['model_output', 'assistant_message'] }),
    ).toThrow(/eventKinds must contain only agent_input, model_output, tool_result, or context_checkpoint\./u);
    expect(() => validateTimelineFilterArgs({ eventKinds: [7] })).toThrow(
      /eventKinds must contain only/u,
    );
  });

  it('rejects duplicate eventKinds', () => {
    expect(() =>
      validateTimelineFilterArgs({ eventKinds: ['model_output', 'model_output'] }),
    ).toThrow(/eventKinds must not contain duplicates\./u);
  });

  it('rejects non-string, blank, whitespace-only, and oversized contains', () => {
    expect(() => validateTimelineFilterArgs({ contains: 42 })).toThrow(
      /contains must be a string of 1 to 200 characters\./u,
    );
    expect(() => validateTimelineFilterArgs({ contains: '' })).toThrow(
      /contains must not be blank or whitespace-only\./u,
    );
    expect(() => validateTimelineFilterArgs({ contains: '   \t\n  ' })).toThrow(
      /contains must not be blank or whitespace-only\./u,
    );
    expect(() => validateTimelineFilterArgs({ contains: 'x'.repeat(MAX_CONTAINS_LENGTH + 1) })).toThrow(
      /contains must be 1 to 200 characters after trimming\./u,
    );
  });

  it('rejects eventKinds with the messages view', () => {
    expect(() =>
      validateTimelineFilterArgs({ view: 'messages', eventKinds: ['model_output'] }),
    ).toThrow(
      /eventKinds is not supported with the messages view; use the events view for custom eventKinds\./u,
    );
  });

  it('rejects eventKinds and contains on turns, event, and trace views', () => {
    for (const view of ['turns', 'event', 'trace'] as const) {
      expect(() =>
        validateTimelineFilterArgs({ view, eventKinds: ['model_output'] }),
      ).toThrow(/eventKinds is only supported with the events and turn_events views\./u);
      expect(() => validateTimelineFilterArgs({ view, contains: 'hello' })).toThrow(
        /contains is only supported with the events, turn_events, and messages views\./u,
      );
    }
  });

  it('rejects unknown views without echoing the value', () => {
    expect(() => validateTimelineFilterArgs({ view: 'mystery' })).toThrow(
      /view must be one of events, messages, turns, turn_events, event, or trace\./u,
    );
  });

  it('never echoes rejected values or secrets in validation errors', () => {
    const secret = 'sk-live-VALIDATION-SECRET-0123456789';
    const calls: Array<() => unknown> = [
      () => validateTimelineFilterArgs({ contains: `${secret}${'x'.repeat(MAX_CONTAINS_LENGTH)}` }),
      () => validateTimelineFilterArgs({ contains: secret.padEnd(MAX_CONTAINS_LENGTH + 1, 'x') }),
      () => validateTimelineFilterArgs({ contains: secret.padStart(MAX_CONTAINS_LENGTH + 1, 'x') }),
      () => validateTimelineFilterArgs({ eventKinds: [secret] }),
      () => validateTimelineFilterArgs({ view: secret }),
    ];
    for (const call of calls) {
      let message = '';
      try {
        call();
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message.length).toBeGreaterThan(0);
      expect(message).not.toContain(secret);
      expect(message).not.toContain('sk-live');
    }
  });

  it('throws Omnara-compatible invalid-argument errors (name + code)', () => {
    let thrown: unknown;
    try {
      validateTimelineFilterArgs({ eventKinds: [] });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
  });
});

describe('matchesTimelineFilter', () => {
  it('matches everything when the filter is empty', () => {
    expect(matchesTimelineFilter(projected(1, 'tool_result', 'x'), {})).toBe(true);
  });

  it('filters by eventKinds membership', () => {
    const filter: TimelineFilterArgs = { eventKinds: ['agent_input', 'model_output'] };
    expect(matchesTimelineFilter(projected(1, 'model_output', 'hi'), filter)).toBe(true);
    expect(matchesTimelineFilter(projected(1, 'agent_input', 'hi'), filter)).toBe(true);
    expect(matchesTimelineFilter(projected(1, 'tool_result', 'hi'), filter)).toBe(false);
    expect(matchesTimelineFilter(projected(1, 'context_checkpoint', 'hi'), filter)).toBe(false);
  });

  it('matches contains case-insensitively on projected text only', () => {
    const event = projected(1, 'model_output', 'Deploy READY now');
    expect(matchesTimelineFilter(event, { contains: 'deploy ready' })).toBe(true);
    expect(matchesTimelineFilter(event, { contains: 'READY' })).toBe(true);
    expect(matchesTimelineFilter(event, { contains: 'missing' })).toBe(false);
  });

  it('requires eventKinds AND contains to match together', () => {
    const event = projected(1, 'tool_result', 'deploy ready');
    expect(matchesTimelineFilter(event, { eventKinds: ['model_output'], contains: 'deploy' })).toBe(
      false,
    );
    expect(
      matchesTimelineFilter(event, { eventKinds: ['tool_result'], contains: 'deploy' }),
    ).toBe(true);
  });

  it('isolates reasoning unless includeReasoning is true', () => {
    const raw = rawEvent(7, 'model_output', 'answer text', [
      { type: 'text', text: 'answer text' },
      { type: 'reasoning', text: 'scratchpad SECRET_PLAN' },
    ]);
    const withReasoning = projectAgentEvent(raw, 4_096, { includeReasoning: true });
    expect(withReasoning.reasoning).toContain('SECRET_PLAN');

    expect(matchesTimelineFilter(withReasoning, { contains: 'secret_plan' }, false)).toBe(false);
    expect(matchesTimelineFilter(withReasoning, { contains: 'secret_plan' })).toBe(false);
    expect(matchesTimelineFilter(withReasoning, { contains: 'secret_plan' }, true)).toBe(true);
    expect(matchesTimelineFilter(withReasoning, { contains: 'answer' }, true)).toBe(true);
    expect(
      matchesTimelineFilter(
        withReasoning,
        { eventKinds: ['agent_input'], contains: 'secret_plan' },
        true,
      ),
    ).toBe(false);
    expect(matchesTimelineFilter(projected(8, 'model_output', 'answer'), { contains: 'plan' }, true)).toBe(
      false,
    );
  });

  it('never treats contains as a secret oracle on already-redacted projected text', () => {
    const secret = 'sk-live-SUPERSECRET0123456789';
    const raw = rawEvent(3, 'model_output', `Authorization: Bearer ${secret}`);
    const redacted = projectAgentEvent(raw, 4_096);
    expect(redacted.text).toContain('Bearer [REDACTED]');
    expect(redacted.text).not.toContain(secret);

    for (const needle of ['sk-', 'sk-live', 'SUPERSECRET', '0123456789', 'Bearer sk-live']) {
      expect(matchesTimelineFilter(redacted, { contains: needle })).toBe(false);
    }
    expect(matchesTimelineFilter(redacted, { contains: 'bearer [redacted]' })).toBe(true);
  });
});

describe('describeTimelineFilter safe echoing', () => {
  it('summarizes filters without filters', () => {
    expect(describeTimelineFilter({})).toBe('no filters');
  });

  it('summarizes eventKinds and trimmed contains', () => {
    expect(describeTimelineFilter({ eventKinds: ['agent_input', 'model_output'] })).toBe(
      'eventKinds: agent_input, model_output',
    );
    expect(describeTimelineFilter({ contains: '  hello  ' })).toBe('contains: "hello"');
    expect(
      describeTimelineFilter({ eventKinds: ['agent_input'], contains: 'hello' }),
    ).toBe('eventKinds: agent_input; contains: "hello"');
  });

  it('redacts secrets in echoed contains', () => {
    const secret = 'sk-live-DESCRIBE-SECRET-0123456789';
    const summary = describeTimelineFilter({ contains: `Authorization: Bearer ${secret}` });
    expect(summary).not.toContain(secret);
    expect(summary).not.toContain('sk-live');
    expect(summary).toContain('[REDACTED]');
  });

  it('redacts long ephemeral secrets before clipping the echoed contains', () => {
    const ephemeral = `device-code-${'Z'.repeat(70)}`;
    const dispose = registerEphemeralSecret(ephemeral);
    try {
      const summary = describeTimelineFilter({ contains: `x${ephemeral}` });
      expect(summary).toBe('contains: "x[REDACTED]"');
      expect(summary).not.toContain('ZZZZ');
      expect(summary).not.toContain(ephemeral);
    } finally {
      dispose();
    }
  });

  it('clips echoed contains without splitting surrogate pairs', () => {
    const ascii = describeTimelineFilter({ contains: 'x'.repeat(MAX_CONTAINS_LENGTH) });
    expect(ascii).toBe(`contains: "${`x`.repeat(MAX_ECHO_CONTAINS_CHARS - 1)}…"`);
    expect(ascii.length).toBeLessThan(MAX_CONTAINS_LENGTH);

    const astral = 'a'.repeat(MAX_ECHO_CONTAINS_CHARS - 2) + '😀'.repeat(10);
    const summary = describeTimelineFilter({ contains: astral });
    expect(summary.endsWith('…"')).toBe(true);
    expect(summary).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    expect(summary).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
    const echoed = summary.slice('contains: "'.length, -2);
    expect([...echoed].every((char) => char === 'a' || char === '…' || char === '😀')).toBe(true);
    expect(echoed.length).toBeLessThanOrEqual(MAX_ECHO_CONTAINS_CHARS);
  });
});

describe('scanTimelineBounded', () => {
  it('returns a clean end_of_log result for an empty log', async () => {
    const { fetchPage, requests } = createLogPager([]);
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { contains: 'anything' },
      limit: 5,
    });
    expect(result).toMatchObject({
      events: [],
      latestOverallSequence: null,
      scannedEvents: 0,
      scannedPages: 1,
      partial: false,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
    });
    expect(result.nextAfterSequence).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ direction: 'backward', cursor: 0, limit: 100 });
  });

  it('scans backward from latest and returns matched events chronologically (newest last)', async () => {
    const log = conversationLog(12);
    const { fetchPage, requests } = createLogPager(log);
    const result = await scanTimelineBounded({ fetchPage, filter: MESSAGES, limit: 2 });
    expect(result.stopReason).toBe('limit_reached');
    expect(result.partial).toBe(false);
    expect(result.events.map((event) => event.sequence)).toEqual([6, 8]);
    expect(result.events.map((event) => event.eventKind)).toEqual([
      'model_output',
      'agent_input',
    ]);
    expect(result.events.map((event) => event.text)).toEqual(['second answer', 'third question']);
    expect(result.events.at(-1)?.sequence).toBe(8);
    expect(result.latestOverallSequence).toBe(12);
    expect(result.scannedPages).toBe(1);
    expect(result.scannedEvents).toBe(7);
    expect(result.nextBeforeSequence).toBe(6);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ direction: 'backward', cursor: 0, limit: 100 });
  });

  it('stops at the beginning of the log with nextBeforeSequence null', async () => {
    const { fetchPage } = createLogPager(conversationLog(12));
    const result = await scanTimelineBounded({ fetchPage, filter: MESSAGES, limit: 50 });
    expect(result.stopReason).toBe('end_of_log');
    expect(result.partial).toBe(false);
    expect(result.events.map((event) => event.sequence)).toEqual([1, 2, 4, 6, 8]);
    expect(result.nextBeforeSequence).toBeNull();
    expect(result.scannedEvents).toBe(12);
    expect(result.scannedPages).toBe(1);
    expect(result.latestOverallSequence).toBe(12);
  });

  it('keeps the newest pageLimit events when a backward page over-returns', async () => {
    const log = Array.from({ length: 150 }, (_, index) =>
      rawEvent(index + 1, 'model_output', `answer ${index + 1}`),
    );
    let calls = 0;
    const overReturning: FetchTimelinePage = async (request) => {
      calls += 1;
      expect(request.direction).toBe('backward');
      expect(request.limit).toBe(100);
      return { events: log, nextBeforeSequence: null, hasMore: false };
    };
    const result = await scanTimelineBounded({
      fetchPage: overReturning,
      filter: MESSAGES,
      limit: 2,
    });
    expect(calls).toBe(1);
    expect(result.events.map((event) => event.sequence)).toEqual([149, 150]);
    expect(result.events.map((event) => event.text)).toEqual(['answer 149', 'answer 150']);
    expect(result.latestOverallSequence).toBe(150);
    expect(result.nextBeforeSequence).toBe(149);
    expect(result.stopReason).toBe('limit_reached');
    expect(result.scannedEvents).toBe(2);

    const { fetchPage: pager } = createLogPager(log);
    const next = await scanTimelineBounded({
      fetchPage: pager,
      filter: MESSAGES,
      limit: 2,
      startCursor: result.nextBeforeSequence ?? 0,
    });
    expect(next.events.map((event) => event.sequence)).toEqual([147, 148]);
    expect(next.nextBeforeSequence).toBe(147);
  });

  it('keeps the oldest pageLimit events when a forward page over-returns', async () => {
    const log = Array.from({ length: 150 }, (_, index) =>
      rawEvent(index + 1, 'model_output', `answer ${index + 1}`),
    );
    let calls = 0;
    const overReturning: FetchTimelinePage = async (request) => {
      calls += 1;
      expect(request.direction).toBe('forward');
      expect(request.limit).toBe(100);
      return { events: log, nextAfterSequence: 150, hasMore: false };
    };
    const result = await scanTimelineBounded({
      fetchPage: overReturning,
      direction: 'forward',
      filter: MESSAGES,
      limit: 2,
    });
    expect(calls).toBe(1);
    expect(result.events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(result.events.map((event) => event.text)).toEqual(['answer 1', 'answer 2']);
    expect(result.latestOverallSequence).toBeNull();
    expect(result.nextAfterSequence).toBe(2);
    expect(result.stopReason).toBe('limit_reached');
    expect(result.scannedEvents).toBe(2);
  });

  it('reports the oldest inspected boundary for a backward over-returned page that hits scan_cap', async () => {
    const log = Array.from({ length: 150 }, (_, index) =>
      rawEvent(index + 1, 'tool_result', `tool ${index + 1}`),
    );
    const fetchPage: FetchTimelinePage = async () => ({
      events: log,
      nextBeforeSequence: 1,
      hasMore: true,
    });
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { eventKinds: ['model_output'] },
      limit: 5,
      maxPages: 1,
    });
    expect(result.events).toEqual([]);
    expect(result.stopReason).toBe('scan_cap');
    expect(result.scannedEvents).toBe(100);
    expect(result.latestOverallSequence).toBe(150);
    expect(result.nextBeforeSequence).toBe(51);
  });

  it('isolates reasoning content at the scan level unless includeReasoning is true', async () => {
    const log = [
      rawEvent(1, 'agent_input', 'question'),
      rawEvent(5, 'model_output', 'answer text', [
        { type: 'text', text: 'answer text' },
        { type: 'reasoning', text: 'scratchpad SECRET_PLAN' },
      ]),
    ];
    const { fetchPage } = createLogPager(log);

    const withoutReasoning = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 5,
    });
    const answerEvent = withoutReasoning.events.find((event) => event.sequence === 5);
    expect(answerEvent?.text).toBe('answer text');
    expect(answerEvent?.reasoning).toBeUndefined();
    expect(answerEvent !== undefined && 'reasoning' in answerEvent).toBe(false);

    const hiddenMatch = await scanTimelineBounded({
      fetchPage,
      filter: { contains: 'secret_plan' },
      limit: 5,
    });
    expect(hiddenMatch.events).toEqual([]);
    expect(hiddenMatch.stopReason).toBe('end_of_log');

    const withReasoning = await scanTimelineBounded({
      fetchPage,
      filter: { contains: 'secret_plan' },
      limit: 5,
      includeReasoning: true,
    });
    expect(withReasoning.events.map((event) => event.sequence)).toEqual([5]);
    expect(withReasoning.events[0]?.reasoning).toContain('SECRET_PLAN');
  });

  it('never matches contains against raw unredacted event content during a scan', async () => {
    const secret = 'sk-live-SCAN-SECRET-0123456789';
    const log = [
      rawEvent(1, 'model_output', `Authorization: Bearer ${secret}`),
      rawEvent(2, 'agent_input', 'plain question'),
    ];
    const { fetchPage } = createLogPager(log);
    for (const needle of ['sk-', 'sk-live', 'SCAN-SECRET', '0123456789']) {
      const result = await scanTimelineBounded({
        fetchPage,
        filter: { contains: needle },
        limit: 5,
      });
      expect(result.events).toEqual([]);
      expect(result.stopReason).toBe('end_of_log');
    }
    const redactedMatch = await scanTimelineBounded({
      fetchPage,
      filter: { contains: 'bearer [redacted]' },
      limit: 5,
    });
    expect(redactedMatch.events.map((event) => event.sequence)).toEqual([1]);
    expect(redactedMatch.events[0]?.text).toBe('Authorization: Bearer [REDACTED]');
  });

  it('materializes the messages preset so a validated messages filter skips tool_result events', async () => {
    const log = [
      rawEvent(1, 'agent_input', 'question'),
      rawEvent(2, 'model_output', 'answer'),
      rawEvent(3, 'tool_result', 'tool noise'),
    ];
    const { fetchPage } = createLogPager(log);
    const filter = validateTimelineFilterArgs({ view: 'messages' });
    expect(filter).toEqual({ eventKinds: ['agent_input', 'model_output'] });
    const result = await scanTimelineBounded({ fetchPage, filter, limit: 1 });
    expect(result.events.map((event) => event.sequence)).toEqual([2]);
    expect(result.stopReason).toBe('limit_reached');
    expect(result.latestOverallSequence).toBe(3);
  });

  it('honors an explicit backward start cursor and reports unknown latestOverallSequence', async () => {
    const { fetchPage, requests } = createLogPager(conversationLog(12));
    const result = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 1,
      startCursor: 8,
    });
    expect(requests[0]).toMatchObject({ direction: 'backward', cursor: 8, limit: 100 });
    expect(result.events.map((event) => event.sequence)).toEqual([6]);
    expect(result.stopReason).toBe('limit_reached');
    expect(result.latestOverallSequence).toBeNull();
    expect(result.nextBeforeSequence).toBe(6);
  });

  it('scans forward from afterSequence and returns chronological matches with an after cursor', async () => {
    const { fetchPage, requests } = createLogPager(conversationLog(12));
    const result = await scanTimelineBounded({
      fetchPage,
      direction: 'forward',
      filter: MESSAGES,
      limit: 2,
    });
    expect(requests[0]).toMatchObject({ direction: 'forward', cursor: 0, limit: 100 });
    expect(result.events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(result.stopReason).toBe('limit_reached');
    expect(result.partial).toBe(false);
    expect(result.latestOverallSequence).toBeNull();
    expect(result.nextBeforeSequence).toBeUndefined();
    expect(result.nextAfterSequence).toBe(2);
    expect(result.scannedEvents).toBe(2);
    expect(result.scannedPages).toBe(1);
  });

  it('continues a forward scan from an explicit after cursor', async () => {
    const { fetchPage, requests } = createLogPager(conversationLog(12));
    const result = await scanTimelineBounded({
      fetchPage,
      direction: 'forward',
      startCursor: 2,
      filter: MESSAGES,
      limit: 2,
    });
    expect(requests[0]).toMatchObject({ direction: 'forward', cursor: 2, limit: 100 });
    expect(result.events.map((event) => event.sequence)).toEqual([4, 6]);
    expect(result.latestOverallSequence).toBeNull();
    expect(result.nextAfterSequence).toBe(6);
  });

  it('stops cleanly at the end of the log in the forward direction', async () => {
    const { fetchPage } = createLogPager(conversationLog(5));
    const result = await scanTimelineBounded({
      fetchPage,
      direction: 'forward',
      filter: MESSAGES,
      limit: 10,
    });
    expect(result.events.map((event) => event.sequence)).toEqual([1, 2, 4]);
    expect(result.stopReason).toBe('end_of_log');
    expect(result.partial).toBe(false);
    expect(result.scannedEvents).toBe(5);
    expect(result.nextAfterSequence).toBeNull();
    expect(result.nextBeforeSequence).toBeUndefined();
  });

  it('signals end_of_log with a null cursor in both scan directions', async () => {
    const { fetchPage: back } = createLogPager(conversationLog(5));
    const backward = await scanTimelineBounded({ fetchPage: back, filter: MESSAGES, limit: 10 });
    const { fetchPage: fwd } = createLogPager(conversationLog(5));
    const forward = await scanTimelineBounded({
      fetchPage: fwd,
      direction: 'forward',
      filter: MESSAGES,
      limit: 10,
    });
    expect(backward.stopReason).toBe('end_of_log');
    expect(forward.stopReason).toBe('end_of_log');
    expect(backward.nextBeforeSequence).toBeNull();
    expect(forward.nextAfterSequence).toBeNull();
    expect(backward.nextAfterSequence).toBeUndefined();
    expect(forward.nextBeforeSequence).toBeUndefined();
  });

  it('paginates with min(MAX_EVENTS_PER_SCAN_PAGE, remaining scan budget) and forwards signal', async () => {
    const log = Array.from({ length: 260 }, (_, index) =>
      rawEvent(index + 1, 'tool_result', `tool ${index + 1}`),
    );
    const controller = new AbortController();
    const { fetchPage, requests } = createLogPager(log);
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { eventKinds: ['model_output'] },
      limit: 3,
      signal: controller.signal,
      maxPages: 3,
      maxScanEvents: 250,
    });
    expect(requests.map((request) => request.limit)).toEqual([100, 100, 50]);
    expect(requests.map((request) => request.direction)).toEqual([
      'backward',
      'backward',
      'backward',
    ]);
    expect(requests.map((request) => request.cursor)).toEqual([0, 161, 61]);
    expect(requests.every((request) => request.signal === controller.signal)).toBe(true);
    expect(result.stopReason).toBe('scan_cap');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(3);
    expect(result.scannedEvents).toBe(250);
    expect(result.events).toEqual([]);
    expect(result.nextBeforeSequence).toBe(11);
    expect(result.latestOverallSequence).toBe(260);
  });

  it('stops with scan_cap after maxPages and keeps a gap-free continuation cursor', async () => {
    const log = Array.from({ length: 150 }, (_, index) =>
      rawEvent(index + 1, 'tool_result', `tool ${index + 1}`),
    );
    log[9] = rawEvent(10, 'model_output', 'buried answer');
    const { fetchPage } = createLogPager(log);
    const first = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 2,
      maxPages: 1,
    });
    expect(first.stopReason).toBe('scan_cap');
    expect(first.partial).toBe(true);
    expect(first.scannedPages).toBe(1);
    expect(first.scannedEvents).toBe(100);
    expect(first.events).toEqual([]);
    expect(first.nextBeforeSequence).toBe(51);
    expect(first.latestOverallSequence).toBe(150);

    const second = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 2,
      startCursor: first.nextBeforeSequence ?? 0,
    });
    expect(second.events.map((event) => event.sequence)).toEqual([10]);
    expect(second.stopReason).toBe('end_of_log');
    expect(second.nextBeforeSequence).toBeNull();
  });

  it('never skips matched events across continuations on a busy 120-event log', async () => {
    const log: RawEvent[] = [];
    for (let sequence = 1; sequence <= 120; sequence += 1) {
      if (sequence % 20 === 10) log.push(rawEvent(sequence, 'model_output', `answer ${sequence}`));
      else if (sequence % 20 === 5) log.push(rawEvent(sequence, 'agent_input', `input ${sequence}`));
      else log.push(rawEvent(sequence, 'tool_result', `tool output ${sequence}`));
    }
    const expectedMessages = log
      .filter((event) => MESSAGE_EVENT_KINDS.includes(event.event_kind as never))
      .map((event) => event.sequence);
    expect(expectedMessages).toHaveLength(12);

    const { fetchPage } = createLogPager(log);
    const first = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 3,
      maxScanEvents: 30,
    });
    expect(first.stopReason).toBe('scan_cap');
    expect(first.partial).toBe(true);
    expect(first.scannedPages).toBe(1);
    expect(first.scannedEvents).toBe(30);
    expect(first.events.map((event) => event.sequence)).toEqual([105, 110]);
    expect(first.latestOverallSequence).toBe(120);
    expect(first.nextBeforeSequence).toBe(91);

    const results = [first];
    let cursor = first.nextBeforeSequence ?? 0;
    let guard = 0;
    while (guard < 10) {
      guard += 1;
      const next = await scanTimelineBounded({
        fetchPage,
        filter: MESSAGES,
        limit: 3,
        startCursor: cursor,
      });
      results.push(next);
      if (next.events.at(-1) !== undefined) {
        expect(next.events.map((event) => event.sequence)).toEqual(
          [...next.events.map((event) => event.sequence)].sort((a, b) => a - b),
        );
      }
      if (next.stopReason === 'end_of_log' || next.nextBeforeSequence === null) break;
      cursor = next.nextBeforeSequence ?? 0;
    }
    expect(guard).toBeLessThan(10);

    const delivered = results.flatMap((result) => result.events.map((event) => event.sequence));
    expect(delivered).toHaveLength(expectedMessages.length);
    expect([...delivered].sort((a, b) => a - b)).toEqual(expectedMessages);
    expect(new Set(delivered).size).toBe(delivered.length);
    expect(results.at(-1)?.stopReason).toBe('end_of_log');
    expect(results.every((result) => result.latestOverallSequence === null || result === first)).toBe(
      true,
    );
  });

  it('stops with timeout_budget when the injected clock crosses the deadline before the next fetch', async () => {
    const log = Array.from({ length: 150 }, (_, index) =>
      rawEvent(index + 1, 'tool_result', `tool ${index + 1}`),
    );
    const { fetchPage, requests } = createLogPager(log);
    const times = [0, 0, 30_000];
    let index = 0;
    const now = () => times[Math.min(index++, times.length - 1)] ?? 0;
    const result = await scanTimelineBounded({
      fetchPage,
      now,
      deadlineMs: 30_000,
      filter: { eventKinds: ['model_output'] },
      limit: 1,
    });
    expect(requests).toHaveLength(1);
    expect(result.stopReason).toBe('timeout_budget');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(1);
    expect(result.scannedEvents).toBe(100);
    expect(result.events).toEqual([]);
    expect(result.nextBeforeSequence).toBe(51);
    expect(result.latestOverallSequence).toBe(150);
  });

  it('checks the deadline before the first fetch', async () => {
    const { fetchPage, requests } = createLogPager([rawEvent(1, 'model_output', 'hi')]);
    const result = await scanTimelineBounded({
      fetchPage,
      now: () => 0,
      deadlineMs: 0,
      limit: 1,
    });
    expect(requests).toHaveLength(0);
    expect(result).toMatchObject({
      events: [],
      stopReason: 'timeout_budget',
      partial: true,
      scannedPages: 0,
      scannedEvents: 0,
    });
    expect(result.nextBeforeSequence).toBe(0);
  });

  it('stops with cursor_stalled when the server repeats the requested cursor', async () => {
    const page: RawEvent[] = [
      rawEvent(1, 'model_output', 'a'),
      rawEvent(2, 'model_output', 'b'),
      rawEvent(3, 'tool_result', 'c'),
    ];
    let calls = 0;
    const fetchPage: FetchTimelinePage = async (request) => {
      calls += 1;
      return { events: page, nextBeforeSequence: request.cursor ?? 0, hasMore: true };
    };
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { eventKinds: ['agent_input'] },
      limit: 5,
    });
    expect(calls).toBe(1);
    expect(result.stopReason).toBe('cursor_stalled');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(1);
    expect(result.scannedEvents).toBe(3);
    expect(result.events).toEqual([]);
    expect(result.nextBeforeSequence).toBe(1);
    expect(result.latestOverallSequence).toBe(3);
  });

  it('stops with cursor_stalled when a later page does not advance the cursor', async () => {
    const pages: Record<number, TimelineScanRawPage> = {
      0: {
        events: [rawEvent(3, 'tool_result', 'c')],
        nextBeforeSequence: 3,
        hasMore: true,
      },
      3: {
        events: [rawEvent(2, 'tool_result', 'b')],
        nextBeforeSequence: 3,
        hasMore: true,
      },
    };
    let calls = 0;
    const fetchPage: FetchTimelinePage = async (request) => {
      const page = pages[request.cursor ?? 0];
      calls += 1;
      if (page === undefined) throw new Error(`unexpected cursor ${String(request.cursor)}`);
      return page;
    };
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { eventKinds: ['agent_input'] },
      limit: 5,
    });
    expect(calls).toBe(2);
    expect(result.stopReason).toBe('cursor_stalled');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(2);
    expect(result.scannedEvents).toBe(2);
    expect(result.nextBeforeSequence).toBe(2);
  });

  it('stops with cursor_stalled on an empty page that still advertises a next cursor', async () => {
    let calls = 0;
    const fetchPage: FetchTimelinePage = async () => {
      calls += 1;
      return { events: [], nextBeforeSequence: 4, hasMore: true };
    };
    const result = await scanTimelineBounded({ fetchPage, limit: 5 });
    expect(calls).toBe(1);
    expect(result.stopReason).toBe('cursor_stalled');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(1);
    expect(result.scannedEvents).toBe(0);
    expect(result.events).toEqual([]);
    expect(result.nextBeforeSequence).toBe(0);
  });

  it('stops with cursor_stalled when the server advertises more without a usable cursor', async () => {
    let calls = 0;
    const fetchPage: FetchTimelinePage = async () => {
      calls += 1;
      return {
        events: [rawEvent(2, 'tool_result', 'b')],
        nextBeforeSequence: null,
        hasMore: true,
      };
    };
    const result = await scanTimelineBounded({
      fetchPage,
      filter: { eventKinds: ['agent_input'] },
      limit: 5,
    });
    expect(calls).toBe(1);
    expect(result.stopReason).toBe('cursor_stalled');
  });

  it('treats an empty forward page with an unchanged cursor as end_of_log', async () => {
    let calls = 0;
    const fetchPage: FetchTimelinePage = async (request) => {
      calls += 1;
      return { events: [], nextAfterSequence: request.cursor ?? 0, hasMore: false };
    };
    const result = await scanTimelineBounded({ fetchPage, direction: 'forward', limit: 5 });
    expect(calls).toBe(1);
    expect(result.stopReason).toBe('end_of_log');
    expect(result.partial).toBe(false);
    expect(result.nextAfterSequence).toBeNull();
  });

  it('stops with cursor_stalled on an empty forward page that still advertises more', async () => {
    const fetchPage: FetchTimelinePage = async () => ({
      events: [],
      nextAfterSequence: 0,
      hasMore: true,
    });
    const result = await scanTimelineBounded({ fetchPage, direction: 'forward', limit: 5 });
    expect(result.stopReason).toBe('cursor_stalled');
    expect(result.partial).toBe(true);
  });

  it('stops with cursor_stalled when a forward cursor does not advance', async () => {
    const fetchPage: FetchTimelinePage = async () => ({
      events: [rawEvent(1, 'model_output', 'a')],
      nextAfterSequence: 0,
      hasMore: true,
    });
    const result = await scanTimelineBounded({
      fetchPage,
      direction: 'forward',
      filter: { eventKinds: ['agent_input'] },
      limit: 5,
    });
    expect(result.stopReason).toBe('cursor_stalled');
    expect(result.nextAfterSequence).toBe(1);
  });

  it('stops projecting as soon as matched events exceed the byte budget mid-page', async () => {
    const log = Array.from({ length: 100 }, (_, index) =>
      rawEvent(index + 1, 'model_output', `${index + 1}:${'x'.repeat(60_000)}`),
    );
    const { fetchPage, requests } = createLogPager(log);
    const result = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 50,
    });
    expect(requests).toHaveLength(1);
    expect(result.stopReason).toBe('byte_budget');
    expect(result.partial).toBe(true);
    expect(result.scannedPages).toBe(1);
    expect(result.scannedEvents).toBeGreaterThanOrEqual(3);
    expect(result.scannedEvents).toBeLessThan(10);
    expect(result.events.map((event) => event.sequence)).toEqual([99, 100]);
    expect(result.latestOverallSequence).toBe(100);
    expect(result.nextBeforeSequence).toBe(99);
    expect(jsonByteLength(result)).toBeLessThanOrEqual(131_072);
  });

  it('trims matched events to maxBytes with byte_budget and a gap-free continuation cursor', async () => {
    const text = 'x'.repeat(5_000);
    const log = Array.from({ length: 4 }, (_, index) =>
      rawEvent(index + 1, 'model_output', `${index + 1}:${text}`),
    );
    const { fetchPage } = createLogPager(log);
    const full = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 4,
      maxBytes: 1_000_000,
    });
    expect(full.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
    expect(full.stopReason).toBe('limit_reached');
    expect(full.partial).toBe(false);

    const trimmed = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 4,
      maxBytes: 12_000,
    });
    expect(trimmed.stopReason).toBe('byte_budget');
    expect(trimmed.partial).toBe(true);
    expect(trimmed.events.map((event) => event.sequence)).toEqual([3, 4]);
    expect(jsonByteLength(trimmed)).toBeLessThanOrEqual(12_000);
    expect(trimmed.nextBeforeSequence).toBe(3);

    const followUp = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 10,
      startCursor: trimmed.nextBeforeSequence ?? 0,
    });
    expect(followUp.events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(followUp.stopReason).toBe('end_of_log');
    const delivered = [...followUp.events, ...trimmed.events].map((event) => event.sequence);
    expect([...delivered].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  it('keeps the newest matched event fit by shrinking its text when only one exceeds maxBytes', async () => {
    const text = 'y'.repeat(5_000);
    const log = [rawEvent(1, 'model_output', text), rawEvent(2, 'model_output', text)];
    const { fetchPage } = createLogPager(log);
    const result = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 2,
      maxBytes: 3_000,
    });
    expect(result.stopReason).toBe('byte_budget');
    expect(result.partial).toBe(true);
    expect(result.events.map((event) => event.sequence)).toEqual([2]);
    expect(result.events[0]?.truncated).toBe(true);
    expect((result.events[0]?.text.length ?? 0)).toBeLessThan(text.length);
    expect(jsonByteLength(result)).toBeLessThanOrEqual(3_000);
    expect(result.nextBeforeSequence).toBe(2);

    const followUp = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 2,
      startCursor: result.nextBeforeSequence ?? 0,
    });
    expect(followUp.events.map((event) => event.sequence)).toEqual([1]);
  });

  it('drops all matched events with a re-inclusive cursor when even one cannot fit', async () => {
    const log = Array.from({ length: 4 }, (_, index) =>
      rawEvent(index + 1, 'model_output', 'z'.repeat(500)),
    );
    const { fetchPage } = createLogPager(log);
    const result = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 4,
      maxBytes: 20,
    });
    expect(result.stopReason).toBe('byte_budget');
    expect(result.partial).toBe(true);
    expect(result.events).toEqual([]);
    expect(result.nextBeforeSequence).toBe(5);

    const followUp = await scanTimelineBounded({
      fetchPage,
      filter: MESSAGES,
      limit: 4,
      startCursor: result.nextBeforeSequence ?? 0,
    });
    expect(followUp.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
  });

  it('rejects with AbortError before fetching when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetchPage, requests } = createLogPager([rawEvent(1, 'model_output', 'a')]);
    await expect(
      scanTimelineBounded({ fetchPage, signal: controller.signal, limit: 1 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toHaveLength(0);
  });

  it('checks abort after each fetch and stops immediately when aborted mid-scan', async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetchPage: FetchTimelinePage = async () => {
      calls += 1;
      controller.abort();
      return {
        events: [rawEvent(5, 'model_output', 'a')],
        nextBeforeSequence: 5,
        hasMore: true,
      };
    };
    await expect(
      scanTimelineBounded({
        fetchPage,
        signal: controller.signal,
        filter: MESSAGES,
        limit: 1,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
  });

  it('rethrows AbortError raised inside fetchPage without fetching again', async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetchPage: FetchTimelinePage = async () => {
      calls += 1;
      controller.abort();
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    };
    await expect(
      scanTimelineBounded({ fetchPage, signal: controller.signal, limit: 1 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
  });
});

describe('response-budget hoist of reasoning drop and event shrink (F5)', () => {
  const repoRoot = join(import.meta.dirname, '..');
  const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');
  const listSrcFiles = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...listSrcFiles(full));
      else if (entry.isFile() && entry.name.endsWith('.ts')) {
        out.push(full.slice(repoRoot.length + 1).replaceAll('\\', '/'));
      }
    }
    return out.sort();
  };
  // Definition pin (documented): a reasoning-drop helper identifier matches
  // /drop[A-Za-z0-9_$]*Reasoning/iu (for example dropEventReasoning or
  // dropEventReasoningLegacy), and an event-shrink-to-fit helper identifier
  // matches /shrink[A-Za-z0-9_$]*(?:Event|Timeline)[A-Za-z0-9_$]*ToFit/iu
  // (for example shrinkTimelineEventToFit or shrinkEventToFit). Only
  // src/response-budget.ts may define either helper anywhere under src/.
  const HELPER_DEFINITION_PATTERNS = [
    /\b(?:function|const|let|var)\s+[A-Za-z0-9_$]*drop[A-Za-z0-9_$]*Reasoning[A-Za-z0-9_$]*/giu,
    /\b(?:function|const|let|var)\s+[A-Za-z0-9_$]*shrink[A-Za-z0-9_$]*(?:Event|Timeline)[A-Za-z0-9_$]*ToFit[A-Za-z0-9_$]*/giu,
  ];

  it('exports dropEventReasoning and shrinkTimelineEventToFit from response-budget', () => {
    const budget = read('src/response-budget.ts');
    expect(budget).toMatch(/export function dropEventReasoning\(/u);
    expect(budget).toMatch(/export function shrinkTimelineEventToFit\(/u);
  });

  it('imports the hoisted helpers in timeline.ts and timeline-filter.ts', () => {
    for (const file of ['src/tools/timeline.ts', 'src/tools/timeline-filter.ts']) {
      const source = read(file);
      expect(source, file).toMatch(
        /import \{[^}]*dropEventReasoning[^}]*\} from '\.\.\/response-budget\.js'/u,
      );
      expect(source, file).toMatch(
        /import \{[^}]*shrinkTimelineEventToFit[^}]*\} from '\.\.\/response-budget\.js'/u,
      );
    }
  });

  it('defines reasoning-drop and event-shrink helpers only in response-budget across src/**/*.ts', () => {
    const files = listSrcFiles(join(repoRoot, 'src'));
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('src/response-budget.ts');
    const definitionsByFile: Record<string, string[]> = {};
    for (const file of files) {
      const source = read(file);
      const matches = HELPER_DEFINITION_PATTERNS.flatMap((pattern) =>
        [...source.matchAll(pattern)].map((match) => match[0].replace(/\s+/gu, ' ')),
      );
      if (matches.length > 0) definitionsByFile[file] = matches;
    }
    expect(Object.keys(definitionsByFile)).toEqual(['src/response-budget.ts']);
    expect(definitionsByFile['src/response-budget.ts']).toEqual(
      expect.arrayContaining(['function dropEventReasoning', 'function shrinkTimelineEventToFit']),
    );
  });
});
