import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentEventStreamError } from '@omnara/sdk';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { registerEventTools } from '../src/tools/events.js';
import {
  capFilteredResult,
  capTimelineResult,
  previewLine,
  renderTimeline,
} from '../src/tools/timeline.js';
import { describeTimelineFilter } from '../src/tools/timeline-filter.js';
import type { TimelineReadResult } from '../src/tools/timeline.js';
import { jsonByteLength } from '../src/event-projection.js';
import type { TimelineEvent } from '../src/event-projection.js';
import { OmnaraInvalidArgumentError, renderTextBlock } from '../src/tool-helpers.js';
import {
  AGT_A,
  AGT_B,
  AGT_X,
  AIN_A,
  CREATED,
  ORG_A,
  PAT,
  PAT2,
  PROJ_A,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  expectAborted,
  jsonResponse,
  pathAndQuery,
  renderText,
  validateOutput,
} from './helpers/omnara-tools.js';
import type { HarnessOptions, RegisterToolsFn } from './helpers/omnara-tools.js';
import {
  ART_A,
  CCP_A,
  INT_A,
  MCC_A,
  TCL_A,
  TRN_A,
  createFakeClock,
  createFakeOpenStream,
  deltaFrame,
  flush,
  inputEvent,
  modelOutputEvent,
  toolCallUpdate,
} from './helpers/stream.js';
import type { FakeClock, FakeStreamHandle } from './helpers/stream.js';

const DEFAULT_CONFIG = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A });
const EVT_1 = 'evt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const EVT_2 = 'evt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const EVT_3 = 'evt_cccccccccccccccccccccccccc';
const TRN_B = 'trn_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const TRN_C = 'trn_cccccccccccccccccccccccccc';
const EVT_SEQ_1 = 'evt_dddddddddddddddddddddddddd';
const EVT_SEQ_2 = 'evt_eeeeeeeeeeeeeeeeeeeeeeeeee';
const EVT_SEQ_3 = 'evt_ffffffffffffffffffffffffff';

function rawEvent(
  sequence: number,
  options: {
    id?: string;
    eventKind?: 'agent_input' | 'model_output' | 'tool_result' | 'context_checkpoint';
    blocks?: unknown[];
    text?: string;
    agentId?: string;
    createdAt?: string;
  } = {},
) {
  const base = {
    id: options.id ?? [EVT_1, EVT_2, EVT_3, EVT_SEQ_1, EVT_SEQ_2, EVT_SEQ_3][sequence % 6] ?? EVT_1,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: options.agentId ?? AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: options.agentId ?? AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    sequence,
    created_at: options.createdAt ?? CREATED,
  };
  const kind = options.eventKind ?? 'agent_input';
  if (kind === 'agent_input') {
    return {
      ...base,
      is_opening_event: true,
      event_kind: 'agent_input',
      agent_input_id: AIN_A,
      input_kind: 'content',
      content_blocks: options.blocks ?? [{ type: 'text', text: options.text ?? `message ${sequence}` }],
    };
  }
  if (kind === 'model_output') {
    return {
      ...base,
      is_opening_event: false,
      event_kind: 'model_output',
      model_call_context_id: MCC_A,
      stop_reason: 'end_turn',
      content_blocks: options.blocks ?? [{ type: 'text', text: options.text ?? `model ${sequence}` }],
    };
  }
  if (kind === 'tool_result') {
    return {
      ...base,
      is_opening_event: false,
      event_kind: 'tool_result',
      tool_call_id: TCL_A,
      outcome: 'succeeded',
      content_blocks: options.blocks ?? [{ type: 'text', text: options.text ?? `result ${sequence}` }],
    };
  }
  return {
    ...base,
    is_opening_event: false,
    event_kind: 'context_checkpoint',
    context_checkpoint_id: CCP_A,
    summarized_through_event_sequence: sequence - 1,
    summary: options.text ?? `summary ${sequence}`,
  };
}

function eventsBody(
  events: unknown[],
  options: { nextAfter?: number; nextBefore?: number | null; hasMore?: boolean } = {},
) {
  return {
    data: events,
    next_after_sequence: options.nextAfter ?? 0,
    next_before_sequence: options.nextBefore ?? null,
    has_more: options.hasMore ?? false,
  };
}

function turnBody(turnId = TRN_A, turnSequence = 1) {
  return {
    id: turnId,
    agent_id: AGT_A,
    turn_sequence: turnSequence,
    event_count: 2,
    opening_events: [rawEvent(1)],
    latest_event: rawEvent(2, {
      id: EVT_2,
      eventKind: 'model_output',
      text: `latest for turn ${turnSequence}`,
    }),
    latest_semantic_event: rawEvent(2, {
      id: EVT_3,
      eventKind: 'model_output',
      text: `semantic for turn ${turnSequence}`,
    }),
    started_at: CREATED,
    updated_at: UPDATED,
  };
}

function createEventHarness(
  options: {
    config?: typeof DEFAULT_CONFIG;
    fetchHandler?: (request: Request) => Response | Promise<Response>;
    stored?: { value: string; source: string };
    stream?: ReturnType<typeof createFakeOpenStream>;
    clock?: FakeClock;
  } = {},
) {
  const config = options.config ?? DEFAULT_CONFIG;
  const fakeStream = options.stream ?? createFakeOpenStream();
  const clock = options.clock ?? createFakeClock();
  const fetchRecorder = createRecordingFetch(
    options.fetchHandler ?? (() => jsonResponse(eventsBody([]))),
  );
  const deps: NonNullable<HarnessOptions['deps']> = {
    fetch: fetchRecorder.fetchImpl,
    openAgentEventStream: fakeStream.open as never,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  };
  const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
    config,
    stored: options.stored ?? { value: PAT, source: 'file' },
    deps,
  });
  return { harness, fakeStream, clock, fetchRecorder, config };
}

function timelineEvents(harness: ReturnType<typeof createEventHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_read_timeline');
  if (!tool) throw new Error('missing omnara_read_timeline');
  return tool;
}

function watchTool(harness: ReturnType<typeof createEventHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_watch_agent');
  if (!tool) throw new Error('missing omnara_watch_agent');
  return tool;
}

function waitToolOf(harness: ReturnType<typeof createEventHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_wait_for_update');
  if (!tool) throw new Error('missing omnara_wait_for_update');
  return tool;
}

async function expectInvalidInput(promise: Promise<unknown>, label: string): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, label).toBeInstanceOf(Error);
  expect(['omnara_invalid_argument', 'INVALID_ARGS'], label).toContain(
    (caught as { code?: string }).code,
  );
}

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('registerEventTools metadata', () => {
  it('registers timeline, watch, and wait tools with exact names, concurrency, timeouts, and parameter docs', () => {
    const { harness } = createEventHarness();
    expect(harness.register).toHaveBeenCalledTimes(3);
    expect([...harness.byName.keys()].sort()).toEqual([
      'omnara_read_timeline',
      'omnara_wait_for_update',
      'omnara_watch_agent',
    ]);

    const read = timelineEvents(harness);
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);

    expect(read.isConcurrencySafe?.({ agentId: AGT_A })).toBe(true);
    expect(read.isConcurrencySafe?.({})).toBe(false);
    expect(wait.isConcurrencySafe?.({ agentId: AGT_A })).toBe(true);
    expect(wait.isConcurrencySafe?.({})).toBe(false);
    expect(watch.isConcurrencySafe?.({ action: 'status', agentId: AGT_A })).toBe(false);
    expect(watch.isConcurrencySafe?.({ action: 'start', agentId: AGT_A })).toBe(false);
    expect(watch.isConcurrencySafe?.({})).toBe(false);

    for (const tool of harness.tools) {
      expect(tool.timeoutMs).toBeGreaterThan(0);
      expect(Number.isFinite(tool.timeoutMs)).toBe(true);
      expect(tool.description.length).toBeGreaterThan(30);
      for (const implementationWord of [
        'ctx.',
        'sdk.',
        'openAgentEventStream',
        'StreamHub',
        'listEvents',
        'listTurns',
        'listTurnEvents',
        'OpenAgentEventStream',
        'Last-Event-ID',
      ]) {
        expect(tool.description, `${tool.name} description`).not.toContain(implementationWord);
      }
      const properties = (tool.parameters as { properties?: Record<string, { description?: string }> })
        .properties ?? {};
      for (const [name, schema] of Object.entries(properties)) {
        expect(typeof schema.description, `${tool.name}.${name} description`).toBe('string');
        expect(schema.description?.length ?? 0).toBeGreaterThan(10);
      }
    }
    expect(read.timeoutMs).toBeLessThanOrEqual(30_000);
    expect(watch.timeoutMs).toBeLessThanOrEqual(30_000);
    expect(read.timeoutMs).toBe(30_000);
    expect(watch.timeoutMs).toBe(30_000);
    expect(wait.timeoutMs).toBeGreaterThan(30_000);
    expect(wait.timeoutMs).toBeLessThanOrEqual(125_000);

    const readProps = (read.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(readProps.agentId?.description).toMatch(/agent/i);
    expect(readProps.afterSequence?.description).toMatch(/sequence|cursor/i);
    expect(readProps.beforeSequence?.description).toContain('pass 0 for latest');
    expect(readProps.beforeSequence?.description).toBe(
      'Exclusive boundary: older events before this sequence (chronological within page); pass 0 for latest; filtered reads and messages default to the newest page when omitted; events, turn_events, and messages views only.',
    );
    expect(readProps.beforeTurnSequence?.description).toContain('omit or pass 0 for newest turns');
    expect(readProps.beforeTurnSequence?.description).toBe(
      'Exclusive turn-sequence boundary: older turns before this sequence; omit or pass 0 for newest turns; turns view only.',
    );
    expect(readProps.limit?.description).toMatch(/1.*50|50/);
    expect(readProps.view?.description).toMatch(/events|turns/i);
    const waitProps = (wait.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(waitProps.timeoutMs?.description).toBe(
      'Max wait 1-30000 ms; default 30000 (host defaultWaitTimeoutMs).',
    );
    const watchProps = (watch.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(watchProps.action?.description).toMatch(/start/i);
    expect(watchProps.agentId?.description).toMatch(/agent/i);
    expect(watchProps.afterSequence?.description).toMatch(/sequence|cursor/i);
    expect(watchProps.afterSequence?.description).toBe(
      'Saved-event cursor to resume from on start; omit to start at the current latest saved-event sequence (one bounded listEvents lookup, never replaying historical events), or pass an explicit value to override and deliberately replay. Start only.',
    );
    expect(watchProps.includeIntermediateToolUse?.description).toMatch(/tool_use/i);
    expect(watchProps.includeIntermediateToolUse?.description).toMatch(/default false/i);
    expect(watchProps.notify?.description).toMatch(/default off/i);
    expect(watchProps.notify?.description).toMatch(/inject.*followup.*steer/i);
    expect(watchProps.notify?.description).toMatch(/agent/i);
    expect(watchProps.notifyEvents?.description).toMatch(/default/i);
    expect(watchProps.notifyEvents?.description).toMatch(/model_output.*interaction.*tool_result_failed.*stream_error/i);

    harness.dispose();
  });

  it('passes beforeSequence: 0 and beforeTurnSequence: 0 through as explicit zero query values', async () => {
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: (request) => {
        const path = new URL(request.url).pathname;
        if (path.endsWith('/turns')) {
          return jsonResponse({ data: [], next_before_turn_sequence: null });
        }
        if (path.includes('/turns/')) {
          return jsonResponse({ data: [], next_before_sequence: null });
        }
        return jsonResponse(eventsBody([], { nextBefore: null }));
      },
    });
    const tool = timelineEvents(harness);

    const eventsResult = await tool.execute(
      { agentId: AGT_A, beforeSequence: 0, limit: 5 },
      execFor(),
    );
    validateOutput(tool, eventsResult);
    const eventsQuery = pathAndQuery(fetchRecorder.requests[0]!).query;
    expect(eventsQuery.get('before_sequence')).toBe('0');
    expect(eventsQuery.get('limit')).toBe('5');

    const turnEventsResult = await tool.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, beforeSequence: 0, limit: 5 },
      execFor(),
    );
    validateOutput(tool, turnEventsResult);
    const turnEventsQuery = pathAndQuery(fetchRecorder.requests[1]!).query;
    expect(turnEventsQuery.get('before_sequence')).toBe('0');
    expect(turnEventsQuery.get('limit')).toBe('5');

    const turnsResult = await tool.execute(
      { agentId: AGT_A, view: 'turns', beforeTurnSequence: 0, limit: 5 },
      execFor(),
    );
    validateOutput(tool, turnsResult);
    const turnsQuery = pathAndQuery(fetchRecorder.requests[2]!).query;
    expect(turnsQuery.get('before_turn_sequence')).toBe('0');
    expect(turnsQuery.get('limit')).toBe('5');

    expect(fetchRecorder.requests).toHaveLength(3);
    harness.dispose();
  });

  it('marks watch orgId/projectId as start-action only while keeping shared copy consistent', () => {
    const { harness } = createEventHarness();
    const watch = watchTool(harness);
    const props = (watch.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(props.orgId?.description).toBe(
      'Org ID (org_...); start only. Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.',
    );
    expect(props.projectId?.description).toBe(
      'Project ID (proj_...); start only. Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.',
    );
    const read = timelineEvents(harness);
    const readProps = (read.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(readProps.orgId?.description).toBe(
      'Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.',
    );
    expect(readProps.projectId?.description).toBe(
      'Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.',
    );
  });

  it('declares strict output schemas that reject extra secret-like fields for every tool', () => {
    const { harness } = createEventHarness();
    const read = timelineEvents(harness);
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);

    const validRead = {
      view: 'events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [],
      nextAfterSequence: 0,
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(read.output.schema, validRead)).toEqual([]);
    expect(validateJsonSchemaValue(read.output.schema, { ...validRead, secret: PAT }).length).toBeGreaterThan(0);
    expect(validateJsonSchemaValue(read.output.schema, { ...validRead, deviceCode: 'secret' }).length).toBeGreaterThan(0);

    for (const action of ['start', 'status', 'stop'] as const) {
      const validWatch = {
        action,
        agentId: AGT_A,
        status: action === 'start' ? 'started' : action === 'status' ? 'watching' : 'stopped',
        active: action !== 'stop',
        connectionState: action === 'status' ? 'connected' : action === 'stop' ? 'stopped' : 'connecting',
        lastSavedSequence: 0,
        bufferedEvents: 0,
        deltaPreviewCount: 0,
        needsAuthoritativeRefresh: false,
        pendingInteraction: false,
        activeStreams: action === 'stop' ? 0 : 1,
        maxActiveStreams: 8,
        idleTtlMs: 900_000,
        wake: {
          mode: 'off',
          paused: false,
          pending: false,
          wakesSent: 0,
        },
      };
      expect(validateJsonSchemaValue(watch.output.schema, validWatch)).toEqual([]);
      const watchWithoutWake = { ...validWatch } as Record<string, unknown>;
      delete watchWithoutWake.wake;
      expect(validateJsonSchemaValue(watch.output.schema, watchWithoutWake).length).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, { ...validWatch, secret: PAT }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, { ...validWatch, token: PAT }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, secret: PAT },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, mode: 'bogus' },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, events: ['bogus'] },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { mode: 'followup', paused: false, pending: false, wakesSent: 0 },
        }).length,
      ).toBe(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, paused: true, pausedReason: 'rate limit', events: ['model_output'] },
        }).length,
      ).toBe(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: {
            ...validWatch.wake,
            includeIntermediateToolUse: true,
            baselineSequence: 211,
            acknowledgedSequence: 2125,
          },
        }).length,
      ).toBe(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, baselineSequence: '211' },
        }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(watch.output.schema, {
          ...validWatch,
          wake: { ...validWatch.wake, acknowledgedSequence: '2125' },
        }).length,
      ).toBeGreaterThan(0);
    }

    const validWait = {
      agentId: AGT_A,
      status: 'timeout',
      reason: 'timeout',
      events: [],
      nextSequence: 0,
      lastSavedSequence: 0,
      truncated: false,
      watchActive: false,
      connectionState: 'not_started',
      needsAuthoritativeRefresh: false,
      pendingInteraction: false,
      waitedMs: 0,
      wake: { mode: 'off', paused: false, pending: false, wakesSent: 0 },
    };
    expect(validateJsonSchemaValue(wait.output.schema, validWait)).toEqual([]);
    const waitWithoutWake = { ...validWait } as Record<string, unknown>;
    delete waitWithoutWake.wake;
    expect(validateJsonSchemaValue(wait.output.schema, waitWithoutWake).length).toBeGreaterThan(0);
    expect(validateJsonSchemaValue(wait.output.schema, { ...validWait, secret: PAT }).length).toBeGreaterThan(0);
    expect(validateJsonSchemaValue(wait.output.schema, { ...validWait, token: PAT }).length).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(wait.output.schema, {
        ...validWait,
        wake: { ...validWait.wake, extra: PAT },
      }).length,
    ).toBeGreaterThan(0);

    harness.dispose();
  });
});

describe('omnara_read_timeline', () => {
  it('reads saved events with afterSequence/limit mapping, strict output, and bounded plain-URL render', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody(
            [
              rawEvent(1, {
                text: `See https://app.omnara.com/approve/abc and token ${PAT}`,
              }),
              rawEvent(2, {
                id: EVT_2,
                eventKind: 'model_output',
                blocks: [
                  { type: 'text', text: 'model answer' },
                  { type: 'media_ref', artifact_id: ART_A },
                ],
              }),
            ],
            { nextAfter: 2, nextBefore: 1, hasMore: true },
          ),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A, afterSequence: 3, limit: 10 }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      nextAfterSequence: 2,
      nextBeforeSequence: 1,
      hasMore: true,
      truncated: false,
    });
    const events = result.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      sequence: 1,
      eventKind: 'agent_input',
      agentId: AGT_A,
      truncated: false,
      blockCount: 1,
    });
    expect(events[0]?.text).toContain('https://app.omnara.com/approve/abc');
    expect(events[0]?.text).toContain('[REDACTED]');
    expect(events[0]?.text).not.toContain(PAT);
    expect(events[1]).toMatchObject({
      sequence: 2,
      eventKind: 'model_output',
      artifactId: ART_A,
      truncated: false,
      blockCount: 2,
    });

    expect(fetchRecorder.requests).toHaveLength(1);
    const request = fetchRecorder.requests[0]!;
    const { pathname, query } = pathAndQuery(request);
    expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`);
    expect(query.get('after_sequence')).toBe('3');
    expect(query.get('limit')).toBe('10');
    expect(query.get('before_sequence')).toBeNull();
    expect(request.headers.get('authorization')).toBe(`Bearer ${PAT}`);

    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toContain('https://app.omnara.com/approve/abc');
    expect(rendered).not.toContain(PAT);
    expect(rendered).toMatch(/afterSequence 2|afterSequence: 2/);
    expect(rendered.split('\n').every((line) => !/^\s*\|.*\|/u.test(line))).toBe(true);
    harness.dispose();
  });

  it('reads an empty timeline cleanly and omits undefined query params', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () => jsonResponse(eventsBody([], { nextAfter: 0, nextBefore: null, hasMore: false })),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'events',
      events: [],
      nextAfterSequence: 0,
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    });
    const request = fetchRecorder.requests[0]!;
    const { query } = pathAndQuery(request);
    expect(query.get('after_sequence')).toBeNull();
    expect(query.get('before_sequence')).toBeNull();
    expect(query.get('limit')).toBe('50');
    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/no saved events/i);
    harness.dispose();
  });

  it('maps backward beforeSequence pagination and maps nextBeforeSequence', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([rawEvent(4)], { nextAfter: 4, nextBefore: 3, hasMore: false }),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, beforeSequence: 5, limit: 1 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({ nextBeforeSequence: 3, hasMore: false });
    const { query } = pathAndQuery(fetchRecorder.requests[0]!);
    expect(query.get('before_sequence')).toBe('5');
    expect(query.get('after_sequence')).toBeNull();
    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/beforeSequence 3/);
    harness.dispose();
  });

  it('reads turns via the turns view with beforeTurnSequence pagination', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse({
          data: [turnBody(TRN_A, 2)],
          next_before_turn_sequence: 1,
        }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turns', beforeTurnSequence: 3, limit: 5 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'turns',
      events: [],
      nextBeforeTurnSequence: 1,
      hasMore: true,
      truncated: false,
    });
    const turns = result.turns as Array<Record<string, unknown>>;
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      id: TRN_A,
      turnSequence: 2,
      eventCount: 2,
      openingEventCount: 1,
    });
    expect((turns[0]?.latestEvent as Record<string, unknown>).text).toContain('latest for turn 2');
    expect((turns[0]?.latestSemanticEvent as Record<string, unknown>).text).toContain(
      'semantic for turn 2',
    );
    const { pathname, query } = pathAndQuery(fetchRecorder.requests[0]!);
    expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/turns`);
    expect(query.get('before_turn_sequence')).toBe('3');
    expect(query.get('limit')).toBe('5');
    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toContain(TRN_A);
    expect(rendered).toMatch(/beforeTurnSequence 1/);
    harness.dispose();
  });

  it('reads events for one turn via turn_events and maps nextBeforeSequence', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse({ data: [rawEvent(9, { text: 'turn event 9' })], next_before_sequence: 8 }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, beforeSequence: 10, limit: 2 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'turn_events',
      nextBeforeSequence: 8,
      hasMore: true,
      truncated: false,
    });
    expect((result.events as Array<Record<string, unknown>>)[0]?.text).toContain('turn event 9');
    const { pathname, query } = pathAndQuery(fetchRecorder.requests[0]!);
    expect(pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/turns/${TRN_A}/events`,
    );
    expect(query.get('before_sequence')).toBe('10');
    expect(query.get('limit')).toBe('2');
    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/beforeSequence 8/);
    harness.dispose();
  });

  it('rejects invalid input before any credential, stream, or network call', async () => {
    const { harness, fetchRecorder, fakeStream } = createEventHarness();
    const tool = timelineEvents(harness);
    const cases: Array<Record<string, unknown>> = [
      {},
      { agentId: '   ' },
      { agentId: AGT_A, orgId: '  ' },
      { agentId: AGT_A, view: 'bogus' },
      { agentId: AGT_A, view: 'turns', turnId: TRN_A },
      { agentId: AGT_A, view: 'turns', beforeSequence: 1 },
      { agentId: AGT_A, view: 'turn_events' },
      { agentId: AGT_A, view: 'turn_events', turnId: '  ' },
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, afterSequence: 1 },
      { agentId: AGT_A, view: 'events', turnId: TRN_A },
      { agentId: AGT_A, view: 'events', beforeTurnSequence: 1 },
      { agentId: AGT_A, afterSequence: -1 },
      { agentId: AGT_A, afterSequence: 1.5 },
      { agentId: AGT_A, beforeSequence: -2 },
      { agentId: AGT_A, afterSequence: 1, beforeSequence: 2 },
      { agentId: AGT_A, limit: 0 },
      { agentId: AGT_A, limit: 51 },
      { agentId: AGT_A, limit: 1.5 },
    ];
    for (const args of cases) {
      await expectInvalidInput(tool.execute(args, execFor()), JSON.stringify(args));
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('enforces maxEventsPerRead defensively and via limit validation', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxEventsPerRead: 2 });
    const { harness, fetchRecorder } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody(
            [rawEvent(1), rawEvent(2), rawEvent(3), rawEvent(4)],
            { nextAfter: 4, nextBefore: null, hasMore: true },
          ),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.events).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(pathAndQuery(fetchRecorder.requests[0]!).query.get('limit')).toBe('2');
    await expect(tool.execute({ agentId: AGT_A, limit: 3 }, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    expect(fetchRecorder.requests).toHaveLength(1);
    harness.dispose();
  });

  it('truncates oversized event text by UTF-8 bytes and preserves artifact_id pointers', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxEventTextBytes: 32 });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(1, {
              eventKind: 'model_output',
              blocks: [
                { type: 'text', text: `prefix-${'é'.repeat(200)}` },
                { type: 'media_ref', artifact_id: ART_A },
              ],
            }),
          ], { nextAfter: 1 }),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    const event = (result.events as Array<Record<string, unknown>>)[0]!;
    expect(event.truncated).toBe(true);
    expect(Buffer.byteLength(event.text as string, 'utf8')).toBeLessThanOrEqual(32);
    expect(event.artifactId).toBe(ART_A);
    expect(result.truncated).toBe(false);
    const rendered = renderText(tool, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/truncated/i);
    expect(rendered).toContain('[truncated] Event content truncated to fit the per-event or response byte limit.');
    expect(rendered).not.toContain('Output truncated');
    harness.dispose();
  });

  it('caps canonical JSON by maxResponseBytes with clean truncated flags and a non-skipping cursor', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 900, maxEventsPerRead: 20 });
    const rawEvents = Array.from({ length: 8 }, (_, index) =>
      rawEvent(index + 1, { text: `event-${index + 1}-${'z'.repeat(140)}` }),
    );
    const { harness, config: harnessConfig } = createEventHarness({
      config,
      fetchHandler: () => jsonResponse(eventsBody(rawEvents, { nextAfter: 8, hasMore: true })),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.truncated).toBe(true);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThan(8);
    expect(result.nextAfterSequence).toBe(events.at(-1)?.sequence);
    expect(result.hasMore).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(
      harnessConfig.maxResponseBytes,
    );
    expect(events.every((event) => event.truncated === false)).toBe(true);
    const rendered = renderText(tool, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).toMatch(/truncated/i);
    expect(rendered).toContain('Output truncated');
    expect(rendered).not.toContain('Event content truncated');
    harness.dispose();
  });

  it('normalizes and redacts upstream errors and resolves credentials per call', async () => {
    let call = 0;
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: () => {
        call += 1;
        if (call === 1) {
          return jsonResponse(
            { error: `unauthorized for Bearer ${PAT}`, code: 'unauthorized' },
            401,
          );
        }
        return jsonResponse(eventsBody([], { nextAfter: 0 }));
      },
    });
    const tool = timelineEvents(harness);
    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
    expect((caught as Error & { status?: number }).status).toBe(401);

    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ agentId: AGT_A }, execFor());
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(fetchRecorder.requests[0]!.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(fetchRecorder.requests[1]!.headers.get('authorization')).toBe(`Bearer ${PAT2}`);
    harness.dispose();
  });

  it('honors exec.signal for pre-aborted and in-flight reads', async () => {
    const pre = createEventHarness();
    const preTool = timelineEvents(pre.harness);
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      preTool.execute({ agentId: AGT_A }, execFor(preAborted.signal)),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(pre.fetchRecorder.spy).not.toHaveBeenCalled();
    expect(pre.harness.fake.spies.resolve).not.toHaveBeenCalled();
    pre.harness.dispose();

    const pendingFetch = createRecordingFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener(
            'abort',
            () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            },
            { once: true },
          );
        }),
    );
    const clock = createFakeClock();
    const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
      config: DEFAULT_CONFIG,
      stored: { value: PAT, source: 'file' },
      deps: { fetch: pendingFetch.fetchImpl, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout },
    });
    const tool = timelineEvents(harness);
    const controller = new AbortController();
    const promise = tool.execute({ agentId: AGT_A }, execFor(controller.signal));
    await flush();
    expect(pendingFetch.requests.length).toBe(1);
    expect(pendingFetch.requests[0]!.signal.aborted).toBe(false);
    controller.abort();
    await expectAborted(promise, 'omnara_read_timeline');
    expect(pendingFetch.requests[0]!.signal.aborted).toBe(true);
    harness.dispose();
  });

  it('resolves the organization through configured defaults or the sole visible organization', async () => {
    const { harness, fetchRecorder } = createEventHarness({
      config: Config({ defaultProjectId: PROJ_A }),
      fetchHandler: (request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/me')) {
          return jsonResponse({
            user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'a@example.test', display_name: 'A' },
            orgs: [{ id: ORG_A, name: 'Org', role: 'owner', created_at: CREATED }],
          });
        }
        return jsonResponse(eventsBody([], { nextAfter: 0 }));
      },
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(result.orgId).toBe(ORG_A);
    expect(fetchRecorder.requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`,
    ]);
    harness.dispose();
  });
});

describe('omnara_watch_agent', () => {
  it('starts a watch with a fresh client credential, resume cursor, and bounded render', async () => {
    const { harness, fakeStream, clock, config } = createEventHarness();
    const tool = watchTool(harness);
    const result = (await tool.execute(
      { action: 'start', agentId: AGT_A, afterSequence: 7 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'start',
      agentId: AGT_A,
      status: 'started',
      active: true,
      connectionState: 'connecting',
      lastSavedSequence: 7,
      bufferedEvents: 0,
      deltaPreviewCount: 0,
      needsAuthoritativeRefresh: false,
      pendingInteraction: false,
      activeStreams: 1,
      maxActiveStreams: config.maxActiveStreams,
      idleTtlMs: config.streamIdleTtlMs,
    });
    expect(fakeStream.open).toHaveBeenCalledTimes(1);
    expect(fakeStream.stream().options.path).toEqual({
      orgID: ORG_A,
      projectID: PROJ_A,
      agentID: AGT_A,
    });
    expect(fakeStream.stream().options.query).toEqual({ stream_deltas: false, after_sequence: 7 });
    expect(fakeStream.stream().options.headers).toEqual({ 'Last-Event-ID': 7 });
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(1);
    const rendered = renderText(tool, { action: 'start', agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/watch started/i);
    expect(rendered).toContain(AGT_A);
    expect(rendered).toContain(
      `Next: call omnara_wait_for_update for agent ${AGT_A} to receive the next update.`,
    );
    harness.service.dispose();
    harness.dispose();
  });

  it('reports status and stop without network calls, and is idempotent on duplicate starts', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createEventHarness();
    const tool = watchTool(harness);

    const idle = (await tool.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, idle);
    expect(idle).toMatchObject({
      action: 'status',
      status: 'not_watched',
      active: false,
      connectionState: 'not_started',
      activeStreams: 0,
    });

    const started = (await tool.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor())) as Record<string, unknown>;
    expect(started).toMatchObject({ status: 'started', activeStreams: 1 });
    const again = (await tool.execute({ action: 'start', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(again).toMatchObject({ status: 'already_active', active: true, activeStreams: 1 });
    expect(fakeStream.open).toHaveBeenCalledTimes(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);

    fakeStream.stream().emitConnection({ state: 'connected', reconnected: false });
    fakeStream.stream().push(inputEvent(1));
    await flush();
    const watching = (await tool.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, watching);
    expect(watching).toMatchObject({
      action: 'status',
      status: 'watching',
      active: true,
      connectionState: 'connected',
      lastSavedSequence: 1,
      bufferedEvents: 1,
    });

    const stopped = (await tool.execute({ action: 'stop', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, stopped);
    expect(stopped).toMatchObject({
      action: 'stop',
      status: 'stopped',
      active: false,
      connectionState: 'stopped',
      activeStreams: 0,
    });
    expect(fakeStream.stream().aborted).toBe(true);
    expect(clock.pending()).toBe(0);
    const stoppedAgain = (await tool.execute({ action: 'stop', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(stoppedAgain).toMatchObject({
      status: 'not_active',
      active: false,
      connectionState: 'stopped',
    });
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('rejects invalid arguments before any credential, stream, or network call', async () => {
    const { harness, fakeStream, fetchRecorder } = createEventHarness();
    const tool = watchTool(harness);
    const cases: Array<Record<string, unknown>> = [
      {},
      { action: 'start' },
      { action: 'start', agentId: '   ' },
      { action: 'start', agentId: AGT_A, orgId: '  ' },
      { action: 'start', agentId: AGT_A, projectId: '  ' },
      { action: 'bogus', agentId: AGT_A },
      { action: 'status', agentId: '' },
      { action: 'stop' },
      { action: 'start', agentId: AGT_A, afterSequence: -1 },
      { action: 'start', agentId: AGT_A, afterSequence: 1.5 },
      { action: 'status', agentId: AGT_A, afterSequence: 2 },
      { action: 'stop', agentId: AGT_A, afterSequence: 2 },
      { action: 'status', agentId: AGT_A, notify: 'followup' },
      { action: 'status', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'stop', agentId: AGT_A, notify: 'followup' },
      { action: 'stop', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'status', agentId: AGT_A, includeIntermediateToolUse: true },
      { action: 'stop', agentId: AGT_A, includeIntermediateToolUse: true },
      { action: 'start', agentId: AGT_A, notify: 'off', includeIntermediateToolUse: true },
      { action: 'start', agentId: AGT_A, notify: 'followup', includeIntermediateToolUse: 'yes' },
      { action: 'start', agentId: AGT_A, notify: 'bogus' },
      { action: 'start', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'start', agentId: AGT_A, notify: 'off', notifyEvents: ['model_output'] },
      { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: [] },
      { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['model_output', 'model_output'] },
    ];
    for (const args of cases) {
      await expectInvalidInput(tool.execute(args, execFor()), JSON.stringify(args));
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('rejects a start over maxActiveStreams with an actionable stop hint and redacted message', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxActiveStreams: 1,
    });
    const { harness, fakeStream, fetchRecorder } = createEventHarness({ config });
    const tool = watchTool(harness);
    await tool.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor());
    let caught: unknown;
    try {
      await tool.execute({ action: 'start', agentId: AGT_B }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/maximum of 1 active streams/i);
    expect(message).toContain('omnara_watch_agent');
    expect(message).toContain('stop');
    expect(message).toContain(AGT_A);
    expect(message).not.toContain(PAT);
    expect((caught as Error & { code?: string }).code).toBe('omnara_stream_limit');
    expect(fakeStream.open).toHaveBeenCalledTimes(1);
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    harness.service.dispose();
    harness.dispose();
  });

  it('surfaces a redacted stream error in status and stops the watch cleanly', async () => {
    const { harness, fakeStream, clock, config } = createEventHarness();
    const tool = watchTool(harness);
    await tool.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream
      .stream()
      .fail(
        new AgentEventStreamError({
          kind: 'http',
          message: `upstream said Bearer ${PAT}`,
          status: 403,
          code: 'forbidden',
        }),
      );
    await flush();
    const status = (await tool.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, status);
    expect(status).toMatchObject({
      action: 'status',
      status: 'not_watched',
      active: false,
      connectionState: 'error',
      needsAuthoritativeRefresh: true,
    });
    expect(String(status.lastError)).toContain('[REDACTED]');
    expect(String(status.lastError)).not.toContain(PAT);
    expect(clock.pending()).toBe(0);
    const rendered = renderText(tool, { action: 'status', agentId: AGT_A }, status, config.maxRenderTextChars);
    expect(rendered).not.toContain(PAT);
    expect(rendered).toContain('No active watch for agent');
    expect(rendered).toContain('(last stream errored)');
    expect(rendered).not.toContain('stopped snapshot retained');
    const stoppedAfterError = (await tool.execute(
      { action: 'stop', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, stoppedAfterError);
    expect(stoppedAfterError).toMatchObject({
      action: 'stop',
      status: 'stopped',
      active: false,
      connectionState: 'stopped',
      pendingInteraction: false,
    });
    const statusAfterStop = (await tool.execute(
      { action: 'status', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    expect(statusAfterStop).toMatchObject({
      action: 'status',
      status: 'not_watched',
      active: false,
      connectionState: 'stopped',
    });
    harness.dispose();
  });

  it('starts watches with independent streams and aborts only on service dispose', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxActiveStreams: 4 });
    const { harness, fakeStream, clock, fetchRecorder } = createEventHarness({ config });
    const tool = watchTool(harness);
    await tool.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor());
    await tool.execute({ action: 'start', agentId: AGT_B, afterSequence: 0 }, execFor());
    expect(fakeStream.open).toHaveBeenCalledTimes(2);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(clock.pending()).toBe(2);
    const statusA = (await tool.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(statusA.activeStreams).toBe(2);
    harness.service.dispose();
    expect(fakeStream.stream(0).aborted).toBe(true);
    expect(fakeStream.stream(1).aborted).toBe(true);
    expect(clock.pending()).toBe(0);
    await flush();
    const after = (await tool.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(after).toMatchObject({ active: false, connectionState: 'not_started', activeStreams: 0 });
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('forwards exec.signal to the scope resolution request when no org default is configured', async () => {
    const pendingFetch = createRecordingFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener(
            'abort',
            () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            },
            { once: true },
          );
        }),
    );
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
      config: Config({ defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'file' },
      deps: {
        fetch: pendingFetch.fetchImpl,
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    const tool = watchTool(harness);
    const controller = new AbortController();
    const promise = tool.execute({ action: 'start', agentId: AGT_A }, execFor(controller.signal));
    await flush();
    expect(pendingFetch.requests).toHaveLength(1);
    expect(pathAndQuery(pendingFetch.requests[0]!).pathname).toBe('/v1/me');
    controller.abort();
    await expectAborted(promise, 'omnara_watch_agent');
    expect(pendingFetch.requests[0]!.signal.aborted).toBe(true);
    expect(fakeStream.open).not.toHaveBeenCalled();
    harness.dispose();
  });
});

describe('omnara_wait_for_update', () => {
  it('wakes immediately on a new saved event and renders bounded output with a next cursor', async () => {
    const { harness, fakeStream, config } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    const waitPromise = wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(inputEvent(1, 'hello from saved event'));
    const result = await waitPromise;
    validateOutput(wait, result);
    expect(result).toMatchObject({
      agentId: AGT_A,
      status: 'update',
      reason: 'saved_event',
      nextSequence: 1,
      lastSavedSequence: 1,
      truncated: false,
      watchActive: true,
    });
    const events = result.events as Array<Record<string, unknown>>;
    expect(events.map((event) => event.sequence)).toEqual([1]);
    expect(events[0]?.text).toContain('hello from saved event');
    const rendered = renderText(wait, { agentId: AGT_A }, result, config.maxRenderTextChars);
    expect(rendered).toContain('hello from saved event');
    expect(rendered).toMatch(/nextSequence|next cursor/i);
    harness.service.dispose();
    harness.dispose();
  });

  it('wakes on interaction_update and tool_call_update frames with actionable refresh flags', async () => {
    const { harness, fakeStream, config } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());

    const first = wait.execute(
      { agentId: AGT_A, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    const firstResult = await first;
    validateOutput(wait, firstResult);
    expect(firstResult).toMatchObject({
      status: 'update',
      reason: 'interaction_update',
      events: [],
      nextSequence: 0,
      pendingInteraction: true,
      needsAuthoritativeRefresh: true,
      watchActive: true,
    });
    const firstRender = renderText(wait, { agentId: AGT_A }, firstResult, config.maxRenderTextChars);
    expect(firstRender).toMatch(/interaction/i);
    expect(firstRender).toMatch(/omnara_read_timeline|authoritative/i);

    const second = wait.execute(
      { agentId: AGT_A, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(toolCallUpdate('running'));
    const secondResult = await second;
    expect(secondResult).toMatchObject({
      status: 'update',
      reason: 'tool_call_update',
      pendingInteraction: true,
      needsAuthoritativeRefresh: true,
    });
    harness.service.dispose();
    harness.dispose();
  });

  it('settles on a bounded timeout without killing the watch and validates timeoutMs bounds', async () => {
    const { harness, fakeStream, clock } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());

    const promise = wait.execute(
      { agentId: AGT_A, afterSequence: 2, timeoutMs: 400 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    clock.advance(399);
    await flush();
    clock.advance(1);
    const result = await promise;
    validateOutput(wait, result);
    expect(result).toMatchObject({
      agentId: AGT_A,
      status: 'timeout',
      reason: 'timeout',
      events: [],
      nextSequence: 2,
      watchActive: true,
      waitedMs: 400,
    });
    expect(fakeStream.stream().aborted).toBe(false);
    expect(clock.pending()).toBe(1);

    for (const timeoutMs of [0, -1, 1.5, 30_001]) {
      await expectInvalidInput(
        wait.execute({ agentId: AGT_A, timeoutMs }, execFor()),
        `timeoutMs ${timeoutMs}`,
      );
    }
    await expectInvalidInput(
      wait.execute({ agentId: AGT_A, afterSequence: -1 }, execFor()),
      'afterSequence -1',
    );
    await expectInvalidInput(wait.execute({}, execFor()), 'missing agentId');
    harness.service.dispose();
    harness.dispose();
  });

  it('accepts the hard 120s cap when defaultWaitTimeoutMs is 120000 and rejects above it', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      defaultWaitTimeoutMs: 120_000,
    });
    const { harness, fakeStream, clock } = createEventHarness({ config });
    const wait = waitToolOf(harness);
    expect(wait.timeoutMs).toBe(125_000);
    const watch = watchTool(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    await expect(
      wait.execute({ agentId: AGT_A, timeoutMs: 120_001 }, execFor()),
    ).rejects.toMatchObject({ code: 'omnara_invalid_argument' });
    const promise = wait.execute(
      { agentId: AGT_A, timeoutMs: 120_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(inputEvent(1));
    const result = await promise;
    expect(result.status).toBe('update');
    expect(clock.pending()).toBe(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('aborts a wait promptly without killing the shared watch, then recovers via read_timeline', async () => {
    const { harness, fakeStream, clock, fetchRecorder } = createEventHarness({
      fetchHandler: (request) => {
        const { query } = pathAndQuery(request);
        if (query.get('before_sequence') === '0' && query.get('limit') === '1') {
          return jsonResponse(eventsBody([]));
        }
        const after = Number(query.get('after_sequence') ?? '0');
        const events = after < 2 ? [rawEvent(2, { text: 'durable event 2' })] : [];
        return jsonResponse(eventsBody(events, { nextAfter: 2 }));
      },
    });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    const timeline = timelineEvents(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());

    const controller = new AbortController();
    const promise = wait.execute(
      { agentId: AGT_A, afterSequence: 1, timeoutMs: 30_000 },
      execFor(controller.signal),
    );
    await flush();
    expect(clock.pending()).toBe(2);
    clock.advance(1_000);
    controller.abort();
    await expectAborted(promise, 'omnara_wait_for_update');
    expect(clock.pending()).toBe(1);
    expect(fakeStream.stream().aborted).toBe(false);
    expect(fakeStream.stream().options.signal?.aborted).toBe(false);
    const status = (await watch.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(status).toMatchObject({ active: true });

    const live = wait.execute(
      { agentId: AGT_A, afterSequence: 1, timeoutMs: 30_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(inputEvent(2, 'live event 2'));
    const liveResult = await live;
    expect(liveResult).toMatchObject({ status: 'update', nextSequence: 2 });

    const recovered = (await timeline.execute(
      { agentId: AGT_A, afterSequence: 1 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(timeline, recovered);
    expect(recovered.events).toHaveLength(1);
    expect((recovered.events as Array<Record<string, unknown>>)[0]).toMatchObject({
      sequence: 2,
      text: 'durable event 2',
    });
    expect(
      fetchRecorder.requests
        .map((request) => pathAndQuery(request).query.get('after_sequence'))
        .filter((value): value is string => value !== null),
    ).toContain('1');
    harness.service.dispose();
    harness.dispose();
  });

  it('returns promptly as not_watching when no watch is active, without credentials or network', async () => {
    const { harness, fetchRecorder, clock } = createEventHarness();
    const wait = waitToolOf(harness);
    const result = (await wait.execute(
      { agentId: AGT_X, timeoutMs: 10_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, result);
    expect(result).toMatchObject({
      agentId: AGT_X,
      status: 'timeout',
      reason: 'not_watching',
      events: [],
      watchActive: false,
      connectionState: 'not_started',
      waitedMs: 0,
    });
    expect(clock.pending()).toBe(0);
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    const rendered = renderText(wait, { agentId: AGT_X }, result, DEFAULT_CONFIG.maxRenderTextChars);
    expect(rendered).toMatch(/omnara_watch_agent|omnara_read_timeline/);
    harness.dispose();
  });

  it('settles pending waits when the service is disposed', async () => {
    const { harness, fakeStream, clock } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    const promise = wait.execute(
      { agentId: AGT_A, timeoutMs: 30_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    expect(clock.pending()).toBe(2);
    harness.service.dispose();
    const result = await promise;
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'watch_stopped',
      events: [],
      watchActive: false,
      waitedMs: 0,
    });
    expect(fakeStream.stream().aborted).toBe(true);
    expect(clock.pending()).toBe(0);
    harness.dispose();
  });

  it('caps wait results by maxEventTextBytes and maxResponseBytes with clean truncation flags', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 48,
      maxResponseBytes: 800,
      maxEventsPerRead: 20,
    });
    const { harness, fakeStream, config: harnessConfig } = createEventHarness({ config });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    for (let sequence = 1; sequence <= 6; sequence += 1) {
      fakeStream.stream().push(
        inputEvent(sequence, `${'q'.repeat(200)} token ${PAT}`),
      );
    }
    await flush();
    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, result);
    expect(result.status).toBe('update');
    expect(result.truncated).toBe(true);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThan(6);
    for (const event of events) {
      expect(event.truncated).toBe(true);
      expect(Buffer.byteLength(event.text as string, 'utf8')).toBeLessThanOrEqual(48);
      expect(String(event.text)).not.toContain(PAT);
    }
    expect(result.nextSequence).toBe(events.at(-1)?.sequence);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(
      harnessConfig.maxResponseBytes,
    );
    const rendered = renderText(wait, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).not.toContain(PAT);
    expect(rendered).toMatch(/truncated/i);
    harness.service.dispose();
    harness.dispose();
  });

  it('does not wake on delta previews and reports reconnect wakeups with authoritative refresh', async () => {
    const { harness, fakeStream, clock } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());

    const pending = wait.execute(
      { agentId: AGT_A, timeoutMs: 300 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(deltaFrame(1, 'ephemeral preview'));
    await flush();
    clock.advance(300);
    const timedOut = await pending;
    expect(timedOut).toMatchObject({ status: 'timeout', reason: 'timeout' });

    const reconnecting = wait.execute(
      { agentId: AGT_A, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 50,
      error: new AgentEventStreamError({ kind: 'transport', message: 'lost' }),
    });
    fakeStream.stream().emitConnection({ state: 'connected', reconnected: true });
    const result = await reconnecting;
    validateOutput(wait, result);
    expect(result).toMatchObject({
      status: 'update',
      reason: 'reconnected',
      events: [],
      needsAuthoritativeRefresh: true,
      watchActive: true,
      connectionState: 'connected',
    });
    const status = (await watch.execute({ action: 'status', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    expect(status).toMatchObject({
      deltaPreviewCount: 0,
      needsAuthoritativeRefresh: true,
      connectionState: 'connected',
    });
    harness.service.dispose();
    harness.dispose();
  });

  it('prefers saved events over an earlier tool update when resolving immediately', async () => {
    const { harness, fakeStream } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(toolCallUpdate('running'));
    fakeStream.stream().push(inputEvent(1, 'saved first'));
    await flush();
    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 },
      execFor(),
    )) as Record<string, unknown>;
    expect(result.status).toBe('update');
    expect(result.reason).toBe('saved_event');
    expect((result.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([1]);
    expect(result.needsAuthoritativeRefresh).toBe(true);
    harness.service.dispose();
    harness.dispose();
  });

  it('rejects extra secret fields from contrived upstream event payloads', () => {
    const { harness } = createEventHarness();
    const wait = waitToolOf(harness);
    const valid = {
      agentId: AGT_A,
      status: 'update',
      reason: 'saved_event',
      events: [
        {
          id: EVT_1,
          sequence: 1,
          eventKind: 'agent_input',
          agentId: AGT_A,
          createdAt: CREATED,
          text: 'hello',
          truncated: false,
          blockCount: 1,
        },
      ],
      nextSequence: 1,
      lastSavedSequence: 1,
      truncated: false,
      watchActive: true,
      connectionState: 'connected',
      needsAuthoritativeRefresh: false,
      pendingInteraction: false,
      waitedMs: 12,
      wake: { mode: 'off', paused: false, pending: false, wakesSent: 0 },
    };
    expect(validateJsonSchemaValue(wait.output.schema, valid)).toEqual([]);
    const injected = {
      ...valid,
      events: [{ ...valid.events[0], secret: PAT }],
    };
    expect(validateJsonSchemaValue(wait.output.schema, injected).length).toBeGreaterThan(0);
    harness.dispose();
  });
});

describe('omnara_read_timeline budget and nested schema edges', () => {
  it('keeps the newest turn_events when maxResponseBytes trims and advances nextBeforeSequence without skipping', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_200,
      maxEventsPerRead: 20,
    });
    const rawEvents = Array.from({ length: 6 }, (_, index) =>
      rawEvent(11 + index, { text: `turn-event-${11 + index}-${'t'.repeat(120)}` }),
    );
    const { harness, config: harnessConfig } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse({ data: rawEvents, next_before_sequence: 10 }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, beforeSequence: 17, limit: 20 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.truncated).toBe(true);
    expect(result.hasMore).toBe(true);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThan(6);
    const sequences = events.map((event) => event.sequence as number);
    expect(sequences.at(-1)).toBe(16);
    expect(sequences).toEqual(
      Array.from({ length: sequences.length }, (_, index) => 17 - sequences.length + index),
    );
    expect(result.nextBeforeSequence).toBe(sequences[0]);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(
      harnessConfig.maxResponseBytes,
    );
    const nextBefore = result.nextBeforeSequence as number;
    const returned = new Set(sequences);
    const older = [11, 12, 13, 14, 15, 16].filter((sequence) => sequence < nextBefore);
    expect(older.every((sequence) => !returned.has(sequence))).toBe(true);
    expect([...older, ...sequences]).toEqual([11, 12, 13, 14, 15, 16]);
    const rendered = renderText(tool, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).toMatch(/beforeSequence/);
    harness.dispose();
  });

  it('caps turns by maxResponseBytes keeping the newest contiguous turns and a non-skipping cursor', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_500,
      maxEventsPerRead: 20,
    });
    const turns = [6, 5, 4, 3, 2, 1].map((turnSequence) => ({
      ...turnBody(`trn_${'a'.repeat(25)}${'abcdef'[turnSequence - 1] ?? 'a'}`, turnSequence),
      latest_event: rawEvent(2, {
        id: EVT_2,
        eventKind: 'model_output',
        text: `latest-${turnSequence}-${'L'.repeat(700)}`,
      }),
      latest_semantic_event: rawEvent(2, {
        id: EVT_3,
        eventKind: 'model_output',
        text: `semantic-${turnSequence}-${'S'.repeat(700)}`,
      }),
    }));
    const { harness, config: harnessConfig } = createEventHarness({
      config,
      fetchHandler: () => jsonResponse({ data: turns, next_before_turn_sequence: null }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turns', limit: 20 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.truncated).toBe(true);
    expect(result.hasMore).toBe(true);
    const kept = result.turns as Array<Record<string, unknown>>;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
    const keptSequences = kept.map((turn) => turn.turnSequence as number);
    expect(keptSequences).toEqual(
      Array.from({ length: keptSequences.length }, (_, index) => 6 - index),
    );
    expect(result.nextBeforeTurnSequence).toBe(keptSequences.at(-1));
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(
      harnessConfig.maxResponseBytes,
    );
    const cursor = result.nextBeforeTurnSequence as number;
    const remaining = [6, 5, 4, 3, 2, 1].filter((sequence) => sequence < cursor);
    expect([...remaining, ...keptSequences].sort((a, b) => b - a)).toEqual([6, 5, 4, 3, 2, 1]);
    harness.dispose();
  });

  it('rejects extra secret fields nested inside turns and their latest event projections', () => {
    const { harness } = createEventHarness();
    const read = timelineEvents(harness);
    const validEvent = {
      id: EVT_1,
      sequence: 1,
      eventKind: 'agent_input',
      agentId: AGT_A,
      createdAt: CREATED,
      text: 'hello',
      truncated: false,
      blockCount: 1,
    };
    const validTurn = {
      id: TRN_A,
      turnSequence: 1,
      eventCount: 2,
      startedAt: CREATED,
      updatedAt: UPDATED,
      openingEventCount: 1,
      latestEvent: validEvent,
      latestSemanticEvent: validEvent,
    };
    const valid = {
      view: 'turns',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [],
      turns: [validTurn],
      nextBeforeTurnSequence: null,
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(read.output.schema, valid)).toEqual([]);
    expect(
      validateJsonSchemaValue(read.output.schema, {
        ...valid,
        turns: [{ ...validTurn, secret: PAT }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(read.output.schema, {
        ...valid,
        turns: [{ ...validTurn, latestEvent: { ...validEvent, secret: PAT } }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(read.output.schema, {
        ...valid,
        turns: [{ ...validTurn, latestSemanticEvent: { ...validEvent, token: PAT } }],
      }).length,
    ).toBeGreaterThan(0);
    harness.dispose();
  });
});

describe('restart continuity and truncated semantics through tools', () => {
  it('resumes durable cursor and refresh after a stream error and reports an old-cursor gap as truncated', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventsPerRead: 2,
    });
    let baselineLookups = 0;
    const { harness, fakeStream } = createEventHarness({
      config,
      fetchHandler: (request) => {
        const { query } = pathAndQuery(request);
        if (query.get('before_sequence') === '0' && query.get('limit') === '1') {
          baselineLookups += 1;
          return jsonResponse(
            baselineLookups === 1
              ? eventsBody([])
              : eventsBody([rawEvent(3, { text: 'latest 3' })], { nextAfter: 3 }),
          );
        }
        return jsonResponse(eventsBody([]));
      },
    });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    for (const sequence of [1, 2, 3]) fakeStream.stream().push(inputEvent(sequence));
    await flush();
    fakeStream
      .stream()
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'connection lost' }));
    await flush();

    const restarted = (await watch.execute(
      { action: 'start', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, restarted);
    expect(restarted).toMatchObject({
      status: 'started',
      active: true,
      lastSavedSequence: 3,
      needsAuthoritativeRefresh: true,
      bufferedEvents: 2,
    });
    expect(fakeStream.stream(1).options.query).toEqual({
      stream_deltas: false,
      after_sequence: 3,
    });
    expect(fakeStream.stream(1).options.headers).toEqual({ 'Last-Event-ID': 3 });

    fakeStream.stream(1).push(inputEvent(4));
    await flush();
    const waited = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, waited);
    expect(waited).toMatchObject({
      status: 'update',
      reason: 'saved_event',
      truncated: true,
      needsAuthoritativeRefresh: true,
    });
    expect((waited.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      3, 4,
    ]);
    harness.service.dispose();
    harness.dispose();
  });

  it('reports per-event text clipping separately from page truncation in wait render', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 32,
    });
    const { harness, fakeStream, config: harnessConfig } = createEventHarness({ config });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(inputEvent(1, 'x'.repeat(200)));
    await flush();
    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, result);
    expect(result.truncated).toBe(false);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events[0]?.truncated).toBe(true);
    expect(Buffer.byteLength(String(events[0]?.text ?? ''), 'utf8')).toBeLessThanOrEqual(32);
    const rendered = renderText(wait, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).toContain('Event content truncated to fit the per-event or response byte limit.');
    expect(rendered).not.toContain('Event text truncated');
    expect(rendered).not.toContain('Output truncated');
    harness.service.dispose();
    harness.dispose();
  });

  it('uses neutral truncation wording when wait budget shrinks a large event', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 50_000,
      maxResponseBytes: 600,
    });
    const { harness, fakeStream, config: harnessConfig } = createEventHarness({ config });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(inputEvent(1, 'R'.repeat(5_000)));
    await flush();
    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, result);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]?.truncated).toBe(true);
    expect(String(events[0]?.text ?? '').length).toBeLessThan(5_000);
    const rendered = renderText(wait, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).toContain('Event content truncated to fit the per-event or response byte limit.');
    expect(rendered).not.toContain('Event text truncated');
    harness.service.dispose();
    harness.dispose();
  });

  it('starts at the current latest baseline when afterSequence omits the retained snapshot and honors an explicit override', async () => {
    const { harness, fakeStream } = createEventHarness();
    const watch = watchTool(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream(0).push(inputEvent(3));
    await flush();
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const resumed = (await watch.execute(
      { action: 'start', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, resumed);
    expect(fakeStream.stream(1).options.query).toEqual({ stream_deltas: false, after_sequence: 0 });
    expect(fakeStream.stream(1).options.headers).toEqual({ 'Last-Event-ID': 0 });
    expect(resumed).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 1 });
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const overridden = (await watch.execute(
      { action: 'start', agentId: AGT_A, afterSequence: 7 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, overridden);
    expect(fakeStream.stream(2).options.query).toEqual({ stream_deltas: false, after_sequence: 7 });
    expect(fakeStream.stream(2).options.headers).toEqual({ 'Last-Event-ID': 7 });
    expect(overridden).toMatchObject({ lastSavedSequence: 7, bufferedEvents: 0 });
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    await watch.execute({ action: 'start', agentId: AGT_B }, execFor());
    expect(fakeStream.stream(3).options.query).toEqual({ stream_deltas: false, after_sequence: 0 });
    expect(fakeStream.stream(3).options.headers).toEqual({ 'Last-Event-ID': 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('clamps lastSavedSequence to the carried ring on an implicit empty-baseline restart so server replay never duplicates ring or wait events', async () => {
    const { harness, fakeStream } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor());
    fakeStream.stream(0).push(inputEvent(3, 'buffered original 3'));
    await flush();
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const resumed = (await watch.execute(
      { action: 'start', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, resumed);
    expect(fakeStream.stream(1).options.query).toEqual({ stream_deltas: false, after_sequence: 0 });
    expect(fakeStream.stream(1).options.headers).toEqual({ 'Last-Event-ID': 0 });
    expect(resumed).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 1 });

    fakeStream.stream(1).push(inputEvent(3, 'replayed duplicate 3'));
    await flush();
    const status = (await watch.execute(
      { action: 'status', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    expect(status).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 1 });
    const waited = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, waited);
    expect(waited.events).toHaveLength(1);
    expect((waited.events as Array<Record<string, unknown>>)[0]).toMatchObject({
      sequence: 3,
      text: 'buffered original 3',
    });
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const explicit = (await watch.execute(
      { action: 'start', agentId: AGT_A, afterSequence: 0 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, explicit);
    expect(explicit).toMatchObject({ lastSavedSequence: 0, bufferedEvents: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('carries retained undelivered buffered events across an implicit-baseline restart while explicit afterSequence starts clean', async () => {
    const { harness, fakeStream } = createEventHarness({
      fetchHandler: (request) => {
        const { query } = pathAndQuery(request);
        if (query.get('before_sequence') === '0' && query.get('limit') === '1') {
          return jsonResponse(eventsBody([rawEvent(3, { text: 'latest 3' })], { nextAfter: 3 }));
        }
        return jsonResponse(eventsBody([]));
      },
    });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor());
    fakeStream.stream(0).push(inputEvent(3, 'buffered undelivered 3'));
    await flush();
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const resumed = (await watch.execute(
      { action: 'start', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, resumed);
    expect(fakeStream.stream(1).options.query).toEqual({ stream_deltas: false, after_sequence: 3 });
    expect(fakeStream.stream(1).options.headers).toEqual({ 'Last-Event-ID': 3 });
    expect(resumed).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 1 });
    const waited = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, waited);
    expect(waited).toMatchObject({ status: 'update', reason: 'saved_event' });
    expect((waited.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      3,
    ]);
    expect((waited.events as Array<Record<string, unknown>>)[0]?.text).toContain(
      'buffered undelivered 3',
    );
    await watch.execute({ action: 'stop', agentId: AGT_A }, execFor());

    const explicit = (await watch.execute(
      { action: 'start', agentId: AGT_A, afterSequence: 3 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(watch, explicit);
    expect(fakeStream.stream(2).options.query).toEqual({ stream_deltas: false, after_sequence: 3 });
    expect(fakeStream.stream(2).options.headers).toEqual({ 'Last-Event-ID': 3 });
    expect(explicit).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('returns a budget_too_small timeout with a render hint when maxResponseBytes cannot fit a wait event', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 400,
    });
    const { harness, fakeStream, config: harnessConfig } = createEventHarness({ config });
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(inputEvent(1, 'payload'));
    await flush();

    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, result);
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'budget_too_small',
      events: [],
      nextSequence: 0,
      lastSavedSequence: 1,
      truncated: true,
    });
    const rendered = renderText(wait, { agentId: AGT_A }, result, harnessConfig.maxRenderTextChars);
    expect(rendered).toMatch(/maxResponseBytes|response budget/i);
    expect(rendered).toMatch(/raise maxResponseBytes/i);
    expect(rendered).toMatch(/omnara_read_timeline/i);
    expect(rendered).not.toMatch(/Next cursor:.*afterSequence 0/);

    const repeat = (await wait.execute(
      { agentId: AGT_A, afterSequence: result.nextSequence, timeoutMs: 1_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, repeat);
    expect(repeat.status).toBe('timeout');
    expect(repeat.reason).toBe('budget_too_small');
    expect(repeat.nextSequence).toBe(0);
    harness.service.dispose();
    harness.dispose();
  });
});


function renderBlocks(tool: ToolDefinition, args: unknown, value: unknown): string {
  const blocks = tool.output.render(args, value as never);
  expect(Array.isArray(blocks)).toBe(true);
  let text = '';
  for (const block of blocks) {
    if (block.type === 'text') text += block.text;
  }
  return text;
}

describe('readable single events, reasoning separation, and view event', () => {
  it('keeps [reasoning, text] answer-only by default with newlines and shows labeled reasoning only when requested', async () => {
    const answer = '# Final answer\n\nLine two with **Markdown**\n```ts\nconst x = 1;\n```';
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(1875, {
              id: EVT_2,
              eventKind: 'model_output',
              blocks: [
                { type: 'reasoning', text: 'INTERNAL SCRATCHPAD ONLY' },
                { type: 'text', text: answer },
              ],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);

    const result = (await tool.execute({ agentId: AGT_A, limit: 1 }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    const event = (result.events as Array<Record<string, unknown>>)[0]!;
    expect(event.text).toBe(answer);
    expect(event.reasoning).toBeUndefined();
    expect(event.truncated).toBe(false);
    expect(result.truncated).toBe(false);
    const rendered = renderBlocks(tool, { agentId: AGT_A, limit: 1 }, result);
    expect(rendered).toContain(answer);
    expect(rendered).not.toContain('INTERNAL SCRATCHPAD ONLY');
    expect(rendered).not.toContain('Reasoning (internal scratchpad):');

    const withReasoning = (await tool.execute(
      { agentId: AGT_A, limit: 1, includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, withReasoning);
    const eventWithReasoning = (withReasoning.events as Array<Record<string, unknown>>)[0]!;
    expect(eventWithReasoning.text).toBe(answer);
    expect(eventWithReasoning.reasoning).toBe('INTERNAL SCRATCHPAD ONLY');
    const renderedWithReasoning = renderBlocks(
      tool,
      { agentId: AGT_A, limit: 1, includeReasoning: true },
      withReasoning,
    );
    expect(renderedWithReasoning).toContain(answer);
    expect(renderedWithReasoning).toContain('Reasoning (internal scratchpad):');
    expect(renderedWithReasoning).toContain('INTERNAL SCRATCHPAD ONLY');
    expect(renderedWithReasoning.indexOf(answer)).toBeLessThan(
      renderedWithReasoning.indexOf('Reasoning (internal scratchpad):'),
    );

    expect(fetchRecorder.requests).toHaveLength(2);
    expect(pathAndQuery(fetchRecorder.requests[0]!).query.get('limit')).toBe('1');
    expect(config.maxRenderTextChars).toBe(4_096);
    harness.dispose();
  });

  it('loads one event by exact sequence via view event, including sequence 0, and reports clear not-found errors', async () => {
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: (request) => {
        const { query } = pathAndQuery(request);
        const after = query.get('after_sequence');
        if (after === '1874') {
          return jsonResponse(
            eventsBody([
              rawEvent(1875, {
                id: EVT_2,
                eventKind: 'model_output',
                text: 'the actual final answer\nsecond line',
              }),
            ]),
          );
        }
        if (query.get('before_sequence') === '1') {
          return jsonResponse(eventsBody([]));
        }
        return jsonResponse(eventsBody([rawEvent(1874, { text: 'wrong event' })]));
      },
    });
    const tool = timelineEvents(harness);

    const result = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 1875 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'event',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      hasMore: false,
      truncated: false,
    });
    const events = result.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ sequence: 1875, eventKind: 'model_output' });
    expect(events[0]?.text).toBe('the actual final answer\nsecond line');
    const firstQuery = pathAndQuery(fetchRecorder.requests[0]!).query;
    expect(firstQuery.get('after_sequence')).toBe('1874');
    expect(firstQuery.get('before_sequence')).toBeNull();
    expect(firstQuery.get('limit')).toBe('1');
    const rendered = renderBlocks(tool, { agentId: AGT_A, view: 'event', sequence: 1875 }, result);
    expect(rendered).toContain('the actual final answer\nsecond line');

    await expect(
      tool.execute({ agentId: AGT_A, view: 'event', sequence: 0 }, execFor()),
    ).rejects.toMatchObject({ code: 'omnara_not_found' });
    const zeroQuery = pathAndQuery(fetchRecorder.requests[1]!).query;
    expect(zeroQuery.get('before_sequence')).toBe('1');
    expect(zeroQuery.get('after_sequence')).toBeNull();
    expect(zeroQuery.get('limit')).toBe('1');

    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A, view: 'event', sequence: 999 }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe('omnara_not_found');
    expect((caught as Error).message).toMatch(/not found/i);
    expect((caught as Error).message).toContain('#999');
    harness.dispose();
  });

  it('rejects incompatible event-view arguments and sequence on other views before network', async () => {
    const { harness, fetchRecorder, fakeStream } = createEventHarness();
    const tool = timelineEvents(harness);
    const cases: Array<Record<string, unknown>> = [
      { agentId: AGT_A, view: 'event' },
      { agentId: AGT_A, view: 'event', sequence: -1 },
      { agentId: AGT_A, view: 'event', sequence: 1.5 },
      { agentId: AGT_A, view: 'event', sequence: 1, afterSequence: 0 },
      { agentId: AGT_A, view: 'event', sequence: 1, beforeSequence: 2 },
      { agentId: AGT_A, view: 'event', sequence: 1, beforeTurnSequence: 1 },
      { agentId: AGT_A, view: 'event', sequence: 1, turnId: TRN_A },
      { agentId: AGT_A, view: 'event', sequence: 1, limit: 1 },
      { agentId: AGT_A, view: 'event', sequence: 1, includeReasoning: 'yes' },
      { agentId: AGT_A, view: 'events', sequence: 1 },
      { agentId: AGT_A, view: 'turns', sequence: 2 },
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, sequence: 1 },
    ];
    for (const args of cases) {
      await expectInvalidInput(tool.execute(args, execFor()), JSON.stringify(args));
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('reads and renders a >12,000-char single event full with Markdown/newlines/emoji and no 400/4,096 chop', async () => {
    const longText = Array.from(
      { length: 240 },
      (_, index) => `## Section ${index} 😀\n- **item** ${'x'.repeat(40)}`,
    ).join('\n');
    expect(longText.length).toBeGreaterThan(12_000);
    const { harness } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(5, {
              eventKind: 'model_output',
              blocks: [{ type: 'text', text: longText }],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);

    for (const args of [
      { agentId: AGT_A, view: 'event', sequence: 5 },
      { agentId: AGT_A, limit: 1 },
    ]) {
      const result = (await tool.execute(args, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      const event = (result.events as Array<Record<string, unknown>>)[0]!;
      expect(event.text).toBe(longText);
      expect(event.truncated).toBe(false);
      expect(result.truncated).toBe(false);
      expect(String(event.text).length).toBeGreaterThan(12_000);
      const rendered = renderBlocks(tool, args, result);
      expect(rendered.length).toBeGreaterThan(4_096);
      expect(rendered).toContain(longText);
      expect(rendered).toContain('## Section 0 😀\n- **item**');
      expect(rendered.split('\n').length).toBeGreaterThan(240);
    }
    harness.dispose();
  });

  it('marks truncated only past maxEventTextBytes and redacts before truncation/paging', async () => {
    const longText = '😀'.repeat(200) + 'z'.repeat(200);
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 64,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(6, { eventKind: 'model_output', blocks: [{ type: 'text', text: longText }] }),
            rawEvent(7, {
              eventKind: 'model_output',
              blocks: [{ type: 'text', text: `${'x'.repeat(30)}${PAT}${'y'.repeat(100)}` }],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const capped = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 6 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, capped);
    const cappedEvent = (capped.events as Array<Record<string, unknown>>)[0]!;
    expect(cappedEvent.truncated).toBe(true);
    expect(capped.truncated).toBe(true);
    expect(Buffer.byteLength(String(cappedEvent.text), 'utf8')).toBeLessThanOrEqual(64);
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(String(cappedEvent.text)))).not.toThrow();
    const cappedRender = renderBlocks(tool, { agentId: AGT_A, view: 'event', sequence: 6 }, capped);
    expect(cappedRender).toContain('[truncated] Event content truncated to fit the per-event or response byte limit.');

    const redacted = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 7 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, redacted);
    const redactedEvent = (redacted.events as Array<Record<string, unknown>>)[0]!;
    expect(String(redactedEvent.text)).toContain('[REDACTED]');
    expect(String(redactedEvent.text)).not.toContain(PAT);
    expect(String(redactedEvent.text)).not.toContain('omnara_pat');
    expect(String(redactedEvent.text)).not.toContain('omnar');

    // Ephemeral secret text cut at the byte cap proves redaction runs before truncation:
    // redacting after truncation would leave the partial prefix 'SUPERSECRET' unredacted.
    const ephemeral = 'SUPERSECRETVALUE';
    const unregister = registerEphemeralSecret(ephemeral);
    const ephemeralHarness = createEventHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventTextBytes: 40,
      }),
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(8, {
              eventKind: 'model_output',
              blocks: [{ type: 'text', text: `${'x'.repeat(30)}${ephemeral}${'y'.repeat(100)}` }],
            }),
          ]),
        ),
    });
    const ephemeralTool = timelineEvents(ephemeralHarness.harness);
    const ephemeralResult = (await ephemeralTool.execute(
      { agentId: AGT_A, view: 'event', sequence: 8 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(ephemeralTool, ephemeralResult);
    const ephemeralText = String(
      (ephemeralResult.events as Array<Record<string, unknown>>)[0]?.text ?? '',
    );
    expect(ephemeralText).toContain('[REDACTED]');
    expect(ephemeralText).not.toContain('SUPERSECRET');
    expect(ephemeralText).not.toContain(ephemeral);
    unregister();
    ephemeralHarness.harness.dispose();
    harness.dispose();
  });

  it('keeps multi-event list views compact with a full-event hint and bounded by maxRenderTextChars', async () => {
    const longA = `first ${'a'.repeat(800)}\nsecond line`;
    const longB = `other ${'b'.repeat(800)}\nsecond line`;
    const { harness, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(1, { text: longA }),
            rawEvent(2, { id: EVT_2, eventKind: 'model_output', text: longB }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute({ agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    const rendered = renderBlocks(tool, { agentId: AGT_A }, result);
    expect(rendered.length).toBeLessThanOrEqual(config.maxRenderTextChars);
    expect(rendered).toContain('...');
    expect(rendered).toContain(
      'Read full event with omnara_read_timeline(view: "event", sequence: 1)',
    );
    expect(rendered).toContain(
      'Read full event with omnara_read_timeline(view: "event", sequence: 2)',
    );
    harness.dispose();
  });

  it('wait carries the real answer text (not reasoning) and renders single settled events in full', async () => {
    const { harness, fakeStream, config } = createEventHarness();
    const watch = watchTool(harness);
    const wait = waitToolOf(harness);
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());

    const pending = wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(
      modelOutputEvent(7, [
        { type: 'reasoning', text: 'WAIT SCRATCHPAD MUST NOT LEAK' },
        { type: 'text', text: 'WAIT FINAL ANSWER\nline 2' },
      ]),
    );
    const result = await pending;
    validateOutput(wait, result);
    const event = (result.events as Array<Record<string, unknown>>)[0]!;
    expect(event.text).toBe('WAIT FINAL ANSWER\nline 2');
    expect(event.reasoning).toBeUndefined();
    const rendered = renderBlocks(wait, { agentId: AGT_A }, result);
    expect(rendered).toContain('WAIT FINAL ANSWER\nline 2');
    expect(rendered).not.toContain('WAIT SCRATCHPAD');

    const longText = Array.from(
      { length: 160 },
      (_, index) => `## Wait section ${index}\n- value ${'w'.repeat(40)}`,
    ).join('\n');
    expect(longText.length).toBeGreaterThan(8_000);
    const nextWait = wait.execute(
      { agentId: AGT_A, afterSequence: 7, timeoutMs: 5_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(modelOutputEvent(8, [{ type: 'text', text: longText }]));
    const longResult = await nextWait;
    validateOutput(wait, longResult);
    const longEvent = (longResult.events as Array<Record<string, unknown>>)[0]!;
    expect(longEvent.text).toBe(longText);
    expect(longResult.truncated).toBe(false);
    const longRendered = renderBlocks(wait, { agentId: AGT_A }, longResult);
    expect(longRendered).toContain(longText);
    expect(longRendered.length).toBeGreaterThan(config.maxRenderTextChars);
    harness.service.dispose();
    harness.dispose();
  });

  it('accepts timeline limits up to the Omnara 500 hard cap and rejects 501', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventsPerRead: 500,
    });
    const { harness, fetchRecorder } = createEventHarness({
      config,
      fetchHandler: () => jsonResponse(eventsBody([])),
    });
    const tool = timelineEvents(harness);
    await tool.execute({ agentId: AGT_A, limit: 500 }, execFor());
    expect(pathAndQuery(fetchRecorder.requests[0]!).query.get('limit')).toBe('500');
    await expect(tool.execute({ agentId: AGT_A, limit: 501 }, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    harness.dispose();
  });

  it('validates strict output schemas for the event view and reasoning field', () => {
    const { harness } = createEventHarness();
    const tool = timelineEvents(harness);
    const event = {
      id: EVT_1,
      sequence: 1,
      eventKind: 'model_output',
      agentId: AGT_A,
      createdAt: CREATED,
      text: 'answer',
      reasoning: 'reasoning',
      truncated: false,
      blockCount: 2,
    };
    const valid = {
      view: 'event',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [event],
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...valid,
        events: [{ ...event, secret: PAT }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...valid,
        events: [{ ...event, reasoning: 42 }],
      }).length,
    ).toBeGreaterThan(0);
    expect(validateJsonSchemaValue(tool.output.schema, { ...valid, view: 'bogus' }).length).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...valid, secret: PAT }).length,
    ).toBeGreaterThan(0);
    harness.dispose();
  });
});


function hasLoneSurrogate(text: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text);
}

describe('v0.5.0 review round 1 budget, schema, and render fixes', () => {
  it('preserves a newline-heavy answer by dropping reasoning first in the event-view budget', async () => {
    const answer = `${'answer line\n'.repeat(40)}FINAL ANSWER`;
    const reasoning = `${'scratch\n'.repeat(60)}`;
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_400,
      maxEventTextBytes: 65_536,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(10, {
              eventKind: 'model_output',
              blocks: [
                { type: 'reasoning', text: reasoning },
                { type: 'text', text: answer },
              ],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 10, includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_400);
    const event = (result.events as Array<Record<string, unknown>>)[0]!;
    expect(event.text).toBe(answer);
    expect(event.reasoning).toBeUndefined();
    expect(event.truncated).toBe(true);
    expect(result.truncated).toBe(true);
    const rendered = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'event', sequence: 10, includeReasoning: true },
      result,
    );
    expect(rendered).toContain(answer);
    expect(rendered).not.toContain('(no answer text)');
    expect(rendered).toContain('[truncated]');
    harness.dispose();
  });

  it('fits escape-heavy control-char answers by actual serialized bytes instead of wiping text', async () => {
    const heavy = '\u0001'.repeat(400);
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_200,
      maxEventTextBytes: 65_536,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(11, {
              eventKind: 'model_output',
              blocks: [{ type: 'text', text: heavy }],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 11 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_200);
    const event = (result.events as Array<Record<string, unknown>>)[0]!;
    expect(String(event.text).length).toBeGreaterThan(0);
    expect(event.truncated).toBe(true);
    expect(String(event.text)).toMatch(/^\u0001+$/u);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeGreaterThan(900);
    harness.dispose();
  });

  it('flags truncated and keeps the event when reasoning-only content exceeds maxResponseBytes', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_400,
      maxEventTextBytes: 65_536,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(12, {
              eventKind: 'model_output',
              blocks: [{ type: 'reasoning', text: `${'r\n'.repeat(20_000)}` }],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 12, includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_400);
    const events = result.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]?.text).toBe('');
    expect(events[0]?.reasoning).toBeUndefined();
    expect(events[0]?.truncated).toBe(true);
    expect(result.truncated).toBe(true);
    const rendered = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'event', sequence: 12, includeReasoning: true },
      result,
    );
    expect(rendered).toContain('(no answer text)');
    expect(rendered).toContain('[truncated]');

    const defaultResult = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 12 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, defaultResult);
    expect((defaultResult.events as Array<Record<string, unknown>>)[0]?.truncated).toBe(false);
    expect(defaultResult.truncated).toBe(false);
    harness.dispose();
  });

  it('keeps reasoning-heavy events/turn_events with non-stale cursors instead of dropping to an empty page', async () => {
    const hugeReasoning = '\n'.repeat(65_536);
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_800,
      maxEventTextBytes: 65_536,
      maxEventsPerRead: 10,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: (request) => {
        const { pathname } = pathAndQuery(request);
        const data = [
          rawEvent(20, {
            eventKind: 'model_output',
            blocks: [{ type: 'reasoning', text: hugeReasoning }],
          }),
          rawEvent(21, { id: EVT_2, eventKind: 'model_output', text: 'second answer' }),
        ];
        if (pathname.endsWith('/events')) {
          return jsonResponse(eventsBody(data, { nextAfter: 21, hasMore: false }));
        }
        return jsonResponse({ data, next_before_sequence: 19 });
      },
    });
    const tool = timelineEvents(harness);
    const eventsResult = (await tool.execute(
      { agentId: AGT_A, view: 'events', includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, eventsResult);
    expect(Buffer.byteLength(JSON.stringify(eventsResult), 'utf8')).toBeLessThanOrEqual(1_800);
    const kept = eventsResult.events as Array<Record<string, unknown>>;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept[0]?.sequence).toBe(20);
    expect(kept[0]?.reasoning).toBeUndefined();
    expect(kept[0]?.truncated).toBe(true);
    expect(eventsResult.nextAfterSequence).toBe(kept.at(-1)?.sequence);
    expect(eventsResult.hasMore).toBe(true);
    const eventsRender = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'events', includeReasoning: true },
      eventsResult,
    );
    expect(eventsRender).not.toContain('No saved events found.');

    const turnResult = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'turn_events',
        turnId: TRN_A,
        beforeSequence: 30,
        limit: 10,
        includeReasoning: true,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, turnResult);
    expect(Buffer.byteLength(JSON.stringify(turnResult), 'utf8')).toBeLessThanOrEqual(1_800);
    const turnEvents = turnResult.events as Array<Record<string, unknown>>;
    expect(turnEvents.length).toBeGreaterThan(0);
    expect(turnEvents[0]?.sequence).toBe(20);
    expect(turnEvents[0]?.reasoning).toBeUndefined();
    expect(turnEvents[0]?.truncated).toBe(true);
    expect(turnResult.nextBeforeSequence).toBe(turnEvents[0]?.sequence);
    harness.dispose();
  });

  it('never leaves a stale cursor when budget drops every event', () => {
    const event = (sequence: number): TimelineEvent => ({
      id: `evt_${sequence}`,
      sequence,
      eventKind: 'model_output',
      agentId: AGT_A,
      createdAt: CREATED,
      text: 'x'.repeat(500),
      truncated: false,
      blockCount: 1,
    });
    const base: TimelineReadResult = {
      view: 'events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [event(5)],
      nextAfterSequence: 5,
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    };
    const forward = capTimelineResult(base, 1, { afterSequence: 0 });
    expect(forward.events).toEqual([]);
    expect(forward.nextAfterSequence).toBe(4);
    const backwards = capTimelineResult(
      { ...base, view: 'turn_events', nextBeforeSequence: 6, nextAfterSequence: undefined },
      1,
      { beforeSequence: 10 },
    );
    expect(backwards.events).toEqual([]);
    expect(backwards.nextBeforeSequence).toBe(10);
  });

  it('shrink-reasons turns with huge reasoning-only latest events and preserves cursors/render', async () => {
    const hugeReasoning = '\n'.repeat(65_536);
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_800,
      maxEventTextBytes: 65_536,
    });
    const turn = {
      ...turnBody(TRN_A, 5),
      latest_event: rawEvent(7, {
        id: EVT_2,
        eventKind: 'model_output',
        blocks: [{ type: 'reasoning', text: hugeReasoning }],
      }),
      latest_semantic_event: rawEvent(8, {
        id: EVT_3,
        eventKind: 'model_output',
        blocks: [{ type: 'reasoning', text: hugeReasoning }],
      }),
    };
    const { harness } = createEventHarness({
      config,
      fetchHandler: () => jsonResponse({ data: [turn], next_before_turn_sequence: 4 }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turns', includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1_800);
    const turns = result.turns as Array<Record<string, unknown>>;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.turnSequence).toBe(5);
    expect(result.nextBeforeTurnSequence).toBe(5);
    expect(result.truncated).toBe(true);
    const rendered = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'turns', includeReasoning: true },
      result,
    );
    expect(rendered).not.toContain('No turns found.');
    expect(rendered).toContain('Output truncated');

    const synthetic: TimelineReadResult = {
      view: 'turns',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [],
      turns: [
        {
          id: TRN_A,
          turnSequence: 5,
          eventCount: 2,
          startedAt: CREATED,
          updatedAt: UPDATED,
          openingEventCount: 1,
          latestEvent: {
            id: EVT_1,
            sequence: 5,
            eventKind: 'model_output',
            agentId: AGT_A,
            createdAt: CREATED,
            text: 'x'.repeat(500),
            truncated: false,
            blockCount: 1,
          },
        },
      ],
      nextBeforeTurnSequence: 4,
      hasMore: true,
      truncated: false,
    };
    const capped = capTimelineResult(synthetic, 1, {});
    expect(capped.turns).toEqual([]);
    expect(capped.nextBeforeTurnSequence).toBe(4);
    expect(capped.truncated).toBe(true);
  });

  it('passes includeReasoning through view event (default answer-only, requested labeled separately)', async () => {
    const { harness } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(33, {
              eventKind: 'model_output',
              blocks: [
                { type: 'reasoning', text: 'SCRATCH' },
                { type: 'text', text: 'ANSWER' },
              ],
            }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const defaultResult = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 33 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, defaultResult);
    const defaultEvent = (defaultResult.events as Array<Record<string, unknown>>)[0]!;
    expect(defaultEvent.text).toBe('ANSWER');
    expect(defaultEvent.reasoning).toBeUndefined();
    const defaultRender = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'event', sequence: 33 },
      defaultResult,
    );
    expect(defaultRender).toContain('ANSWER');
    expect(defaultRender).not.toContain('SCRATCH');

    const reasoningResult = (await tool.execute(
      { agentId: AGT_A, view: 'event', sequence: 33, includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, reasoningResult);
    const reasoningEvent = (reasoningResult.events as Array<Record<string, unknown>>)[0]!;
    expect(reasoningEvent.text).toBe('ANSWER');
    expect(reasoningEvent.reasoning).toBe('SCRATCH');
    const reasoningRender = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'event', sequence: 33, includeReasoning: true },
      reasoningResult,
    );
    const labelIndex = reasoningRender.indexOf('Reasoning (internal scratchpad):');
    expect(labelIndex).toBeGreaterThan(reasoningRender.indexOf('ANSWER'));
    expect(reasoningRender.indexOf('SCRATCH')).toBeGreaterThan(labelIndex);
    harness.dispose();
  });

  it('renders the full-event hint for long turns-view latest events within maxRenderTextChars', async () => {
    const { harness, config } = createEventHarness({
      fetchHandler: () =>
        jsonResponse({
          data: [
            {
              ...turnBody(TRN_A, 3),
              latest_event: rawEvent(7, {
                id: EVT_2,
                eventKind: 'model_output',
                text: 't'.repeat(800),
              }),
              latest_semantic_event: rawEvent(7, {
                id: EVT_3,
                eventKind: 'model_output',
                text: 's'.repeat(800),
              }),
            },
          ],
          next_before_turn_sequence: null,
        }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turns' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    const rendered = renderText(tool, { agentId: AGT_A, view: 'turns' }, result, config.maxRenderTextChars);
    expect(rendered).toContain(
      'Read full event with omnara_read_timeline(view: "event", sequence: 7)',
    );
    expect(rendered.length).toBeLessThanOrEqual(config.maxRenderTextChars);
    harness.dispose();
  });

  it('renders the labeled reasoning row in compact multi-event lists and omits it by default', async () => {
    const { harness } = createEventHarness({
      fetchHandler: () =>
        jsonResponse(
          eventsBody([
            rawEvent(1, {
              eventKind: 'model_output',
              blocks: [
                { type: 'reasoning', text: 'COMPACT SCRATCH' },
                { type: 'text', text: 'a'.repeat(500) },
              ],
            }),
            rawEvent(2, { id: EVT_2, eventKind: 'model_output', text: 'second answer' }),
          ]),
        ),
    });
    const tool = timelineEvents(harness);
    const defaultResult = (await tool.execute(
      { agentId: AGT_A, view: 'events' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, defaultResult);
    const defaultRender = renderBlocks(tool, { agentId: AGT_A, view: 'events' }, defaultResult);
    expect(defaultRender).toContain('Read full event with omnara_read_timeline(view: "event", sequence: 1)');
    expect(defaultRender).toContain('second answer');
    expect(defaultRender).not.toContain('COMPACT SCRATCH');

    const reasoningResult = (await tool.execute(
      { agentId: AGT_A, view: 'events', includeReasoning: true },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, reasoningResult);
    const reasoningRender = renderBlocks(
      tool,
      { agentId: AGT_A, view: 'events', includeReasoning: true },
      reasoningResult,
    );
    expect(reasoningRender).toContain('\n  Reasoning (internal scratchpad): COMPACT SCRATCH');
    expect(reasoningRender).toContain('a'.repeat(400));
    harness.dispose();
  });

  it('rejects event views that cannot fit one event in maxResponseBytes instead of emitting an empty page', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 120,
    });
    const { harness } = createEventHarness({
      config,
      fetchHandler: () =>
        jsonResponse(
          eventsBody([rawEvent(44, { eventKind: 'model_output', text: 'answer' })]),
        ),
    });
    const tool = timelineEvents(harness);
    await expect(
      tool.execute({ agentId: AGT_A, view: 'event', sequence: 44 }, execFor()),
    ).rejects.toMatchObject({ code: 'omnara_invalid_argument' });
    // Schema variants still reject wrong view/extra fields; valid event passes.
    const valid = {
      view: 'event',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [
        {
          id: EVT_1,
          sequence: 44,
          eventKind: 'model_output',
          agentId: AGT_A,
          createdAt: CREATED,
          text: 'answer',
          truncated: false,
          blockCount: 1,
        },
      ],
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...valid, view: 'bogus' }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...valid, secret: PAT }).length,
    ).toBeGreaterThan(0);
    const missingEvents = { ...valid } as Record<string, unknown>;
    delete missingEvents.events;
    expect(validateJsonSchemaValue(tool.output.schema, missingEvents).length).toBeGreaterThan(0);
    harness.dispose();
  });

  it('keeps previewLine and truncateRender code-point safe for astral emoji boundaries', () => {
    const emoji = `a${'😀'.repeat(300)}`;
    const preview = previewLine(emoji, 400);
    expect(hasLoneSurrogate(preview)).toBe(false);
    expect(preview.length).toBeLessThanOrEqual(403);
    const block = renderTextBlock(emoji, 10)[0]!;
    expect(block.type).toBe('text');
    expect(hasLoneSurrogate(block.text)).toBe(false);
    expect(block.text.length).toBeLessThanOrEqual(10);
  });
});


describe('v0.5.0 review round 2 backward cursor and no-fit render fixes', () => {
  const timelineEvent = (sequence: number, truncated = false): TimelineEvent => ({
    id: `evt_${sequence}`,
    sequence,
    eventKind: 'model_output',
    agentId: AGT_A,
    createdAt: CREATED,
    text: `event-${sequence}-${'x'.repeat(500)}`,
    truncated,
    blockCount: 1,
  });

  const renderTimelineText = (value: TimelineReadResult, maxChars = 4_096): string =>
    renderTimeline(value, maxChars)
      .map((block) => block.text)
      .join('\n');

  it('retries the same backward window when maxResponseBytes drops a full page', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 300,
      maxEventsPerRead: 20,
    });
    const allSequences = [1, 2, 3, 5, 6, 7];
    const pagesReturned: number[][] = [];
    const { harness, fetchRecorder } = createEventHarness({
      config,
      fetchHandler: (request) => {
        const { query } = pathAndQuery(request);
        const before = query.get('before_sequence');
        const bound = before === null ? Number.POSITIVE_INFINITY : Number(before);
        const page = allSequences.filter((sequence) => sequence < bound).slice(-3);
        pagesReturned.push(page);
        return jsonResponse({
          data: page.map((sequence) =>
            rawEvent(sequence, {
              eventKind: 'model_output',
              text: `page-${sequence}-${'p'.repeat(160)}`,
            }),
          ),
          next_before_sequence: page[0] === undefined ? null : page[0] - 1,
        });
      },
    });
    const tool = timelineEvents(harness);
    const first = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'turn_events',
        turnId: TRN_A,
        beforeSequence: 10,
        limit: 20,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, first);
    expect(first.events).toEqual([]);
    expect(first.nextBeforeSequence).toBe(10);
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(true);
    expect(pagesReturned[0]).toEqual([5, 6, 7]);
    expect(pathAndQuery(fetchRecorder.requests[0]!).query.get('before_sequence')).toBe('10');

    const retried = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'turn_events',
        turnId: TRN_A,
        beforeSequence: first.nextBeforeSequence,
        limit: 20,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, retried);
    expect(fetchRecorder.requests).toHaveLength(2);
    expect(pathAndQuery(fetchRecorder.requests[1]!).query.get('before_sequence')).toBe('10');
    expect(pagesReturned[1]).toEqual([5, 6, 7]);
    expect(retried.nextBeforeSequence).toBe(10);
    harness.dispose();
  });

  it('advertises last+1 for a dropped newest backward page and null for an empty newest page', () => {
    const base: TimelineReadResult = {
      view: 'turn_events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [11, 12, 13, 14, 15, 16].map((sequence) => timelineEvent(sequence)),
      nextBeforeSequence: 10,
      hasMore: false,
      truncated: false,
    };
    const droppedNewest = capTimelineResult(base, 1, {});
    expect(droppedNewest.events).toEqual([]);
    expect(droppedNewest.nextBeforeSequence).toBe(17);
    const refetched = base.events
      .filter((event) => event.sequence < (droppedNewest.nextBeforeSequence as number))
      .map((event) => event.sequence);
    expect(refetched).toEqual([11, 12, 13, 14, 15, 16]);

    const emptyNewest = capTimelineResult(
      { ...base, events: [], nextBeforeSequence: null, hasMore: true, truncated: true },
      1,
      {},
    );
    expect(emptyNewest.events).toEqual([]);
    expect(emptyNewest.nextBeforeSequence).toBeNull();
  });

  it('omits no-progress cursor hints from no-fit event renders and keeps them when events render', () => {
    const base = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [] as TimelineEvent[],
      hasMore: true,
      truncated: true,
    };
    const noFitForward: TimelineReadResult = {
      ...base,
      view: 'events',
      nextAfterSequence: 9,
      nextBeforeSequence: null,
    };
    const forwardText = renderTimelineText(noFitForward);
    expect(forwardText).toContain(
      'No events fit within maxResponseBytes; raise maxResponseBytes to read them.',
    );
    expect(forwardText).not.toContain('retry with the cursor');
    expect(forwardText).not.toContain('narrow the read');
    expect(forwardText).not.toContain('sequence cursor');
    expect(forwardText).not.toContain('More results:');
    expect(forwardText).not.toContain('Older events:');

    const noFitBackward: TimelineReadResult = {
      ...base,
      view: 'turn_events',
      nextAfterSequence: undefined,
      nextBeforeSequence: 10,
    };
    const backwardText = renderTimelineText(noFitBackward);
    expect(backwardText).toContain(
      'No events fit within maxResponseBytes; raise maxResponseBytes to read them.',
    );
    expect(backwardText).not.toContain('narrow the read');
    expect(backwardText).not.toContain('sequence cursor');
    expect(backwardText).not.toContain('More results:');
    expect(backwardText).not.toContain('Older events:');

    const forwardWithEvents: TimelineReadResult = {
      ...base,
      view: 'events',
      events: [timelineEvent(10), timelineEvent(11)],
      nextAfterSequence: 11,
      nextBeforeSequence: null,
      hasMore: true,
      truncated: false,
    };
    const forwardRendered = renderTimelineText(forwardWithEvents);
    expect(forwardRendered).toContain(
      'More results: call omnara_read_timeline with afterSequence 11 (nextAfterSequence).',
    );

    const backwardWithEvents: TimelineReadResult = {
      ...base,
      view: 'turn_events',
      events: [timelineEvent(10), timelineEvent(11)],
      nextAfterSequence: undefined,
      nextBeforeSequence: 10,
      hasMore: true,
      truncated: false,
    };
    const backwardRendered = renderTimelineText(backwardWithEvents);
    expect(backwardRendered).toContain(
      'Older events: call omnara_read_timeline with beforeSequence 10 (nextBeforeSequence).',
    );
  });

  it('uses neutral content-truncation wording for single-event, list, and turns renders', () => {
    const truncated = timelineEvent(12, true);
    const singleText = renderTimelineText({
      view: 'event',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [truncated],
      hasMore: false,
      truncated: true,
    });
    expect(singleText).toContain(
      '[truncated] Event content truncated to fit the per-event or response byte limit.',
    );
    expect(singleText).toContain('Output truncated by maxResponseBytes.');
    expect(singleText).not.toContain('Event text truncated');

    const listText = renderTimelineText({
      view: 'events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [timelineEvent(10), truncated],
      hasMore: false,
      truncated: true,
    });
    expect(listText).toContain(
      'Event content truncated to fit the per-event or response byte limit.',
    );
    expect(listText).not.toContain('Event text truncated');

    const turnsText = renderTimelineText({
      view: 'turns',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [],
      turns: [
        {
          id: TRN_A,
          turnSequence: 1,
          eventCount: 1,
          startedAt: CREATED,
          updatedAt: UPDATED,
          openingEventCount: 0,
          latestEvent: truncated,
        },
      ],
      nextBeforeTurnSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect(turnsText).toContain(
      'Event content truncated to fit the per-event or response byte limit.',
    );
    expect(turnsText).not.toContain('Event text truncated');
  });
});


describe('v0.5.0 review round 3 forward cursor and render honesty fixes', () => {
  it('keeps the last kept event cursor when a forward page keeps multiple events', () => {
    const event = (sequence: number): TimelineEvent => ({
      id: `evt_${sequence}`,
      sequence,
      eventKind: 'model_output',
      agentId: AGT_A,
      createdAt: CREATED,
      text: `forward-${sequence}-${'f'.repeat(400)}`,
      truncated: false,
      blockCount: 1,
    });
    const base: TimelineReadResult = {
      view: 'events',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [10, 11, 12].map((sequence) => event(sequence)),
      nextAfterSequence: 12,
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    };
    const twoKept: TimelineReadResult = {
      ...base,
      events: base.events.slice(0, 2),
      hasMore: true,
      truncated: true,
      nextAfterSequence: 11,
    };
    const capped = capTimelineResult(base, jsonByteLength(twoKept), {});
    expect(capped.events.map((item) => item.sequence)).toEqual([10, 11]);
    expect(capped.nextAfterSequence).toBe(11);
  });
});

describe('v0.8.0 read_timeline trace view', () => {
  const traceBody = {
    resourceSpans: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'omnara' } }] },
        scopeSpans: [
          {
            scope: { name: 'agent' },
            spans: [
              { name: 'invoke_agent', attributes: [{ key: 'token', value: { stringValue: `Bearer ${PAT}` } }] },
              { name: 'chat', attributes: [] },
            ],
          },
          { scope: { name: 'tools' }, spans: [{ name: 'tool' }] },
        ],
      },
    ],
  };

  it('reads one turn trace with variant mapping, bounded/redacted output, and strict schema', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/turns/${TRN_A}/trace`,
      );
      expect(query.get('variant')).toBe('langfuse');
      return jsonResponse(traceBody);
    });
    const harness = createHarness(registerEventTools, {
      config: DEFAULT_CONFIG,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_read_timeline')!;
    const result = await tool.execute(
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, traceVariant: 'langfuse' },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      view: 'trace',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      turnId: TRN_A,
      variant: 'langfuse',
      resourceSpanCount: 1,
      spanCount: 3,
      truncated: false,
    });
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect((result as { trace: string }).trace).toContain('invoke_agent');
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain(`Turn trace for agent ${AGT_A}`);
    expect(rendered).toContain(`turn ${TRN_A}, variant langfuse`);
    expect(rendered).toContain('1 resource span(s), 3 span(s)');
    expect(rendered).not.toContain(PAT);
  });

  it('omits the variant query by default and timestamps/redacts/truncates oversized traces', async () => {
    const hugeTrace = {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  name: 'huge',
                  attributes: [
                    { key: 'secret', value: { stringValue: `Bearer ${PAT} ${'x'.repeat(80_000)}` } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      expect(query.get('variant')).toBeNull();
      return jsonResponse(hugeTrace);
    });
    const harness = createHarness(registerEventTools, {
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventTextBytes: 1_024,
        maxResponseBytes: 1_500,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_read_timeline')!;
    const result = await tool.execute(
      { agentId: AGT_A, view: 'trace', turnId: TRN_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect((result as { truncated: boolean }).truncated).toBe(true);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(1_500);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain('truncated');
    expect(rendered).not.toContain(PAT);
  });

  it('redacts ephemeral secrets before byte truncation in trace view', async () => {
    const secret = 'trace_boundary_secret_ABCDEFGHIJ';
    const unregister = registerEphemeralSecret(secret);
    try {
      const payload = {
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    name: 'boundary',
                    attributes: [{ key: 'secret', value: { stringValue: `prefix ${secret} suffix-padding` } }],
                  },
                ],
              },
            ],
          },
        ],
      };
      const serialized = JSON.stringify(payload);
      const secretStart = serialized.indexOf(secret);
      expect(secretStart).toBeGreaterThan(0);
      const maxEventTextBytes = secretStart + 15;
      const { fetchImpl } = createRecordingFetch(() => jsonResponse(payload));
      const harness = createHarness(registerEventTools, {
        config: Config({
          defaultOrgId: ORG_A,
          defaultProjectId: PROJ_A,
          maxEventTextBytes,
          maxResponseBytes: maxEventTextBytes + 1_000,
        }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_read_timeline')!;
      const result = await tool.execute(
        { agentId: AGT_A, view: 'trace', turnId: TRN_A },
        execFor(),
      );
      validateOutput(tool, result);
      const trace = (result as { trace: string }).trace;
      expect(trace).toContain('[REDACTED]');
      expect(trace).not.toContain(secret.slice(0, 8));
      expect(JSON.stringify(result)).not.toContain(secret.slice(0, 8));
      expect((result as { truncated: boolean }).truncated).toBe(true);
    } finally {
      unregister();
    }
  });

  it('rejects incompatible trace arguments and invalid variants before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(traceBody));
    const harness = createHarness(registerEventTools, {
      config: DEFAULT_CONFIG,
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_read_timeline')!;
    const cases: Array<Record<string, unknown>> = [
      { agentId: AGT_A, view: 'trace' },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, sequence: 1 },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, afterSequence: 1 },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, beforeSequence: 1 },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, beforeTurnSequence: 1 },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, limit: 5 },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, includeReasoning: true },
      { agentId: AGT_A, view: 'events', traceVariant: 'langfuse' },
      { agentId: AGT_A, view: 'trace', turnId: TRN_A, traceVariant: 'bogus' },
    ];
    for (const args of cases) {
      let caught: unknown;
      try {
        await tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect((caught as Error).name, JSON.stringify(args)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('normalizes 404/403 trace failures with redaction and honors abort signals', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `trace missing Bearer ${PAT}`, code: 'not_found' }, 404),
    );
    const harness = createHarness(registerEventTools, {
      config: DEFAULT_CONFIG,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_read_timeline')!;
    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A, view: 'trace', turnId: TRN_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      tool.execute({ agentId: AGT_A, view: 'trace', turnId: TRN_A }, execFor(aborted.signal)),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const hangingFetch = vi.fn(async () => {
      markStarted();
      return await new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hanging = createHarness(registerEventTools, {
      config: DEFAULT_CONFIG,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.byName
      .get('omnara_read_timeline')!
      .execute({ agentId: AGT_A, view: 'trace', turnId: TRN_A }, execFor(controller.signal));
    await started;
    controller.abort();
    await expectAborted(pending, 'omnara_read_timeline trace');
  });

  it('rejects extra secret-like fields on the trace output schema', () => {
    const harness = createHarness(registerEventTools, { config: DEFAULT_CONFIG });
    const tool = harness.byName.get('omnara_read_timeline')!;
    const valid = {
      view: 'trace',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      turnId: TRN_A,
      resourceSpanCount: 0,
      spanCount: 0,
      trace: '{}',
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
    ).toBeGreaterThan(0);
  });
});


describe('v0.9.1 dogfooding regression: watch and wait rendering of pendingInteraction', () => {
  function createPendingHarness() {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const recorder = createRecordingFetch(() =>
      jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false }),
    );
    const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'file' },
      deps: {
        fetch: recorder.fetchImpl,
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    return { harness, fakeStream, clock };
  }

  it('stops rendering the open-interaction note once a new turn model_output clears the stale latch', async () => {
    const { harness, fakeStream, clock } = createPendingHarness();
    const watch = harness.byName.get('omnara_watch_agent')!;
    const wait = harness.byName.get('omnara_wait_for_update')!;
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    const waiting = wait.execute(
      { agentId: AGT_A, timeoutMs: 1_000 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await flush();
    fakeStream.stream().push(
      modelOutputEvent(1, [{ type: 'text', text: 'turn moved on after approval' }]),
    );
    const result = await waiting;
    expect(result).toMatchObject({ status: 'update', reason: 'saved_event', pendingInteraction: false });
    const rendered = renderText(wait, { agentId: AGT_A }, result, harness.config.maxRenderTextChars);
    expect(rendered).not.toContain('Open interaction pending');
    const status = (await watch.execute(
      { action: 'status', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    expect(status.pendingInteraction).toBe(false);
    const renderedStatus = renderText(
      watch,
      { action: 'status', agentId: AGT_A },
      status,
      harness.config.maxRenderTextChars,
    );
    expect(renderedStatus).not.toContain('Open interaction pending');
    harness.service.dispose();
    harness.dispose();
  });

  it('still renders the open-interaction warning for a genuinely open interaction', async () => {
    const { harness, fakeStream } = createPendingHarness();
    const watch = harness.byName.get('omnara_watch_agent')!;
    await watch.execute({ action: 'start', agentId: AGT_A }, execFor());
    fakeStream.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const status = (await watch.execute(
      { action: 'status', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    expect(status.pendingInteraction).toBe(true);
    const renderedStatus = renderText(
      watch,
      { action: 'status', agentId: AGT_A },
      status,
      harness.config.maxRenderTextChars,
    );
    expect(renderedStatus).toContain(
      'Open interaction pending: check interactions or agent state before assuming idle.',
    );
    harness.service.dispose();
    harness.dispose();
  });
});


describe('v0.9.2 polish regression: retained snapshot status and wait surfaces', () => {
  it('shows stopped for retained snapshots in status, stop, and wait while never-watched stays not_started', async () => {
    const { harness, fakeStream, fetchRecorder, config } = createEventHarness();
    const tool = watchTool(harness);
    const wait = waitToolOf(harness);
    await tool.execute({ action: 'start', agentId: AGT_A, afterSequence: 0 }, execFor());
    const resolveCallsAfterStart = harness.fake.spies.resolve.mock.calls.length;
    fakeStream.stream().push(inputEvent(1));
    await flush();

    const stopped = (await tool.execute(
      { action: 'stop', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, stopped);
    expect(stopped).toMatchObject({
      action: 'stop',
      status: 'stopped',
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      pendingInteraction: false,
    });

    const status = (await tool.execute(
      { action: 'status', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, status);
    expect(status).toMatchObject({
      action: 'status',
      status: 'not_watched',
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      pendingInteraction: false,
    });
    const renderedStatus = renderText(
      tool,
      { action: 'status', agentId: AGT_A },
      status,
      config.maxRenderTextChars,
    );
    expect(renderedStatus).toContain('No active watch for agent');
    expect(renderedStatus).toContain('stopped snapshot retained');
    expect(renderedStatus).toContain('no open stream or auto-wake');
    expect(renderedStatus).not.toContain('not_started');
    expect(renderedStatus.length).toBeLessThanOrEqual(config.maxRenderTextChars);

    const waited = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(wait, waited);
    expect(waited).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      events: [],
      watchActive: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
    });
    const renderedWait = renderText(
      wait,
      { agentId: AGT_A },
      waited,
      config.maxRenderTextChars,
    );
    expect(renderedWait).toContain('stopped snapshot retained');
    expect(renderedWait).toContain('no open stream or auto-wake');
    expect(renderedWait).not.toContain('not_started');
    expect(renderedWait).toContain('omnara_watch_agent action "start"');
    expect(renderedWait.length).toBeLessThanOrEqual(config.maxRenderTextChars);

    const stoppedAgain = (await tool.execute(
      { action: 'stop', agentId: AGT_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, stoppedAgain);
    expect(stoppedAgain).toMatchObject({
      action: 'stop',
      status: 'not_active',
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
    });
    const renderedStoppedAgain = renderText(
      tool,
      { action: 'stop', agentId: AGT_A },
      stoppedAgain,
      config.maxRenderTextChars,
    );
    expect(renderedStoppedAgain).toContain('No active watch for agent');
    expect(renderedStoppedAgain).toContain(
      'stopped snapshot retained; no open stream or auto-wake',
    );
    expect(renderedStoppedAgain).not.toContain('(last stream errored)');
    expect(renderedStoppedAgain.length).toBeLessThanOrEqual(config.maxRenderTextChars);

    const unknownStatus = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_X },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, unknownStatus);
    expect(unknownStatus).toMatchObject({
      action: 'status',
      status: 'not_watched',
      active: false,
      connectionState: 'not_started',
    });
    const renderedUnknown = renderText(
      tool,
      { action: 'status', agentId: AGT_X },
      unknownStatus,
      config.maxRenderTextChars,
    );
    expect(renderedUnknown).not.toContain('stopped snapshot retained');
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve.mock.calls.length).toBe(resolveCallsAfterStart);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('v0.16.0 timeline filters: messages view, eventKinds, and contains', () => {
  type LogEvent = ReturnType<typeof rawEvent>;

  function createLogPager(
    log: readonly LogEvent[],
    options: { maxPageSize?: number; turnLog?: readonly LogEvent[] } = {},
  ) {
    const maxPageSize = options.maxPageSize ?? 100;
    return (request: Request): Response => {
      const { pathname, query } = pathAndQuery(request);
      const isTurn = /\/turns\/[^/]+\/events$/u.test(pathname);
      if (!pathname.endsWith('/events')) {
        return jsonResponse({ error: `unexpected ${pathname}` }, 404);
      }
      const source = isTurn ? (options.turnLog ?? log) : log;
      const limit = Math.min(Number(query.get('limit') ?? '50'), maxPageSize);
      const beforeRaw = query.get('before_sequence');
      const afterRaw = query.get('after_sequence');
      if (beforeRaw !== null) {
        const boundary = Number(beforeRaw);
        const upper = boundary === 0 ? Number.POSITIVE_INFINITY : boundary;
        const older = source
          .filter((event) => event.sequence < upper)
          .sort((a, b) => a.sequence - b.sequence);
        const selected = older.slice(Math.max(0, older.length - limit));
        const hasOlder = older.length > selected.length;
        if (isTurn) {
          return jsonResponse({
            data: selected,
            next_before_sequence: hasOlder ? (selected[0]?.sequence ?? null) : null,
          });
        }
        return jsonResponse({
          data: selected,
          next_after_sequence: selected.at(-1)?.sequence ?? 0,
          next_before_sequence: hasOlder ? (selected[0]?.sequence ?? null) : null,
          has_more: hasOlder,
        });
      }
      if (afterRaw !== null) {
        const boundary = Number(afterRaw);
        const newer = source
          .filter((event) => event.sequence > boundary)
          .sort((a, b) => a.sequence - b.sequence);
        const selected = newer.slice(0, limit);
        const hasNewer = newer.length > selected.length;
        return jsonResponse({
          data: selected,
          next_after_sequence: selected.at(-1)?.sequence ?? boundary,
          next_before_sequence: null,
          has_more: hasNewer,
        });
      }
      return jsonResponse({ error: `unexpected ${pathname}` }, 404);
    };
  }

  const conversationLog = () => [
    rawEvent(1, { eventKind: 'agent_input', text: 'question one' }),
    rawEvent(2, { eventKind: 'tool_result', text: 'tool run' }),
    rawEvent(3, { eventKind: 'model_output', text: 'answer one' }),
    rawEvent(4, { eventKind: 'tool_result', text: 'tool run 2' }),
    rawEvent(5, { eventKind: 'agent_input', text: 'question two' }),
    rawEvent(6, { eventKind: 'tool_result', text: 'tool run 3' }),
    rawEvent(7, { eventKind: 'model_output', text: 'answer two' }),
    rawEvent(8, { eventKind: 'tool_result', text: 'tool run 4' }),
  ];

  it('serves view messages with default backward before_sequence 0 and limit 1 in one call', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: createLogPager(conversationLog()),
    });
    const tool = timelineEvents(harness);
    const latest = (await tool.execute(
      { agentId: AGT_A, view: 'messages', limit: 1 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, latest);
    expect(latest).toMatchObject({
      view: 'messages',
      latestOverallSequence: 8,
      scannedEvents: 2,
      scannedPages: 1,
      partial: false,
      stopReason: 'limit_reached',
      nextBeforeSequence: 7,
      hasMore: true,
      truncated: false,
    });
    expect(latest.nextAfterSequence).toBeUndefined();
    const events = latest.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sequence: 7,
      eventKind: 'model_output',
      text: 'answer two',
    });
    expect(fetchRecorder.requests).toHaveLength(1);
    const { pathname, query } = pathAndQuery(fetchRecorder.requests[0]!);
    expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`);
    expect(query.get('before_sequence')).toBe('0');
    expect(query.get('limit')).toBe('100');
    expect(query.get('after_sequence')).toBeNull();

    const rendered = renderText(
      tool,
      { agentId: AGT_A, view: 'messages', limit: 1 },
      latest,
      config.maxRenderTextChars,
    );
    const lines = rendered.split('\n');
    expect(lines[0]).toBe('Latest overall seq: 8');
    expect(lines[1]).toBe('Showing 1 (scanned 2 events across 1 page(s))');
    expect(rendered).toContain('- #7 [model_output]\nanswer two');
    expect(rendered).not.toContain('nextAfterSequence');

    const all = (await tool.execute(
      { agentId: AGT_A, view: 'messages', limit: 10 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, all);
    expect(all).toMatchObject({
      view: 'messages',
      latestOverallSequence: 8,
      scannedEvents: 8,
      scannedPages: 1,
      partial: false,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect((all.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      1, 3, 5, 7,
    ]);
    harness.dispose();
  });

  it('renders the full >400-char text for a single-match messages read with no preview hint', async () => {
    const longReply = `start-${'r'.repeat(520)}-end`;
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: 'question' }),
      rawEvent(2, { eventKind: 'model_output', text: longReply }),
      rawEvent(3, { eventKind: 'tool_result', text: 'tool step' }),
    ];
    const { harness } = createEventHarness({ fetchHandler: createLogPager(log) });
    const tool = timelineEvents(harness);
    const args = { agentId: AGT_A, view: 'messages', limit: 1 };
    const result = (await tool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'messages',
      latestOverallSequence: 3,
      scannedEvents: 2,
      scannedPages: 1,
      partial: false,
      stopReason: 'limit_reached',
      nextBeforeSequence: 2,
      hasMore: true,
      truncated: false,
    });
    const events = result.events as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]?.sequence).toBe(2);
    expect(events[0]?.text).toBe(longReply);
    const rendered = renderBlocks(tool, args, result);
    expect(rendered).toContain(`- #2 [model_output]\n${longReply}`);
    expect(rendered).not.toContain('[truncated]');
    expect(rendered).not.toContain('Read full event');
    const lines = rendered.split('\n');
    expect(lines[0]).toBe('Latest overall seq: 3');
    expect(lines[1]).toBe('Showing 1 (scanned 2 events across 1 page(s))');
    harness.dispose();
  });

  it('filters the events view with eventKinds and contains across scanned pages', async () => {
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: 'kick off needle' }),
      rawEvent(2, { eventKind: 'model_output', text: 'needle answer' }),
      rawEvent(3, { eventKind: 'tool_result', text: 'needle tool' }),
      rawEvent(4, { eventKind: 'model_output', text: 'no match here' }),
      rawEvent(5, { eventKind: 'model_output', text: 'more needle text' }),
      rawEvent(6, { eventKind: 'tool_result', text: 'plain tool' }),
    ];
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: createLogPager(log, { maxPageSize: 3 }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'events',
        eventKinds: ['model_output'],
        contains: 'NEEDLE',
        limit: 10,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'events',
      latestOverallSequence: 6,
      scannedEvents: 6,
      scannedPages: 2,
      partial: false,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect((result.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2, 5,
    ]);
    expect(fetchRecorder.requests).toHaveLength(2);
    const first = pathAndQuery(fetchRecorder.requests[0]!);
    const second = pathAndQuery(fetchRecorder.requests[1]!);
    expect(first.query.get('before_sequence')).toBe('0');
    expect(first.query.get('limit')).toBe('100');
    expect(second.query.get('before_sequence')).toBe('4');
    expect(second.query.get('limit')).toBe('100');
    harness.dispose();
  });

  it('scans filtered events forward when afterSequence is supplied', async () => {
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: 'kick off needle' }),
      rawEvent(2, { eventKind: 'model_output', text: 'needle answer' }),
      rawEvent(3, { eventKind: 'tool_result', text: 'needle tool' }),
      rawEvent(4, { eventKind: 'model_output', text: 'no match here' }),
      rawEvent(5, { eventKind: 'model_output', text: 'more needle text' }),
      rawEvent(6, { eventKind: 'tool_result', text: 'plain tool' }),
    ];
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: createLogPager(log, { maxPageSize: 2 }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'events', afterSequence: 1, contains: 'needle', limit: 10 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'events',
      latestOverallSequence: null,
      scannedEvents: 5,
      scannedPages: 3,
      partial: false,
      stopReason: 'end_of_log',
      nextAfterSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect(result.nextBeforeSequence).toBeUndefined();
    expect((result.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2, 3, 5,
    ]);
    const queries = fetchRecorder.requests.map((request) => pathAndQuery(request).query);
    expect(queries.map((query) => query.get('after_sequence'))).toEqual(['1', '3', '5']);
    expect(queries.every((query) => query.get('before_sequence') === null)).toBe(true);
    expect(queries.every((query) => query.get('limit') === '100')).toBe(true);
    harness.dispose();
  });

  it('scans view messages forward from afterSequence to end of log without before_sequence requests', async () => {
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: createLogPager(conversationLog(), { maxPageSize: 2 }),
    });
    const tool = timelineEvents(harness);
    const args = { agentId: AGT_A, view: 'messages', afterSequence: 1, limit: 10 };
    const result = (await tool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'messages',
      latestOverallSequence: null,
      scannedEvents: 7,
      scannedPages: 4,
      partial: false,
      stopReason: 'end_of_log',
      nextAfterSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect(result.nextBeforeSequence).toBeUndefined();
    const events = result.events as Array<Record<string, unknown>>;
    expect(events.map((event) => event.sequence)).toEqual([3, 5, 7]);
    expect(events.map((event) => event.eventKind)).toEqual([
      'model_output',
      'agent_input',
      'model_output',
    ]);
    expect(events.map((event) => event.text)).toEqual([
      'answer one',
      'question two',
      'answer two',
    ]);
    expect(fetchRecorder.requests).toHaveLength(4);
    const queries = fetchRecorder.requests.map((request) => pathAndQuery(request).query);
    expect(queries.map((query) => query.get('after_sequence'))).toEqual(['1', '3', '5', '7']);
    expect(queries.every((query) => query.get('before_sequence') === null)).toBe(true);
    expect(queries.every((query) => query.get('limit') === '100')).toBe(true);
    const rendered = renderText(tool, args, result, config.maxRenderTextChars);
    expect(rendered).toMatch(/^Showing 3 \(scanned 7 events across 4 page\(s\)\)$/m);
    expect(rendered).not.toContain('Latest overall seq:');
    expect(rendered).not.toContain('beforeSequence');
    expect(rendered).not.toContain('afterSequence');
    harness.dispose();
  });

  it('renders forward-partial filtered scans with an afterSequence continuation and no latest seq', async () => {
    const log = Array.from({ length: 24 }, (_, index) => {
      const eventKind = index % 2 === 0 ? 'agent_input' : 'model_output';
      return rawEvent(index + 1, { eventKind, text: `message ${index + 1}` });
    });
    const { harness, fetchRecorder, config } = createEventHarness({
      fetchHandler: createLogPager(log, { maxPageSize: 1 }),
    });
    const tool = timelineEvents(harness);
    const args = { agentId: AGT_A, view: 'messages', afterSequence: 0, limit: 20 };
    const result = (await tool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'messages',
      latestOverallSequence: null,
      scannedEvents: 10,
      scannedPages: 10,
      partial: true,
      stopReason: 'scan_cap',
      nextAfterSequence: 10,
      hasMore: true,
      truncated: true,
    });
    expect(result.nextBeforeSequence).toBeUndefined();
    expect(
      (result.events as Array<Record<string, unknown>>).map((event) => event.sequence),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const queries = fetchRecorder.requests.map((request) => pathAndQuery(request).query);
    expect(queries.map((query) => query.get('after_sequence'))).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
    expect(queries.every((query) => query.get('before_sequence') === null)).toBe(true);
    const rendered = renderText(tool, args, result, config.maxRenderTextChars);
    expect(rendered).toMatch(
      /^Showing 10 \(scanned 10 events across 10 page\(s\), partial — continue with afterSequence 10\)$/m,
    );
    expect(rendered).not.toContain('Latest overall seq:');
    expect(rendered).not.toContain('beforeSequence');
    expect(rendered).not.toContain('More results:');
    harness.dispose();
  });

  it('filters turn_events through the scanner and confirms before_sequence 0 wiring', async () => {
    const turnLog = [
      rawEvent(1, { eventKind: 'agent_input', text: 'kickoff' }),
      rawEvent(2, { eventKind: 'tool_result', text: 'tool' }),
      rawEvent(3, { eventKind: 'model_output', text: 'needle answer' }),
    ];
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: createLogPager([], { turnLog }),
    });
    const tool = timelineEvents(harness);
    const result = (await tool.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, contains: 'needle', limit: 5 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      view: 'turn_events',
      latestOverallSequence: 3,
      scannedEvents: 3,
      scannedPages: 1,
      partial: false,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    });
    expect((result.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      3,
    ]);
    let { pathname, query } = pathAndQuery(fetchRecorder.requests[0]!);
    expect(pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/turns/${TRN_A}/events`,
    );
    expect(query.get('before_sequence')).toBe('0');
    expect(query.get('limit')).toBe('100');

    const explicitZero = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'turn_events',
        turnId: TRN_A,
        beforeSequence: 0,
        eventKinds: ['model_output'],
        limit: 5,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, explicitZero);
    expect((explicitZero.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      3,
    ]);
    ({ query } = pathAndQuery(fetchRecorder.requests[1]!));
    expect(query.get('before_sequence')).toBe('0');

    const older = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'turn_events',
        turnId: TRN_A,
        beforeSequence: 2,
        contains: 'kickoff',
        limit: 5,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, older);
    expect(older).toMatchObject({
      latestOverallSequence: null,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
      hasMore: false,
    });
    expect((older.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      1,
    ]);
    ({ query } = pathAndQuery(fetchRecorder.requests[2]!));
    expect(query.get('before_sequence')).toBe('2');
    harness.dispose();
  });

  it('keeps unfiltered events and turn_events on the single-request fast path with no scan metadata', async () => {
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: 'one' }),
      rawEvent(2, { eventKind: 'model_output', text: 'two' }),
    ];
    const { harness, fetchRecorder } = createEventHarness({
      fetchHandler: (request) => {
        const { pathname } = pathAndQuery(request);
        if (/\/turns\/[^/]+\/events$/u.test(pathname)) {
          return jsonResponse({ data: [log[1]], next_before_sequence: null });
        }
        return jsonResponse(
          eventsBody(log, { nextAfter: 2, nextBefore: null, hasMore: false }),
        );
      },
    });
    const tool = timelineEvents(harness);
    const events = (await tool.execute(
      { agentId: AGT_A, limit: 5 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, events);
    expect(Object.keys(events).sort()).toEqual([
      'agentId',
      'events',
      'hasMore',
      'nextAfterSequence',
      'nextBeforeSequence',
      'orgId',
      'projectId',
      'truncated',
      'view',
    ]);
    expect(fetchRecorder.requests).toHaveLength(1);
    let parsed = pathAndQuery(fetchRecorder.requests[0]!);
    expect(parsed.query.get('limit')).toBe('5');
    expect(parsed.query.get('before_sequence')).toBeNull();
    expect(parsed.query.get('after_sequence')).toBeNull();

    const beforeZero = (await tool.execute(
      { agentId: AGT_A, beforeSequence: 0, limit: 1 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, beforeZero);
    expect(fetchRecorder.requests).toHaveLength(2);
    parsed = pathAndQuery(fetchRecorder.requests[1]!);
    expect(parsed.query.get('before_sequence')).toBe('0');
    expect(parsed.query.get('limit')).toBe('1');

    const turnEvents = (await tool.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A, limit: 2 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, turnEvents);
    expect(Object.keys(turnEvents).sort()).toEqual([
      'agentId',
      'events',
      'hasMore',
      'nextBeforeSequence',
      'orgId',
      'projectId',
      'truncated',
      'view',
    ]);
    expect(fetchRecorder.requests).toHaveLength(3);
    parsed = pathAndQuery(fetchRecorder.requests[2]!);
    expect(parsed.pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/turns/${TRN_A}/events`,
    );
    expect(parsed.query.get('before_sequence')).toBeNull();
    expect(parsed.query.get('limit')).toBe('2');
    harness.dispose();
  });

  it('rejects invalid filter combinations with typed invalid-argument errors before credentials or network', async () => {
    const { harness, fetchRecorder, fakeStream } = createEventHarness();
    const tool = timelineEvents(harness);
    const typedCases: Array<[string, Record<string, unknown>, RegExp]> = [
      [
        'messages with eventKinds',
        { view: 'messages', eventKinds: ['model_output'] },
        /eventKinds is not supported with the messages view/u,
      ],
      [
        'messages with both cursors',
        { view: 'messages', beforeSequence: 5, afterSequence: 1 },
        /afterSequence and beforeSequence cannot be combined/u,
      ],
      [
        'turn_events with afterSequence',
        { view: 'turn_events', turnId: TRN_A, afterSequence: 1 },
        /afterSequence is only supported with the events and messages views/u,
      ],
      [
        'turns with eventKinds',
        { view: 'turns', eventKinds: ['model_output'] },
        /eventKinds is only supported with the events and turn_events views/u,
      ],
      [
        'turns with contains',
        { view: 'turns', contains: 'x' },
        /contains is only supported with the events, turn_events, and messages views/u,
      ],
      [
        'event with contains',
        { view: 'event', sequence: 2, contains: 'x' },
        /contains is only supported with the events, turn_events, and messages views/u,
      ],
      [
        'event with eventKinds',
        { view: 'event', sequence: 2, eventKinds: ['model_output'] },
        /eventKinds is only supported with the events and turn_events views/u,
      ],
      [
        'trace with contains',
        { view: 'trace', turnId: TRN_A, contains: 'x' },
        /contains is only supported with the events, turn_events, and messages views/u,
      ],
      [
        'empty eventKinds',
        { view: 'events', eventKinds: [] },
        /eventKinds must contain at least one event kind/u,
      ],
      [
        'duplicate eventKinds',
        { view: 'events', eventKinds: ['model_output', 'model_output'] },
        /eventKinds must not contain duplicates/u,
      ],
      [
        'blank contains',
        { view: 'events', contains: '  \t ' },
        /contains must not be blank or whitespace-only/u,
      ],
      [
        'oversized contains',
        { view: 'events', contains: 'x'.repeat(201) },
        /contains must be 1 to 200 characters after trimming/u,
      ],
    ];
    for (const [label, args, pattern] of typedCases) {
      let caught: unknown;
      try {
        await tool.execute({ agentId: AGT_A, ...args }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, label).toBeInstanceOf(OmnaraInvalidArgumentError);
      expect((caught as Error).message, label).toMatch(pattern);
    }
    // Harness-level schema validation rejects wrong types/members before execute.
    for (const args of [
      { eventKinds: 'model_output' },
      { eventKinds: ['bogus'] },
      { contains: 7 },
    ]) {
      let caught: unknown;
      try {
        await tool.execute({ agentId: AGT_A, view: 'events', ...args }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect(['omnara_invalid_argument', 'INVALID_ARGS']).toContain(
        (caught as { code?: string }).code,
      );
    }
    // Rejected secret-bearing values never appear in errors.
    for (const args of [
      { view: 'events', contains: `${'x'.repeat(190)} ${PAT}` },
      { view: 'events', contains: `${PAT} ${'y'.repeat(200)}` },
    ]) {
      let caught: unknown;
      try {
        await tool.execute({ agentId: AGT_A, ...args }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(OmnaraInvalidArgumentError);
      expect((caught as Error).message).not.toContain(PAT);
      expect((caught as Error).message).not.toContain('sk-');
    }
    for (const args of [
      { view: 'events', eventKinds: [PAT] },
      { view: 'messages', eventKinds: [PAT], contains: PAT },
    ]) {
      let caught: unknown;
      try {
        await tool.execute({ agentId: AGT_A, ...args }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).not.toContain(PAT);
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('only matches hidden reasoning with contains when includeReasoning is true', async () => {
    const log = [
      rawEvent(1, {
        eventKind: 'model_output',
        blocks: [
          { type: 'reasoning', text: 'hidden-scratchpad' },
          { type: 'text', text: 'public answer' },
        ],
      }),
    ];
    const { harness } = createEventHarness({ fetchHandler: createLogPager(log) });
    const tool = timelineEvents(harness);
    const hidden = (await tool.execute(
      { agentId: AGT_A, view: 'events', contains: 'hidden-scratchpad', limit: 5 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, hidden);
    expect(hidden.events).toEqual([]);
    expect(hidden.scannedEvents).toBe(1);
    const shown = (await tool.execute(
      {
        agentId: AGT_A,
        view: 'events',
        contains: 'hidden-scratchpad',
        includeReasoning: true,
        limit: 5,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, shown);
    expect(shown.events).toHaveLength(1);
    expect((shown.events as Array<Record<string, unknown>>)[0]?.reasoning).toBe(
      'hidden-scratchpad',
    );
    harness.dispose();
  });

  it('enforces maxResponseBytes on filtered scans with an accurate byte_budget cursor', async () => {
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 1_400,
    });
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: 'q'.repeat(80) }),
      rawEvent(2, { eventKind: 'model_output', text: 'a'.repeat(450) }),
      rawEvent(3, { eventKind: 'model_output', text: 'b'.repeat(450) }),
      rawEvent(4, { eventKind: 'model_output', text: 'c'.repeat(450) }),
    ];
    const { harness } = createEventHarness({
      config,
      fetchHandler: createLogPager(log),
    });
    const tool = timelineEvents(harness);
    const first = (await tool.execute(
      { agentId: AGT_A, view: 'messages', limit: 10 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, first);
    expect(first).toMatchObject({
      view: 'messages',
      partial: true,
      stopReason: 'byte_budget',
      truncated: true,
      hasMore: true,
      latestOverallSequence: 4,
    });
    const firstEvents = first.events as Array<Record<string, unknown>>;
    expect(firstEvents.length).toBeGreaterThan(0);
    expect(firstEvents.at(-1)?.sequence).toBe(4);
    expect(first.nextBeforeSequence).toBe(firstEvents[0]?.sequence);
    const seen = new Set<number>(firstEvents.map((event) => event.sequence as number));
    let cursor = first.nextBeforeSequence as number | null;
    let rounds = 0;
    while (cursor !== null && rounds < 5) {
      rounds += 1;
      const next = (await tool.execute(
        { agentId: AGT_A, view: 'messages', limit: 10, beforeSequence: cursor },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, next);
      for (const event of next.events as Array<Record<string, unknown>>) {
        const sequence = event.sequence as number;
        expect(seen.has(sequence), `duplicate sequence ${sequence}`).toBe(false);
        seen.add(sequence);
      }
      cursor = (next.nextBeforeSequence as number | null | undefined) ?? null;
    }
    expect(rounds).toBeGreaterThan(0);
    expect(cursor).toBeNull();
    expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    harness.dispose();
  });

  it('caps a filtered result envelope-only overflow honestly through capFilteredResult', async () => {
    const log = [
      rawEvent(1, { eventKind: 'agent_input', text: `q1-${'a'.repeat(450)}` }),
      rawEvent(2, { eventKind: 'model_output', text: `m2-${'b'.repeat(450)}` }),
      rawEvent(3, { eventKind: 'agent_input', text: `q3-${'c'.repeat(450)}` }),
      rawEvent(4, { eventKind: 'model_output', text: `m4-${'d'.repeat(450)}` }),
    ];
    const args = { agentId: AGT_A, view: 'messages', limit: 4 };
    const fullHarness = createEventHarness({ fetchHandler: createLogPager(log) });
    const fullTool = timelineEvents(fullHarness.harness);
    const full = (await fullTool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(fullTool, full);
    expect((full.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(full).toMatchObject({
      view: 'messages',
      partial: false,
      stopReason: 'limit_reached',
      truncated: false,
    });
    const fullBytes = jsonByteLength(full);
    const scannerEnvelopeBytes = jsonByteLength({
      events: full.events,
      latestOverallSequence: full.latestOverallSequence,
      scannedEvents: full.scannedEvents,
      scannedPages: full.scannedPages,
      partial: full.partial,
      stopReason: full.stopReason,
      nextBeforeSequence: full.nextBeforeSequence,
    });
    const maxResponseBytes = fullBytes - 150;
    expect(maxResponseBytes).toBeGreaterThan(scannerEnvelopeBytes);
    expect(maxResponseBytes).toBeLessThan(fullBytes);
    fullHarness.harness.dispose();

    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes });
    const { harness } = createEventHarness({ config, fetchHandler: createLogPager(log) });
    const tool = timelineEvents(harness);
    const capped = (await tool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(tool, capped);
    expect(capped).toMatchObject({
      view: 'messages',
      partial: true,
      stopReason: 'byte_budget',
      truncated: true,
      hasMore: true,
      nextBeforeSequence: 2,
    });
    expect((capped.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2, 3, 4,
    ]);
    expect(jsonByteLength(capped)).toBeLessThanOrEqual(maxResponseBytes);
    harness.dispose();
  });

  it('adjusts the byte_budget continuation cursor when the wrapper cap trims matched events', () => {
    const events: TimelineEvent[] = [1, 2, 3, 4].map((sequence) => ({
      id: EVT_1,
      sequence,
      eventKind: 'model_output' as const,
      agentId: AGT_A,
      createdAt: CREATED,
      text: `${sequence} ${'m'.repeat(450)}`,
      truncated: false,
      blockCount: 1,
    }));
    const base: TimelineReadResult = {
      view: 'messages',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events,
      latestOverallSequence: 4,
      scannedEvents: 4,
      scannedPages: 1,
      partial: true,
      stopReason: 'byte_budget',
      nextBeforeSequence: 1,
      hasMore: true,
      truncated: true,
    };
    const backward = capFilteredResult(base, 1_500, 'backward', 0);
    expect(backward.stopReason).toBe('byte_budget');
    expect(backward.partial).toBe(true);
    expect(backward.truncated).toBe(true);
    expect(backward.events.length).toBeGreaterThan(0);
    expect(backward.events.length).toBeLessThan(4);
    expect(backward.events.at(-1)?.sequence).toBe(4);
    expect(backward.nextBeforeSequence).toBe(backward.events[0]?.sequence);
    expect(backward.nextBeforeSequence).not.toBe(1);
    const forward = capFilteredResult(
      {
        ...base,
        nextBeforeSequence: undefined,
        nextAfterSequence: 4,
      },
      1_500,
      'forward',
      0,
    );
    expect(forward.stopReason).toBe('byte_budget');
    expect(forward.events.length).toBeGreaterThan(0);
    expect(forward.events.length).toBeLessThan(4);
    expect(forward.events[0]?.sequence).toBe(1);
    expect(forward.nextAfterSequence).toBe(forward.events.at(-1)?.sequence);
    expect(forward.nextAfterSequence).not.toBe(4);
    const empty = capFilteredResult(
      { ...base, events: [], nextBeforeSequence: null },
      100,
      'backward',
      7,
    );
    expect(empty.events).toEqual([]);
    expect(empty.stopReason).toBe('byte_budget');
    expect(empty.nextBeforeSequence).toBe(7);
  });

  it('forwards exec.signal to the SDK for filtered messages and eventKinds scans', async () => {
    for (const args of [
      { agentId: AGT_A, view: 'messages', limit: 2 },
      { agentId: AGT_A, view: 'events', eventKinds: ['model_output'], limit: 2 },
    ]) {
      const label = JSON.stringify(args);
      const pendingFetch = createRecordingFetch(
        (request) =>
          new Promise<Response>((_resolve, reject) => {
            request.signal.addEventListener(
              'abort',
              () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                reject(error);
              },
              { once: true },
            );
          }),
      );
      const clock = createFakeClock();
      const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
        config: DEFAULT_CONFIG,
        stored: { value: PAT, source: 'file' },
        deps: {
          fetch: pendingFetch.fetchImpl,
          now: clock.now,
          setTimeout: clock.setTimeout,
          clearTimeout: clock.clearTimeout,
        },
      });
      const tool = timelineEvents(harness);
      const controller = new AbortController();
      const promise = tool.execute(args, execFor(controller.signal));
      await flush();
      expect(pendingFetch.requests.length, label).toBe(1);
      expect(pendingFetch.requests[0]!.signal.aborted, label).toBe(false);
      controller.abort();
      await expectAborted(promise, `omnara_read_timeline ${label}`);
      expect(pendingFetch.requests[0]!.signal.aborted, label).toBe(true);
      harness.dispose();
    }
  });

  it('renders filtered scans with latest seq, showing summary, redacted filter echo, and 4096 bound', async () => {
    const log = [
      rawEvent(1, { eventKind: 'tool_result', text: 'tool step' }),
      rawEvent(2, { eventKind: 'model_output', text: 'needle answer with detail' }),
      rawEvent(3, { eventKind: 'tool_result', text: 'tool after' }),
    ];
    const { harness, config } = createEventHarness({
      fetchHandler: createLogPager(log),
    });
    const tool = timelineEvents(harness);
    const args = { agentId: AGT_A, view: 'messages', contains: 'needle', limit: 5 };
    const result = (await tool.execute(args, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      latestOverallSequence: 3,
      partial: false,
      stopReason: 'end_of_log',
    });
    const rendered = renderText(tool, args, result, config.maxRenderTextChars);
    const lines = rendered.split('\n');
    expect(lines[0]).toBe('Latest overall seq: 3');
    expect(lines[1]).toBe('Showing 1 (scanned 3 events across 1 page(s))');
    expect(lines[2]).toBe('Filter: eventKinds: agent_input, model_output; contains: "needle"');
    expect(rendered).toContain('- #2 [model_output]\nneedle answer with detail');
    expect(rendered.length).toBeLessThanOrEqual(config.maxRenderTextChars);

    const filteredValue: TimelineReadResult = {
      view: 'messages',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [
        {
          id: EVT_1,
          sequence: 40,
          eventKind: 'model_output',
          agentId: AGT_A,
          createdAt: CREATED,
          text: 'needle text',
          truncated: false,
          blockCount: 1,
        },
      ],
      latestOverallSequence: 120,
      scannedEvents: 37,
      scannedPages: 3,
      partial: true,
      stopReason: 'scan_cap',
      nextBeforeSequence: 39,
      hasMore: true,
      truncated: true,
    };
    const filterSummary = describeTimelineFilter({ contains: `Bearer ${PAT}` });
    const partialRender = renderTimeline(filteredValue, 4_096, filterSummary)
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    expect(partialRender).toMatch(/^Latest overall seq: 120$/m);
    expect(partialRender).toMatch(
      /^Showing 1 \(scanned 37 events across 3 page\(s\), partial — continue with beforeSequence 39\)$/m,
    );
    expect(partialRender).toContain('Filter: contains: "Bearer [REDACTED]"');
    expect(partialRender).toContain('- #40 [model_output]\nneedle text');
    expect(partialRender).not.toContain(PAT);

    const manyEvents: TimelineEvent[] = Array.from({ length: 30 }, (_, index) => ({
      id: EVT_2,
      sequence: index + 1,
      eventKind: 'model_output' as const,
      agentId: AGT_A,
      createdAt: CREATED,
      text: `event ${index + 1} ${'z'.repeat(380)}`,
      truncated: false,
      blockCount: 1,
    }));
    const bounded = renderTimeline(
      { ...filteredValue, events: manyEvents, nextBeforeSequence: 1, partial: false },
      4_096,
    )
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    expect(bounded.length).toBeLessThanOrEqual(4_096);
    expect(bounded).toContain('[truncated]');
    harness.dispose();
  });

  it('validates strict output schemas for the messages view and scan metadata', () => {
    const { harness } = createEventHarness();
    const tool = timelineEvents(harness);
    const event = {
      id: EVT_1,
      sequence: 1,
      eventKind: 'model_output',
      agentId: AGT_A,
      createdAt: CREATED,
      text: 'answer',
      truncated: false,
      blockCount: 1,
    };
    const messagesResult = {
      view: 'messages',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [event],
      latestOverallSequence: 4,
      scannedEvents: 3,
      scannedPages: 1,
      partial: false,
      stopReason: 'end_of_log',
      nextBeforeSequence: null,
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, messagesResult)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...messagesResult,
        nextBeforeSequence: '7',
      }).length,
    ).toBeGreaterThan(0);
    const forward = {
      view: 'messages',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      events: [event],
      latestOverallSequence: null,
      scannedEvents: 3,
      scannedPages: 1,
      partial: false,
      stopReason: 'end_of_log',
      nextAfterSequence: null,
      hasMore: false,
      truncated: false,
    };
    expect(validateJsonSchemaValue(tool.output.schema, forward)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...messagesResult, stopReason: 'bogus' }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...messagesResult,
        latestOverallSequence: 'x',
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...messagesResult, secret: PAT }).length,
    ).toBeGreaterThan(0);
    harness.dispose();
  });
});
