import { describe, expect, it } from 'vitest';
import { Config } from '../src/config.js';
import { registerAgentTools } from '../src/tools/agents.js';
import { MAX_BACKLOG_INPUT_TEXT_CHARS, mapBacklogInput } from '../src/tools/agent-backlog.js';
import {
  AGT_A,
  AIN_A,
  CREATED,
  ORG_A,
  PAT,
  PROJ_A,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  jsonResponse,
  pathAndQuery,
  renderText,
  validateOutput,
} from './helpers/omnara-tools.js';

const AIN_B = 'ain_bbbbbbbbbbbbbbbbbbbbbbbbbb';

async function expectRejected(tool: { execute: (args: never, exec: never) => Promise<unknown> }, args: Record<string, unknown>): Promise<Error> {
  let caught: unknown;
  try {
    await tool.execute(args as never, execFor());
  } catch (error) {
    caught = error;
  }
  expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
  const failure = caught as Error;
  expect(failure.name, JSON.stringify(args)).toMatch(/OmnaraInvalidArgumentError|ToolArgsError/);
  return failure;
}

function backlogHarness(handler: Parameters<typeof createRecordingFetch>[0], config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A })) {
  const { fetchImpl, spy, requests } = createRecordingFetch(handler);
  const harness = createHarness(registerAgentTools, {
    config,
    stored: { value: PAT, source: 'file' },
    deps: { fetch: fetchImpl },
  });
  return { harness, spy, requests, tool: harness.byName.get('omnara_agent_backlog')! };
}

function inputFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: AIN_A,
    agent_id: AGT_A,
    state: 'received',
    delivery_mode: 'queued',
    input_kind: 'content',
    queued_at: CREATED,
    content_blocks: [{ type: 'text', text: 'queued hello' }],
    ...overrides,
  };
}

describe('omnara_agent_backlog tool', () => {
  it('registers with read/mutation metadata and no SDK implementation names in copy', () => {
    const { harness, tool } = backlogHarness(() => jsonResponse({ data: [], next_cursor: null }));
    expect(harness.byName.has('omnara_agent_backlog')).toBe(true);
    expect(tool.timeoutMs).toBeGreaterThan(0);
    expect(tool.isConcurrencySafe?.({ action: 'list', agentId: AGT_A })).toBe(true);
    for (const action of ['move', 'promote', 'demote', 'cancel']) {
      expect(tool.isConcurrencySafe?.({ action, agentId: AGT_A, inputId: AIN_A })).toBe(false);
    }
    expect(tool.isConcurrencySafe?.({})).toBe(false);
    for (const word of [
      'listQueuedBacklogInputs',
      'moveQueuedBacklogInput',
      'promoteQueuedInputToSteering',
      'demoteSteeringInputToQueued',
      'cancelQueuedBacklogInput',
      'ctx.',
      'sdk.',
    ]) {
      expect(tool.description).not.toContain(word);
    }
    const props = (tool.parameters as { properties?: Record<string, { description?: string }> })
      .properties ?? {};
    for (const [name, schema] of Object.entries(props)) {
      expect(typeof schema.description, `${name} description`).toBe('string');
      expect(schema.description?.length ?? 0).toBeGreaterThan(10);
    }
    harness.dispose();
  });

  it('lists queued backlog inputs with pagination, redaction, strict schema, and bounded render', async () => {
    const { tool, requests, harness } = backlogHarness(() =>
      jsonResponse({
        data: [
          inputFixture({
            content_blocks: [{ type: 'text', text: `hello Bearer ${PAT} ${'x'.repeat(900)}` }],
            scheduled_for: UPDATED,
          }),
        ],
        next_cursor: 'cursor_next',
      }),
    );
    const result = (await tool.execute(
      { action: 'list', agentId: AGT_A, cursor: 'cursor_prev', limit: 2 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const { pathname, query } = pathAndQuery(requests[0]!);
    expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/backlog`);
    expect(query.get('limit')).toBe('2');
    expect(query.get('cursor')).toBe('cursor_prev');
    expect(result).toMatchObject({
      action: 'list',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      nextCursor: 'cursor_next',
      truncated: true,
    });
    const inputs = result.inputs as Array<Record<string, unknown>>;
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      id: AIN_A,
      state: 'received',
      deliveryMode: 'queued',
      inputKind: 'content',
      queuedAt: CREATED,
      scheduledFor: UPDATED,
    });
    expect(String(inputs[0]?.text)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = renderText(tool, { action: 'list', agentId: AGT_A }, result, harness.config.maxRenderTextChars);
    expect(text).toContain(AIN_A);
    expect(text).toContain('More results: call omnara_agent_backlog with cursor cursor_next (nextCursor).');
    expect(text).not.toContain(PAT);
    expect(text.length).toBeLessThanOrEqual(harness.config.maxRenderTextChars);
    harness.dispose();
  });

  it('caps list output by maxResponseBytes and marks it truncated', async () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      inputFixture({
        id: `ain_${'b'.repeat(25)}${String.fromCharCode(97 + (index % 10))}`,
        content_blocks: [{ type: 'text', text: `message ${index} ${'y'.repeat(200)}` }],
      }),
    );
    const { tool, harness } = backlogHarness(
      () => jsonResponse({ data: many, next_cursor: null }),
      Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 900 }),
    );
    const result = (await tool.execute({ action: 'list', agentId: AGT_A }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.truncated).toBe(true);
    expect((result.inputs as unknown[]).length).toBeLessThan(40);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(900);
    harness.dispose();
  });

  it('moves a queued backlog input with position and anchor rules validated before any request', async () => {
    const { tool, requests, spy, harness } = backlogHarness(() => jsonResponse({ ok: true }));
    const result = (await tool.execute(
      {
        action: 'move',
        agentId: AGT_A,
        inputId: AIN_A,
        position: 'before',
        anchorInputId: AIN_B,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/${AIN_A}/move`,
    );
    expect(await requests[0]!.json()).toEqual({ position: 'before', anchor_input_id: AIN_B });
    expect(result).toEqual({
      action: 'move',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      inputId: AIN_A,
      ok: true,
      position: 'before',
      anchorInputId: AIN_B,
    });
    const text = renderText(tool, { action: 'move', agentId: AGT_A }, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/moved/i);
    expect(text).toContain(AIN_A);

    const front = (await tool.execute(
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'front' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, front);
    expect(await requests[1]!.json()).toEqual({ position: 'front' });
    expect(spy).toHaveBeenCalledTimes(2);

    for (const bad of [
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'before' },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'after' },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'front', anchorInputId: AIN_B },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'back', anchorInputId: AIN_B },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'middle' },
      { action: 'move', agentId: AGT_A, position: 'front' },
      { action: 'move', agentId: AGT_A, inputId: '   ', position: 'front' },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'front', cancelOpenInteractions: true },
      { action: 'move', agentId: AGT_A, inputId: AIN_A, position: 'front', cursor: 'c' },
    ]) {
      await expectRejected(tool, bad);
    }
    expect(requests).toHaveLength(2);
    harness.dispose();
  });

  it('promotes, demotes, and cancels queued inputs with SDK wire paths and optional flags', async () => {
    const { tool, requests, harness } = backlogHarness(() => jsonResponse({ ok: true }));

    const promoted = (await tool.execute(
      {
        action: 'promote',
        agentId: AGT_A,
        inputId: AIN_A,
        cancelOpenInteractions: true,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, promoted);
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/${AIN_A}/promote_to_steering`,
    );
    expect(await requests[0]!.json()).toEqual({ cancel_open_interactions: true });
    expect(promoted).toMatchObject({ action: 'promote', ok: true, cancelOpenInteractions: true });
    expect(renderText(tool, { action: 'promote', agentId: AGT_A }, promoted, 4096)).toMatch(/promoted/i);

    const promotedPlain = (await tool.execute(
      { action: 'promote', agentId: AGT_A, inputId: AIN_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, promotedPlain);
    expect(requests[1]!.headers.get('content-type')).toBeNull();
    expect((await requests[1]!.text())).toBe('');

    const demoted = (await tool.execute(
      { action: 'demote', agentId: AGT_A, inputId: AIN_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, demoted);
    expect(pathAndQuery(requests[2]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/${AIN_A}/demote_to_queued`,
    );
    expect(demoted).toMatchObject({ action: 'demote', ok: true });
    expect(renderText(tool, { action: 'demote', agentId: AGT_A }, demoted, 4096)).toMatch(/demoted/i);

    const canceled = (await tool.execute(
      { action: 'cancel', agentId: AGT_A, inputId: AIN_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, canceled);
    expect(pathAndQuery(requests[3]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/${AIN_A}/cancel`,
    );
    expect(canceled).toMatchObject({ action: 'cancel', ok: true });
    expect(renderText(tool, { action: 'cancel', agentId: AGT_A }, canceled, 4096)).toMatch(/canceled/i);

    for (const bad of [
      { action: 'promote', agentId: AGT_A, inputId: AIN_A, cancelOpenInteractions: 'yes' },
      { action: 'promote', agentId: AGT_A, inputId: AIN_A, position: 'front' },
      { action: 'demote', agentId: AGT_A, inputId: AIN_A, position: 'front' },
      { action: 'demote', agentId: AGT_A, inputId: AIN_A, cancelOpenInteractions: true },
      { action: 'demote', agentId: AGT_A },
      { action: 'cancel', agentId: AGT_A, inputId: AIN_A, limit: 5 },
      { action: 'list', agentId: AGT_A, inputId: AIN_A },
      { action: 'list', agentId: AGT_A, position: 'front' },
      { action: 'list', agentId: AGT_A, cancelOpenInteractions: true },
      { action: 'list', agentId: AGT_A, limit: 101 },
      { action: 'list', agentId: AGT_A, cursor: '' },
      { action: 'bogus', agentId: AGT_A },
      { action: 'list', agentId: '   ' },
    ]) {
      await expectRejected(tool, bad);
    }
    expect(requests).toHaveLength(4);
    harness.dispose();
  });

  it('normalizes API failures with redacted conflict hints and rejects malformed list entries safely', async () => {
    const { tool, harness } = backlogHarness(() =>
      jsonResponse({ error: `conflict Bearer ${PAT}`, code: 'state_transition_conflict' }, 409),
    );
    let caught: unknown;
    try {
      await tool.execute({ action: 'cancel', agentId: AGT_A, inputId: AIN_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 409 });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
    harness.dispose();

    expect(mapBacklogInput(null)).toBeUndefined();
    expect(mapBacklogInput({ id: '   ' })).toBeUndefined();
    expect(mapBacklogInput({ id: 'ain_x', state: 'weird', delivery_mode: 'weird', input_kind: 'weird', queued_at: CREATED })).toMatchObject({
      id: 'ain_x',
      state: 'weird',
      deliveryMode: 'weird',
      inputKind: 'content',
    });
    const direct = mapBacklogInput({
      id: 'ain_y',
      state: 'received',
      delivery_mode: 'queued',
      input_kind: 'content',
      queued_at: CREATED,
      content_blocks: [{ type: 'text', text: `Bearer ${PAT} ${'z'.repeat(1000)}` }],
    });
    expect(direct?.text).toContain('[REDACTED]');
    expect(direct?.text).not.toContain(PAT);
    expect(direct?.text?.length ?? 0).toBeLessThanOrEqual(MAX_BACKLOG_INPUT_TEXT_CHARS);
    expect(direct?.text?.endsWith('…')).toBe(true);
  });
});
