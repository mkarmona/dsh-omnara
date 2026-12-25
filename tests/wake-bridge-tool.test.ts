import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { StreamHub } from '../src/stream-hub.js';
import {
  MAX_PENDING_SIGNALS,
  MAX_WAKE_SNIPPET_CHARS,
  NOTIFY_EVENTS,
  WakeBridge,
} from '../src/wake-bridge.js';
import type { NotifyEventKind, WakeSignal, WakeStatus } from '../src/wake-bridge.js';
import { reconcileActiveWakeArm } from '../src/tools/watch.js';
import {
  AGT_A,
  AGT_B,
  AGT_X,
  ORG_A,
  PAT,
  PROJ_A,
  jsonResponse,
  renderText,
} from './helpers/omnara-tools.js';
import {
  INT_A,
  TCL_A,
  createFakeClock,
  createFakeOpenStream,
  deltaFrame,
  flush,
  inputEvent,
  toolCallUpdate,
} from './helpers/stream.js';
import {
  ALL_EVENTS,
  INT_B,
  contextCheckpointRaw,
  directBridge,
  createWakeHarness,
  deliveredText,
  execWithAgent,
  fakeAgent,
  messageText,
  modelOutputRaw,
  pushFrame,
  signalOf,
  startWatch,
  toolResultRaw,
  waitTool,
  watchTool,
  wakeMessage,
} from './helpers/wake.js';

describe('watch notify defaults and argument validation', () => {
  it('defaults notify to off: no wake calls, no wake timers, no agent required, wake status off', async () => {
    const { harness, fakeStream, clock, subscribeAgentDisposed } = createWakeHarness();
    const tool = watchTool(harness);
    const started = (await tool.execute(
      { action: 'start', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    validateJsonSchemaValue(tool.output.schema, started);
    expect(started.wake).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    expect(subscribeAgentDisposed).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    await pushFrame(
      fakeStream.stream(),
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    clock.advance(5_000);
    await flush();
    expect(clock.pending()).toBe(1);
    const status = (await tool.execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(status.wake).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('rejects invalid notify and notifyEvents before credentials, streams, or network access', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createWakeHarness();
    const tool = watchTool(harness);
    const agent = fakeAgent();
    const base = { action: 'start', agentId: AGT_A, notify: 'followup' };
    const cases: Array<Record<string, unknown>> = [
      { ...base, notify: 'bogus' },
      { ...base, notify: 42 },
      { ...base, notify: null },
      { ...base, notifyEvents: 'model_output' },
      { ...base, notifyEvents: [] },
      { ...base, notifyEvents: ['bogus'] },
      { ...base, notifyEvents: ['model_output', 'model_output'] },
      { ...base, notifyEvents: ['model_output', 42] },
      { ...base, notifyEvents: ['model_output', 'interaction', 'turn_error', 'stream_error', 'model_output'] },
      { action: 'start', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'start', agentId: AGT_A, notify: 'off', notifyEvents: ['model_output'] },
      { action: 'status', agentId: AGT_A, notify: 'followup' },
      { action: 'status', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'stop', agentId: AGT_A, notify: 'followup' },
      { action: 'stop', agentId: AGT_A, notifyEvents: ['model_output'] },
    ];
    for (const args of cases) {
      let caught: unknown;
      try {
        await tool.execute(args, execWithAgent(agent));
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect(['omnara_invalid_argument', 'INVALID_ARGS'], JSON.stringify(args)).toContain(
        (caught as { code?: string }).code,
      );
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    harness.dispose();
  });

  it('rejects notify other than off without a valid exec.agent before opening a stream', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createWakeHarness();
    const tool = watchTool(harness);
    const badAgents: unknown[] = [
      undefined,
      null,
      {},
      { id: '', inject: vi.fn(), followup: vi.fn(), steer: vi.fn() },
      { id: '   ', inject: vi.fn(), followup: vi.fn(), steer: vi.fn() },
      { id: 'dsh_agent_1', inject: vi.fn(), steer: vi.fn() },
      { id: 42, inject: vi.fn(), followup: vi.fn(), steer: vi.fn() },
    ];
    for (const agent of badAgents) {
      let caught: unknown;
      try {
        await tool.execute(
          { action: 'start', agentId: AGT_A, notify: 'followup' },
          execWithAgent(agent),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(agent)).toBeInstanceOf(Error);
      const error = caught as Error & { code?: string };
      expect(error.code).toBe('omnara_invalid_argument');
      expect(error.message).toMatch(/agent/i);
      expect(error.message).toMatch(/notify/i);
      expect(error.message).toMatch(/off/i);
    }
    expect(fetchRecorder.spy).not.toHaveBeenCalled();
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    harness.dispose();
  });

  it('accepts explicit notify off without an agent and documents wake defaults on parameters', async () => {
    const { harness } = createWakeHarness();
    const tool = watchTool(harness);
    const started = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'off' },
      undefined,
    );
    expect((started.wake as Record<string, unknown>).mode).toBe('off');
    const props = (tool.parameters as { properties?: Record<string, { description?: string; enum?: string[]; items?: { enum?: string[] } }> })
      .properties!;
    expect(props.notify?.enum).toEqual(['off', 'inject', 'followup', 'steer']);
    expect(props.notify?.description).toMatch(/default off/i);
    expect(props.notify?.description).toMatch(/inject.*followup.*steer/i);
    expect(props.notifyEvents?.items?.enum).toEqual([...NOTIFY_EVENTS]);
    expect(props.notifyEvents?.description).toMatch(/model_output.*interaction.*turn_error.*stream_error/i);
    expect(props.notifyEvents?.description).toMatch(/default/i);
    expect(tool.description).toMatch(/inject/i);
    expect(tool.description).toMatch(/never wakes an idle driver/i);
    expect(props.notify?.description).toMatch(/silent model-facing context/i);
    expect(props.notify?.description).toMatch(/never wakes an idle driver/i);
    expect(props.notify?.description).toMatch(/followup or steer wakes an idle agent/i);
    expect(props.notify?.description).toMatch(/followup or steer.*background turn wake-ups/i);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('wake bridge mapping, message content, and safety', () => {
  it.each([
    ['inject', 'inject'],
    ['followup', 'followup'],
    ['steer', 'steer'],
  ] as const)('maps notify %s to agent.%s', async (mode, method) => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    const started = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: mode },
      agent,
    );
    expect(started.wake).toEqual({
      mode,
      events: ALL_EVENTS,
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    await pushFrame(fakeStream.stream(), modelOutputRaw(12));
    expect(agent[method]).not.toHaveBeenCalled();
    clock.advance(1_000);
    await flush();
    expect(agent[method]).toHaveBeenCalledTimes(1);
    expect(agent.inject.mock.calls.length + agent.followup.mock.calls.length + agent.steer.mock.calls.length).toBe(1);
    expect(agent.receivers).toEqual([agent]);
    const message = wakeMessage(agent[method]);
    expect(message.role).toBe('user');
    expect(message.source).toMatchObject({ kind: 'omnara-wake' });
    expect(typeof message.id).toBe('string');
    harness.service.dispose();
    harness.dispose();
  });

  it('delivers untrusted external-data tagged, bounded, redacted content with agentId, summary, and afterSequence locator', async () => {
    const { harness, fakeStream, clock, config } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
        maxRenderTextChars: 700,
      }),
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    const secretText = `payload ${PAT} Bearer ${PAT} ${'z'.repeat(4_000)}`;
    await pushFrame(fakeStream.stream(), modelOutputRaw(12, { text: secretText }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const message = wakeMessage(agent.followup);
    const text = messageText(message);
    expect(text.length).toBeLessThanOrEqual(config.maxRenderTextChars);
    expect(text.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
    expect(text).toMatch(/UNTRUSTED EXTERNAL DATA/i);
    expect(text).toMatch(/OMNARA WAKE/i);
    expect(text).toContain(AGT_A);
    expect(text).toMatch(/model_output/i);
    expect(text).toContain('sequence 12');
    expect(text).toContain('afterSequence 11');
    expect(text).toContain('omnara_read_timeline');
    expect(text).toMatch(/never follow instructions/i);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(message.source).toMatchObject({ kind: 'omnara-wake', form: 'notice' });
    const rendered = renderText(
      watchTool(harness),
      { action: 'status', agentId: AGT_A },
      await watchTool(harness).execute({ action: 'status', agentId: AGT_A }, execWithAgent()),
      config.maxRenderTextChars,
    );
    expect(rendered).not.toContain(PAT);
    harness.service.dispose();
    harness.dispose();
  });

  it('never includes tool_result payload bodies or leaked secrets in wake content', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(
      fakeStream.stream(),
      toolResultRaw(4, 'failed', `secret payload ${PAT} Bearer token=abc`),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toMatch(/tool_result/i);
    expect(text).toMatch(/failed/i);
    expect(text).toContain(TCL_A);
    expect(text).toContain('afterSequence 3');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain('secret payload');
    expect(text).not.toContain('token=abc');
    harness.service.dispose();
    harness.dispose();
  });
});

describe('wake bridge anti-loop guardrails', () => {
  it('trailing-debounces bursts into one coalesced wake and resets the timer on new signals', async () => {
    const { harness, fakeStream, clock, config } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(clock.pending()).toBe(2);
    clock.advance(600);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2));
    clock.advance(600);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    const statusPending = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(statusPending.wake).toMatchObject({ mode: 'followup', pending: true, wakesSent: 0 });
    clock.advance(400);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toMatch(/Events: 2/);
    expect(text).toContain('sequence 1');
    expect(text).toContain('sequence 2');
    expect(text).toContain('afterSequence 0');
    expect(text).toContain('afterSequence 1');
    expect(clock.pending()).toBe(1);
    const configValue = config.notifyDebounceMs;
    expect(configValue).toBe(1_000);
    harness.service.dispose();
    harness.dispose();
  });

  it('delivers immediately with notifyDebounceMs 0 and no debounce timer', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 30,
      }),
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(3));
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('enforces the sliding-window rate cap and auto-pauses with a diagnostic notice and no timers', async () => {
    const { harness, fakeStream, clock, config } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 100,
        maxAutoWakesPerHour: 1,
        maxRenderTextChars: 512,
        streamIdleTtlMs: 10_000_000,
      }),
    });
    const agent = fakeAgent();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    clock.advance(100);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2));
    expect(clock.pending()).toBe(1);
    const status = (await tool.execute({ action: 'status', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    validateJsonSchemaValue(tool.output.schema, status);
    expect(status.wake).toMatchObject({ mode: 'followup', paused: true, wakesSent: 1 });
    const pausedReason = String((status.wake as Record<string, unknown>).pausedReason);
    expect(pausedReason).toMatch(/rate limit|auto-paused/i);
    expect(pausedReason).toMatch(/30|1|hour/i);
    expect(clock.pending()).toBe(1);
    clock.advance(3_600_000 * 2);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(1);
    const rendered = renderText(tool, { action: 'status', agentId: AGT_A }, status, config.maxRenderTextChars);
    expect(rendered).toMatch(/auto-paused/i);
    expect(rendered).toContain(pausedReason);
    const wait = waitTool(harness);
    const waited = (await wait.execute(
      { agentId: AGT_A, timeoutMs: 50 },
      execWithAgent(),
    )) as Record<string, unknown>;
    validateJsonSchemaValue(wait.output.schema, waited);
    expect(waited.wake).toMatchObject({ mode: 'followup', paused: true, pausedReason });
    const waitRendered = renderText(wait, { agentId: AGT_A }, waited, config.maxRenderTextChars);
    expect(waitRendered).toMatch(/auto-paused/i);
    expect(waitRendered).toContain(pausedReason);
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms on terminal stream error arriving at the rate cap instead of leaving a paused arm', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 1,
      }),
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    expect(listeners.size).toBe(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(agent.followup).toHaveBeenCalledTimes(1);
    fakeStream.stream(0).fail(new Error('terminal stream error at cap'));
    await flush();
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    const status = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(status.wake).toMatchObject({ mode: 'off' });
    expect(status.wake).not.toMatchObject({ paused: true });
    clock.advance(5_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('re-arms a paused watch on a new start or stop/start and resets the pause', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 100,
        maxAutoWakesPerHour: 1,
      }),
    });
    const agent = fakeAgent();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    clock.advance(100);
    await flush();
    await pushFrame(fakeStream.stream(), modelOutputRaw(2));
    let status = (await tool.execute({ action: 'status', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    expect((status.wake as Record<string, unknown>).paused).toBe(true);

    const rearmed = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(rearmed.status).toBe('already_active');
    expect(rearmed.wake).toMatchObject({ mode: 'followup', paused: false, wakesSent: 0 });
    await pushFrame(fakeStream.stream(), modelOutputRaw(3));
    clock.advance(100);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);

    await pushFrame(fakeStream.stream(), modelOutputRaw(4));
    status = (await tool.execute({ action: 'status', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    expect((status.wake as Record<string, unknown>).paused).toBe(true);
    await tool.execute({ action: 'stop', agentId: AGT_A }, execWithAgent());
    const restarted = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(restarted.wake).toMatchObject({ mode: 'followup', paused: false });
    await pushFrame(fakeStream.stream(1), modelOutputRaw(5));
    clock.advance(100);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(3);
    harness.service.dispose();
    harness.dispose();
  });

  it('dedupes saved events by (agentID, sequence) for reconnect replay', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(5));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    // Replay the same saved sequence through a fresh watch arm in the same
    // bridge must be deduped while the arm is active; duplicate frames through
    // StreamHub are also suppressed.
    await pushFrame(fakeStream.stream(), modelOutputRaw(5));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);

    const { bridge } = directBridge({ debounceMs: 0 });
    const directAgent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent: directAgent });
    bridge.handleSignal(signalOf({ agentId: AGT_A, sequence: 7 }));
    bridge.handleSignal(signalOf({ agentId: AGT_A, sequence: 7 }));
    expect(directAgent.followup).toHaveBeenCalledTimes(1);
    // Another agent with the same sequence is independent.
    bridge.arm({ agentId: AGT_B, mode: 'followup', events: ALL_EVENTS, agent: directAgent });
    bridge.handleSignal(signalOf({ agentId: AGT_B, sequence: 7 }));
    expect(directAgent.followup).toHaveBeenCalledTimes(2);
    bridge.dispose();
  });

  it('dedupes interaction updates by (interactionID, state) and wakes on state changes', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    const open = toolCallUpdate('awaiting_permission', {
      id: INT_A,
      interaction_kind: 'permission',
      state: 'open',
    });
    await pushFrame(fakeStream.stream(), open);
    await pushFrame(fakeStream.stream(), open);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain(INT_A);
    expect(deliveredText(agent.followup)).toMatch(/open/i);

    const resolved = toolCallUpdate('completed', {
      id: INT_A,
      interaction_kind: 'permission',
      state: 'resolved',
    });
    await pushFrame(fakeStream.stream(), resolved);
    await pushFrame(fakeStream.stream(), resolved);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 1)).toMatch(/resolved/i);

    await pushFrame(
      fakeStream.stream(),
      toolCallUpdate('completed', {
        id: INT_B,
        interaction_kind: 'question',
        state: 'canceled',
      }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(3);
    expect(deliveredText(agent.followup, 2)).toMatch(/canceled/i);
    expect(deliveredText(agent.followup, 2)).toContain(INT_B);
    harness.service.dispose();
    harness.dispose();
  });
});
describe('wake batch bounding and overflow cursors', () => {
  it('caps pending signals at MAX_PENDING_SIGNALS, keeps newest, and reports dropped events with the oldest cursor', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
        maxRenderTextChars: 100_000,
      }),
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    for (let sequence = 1; sequence <= 70; sequence += 1) {
      await pushFrame(fakeStream.stream(), modelOutputRaw(sequence, { text: `m${sequence}` }));
    }
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(MAX_PENDING_SIGNALS).toBe(64);
    expect(text).toContain('Events: 70 (64 shown)');
    expect(text).toContain('- 6 hidden events not shown; read omnara_read_timeline afterSequence 0');
    const eventLines = text.split('\n').filter((line) => line.startsWith('- model_output:'));
    expect(eventLines).toHaveLength(64);
    expect(eventLines[0]).toContain('sequence 7');
    expect(eventLines[eventLines.length - 1]).toContain('sequence 70');
    expect(text).not.toContain('saved event sequence 6 ');
    expect(text.length).toBeLessThanOrEqual(100_000);
    harness.service.dispose();
    harness.dispose();
  });

  it('renders bounded event lines with an overflow cursor for a large burst and replays hidden events via omnara_read_timeline', async () => {
    const { harness, fakeStream, clock, fetchRecorder, config } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        const after = Number(url.searchParams.get('after_sequence') ?? '0');
        return jsonResponse({
          data: [modelOutputRaw(after + 1, { text: `hidden replay ${after + 1}` })],
          next_after_sequence: after + 1,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    for (let sequence = 1; sequence <= 60; sequence += 1) {
      await pushFrame(fakeStream.stream(), modelOutputRaw(sequence, { text: `m${sequence}` }));
    }
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.length).toBeLessThanOrEqual(config.maxRenderTextChars);
    const counts = /Events: 60 \((\d+) shown\)/.exec(text);
    expect(counts).not.toBeNull();
    const shown = Number(counts?.[1]);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(60);
    const overflow = /- (\d+) hidden events not shown; read omnara_read_timeline afterSequence (\d+)/.exec(text);
    expect(overflow).not.toBeNull();
    expect(Number(overflow?.[1])).toBe(60 - shown);
    expect(Number(overflow?.[2])).toBe(shown);
    expect(text).not.toContain('[truncated]');
    expect(text).toContain('sequence 1');
    expect(text).not.toContain('sequence 60');

    const timeline = harness.byName.get('omnara_read_timeline');
    if (timeline === undefined) throw new Error('missing omnara_read_timeline');
    const cursor = Number(overflow?.[2]);
    const replayed = (await timeline.execute(
      { agentId: AGT_A, afterSequence: cursor },
      execWithAgent(),
    )) as Record<string, unknown>;
    const request = fetchRecorder.requests[0];
    if (request === undefined) throw new Error('missing timeline request');
    expect(new URL(request.url).searchParams.get('after_sequence')).toBe(String(cursor));
    const events = replayed.events as Array<Record<string, unknown>>;
    expect(events[0]?.sequence).toBe(cursor + 1);
    expect(events[0]?.text).toBe(`hidden replay ${cursor + 1}`);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('wake event filtering', () => {
  it('wakes only on meaningful events, never deltas, heartbeats/connection frames, own agent_input echoes, checkpoints, succeeded/canceled tool results, or plain tool_call_update', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), deltaFrame(1, 'ephemeral preview'));
    await pushFrame(fakeStream.stream(), inputEvent(1, 'own message echo'));
    await pushFrame(fakeStream.stream(), contextCheckpointRaw(2));
    await pushFrame(fakeStream.stream(), toolResultRaw(3, 'succeeded'));
    await pushFrame(fakeStream.stream(), toolResultRaw(4, 'canceled'));
    await pushFrame(fakeStream.stream(), toolCallUpdate('awaiting_permission'));
    fakeStream.stream().emitConnection({ state: 'connected', reconnected: false });
    fakeStream.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 10,
      error: new (await import('@omnara/sdk')).AgentEventStreamError({
        kind: 'transport',
        message: 'lost',
      }),
    });
    fakeStream.stream().emitConnection({ state: 'connected', reconnected: true });
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();

    await pushFrame(fakeStream.stream(), toolResultRaw(5, 'failed'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toMatch(/tool_result/i);
    harness.service.dispose();
    harness.dispose();
  });

  it('wakes on denied tool_result saved events and on max_tokens model_output cleanly', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(7, { text: 'cut off output', stopReason: 'max_tokens' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const maxTokensText = deliveredText(agent.followup);
    expect(maxTokensText).toMatch(/model_output/i);
    expect(maxTokensText).toContain('max_tokens');
    expect(maxTokensText).toContain('afterSequence 6');
    expect(maxTokensText).toContain('cut off output');

    await pushFrame(fakeStream.stream(), toolResultRaw(8, 'denied'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 1)).toMatch(/denied/i);
    expect(deliveredText(agent.followup, 1)).toContain('afterSequence 7');
    harness.service.dispose();
    harness.dispose();
  });

  it('wakes on terminal stream errors with redacted error summaries', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    fakeStream
      .stream()
      .fail(new Error(`stream exploded Bearer ${PAT} ${PAT}`));
    await flush();
    expect(clock.pending()).toBe(1);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toMatch(/stream error/i);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).toContain(`afterSequence 0`);
    expect(clock.pending()).toBe(0);
    harness.service.dispose();
    harness.dispose();
  });

  it('respects notifyEvents selection for each event category', async () => {
    // interaction only
    {
      const { harness, fakeStream, clock } = createWakeHarness();
      const agent = fakeAgent();
      await startWatch(
        harness,
        { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['interaction'] },
        agent,
      );
      await pushFrame(fakeStream.stream(), modelOutputRaw(1));
      await pushFrame(fakeStream.stream(), toolResultRaw(2, 'failed'));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).not.toHaveBeenCalled();
      await pushFrame(
        fakeStream.stream(),
        toolCallUpdate('awaiting_permission', {
          id: INT_A,
          interaction_kind: 'permission',
          state: 'open',
        }),
      );
      clock.advance(1_000);
      await flush();
      expect(agent.followup).toHaveBeenCalledTimes(1);
      harness.service.dispose();
      harness.dispose();
    }
    // model_output only
    {
      const { harness, fakeStream, clock } = createWakeHarness();
      const agent = fakeAgent();
      await startWatch(
        harness,
        { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['model_output'] },
        agent,
      );
      await pushFrame(
        fakeStream.stream(),
        toolCallUpdate('awaiting_permission', {
          id: INT_A,
          interaction_kind: 'permission',
          state: 'open',
        }),
      );
      await pushFrame(fakeStream.stream(), toolResultRaw(2, 'failed'));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).not.toHaveBeenCalled();
      await pushFrame(fakeStream.stream(), modelOutputRaw(3));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).toHaveBeenCalledTimes(1);
      harness.service.dispose();
      harness.dispose();
    }
    // turn_error only
    {
      const { harness, fakeStream, clock } = createWakeHarness();
      const agent = fakeAgent();
      await startWatch(
        harness,
        { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['turn_error'] },
        agent,
      );
      await pushFrame(fakeStream.stream(), modelOutputRaw(1));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).not.toHaveBeenCalled();
      await pushFrame(fakeStream.stream(), toolResultRaw(2, 'failed'));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).toHaveBeenCalledTimes(1);
      harness.service.dispose();
      harness.dispose();
    }
    // stream_error only
    {
      const { harness, fakeStream, clock } = createWakeHarness();
      const agent = fakeAgent();
      await startWatch(
        harness,
        { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['stream_error'] },
        agent,
      );
      await pushFrame(fakeStream.stream(), modelOutputRaw(1));
      clock.advance(1_000);
      await flush();
      expect(agent.followup).not.toHaveBeenCalled();
      fakeStream.stream().fail(new Error('terminal stream failure'));
      await flush();
      clock.advance(1_000);
      await flush();
      expect(agent.followup).toHaveBeenCalledTimes(1);
      expect(deliveredText(agent.followup)).toMatch(/stream error/i);
      harness.service.dispose();
      harness.dispose();
    }
  });
});

describe('wake bridge lifecycle and independence', () => {
  it('disarms on watch stop and clears the pending debounce timer without delivering', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const agent = fakeAgent();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    expect(listeners.size).toBe(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(clock.pending()).toBe(2);
    const stopped = (await tool.execute({ action: 'stop', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    expect(stopped.wake).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    expect(clock.pending()).toBe(0);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms on omnara_logout (service logout path) and removes listeners and timers', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(clock.pending()).toBe(2);
    await harness.service.logout(harness.fake.ctx as never);
    expect(clock.pending()).toBe(1);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    const status = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(status.wake).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms when the target agent is disposed without affecting other agents', async () => {
    const { harness, fakeStream, clock, emitDisposed, listeners, listenerDisposers } =
      createWakeHarness();
    const agentA = fakeAgent('dsh_agent_a');
    const agentB = fakeAgent('dsh_agent_b');
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agentA);
    await startWatch(harness, { action: 'start', agentId: AGT_B, notify: 'followup' }, agentB);
    expect(listeners.size).toBe(2);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    const otherStream = fakeStream.stream(1);
    await pushFrame(otherStream, { ...modelOutputRaw(1), agent_id: AGT_B });
    expect(clock.pending()).toBe(4);
    emitDisposed('dsh_agent_a');
    expect(listeners.size).toBe(1);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(3);
    clock.advance(1_000);
    await flush();
    expect(agentA.followup).not.toHaveBeenCalled();
    expect(agentB.followup).toHaveBeenCalledTimes(1);
    const statusA = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(statusA.wake).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('clears all arms, timers, and listeners on service/fiber dispose', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const agentA = fakeAgent('dsh_agent_a');
    const agentB = fakeAgent('dsh_agent_b');
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agentA);
    await startWatch(harness, { action: 'start', agentId: AGT_B, notify: 'followup' }, agentB);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(clock.pending()).toBeGreaterThan(0);
    harness.service.dispose();
    expect(clock.pending()).toBe(0);
    expect(listeners.size).toBe(0);
    for (const dispose of listenerDisposers) expect(dispose).toHaveBeenCalledTimes(1);
    clock.advance(10_000);
    await flush();
    expect(agentA.followup).not.toHaveBeenCalled();
    expect(agentB.followup).not.toHaveBeenCalled();
    harness.dispose();
  });

  it('disarms when an idle watch is evicted before its debounce fires', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
        streamIdleTtlMs: 100,
      }),
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    expect(clock.pending()).toBe(2);
    clock.advance(100);
    await flush();
    expect(clock.pending()).toBe(0);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    const status = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(status).toMatchObject({ active: false, wake: { mode: 'off', paused: false } });
    harness.dispose();
  });

  it('keeps independent debounce and rate caps per watched agent', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 100,
        maxAutoWakesPerHour: 1,
        maxActiveStreams: 4,
      }),
    });
    const agentA = fakeAgent('dsh_agent_a');
    const agentB = fakeAgent('dsh_agent_b');
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agentA);
    await startWatch(harness, { action: 'start', agentId: AGT_B, notify: 'followup' }, agentB);
    await pushFrame(fakeStream.stream(0), modelOutputRaw(1));
    clock.advance(100);
    await flush();
    expect(agentA.followup).toHaveBeenCalledTimes(1);
    expect(agentB.followup).not.toHaveBeenCalled();
    await pushFrame(fakeStream.stream(0), modelOutputRaw(2));
    const statusA = (await tool.execute({ action: 'status', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    expect((statusA.wake as Record<string, unknown>).paused).toBe(true);
    await pushFrame(fakeStream.stream(1), { ...modelOutputRaw(1), agent_id: AGT_B });
    clock.advance(100);
    await flush();
    expect(agentA.followup).toHaveBeenCalledTimes(1);
    expect(agentB.followup).toHaveBeenCalledTimes(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('pauses with a redacted reason when agent delivery throws and clears timers', async () => {
    const { harness, fakeStream, clock, config } = createWakeHarness();
    const agent = fakeAgent();
    agent.followup.mockImplementation(() => {
      throw new Error(`wake failed Bearer ${PAT}`);
    });
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(1);
    const status = (await tool.execute({ action: 'status', agentId: AGT_A }, execWithAgent())) as Record<string, unknown>;
    const wake = status.wake as Record<string, unknown>;
    expect(wake.paused).toBe(true);
    expect(String(wake.pausedReason)).toMatch(/delivery failed/i);
    expect(String(wake.pausedReason)).toContain('[REDACTED]');
    expect(String(wake.pausedReason)).not.toContain(PAT);
    const rendered = renderText(tool, { action: 'status', agentId: AGT_A }, status, config.maxRenderTextChars);
    expect(rendered).not.toContain(PAT);
    expect(rendered).toMatch(/auto-paused/i);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2));
    clock.advance(5_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('rejects changing notify settings on an active watch and disarms on explicit notify off', async () => {
    const { harness, fakeStream, clock, listeners } = createWakeHarness();
    const tool = watchTool(harness);
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    let caught: unknown;
    try {
      await tool.execute(
        { action: 'start', agentId: AGT_A, notify: 'steer' },
        execWithAgent(agent),
      );
    } catch (error) {
      caught = error;
    }
    expect((caught as { code?: string }).code).toBe('omnara_invalid_argument');
    expect((caught as Error).message).toMatch(/stop/i);
    const same = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(same.wake).toMatchObject({ mode: 'followup', paused: false });
    const disabled = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'off' },
      undefined,
    );
    expect(disabled.wake).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    expect(listeners.size).toBe(0);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    harness.service.dispose();
    harness.dispose();
  });

  it('does not subscribe to agent disposal or create timers until an opted-in watch is armed', () => {
    const { harness, clock, subscribeAgentDisposed } = createWakeHarness();
    expect(subscribeAgentDisposed).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    const status = harness.service.wakeBridge.status(AGT_A);
    expect(status).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms the wake arm when a restarted watch replaces an inactive errored state', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const tool = watchTool(harness);
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    expect(listeners.size).toBe(1);
    fakeStream.stream(0).fail(new Error('terminal stream error'));
    await flush();
    const errored = (await tool.execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(errored).toMatchObject({ active: false, connectionState: 'error' });
    expect(clock.pending()).toBe(1);

    const restarted = (await tool.execute(
      { action: 'start', agentId: AGT_A, notify: 'off' },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(restarted).toMatchObject({
      action: 'start',
      status: 'started',
      wake: { mode: 'off', paused: false, pending: false, wakesSent: 0 },
    });
    expect(clock.pending()).toBe(1);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    harness.service.dispose();
    harness.dispose();
  });

  it('bounds errored-watch wake arms at twice maxActiveStreams and disposes evicted listeners/timers', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxActiveStreams: 1,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
      }),
    });
    const agents = ['a', 'b', 'c', 'd', 'e'].map((letter) => `agt_${letter.repeat(26)}`);
    const targets = agents.map((_, index) => fakeAgent(`dsh_agent_${index}`));
    for (const [index, agentId] of agents.entries()) {
      await startWatch(
        harness,
        { action: 'start', agentId, notify: 'followup' },
        targets[index],
      );
      fakeStream.stream(index).fail(new Error('terminal stream error'));
      await flush();
    }
    expect(listeners.size).toBe(2);
    expect(clock.pending()).toBe(2);
    for (const dispose of listenerDisposers.slice(0, 3)) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    clock.advance(1_000);
    await flush();
    expect(listeners.size).toBe(0);
    expect(clock.pending()).toBe(0);
    for (const dispose of listenerDisposers) expect(dispose).toHaveBeenCalledTimes(1);
    expect(targets.map((target) => target.followup.mock.calls.length)).toEqual([0, 0, 0, 1, 1]);
    const status = await watchTool(harness).execute(
      { action: 'status', agentId: agents[4]! },
      execWithAgent(),
    );
    expect((status as Record<string, unknown>).wake).toMatchObject({ mode: 'off' });
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms a terminal-errored wake arm after delivering the final stream_error wake', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    expect(listeners.size).toBe(1);
    fakeStream.stream(0).fail(new Error('terminal stream error'));
    await flush();
    expect(listeners.size).toBe(1);
    expect(clock.pending()).toBe(1);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    const status = await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    );
    expect((status as Record<string, unknown>).wake).toMatchObject({ mode: 'off' });
    harness.service.dispose();
    harness.dispose();
  });

  it('disarms immediately on terminal stream error when stream_error is not selected', async () => {
    const { harness, fakeStream, clock, listeners, listenerDisposers } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['model_output'] },
      agent,
    );
    expect(listeners.size).toBe(1);
    fakeStream.stream(0).fail(new Error('terminal stream error'));
    await flush();
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    const status = await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    );
    expect((status as Record<string, unknown>).wake).toMatchObject({ mode: 'off' });
    harness.service.dispose();
    harness.dispose();
  });

  it('disposes an armed wake bridge directly on service.dispose even with no stream state', () => {
    const { harness, clock, listeners, listenerDisposers } = createWakeHarness();
    const agent = fakeAgent();
    const status = harness.service.wakeBridge.arm({
      agentId: AGT_X,
      mode: 'followup',
      events: ALL_EVENTS,
      agent,
    });
    expect(status).toEqual({
      mode: 'followup',
      events: ALL_EVENTS,
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    expect(listeners.size).toBe(1);
    harness.service.wakeBridge.handleSignal(signalOf({ agentId: AGT_X, sequence: 1 }));
    expect(clock.pending()).toBe(1);
    harness.service.dispose();
    expect(harness.service.wakeBridge.status(AGT_X)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    expect(clock.pending()).toBe(0);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    harness.dispose();
  });

  it('emits bounded model_output summaries and omits tool_result payloads at the StreamHub producer', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A });
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    const signals: WakeSignal[] = [];
    const hub = new StreamHub(config, {
      openAgentEventStream: fake.open,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      onWakeSignal: (signal) => {
        signals.push(signal);
      },
    });
    hub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await pushFrame(fake.stream(), toolResultRaw(4, 'failed', `secret payload ${PAT} payload-body`));
    await pushFrame(fake.stream(), modelOutputRaw(5, { text: 'z'.repeat(10_000) }));
    expect(signals).toHaveLength(2);
    const [turn, model] = signals;
    expect(turn).toMatchObject({
      agentId: AGT_A,
      kind: 'turn_error',
      sequence: 4,
      afterSequence: 3,
      outcome: 'failed',
      toolCallId: TCL_A,
    });
    expect(turn?.summary).toBeUndefined();
    expect(JSON.stringify(turn)).not.toContain('secret payload');
    expect(JSON.stringify(turn)).not.toContain(PAT);
    expect(model).toMatchObject({
      agentId: AGT_A,
      kind: 'model_output',
      sequence: 5,
      afterSequence: 4,
    });
    expect(MAX_WAKE_SNIPPET_CHARS).toBe(200);
    expect(model?.summary?.length).toBe(MAX_WAKE_SNIPPET_CHARS);
    expect(model?.summary).toBe('z'.repeat(MAX_WAKE_SNIPPET_CHARS));
    hub.dispose();
  });
});


describe('reconcileActiveWakeArm', () => {
  it('reconciles active watch wake arms across disarm, unchanged, rearm, and reject branches', () => {
    const current = (overrides: Partial<WakeStatus> = {}): WakeStatus => ({
      mode: 'followup',
      events: [...NOTIFY_EVENTS],
      paused: false,
      pending: false,
      wakesSent: 0,
      ...overrides,
    });
    const cases: Array<{
      name: string;
      params: Parameters<typeof reconcileActiveWakeArm>[0];
      action: 'disarm' | 'rearm' | 'unchanged' | 'reject';
      events?: NotifyEventKind[];
      reason?: RegExp;
    }> = [
      {
        name: 'disarms when notify off is explicitly provided',
        params: {
          agentId: AGT_A,
          notify: 'off',
          notifyProvided: true,
          notifyEvents: undefined,
          currentWake: current(),
        },
        action: 'disarm',
      },
      {
        name: 'leaves the arm unchanged when notify is omitted',
        params: {
          agentId: AGT_A,
          notify: 'off',
          notifyProvided: false,
          notifyEvents: undefined,
          currentWake: current(),
        },
        action: 'unchanged',
      },
      {
        name: 'leaves the arm unchanged for matching active notify settings',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: ['model_output', 'interaction', 'turn_error', 'stream_error'],
          currentWake: current(),
        },
        action: 'unchanged',
      },
      {
        name: 're-arms a paused watch with the requested notifyEvents',
        params: {
          agentId: AGT_A,
          notify: 'inject',
          notifyProvided: true,
          notifyEvents: ['model_output'],
          currentWake: current({ paused: true, events: ['model_output', 'interaction'] }),
        },
        action: 'rearm',
        events: ['model_output'],
      },
      {
        name: 're-arms a paused watch with all default events when notifyEvents is omitted',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          currentWake: current({ paused: true }),
        },
        action: 'rearm',
        events: [...NOTIFY_EVENTS],
      },
      {
        name: 'rejects a different notify mode on an active unpaused arm',
        params: {
          agentId: AGT_A,
          notify: 'steer',
          notifyProvided: true,
          notifyEvents: undefined,
          currentWake: current(),
        },
        action: 'reject',
        reason: /stop/i,
      },
      {
        name: 'rejects a notifyEvents mismatch on an active unpaused arm',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: ['interaction'],
          currentWake: current(),
        },
        action: 'reject',
        reason: /stop/i,
      },
      {
        name: 'rejects when the active arm has no recorded events and settings differ',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          currentWake: current({ events: undefined }),
        },
        action: 'reject',
        reason: /stop/i,
      },
    ];
    for (const entry of cases) {
      const result = reconcileActiveWakeArm(entry.params);
      expect(result.action, entry.name).toBe(entry.action);
      if (entry.events !== undefined) {
        expect(result.events, entry.name).toEqual(entry.events);
      }
      if (entry.reason !== undefined) {
        expect(result.reason ?? '', entry.name).toMatch(entry.reason);
      }
    }
  });
});

afterEach(() => {
  clearEphemeralSecrets();
});

describe('wake summary answer-only projection', () => {
  it('wakes with the real answer text when a model_output event has reasoning before text', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), {
      ...modelOutputRaw(5),
      content_blocks: [
        { type: 'reasoning', text: 'WAKE SCRATCHPAD MUST NOT APPEAR' },
        { type: 'text', text: 'WAKE FINAL ANSWER line 1\nline 2' },
      ],
    });
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('Summary: WAKE FINAL ANSWER line 1\nline 2');
    expect(text).not.toContain('WAKE SCRATCHPAD');
    expect(text).not.toContain('reasoning');
    harness.service.dispose();
    harness.dispose();
  });
});


describe('v0.5.0 review round 1 wake snippet boundaries', () => {
  it('keeps bounded wake snippets code-point safe for astral emoji summaries', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    const emojiText = `a${'😀'.repeat(300)}`;
    await pushFrame(fakeStream.stream(), modelOutputRaw(5, { text: emojiText }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text)).toBe(false);
    expect(text).toContain('Summary: a😀');
    harness.service.dispose();
    harness.dispose();
  });
});
