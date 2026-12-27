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
  validateOutput,
} from './helpers/omnara-tools.js';
import {
  INT_A,
  TCL_A,
  TRN_A,
  createFakeClock,
  createFakeOpenStream,
  deltaFrame,
  flush,
  inputEvent,
  toolCallUpdate,
} from './helpers/stream.js';
import {
  ALL_EVENTS,
  DEFAULT_EVENTS,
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
      { ...base, notifyEvents: ['model_output', 'interaction', 'tool_result_failed', 'stream_error', 'model_output'] },
      { ...base, notifyEvents: ['turn_error'] },
      { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['turn_error'] },
      { action: 'start', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'start', agentId: AGT_A, notify: 'off', notifyEvents: ['model_output'] },
      { action: 'status', agentId: AGT_A, notify: 'followup' },
      { action: 'status', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'stop', agentId: AGT_A, notify: 'followup' },
      { action: 'stop', agentId: AGT_A, notifyEvents: ['model_output'] },
      { action: 'status', agentId: AGT_A, includeIntermediateToolUse: true },
      { action: 'stop', agentId: AGT_A, includeIntermediateToolUse: true },
      { action: 'start', agentId: AGT_A, notify: 'off', includeIntermediateToolUse: true },
      { action: 'start', agentId: AGT_A, notify: 'off', includeIntermediateToolUse: false },
      { ...base, includeIntermediateToolUse: 'yes' },
      { ...base, includeIntermediateToolUse: 1 },
      { ...base, includeIntermediateToolUse: null },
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
      if (Array.isArray(args.notifyEvents) && args.notifyEvents.includes('turn_error')) {
        expect((caught as Error).message, JSON.stringify(args)).toContain('tool_result_failed');
      }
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
    expect(props.notifyEvents?.description).toMatch(/model_output.*interaction.*tool_result_failed.*stream_error/i);
    expect(props.notifyEvents?.description).toMatch(/default model_output, interaction, and stream_error/i);
    expect(props.notifyEvents?.description).toMatch(/tool_result_failed.*opt-in/i);
    expect(props.notifyEvents?.description).toMatch(
      /former turn_error value was renamed to tool_result_failed/i,
    );
    expect(tool.description).toMatch(/inject/i);
    expect(tool.description).toMatch(/never wakes an idle driver/i);
    expect(tool.description).toMatch(/By default notify wakes only on terminal model_output answers, interactions, and stream errors/i);
    expect(tool.description).toMatch(/recovered tool failures do not wake unless opted in/i);
    expect(tool.description).toMatch(/notifyEvents: \["tool_result_failed"\]/i);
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
      events: DEFAULT_EVENTS,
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
    await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        notifyEvents: ['tool_result_failed'],
      },
      agent,
    );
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
    const configValue = (config.notifyDebounceMs as { get: () => number }).get();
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
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
        }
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
    const request = fetchRecorder.requests.find(
      (candidate) =>
        new URL(candidate.url).searchParams.get('after_sequence') === String(cursor),
    );
    if (request === undefined) throw new Error('missing timeline request');
    const events = replayed.events as Array<Record<string, unknown>>;
    expect(events[0]?.sequence).toBe(cursor + 1);
    expect(events[0]?.text).toBe(`hidden replay ${cursor + 1}`);
    harness.service.dispose();
    harness.dispose();
  });
});

describe('wake event filtering', () => {
  it('wakes only on meaningful events, never deltas, own agent_input echoes, checkpoints, plain tool_call_update, or succeeded/canceled/failed/denied tool results by default; a reconnecting stream error wakes once and keeps the arm armed', async () => {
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
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();

    fakeStream.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 10,
      error: new (await import('@omnara/sdk')).AgentEventStreamError({
        kind: 'transport',
        message: 'lost',
      }),
    });
    // A recoverable reconnecting stream error wakes immediately with the
    // catch-up cursor and keeps the arm armed for the reconnect.
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const stallText = deliveredText(agent.followup);
    expect(stallText.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
    expect(stallText).toContain('stream_error');
    expect(stallText).toContain('stream reconnecting');
    expect(stallText).toContain('read with omnara_read_timeline afterSequence 0');
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({ mode: 'followup' });
    fakeStream.stream().emitConnection({ state: 'connected', reconnected: true });
    clock.advance(5_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);

    await pushFrame(fakeStream.stream(), toolResultRaw(5, 'failed'));
    await pushFrame(fakeStream.stream(), toolResultRaw(6, 'denied'));
    await pushFrame(fakeStream.stream(), toolResultRaw(7, 'canceled'));
    await pushFrame(fakeStream.stream(), toolCallUpdate('running'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('wakes on failed, denied, and canceled tool_result saved events only when tool_result_failed is opted in', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        notifyEvents: ['tool_result_failed'],
      },
      agent,
    );
    await pushFrame(fakeStream.stream(), toolResultRaw(1, 'succeeded'));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2));
    await pushFrame(fakeStream.stream(), toolResultRaw(3, 'failed'));
    await pushFrame(fakeStream.stream(), toolResultRaw(4, 'denied'));
    await pushFrame(fakeStream.stream(), toolResultRaw(5, 'canceled'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('tool_result_failed: tool_result failed');
    expect(text).toContain('tool_result_failed: tool_result denied');
    expect(text).toContain('tool_result_failed: tool_result canceled');
    expect(text).not.toContain('turn_error');
    harness.service.dispose();
    harness.dispose();
  });

  it('suppresses max_tokens model_output and denied tool_result by default, and wakes denied when opted in', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        notifyEvents: ['tool_result_failed'],
      },
      agent,
    );
    await pushFrame(fakeStream.stream(), modelOutputRaw(7, { text: 'cut off output', stopReason: 'max_tokens' }));
    await pushFrame(fakeStream.stream(), toolResultRaw(8, 'denied'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toMatch(/denied/i);
    expect(deliveredText(agent.followup)).toContain('afterSequence 7');
    expect(deliveredText(agent.followup)).not.toMatch(/turn_error/);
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
    // Terminal stream_error wakes are delivered immediately, never parked in
    // the debounce window where a stop or eviction could drop them.
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    const text = deliveredText(agent.followup);
    expect(text).toMatch(/stream error/i);
    expect(text).toContain('terminal stream failure');
    expect(text).toContain('read with omnara_read_timeline afterSequence 0');
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).toContain(`afterSequence 0`);
    expect(text.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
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
    // tool_result_failed only
    {
      const { harness, fakeStream, clock } = createWakeHarness();
      const agent = fakeAgent();
      await startWatch(
        harness,
        { action: 'start', agentId: AGT_A, notify: 'followup', notifyEvents: ['tool_result_failed'] },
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
    // The terminal stream_error wake is delivered immediately and disarms.
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    expect(clock.pending()).toBe(0);
    const errored = (await tool.execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(errored).toMatchObject({ active: false, connectionState: 'error' });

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
    expect(agent.followup).toHaveBeenCalledTimes(1);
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
    // Every terminal stream_error wake is delivered immediately and disarms
    // its arm, so errored watches never retain listeners or timers.
    expect(listeners.size).toBe(0);
    expect(clock.pending()).toBe(0);
    for (const dispose of listenerDisposers) expect(dispose).toHaveBeenCalledTimes(1);
    expect(targets.map((target) => target.followup.mock.calls.length)).toEqual([1, 1, 1, 1, 1]);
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
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    expect(listenerDisposers[0]).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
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
    await pushFrame(fake.stream(), modelOutputRaw(6, { text: 'tool step', stopReason: 'tool_use' }));
    await pushFrame(fake.stream(), {
      ...modelOutputRaw(7, { text: 'missing stop reason' }),
      stop_reason: undefined,
    });
    expect(signals).toHaveLength(4);
    const [turn, model, toolStep, missingStopReason] = signals;
    expect(turn).toMatchObject({
      agentId: AGT_A,
      kind: 'tool_result_failed',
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
      stopReason: 'end_turn',
    });
    expect(toolStep).toMatchObject({
      agentId: AGT_A,
      kind: 'model_output',
      sequence: 6,
      afterSequence: 5,
      stopReason: 'tool_use',
    });
    expect(missingStopReason).toMatchObject({
      agentId: AGT_A,
      kind: 'model_output',
      sequence: 7,
      afterSequence: 6,
    });
    expect(missingStopReason?.stopReason).toBeUndefined();
    expect(MAX_WAKE_SNIPPET_CHARS).toBe(200);
    expect(model?.summary?.length).toBe(MAX_WAKE_SNIPPET_CHARS);
    expect(model?.summary).toBe(`${'z'.repeat(MAX_WAKE_SNIPPET_CHARS - 1)}…`);
    hub.dispose();
  });
});


describe('reconcileActiveWakeArm', () => {
  it('reconciles active watch wake arms across disarm, unchanged, rearm, and reject branches', () => {
    const current = (overrides: Partial<WakeStatus> = {}): WakeStatus => ({
      mode: 'followup',
      events: [...DEFAULT_EVENTS],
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
          notifyEvents: [...DEFAULT_EVENTS],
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
        events: [...DEFAULT_EVENTS],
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
      {
        name: 'leaves the arm unchanged when includeIntermediateToolUse matches',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          includeIntermediateToolUse: true,
          currentWake: current({ includeIntermediateToolUse: true }),
        },
        action: 'unchanged',
      },
      {
        name: 'rejects a changed includeIntermediateToolUse on an active unpaused arm',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          includeIntermediateToolUse: true,
          currentWake: current(),
        },
        action: 'reject',
        reason: /stop/i,
      },
      {
        name: 're-arms a paused watch preserving includeIntermediateToolUse',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          includeIntermediateToolUse: true,
          currentWake: current({ paused: true }),
        },
        action: 'rearm',
        events: [...DEFAULT_EVENTS],
      },
      {
        name: 're-arms a paused watch preserving omitted opt-in and narrowed events',
        params: {
          agentId: AGT_A,
          notify: 'followup',
          notifyProvided: true,
          notifyEvents: undefined,
          currentWake: current({
            paused: true,
            events: ['interaction'],
            includeIntermediateToolUse: true,
          }),
        },
        action: 'rearm',
        events: ['interaction'],
      },
    ];
    for (const entry of cases) {
      const result = reconcileActiveWakeArm(entry.params);
      expect(result.action, entry.name).toBe(entry.action);
      if (entry.events !== undefined) {
        expect(result.events, entry.name).toEqual(entry.events);
      }
      if (
        entry.name === 're-arms a paused watch preserving includeIntermediateToolUse' ||
        entry.name === 're-arms a paused watch preserving omitted opt-in and narrowed events'
      ) {
        expect(result.includeIntermediateToolUse, entry.name).toBe(true);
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

function timelineToolOf(harness: ReturnType<typeof createWakeHarness>['harness']) {
  const tool = harness.byName.get('omnara_read_timeline');
  if (tool === undefined) throw new Error('missing omnara_read_timeline');
  return tool;
}

function latestEventsBody(latestSequence: number) {
  return {
    data:
      latestSequence > 0
        ? [modelOutputRaw(latestSequence, { text: `latest ${latestSequence}` })]
        : [],
    next_after_sequence: latestSequence,
    next_before_sequence: null,
    has_more: false,
  };
}

describe('v0.6.0 wake stop-reason filtering, opt-in intermediate wakes, latest baseline, and acknowledgement hooks', () => {
  it('wakes only on terminal stop reasons by default and suppresses tool_use, max_tokens, and missing reasons', async () => {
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
    let sequence = 10;
    for (const stopReason of ['tool_use', 'max_tokens']) {
      await pushFrame(
        fakeStream.stream(),
        modelOutputRaw(sequence, { text: `skip ${stopReason}`, stopReason }),
      );
      sequence += 1;
    }
    await pushFrame(fakeStream.stream(), {
      ...modelOutputRaw(sequence, { text: 'missing reason' }),
      stop_reason: undefined,
    });
    sequence += 1;
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(sequence, { text: 'unknown reason', stopReason: 'brand_new_reason' }),
    );
    sequence += 1;
    expect(agent.followup).not.toHaveBeenCalled();

    const terminal = ['end_turn', 'refusal', 'content_filter', 'error'] as const;
    for (const stopReason of terminal) {
      await pushFrame(
        fakeStream.stream(),
        modelOutputRaw(sequence, { text: `answer ${stopReason}`, stopReason }),
      );
      sequence += 1;
    }
    expect(agent.followup).toHaveBeenCalledTimes(terminal.length);
    for (const [index, stopReason] of terminal.entries()) {
      const text = deliveredText(agent.followup, index);
      expect(text.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
      expect(text).toContain(`stop_reason ${stopReason}`);
    }
    harness.service.dispose();
    harness.dispose();
  });

  it('opt-in includeIntermediateToolUse re-enables tool_use wakes but not max_tokens, missing, or unknown reasons', async () => {
    const { harness, fakeStream } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 30,
      }),
    });
    const agent = fakeAgent();
    const started = await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        includeIntermediateToolUse: true,
      },
      agent,
    );
    expect(started.wake).toMatchObject({
      mode: 'followup',
      includeIntermediateToolUse: true,
    });
    validateJsonSchemaValue(watchTool(harness).output.schema, started);
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(1, { text: 'step tool', stopReason: 'tool_use' }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
    expect(text).toContain('stop_reason tool_use');
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(2, { text: 'cut off', stopReason: 'max_tokens' }),
    );
    await pushFrame(fakeStream.stream(), {
      ...modelOutputRaw(3, { text: 'missing' }),
      stop_reason: undefined,
    });
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(4, { text: 'unknown', stopReason: 'unknown_reason' }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(5, { text: 'done', stopReason: 'end_turn' }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(2);
    harness.service.dispose();
    harness.dispose();
  });

  it('starts without afterSequence at the current latest saved sequence and never replays history', async () => {
    const { harness, fakeStream, clock, fetchRecorder } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse({
            data: [modelOutputRaw(41, { text: 'old 41' }), modelOutputRaw(42, { text: 'latest 42' })],
            next_after_sequence: 42,
            next_before_sequence: null,
            has_more: false,
          });
        }
        return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
      },
    });
    const agent = fakeAgent();
    const started = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(fetchRecorder.requests).toHaveLength(1);
    const query = new URL(fetchRecorder.requests[0]!.url).searchParams;
    expect(query.get('before_sequence')).toBe('0');
    expect(query.get('limit')).toBe('1');
    expect(fakeStream.stream().options.query).toEqual({
      stream_deltas: false,
      after_sequence: 42,
    });
    expect(fakeStream.stream().options.headers).toEqual({ 'Last-Event-ID': 42 });
    expect(started).toMatchObject({ lastSavedSequence: 42, bufferedEvents: 0 });

    await pushFrame(fakeStream.stream(), modelOutputRaw(41, { text: 'replayed old 41' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(42, { text: 'replayed old 42' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();

    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(43, { text: 'new answer' }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain('sequence 43');
    harness.service.dispose();
    harness.dispose();
  });

  it('explicit afterSequence bypasses the latest lookup and can deliberately replay older events', async () => {
    const { harness, fakeStream, clock, fetchRecorder } = createWakeHarness();
    const agent = fakeAgent();
    const started = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup', afterSequence: 41 },
      agent,
    );
    expect(fetchRecorder.requests).toHaveLength(0);
    expect(fakeStream.stream().options.query).toEqual({
      stream_deltas: false,
      after_sequence: 41,
    });
    expect(fakeStream.stream().options.headers).toEqual({ 'Last-Event-ID': 41 });
    expect(started).toMatchObject({ lastSavedSequence: 41 });
    await pushFrame(fakeStream.stream(), modelOutputRaw(42, { text: 'replayed 42' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain('sequence 42');
    harness.service.dispose();
    harness.dispose();
  });

  it('starts at baseline 0 when the agent has no saved events', async () => {
    const { harness, fakeStream, fetchRecorder } = createWakeHarness();
    const agent = fakeAgent();
    const started = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(fetchRecorder.requests).toHaveLength(1);
    expect(fakeStream.stream().options.query).toEqual({
      stream_deltas: false,
      after_sequence: 0,
    });
    expect(fakeStream.stream().options.headers).toEqual({ 'Last-Event-ID': 0 });
    expect(started).toMatchObject({ lastSavedSequence: 0, bufferedEvents: 0 });
    harness.service.dispose();
    harness.dispose();
  });

  it('fails safely before opening a stream or arming a wake when the latest lookup fails', async () => {
    let fail = true;
    const { harness, fakeStream, clock, listeners, fetchRecorder } = createWakeHarness({
      fetchHandler: () => {
        if (fail) return jsonResponse({ error: 'backend down', code: 'internal' }, 503);
        return jsonResponse(latestEventsBody(0));
      },
    });
    const agent = fakeAgent();
    await expect(
      startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent),
    ).rejects.toThrow(/latest saved event sequence|afterSequence/i);
    const failedLookupRequests = fetchRecorder.requests.length;
    expect(failedLookupRequests).toBeGreaterThan(0);
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    expect(listeners.size).toBe(0);
    expect(clock.pending()).toBe(0);

    const explicit = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup', afterSequence: 7 },
      agent,
    );
    expect(explicit).toMatchObject({ status: 'started', lastSavedSequence: 7 });
    expect(fakeStream.open).toHaveBeenCalledTimes(1);
    expect(fetchRecorder.requests).toHaveLength(failedLookupRequests);
    expect(listeners.size).toBe(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('forwards exec.signal to the latest baseline lookup and aborts before opening a stream', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) =>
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
    });
    const tool = watchTool(harness);
    const controller = new AbortController();
    const promise = tool.execute(
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      execWithAgent(fakeAgent(), controller.signal),
    );
    await flush();
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(fakeStream.open).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    harness.service.dispose();
    harness.dispose();
  });

  it('suppresses pending and replayed wakes at or below delivered read_timeline events while unread higher sequences still wake', async () => {
    const { harness, fakeStream, clock, fetchRecorder } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({
          data: [
            modelOutputRaw(2122, { text: 'delivered 2122' }),
            modelOutputRaw(2125, { text: 'delivered 2125' }),
          ],
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'a' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'b' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2126, { text: 'c' }));
    expect(clock.pending()).toBe(2);

    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A, afterSequence: 2121 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((read.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2122, 2125,
    ]);
    expect(fetchRecorder.requests).toHaveLength(2);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: true,
    });
    const statusAfterAck = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(statusAfterAck.wake).toMatchObject({
      acknowledgedSequence: 2125,
      pending: true,
    });
    validateJsonSchemaValue(watchTool(harness).output.schema, statusAfterAck);
    expect(clock.pending()).toBe(2);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('Events: 1');
    expect(text).toContain('sequence 2126');
    expect(text).not.toContain('sequence 2122');
    expect(text).not.toContain('sequence 2125');

    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2122, afterSequence: 2121 }),
    );
    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2125, afterSequence: 2124 }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    harness.service.dispose();
    harness.dispose();
  });

  it('clears the debounce timer when read_timeline acknowledges every pending event', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({
          data: [
            modelOutputRaw(2122, { text: 'delivered 2122' }),
            modelOutputRaw(2125, { text: 'delivered 2125' }),
          ],
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'a' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'b' }));
    expect(clock.pending()).toBe(2);
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((read.events as Array<Record<string, unknown>>).length).toBe(2);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: false,
    });
    expect(clock.pending()).toBe(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();
    harness.service.dispose();
    harness.dispose();
  });

  it('wait_for_update acknowledges delivered events, clears the pending debounce timer, and keeps later unread wakes', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'a' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'b' }));
    expect(clock.pending()).toBe(2);
    const wait = waitTool(harness);
    const result = (await wait.execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'update', reason: 'saved_event' });
    expect((result.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2122, 2125,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: false,
    });
    expect(result.wake).toMatchObject({
      acknowledgedSequence: 2125,
      pending: false,
    });
    validateJsonSchemaValue(wait.output.schema, result);
    expect(clock.pending()).toBe(1);
    clock.advance(5_000);
    await flush();
    expect(agent.followup).not.toHaveBeenCalled();

    await pushFrame(fakeStream.stream(), modelOutputRaw(2126, { text: 'unread' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2126');
    expect(text).not.toContain('sequence 2125');
    harness.service.dispose();
    harness.dispose();
  });

  it('does not acknowledge on wait timeout without delivered events', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    const wait = waitTool(harness);
    const pending = wait.execute(
      { agentId: AGT_A, afterSequence: 2122, timeoutMs: 1 },
      execWithAgent(),
    );
    await flush();
    clock.advance(1);
    const result = (await pending) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'timeout', events: [], nextSequence: 2122 });
    expect(harness.service.wakeBridge.status(AGT_A).acknowledgedSequence).toBeUndefined();
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'still wakes' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain('sequence 2122');
    harness.service.dispose();
    harness.dispose();
  });

  it('never acknowledges wrong-agent, turns-summary, or undelivered/limited timeline events', async () => {
    const deliverAll = [
      modelOutputRaw(2122, { text: 'one' }),
      modelOutputRaw(2125, { text: 'two' }),
    ];
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/turns')) {
          return jsonResponse({ data: [], next_before_turn_sequence: null, has_more: false });
        }
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        const agentId = /\/agents\/([^/]+)\/events$/u.exec(url.pathname)?.[1] ?? AGT_A;
        const limit = Number(url.searchParams.get('limit') ?? '50');
        const data = deliverAll
          .slice(0, limit)
          .map((event) => ({ ...event, agent_id: agentId }));
        return jsonResponse({
          data,
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const timeline = timelineToolOf(harness);
    // No arm yet: delivering timeline events is a safe no-op.
    const beforeArm = (await timeline.execute(
      { agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((beforeArm.events as Array<Record<string, unknown>>).length).toBe(2);
    expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });

    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'a' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'b' }));
    expect(clock.pending()).toBe(2);

    // Wrong agent events never advance AGT_A's watermark.
    await timeline.execute({ agentId: AGT_B }, execWithAgent());
    expect(harness.service.wakeBridge.status(AGT_A).acknowledgedSequence).toBeUndefined();
    expect(clock.pending()).toBe(2);

    // Turns summary-only reads deliver no events and never acknowledge.
    await timeline.execute({ agentId: AGT_A, view: 'turns' }, execWithAgent());
    expect(harness.service.wakeBridge.status(AGT_A).acknowledgedSequence).toBeUndefined();
    expect(clock.pending()).toBe(2);

    // limit 1 returns only #2122; #2125 is undelivered and must keep its pending wake.
    const limited = (await timeline.execute(
      { agentId: AGT_A, limit: 1 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((limited.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2122,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2122,
      pending: true,
    });
    expect(clock.pending()).toBe(2);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2125');
    expect(text).not.toContain('sequence 2122');
    harness.service.dispose();
    harness.dispose();
  });

  it('acknowledges only events that survive response-budget capping in read_timeline', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
        maxResponseBytes: 700,
      }),
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({
          data: [
            modelOutputRaw(2122, { text: 'kept first event' }),
            modelOutputRaw(2125, { text: 'dropped second event' }),
          ],
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'pending 2122' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'pending 2125' }));
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(read.truncated).toBe(true);
    expect((read.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2122,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2122,
      pending: true,
    });
    expect(clock.pending()).toBe(2);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2125');
    expect(text).not.toContain('sequence 2122');
    harness.service.dispose();
    harness.dispose();
  });

  it('sparse event-view acknowledgement drops only the delivered sequence and keeps unread lower pending and future wakes', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        if (url.searchParams.get('after_sequence') === '2124' && url.searchParams.get('limit') === '1') {
          return jsonResponse({
            data: [modelOutputRaw(2125, { text: 'single delivered event' })],
            next_after_sequence: 2125,
            next_before_sequence: null,
            has_more: false,
          });
        }
        return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'pending 2122' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'pending 2125' }));
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A, view: 'event', sequence: 2125 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((read.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2125,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: true,
    });
    expect(clock.pending()).toBe(2);
    // Unread fresh lower sequence (above baseline 0) still wakes; replayed
    // delivered sequence stays suppressed by saved dedupe.
    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2123, afterSequence: 2122 }),
    );
    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2125, afterSequence: 2124 }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2122');
    expect(text).toContain('sequence 2123');
    expect(text).not.toContain('sequence 2125');
    harness.service.dispose();
    harness.dispose();
  });

  it('sparse backward beforeSequence acknowledgement keeps unread lower pending wakes', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        if (url.searchParams.get('before_sequence') === '2130') {
          return jsonResponse({
            data: [modelOutputRaw(2125, { text: 'older page event' })],
            next_after_sequence: 2125,
            next_before_sequence: 2124,
            has_more: true,
          });
        }
        return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'pending 2122' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'pending 2125' }));
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A, beforeSequence: 2130 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((read.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2125,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: true,
    });
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2122');
    expect(text).not.toContain('sequence 2125');
    harness.service.dispose();
    harness.dispose();
  });

  it('pop-front-capped turn_events acknowledgement drops only the higher delivered subset', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
        maxResponseBytes: 700,
      }),
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        if (url.pathname.endsWith(`/turns/${TRN_A}/events`)) {
          return jsonResponse({
            data: [
              modelOutputRaw(2122, { text: 'first turn event' }),
              modelOutputRaw(2125, { text: 'second turn event' }),
            ],
            next_before_sequence: null,
          });
        }
        return jsonResponse({ data: [], next_after_sequence: 0, next_before_sequence: null, has_more: false });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2122, { text: 'pending 2122' }));
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'pending 2125' }));
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A, view: 'turn_events', turnId: TRN_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(read.truncated).toBe(true);
    expect((read.events as Array<Record<string, unknown>>).map((event) => event.sequence)).toEqual([
      2125,
    ]);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      pending: true,
    });
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('sequence 2122');
    expect(text).not.toContain('sequence 2125');
    harness.service.dispose();
    harness.dispose();
  });

  it('rearm preserves opt-in, watermark baseline, and dedupe across a rate-limit pause', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 1,
      }),
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({
          data: [
            modelOutputRaw(2124, { text: 'acknowledged 2124' }),
            modelOutputRaw(2125, { text: 'acknowledged 2125' }),
          ],
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        includeIntermediateToolUse: true,
        afterSequence: 0,
      },
      agent,
    );
    await pushFrame(fakeStream.stream(), modelOutputRaw(2124, { text: 'first wake' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2126, { text: 'pause trigger' }));
    expect(harness.service.wakeBridge.status(AGT_A).paused).toBe(true);
    const timeline = timelineToolOf(harness);
    await timeline.execute({ agentId: AGT_A, afterSequence: 2123, limit: 2 }, execWithAgent());
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      acknowledgedSequence: 2125,
      paused: true,
    });

    const rearmed = await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        includeIntermediateToolUse: true,
      },
      agent,
    );
    expect(rearmed.status).toBe('already_active');
    expect(rearmed.wake).toMatchObject({
      mode: 'followup',
      paused: false,
      includeIntermediateToolUse: true,
      acknowledgedSequence: 2125,
      baselineSequence: 0,
    });
    expect(
      validateJsonSchemaValue(watchTool(harness).output.schema, rearmed),
    ).toEqual([]);
    const rearmedInternal = harness.service.wakeBridge as unknown as {
      arms: Map<string, { delivered: Set<number> }>;
    };
    expect([...(rearmedInternal.arms.get(AGT_A)?.delivered ?? [])]).toEqual([
      2124, 2125,
    ]);
    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2124, afterSequence: 2123 }),
    );
    harness.service.wakeBridge.handleSignal(
      signalOf({ agentId: AGT_A, sequence: 2125, afterSequence: 2124 }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(2127, { text: 'tool step after rearm', stopReason: 'tool_use' }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 1)).toContain('stop_reason tool_use');
    harness.service.dispose();
    harness.dispose();
  });

  it('paused rearm with omitted notify options preserves narrowed notifyEvents and opt-in', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 1,
      }),
    });
    const agent = fakeAgent();
    await startWatch(
      harness,
      {
        action: 'start',
        agentId: AGT_A,
        notify: 'followup',
        notifyEvents: ['model_output', 'interaction'],
        includeIntermediateToolUse: true,
        afterSequence: 0,
      },
      agent,
    );
    await pushFrame(fakeStream.stream(), modelOutputRaw(1, { text: 'first wake' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2, { text: 'pause trigger' }));
    expect(harness.service.wakeBridge.status(AGT_A).paused).toBe(true);

    const rearmed = await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, notify: 'followup' },
      agent,
    );
    expect(rearmed.wake).toMatchObject({
      mode: 'followup',
      paused: false,
      events: ['model_output', 'interaction'],
      includeIntermediateToolUse: true,
    });
    await pushFrame(fakeStream.stream(), toolResultRaw(3, 'failed'));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    await pushFrame(
      fakeStream.stream(),
      modelOutputRaw(4, { text: 'preserved tool step', stopReason: 'tool_use' }),
    );
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 1)).toContain('stop_reason tool_use');
    harness.service.dispose();
    harness.dispose();
  });

  it('ignores mismatched event agent_id in deliveredSavedSequences acknowledgement', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      fetchHandler: (request) => {
        const url = new URL(request.url);
        if (url.searchParams.get('before_sequence') === '0' && url.searchParams.get('limit') === '1') {
          return jsonResponse(latestEventsBody(0));
        }
        return jsonResponse({
          data: [{ ...modelOutputRaw(2125, { text: 'wrong agent event' }), agent_id: AGT_B }],
          next_after_sequence: 2125,
          next_before_sequence: null,
          has_more: false,
        });
      },
    });
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(2125, { text: 'pending A 2125' }));
    const timeline = timelineToolOf(harness);
    const read = (await timeline.execute(
      { agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((read.events as Array<Record<string, unknown>>)[0]).toMatchObject({
      sequence: 2125,
      agentId: AGT_B,
    });
    expect(harness.service.wakeBridge.status(AGT_A).acknowledgedSequence).toBeUndefined();
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain('sequence 2125');
    harness.service.dispose();
    harness.dispose();
  });
});


describe('v0.9.1 dogfooding regression: end-to-end stall wake with buffered tail', () => {
  it('wakes the dsh agent on an SDK stall with the 16-event buffered tail hint and keeps waking after reconnect', async () => {
    const { harness, fakeStream, clock } = createWakeHarness();
    const agent = fakeAgent();
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    for (let sequence = 1; sequence <= 16; sequence += 1) {
      await pushFrame(fakeStream.stream(), inputEvent(sequence, `buffered message ${sequence}`));
    }
    expect(agent.followup).not.toHaveBeenCalled();
    fakeStream.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 500,
      error: new (await import('@omnara/sdk')).AgentEventStreamError({
        kind: 'transport',
        message: 'Agent event stream stalled',
      }),
    });
    // The stall wake fires immediately without advancing the debounce clock.
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.split('\n')[0]).toBe('[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]');
    expect(text).toContain('stream_error: stream error (stream reconnecting; 16 buffered event(s) retained) (afterSequence 0); read with omnara_read_timeline afterSequence 0 to retrieve the buffered tail.');
    expect(text).toContain('Summary: Agent event stream stalled');
    expect(text).not.toContain(PAT);
    expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
      mode: 'followup',
      pending: false,
      wakesSent: 1,
    });

    // Reconnect recovers the watch, clears the stale error banner, and keeps waking.
    fakeStream.stream().emitConnection({ state: 'connected', reconnected: true });
    const status = (await watchTool(harness).execute(
      { action: 'status', agentId: AGT_A },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect(status).toMatchObject({
      active: true,
      connectionState: 'connected',
      bufferedEvents: 16,
      wake: { mode: 'followup', wakesSent: 1 },
    });
    expect(status.lastError).toBeUndefined();
    await pushFrame(fakeStream.stream(), modelOutputRaw(17, { text: 'answer after reconnect' }));
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 1)).toContain('sequence 17');
    const waited = (await waitTool(harness).execute(
      { agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 },
      execWithAgent(),
    )) as Record<string, unknown>;
    expect((waited.events as Array<Record<string, unknown>>).length).toBe(17);
    harness.service.dispose();
    harness.dispose();
  });

  it('delivers a terminal stream_error wake before a stop that follows inside the debounce window', async () => {
    const { harness, fakeStream, clock } = createWakeHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 5_000,
        maxAutoWakesPerHour: 30,
      }),
    });
    const agent = fakeAgent();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, notify: 'followup' }, agent);
    await pushFrame(fakeStream.stream(), modelOutputRaw(1, { text: 'final answer' }));
    expect(agent.followup).not.toHaveBeenCalled();
    fakeStream.stream().fail(new Error('terminal stream failure'));
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('model_output: saved event sequence 1');
    expect(text).toContain(
      'stream_error: stream error (terminal stream failure; 1 buffered event(s) retained) (afterSequence 0); read with omnara_read_timeline afterSequence 0 to retrieve the buffered tail.',
    );
    expect(text).toContain('Summary: terminal stream failure');
    await tool.execute({ action: 'stop', agentId: AGT_A }, execWithAgent());
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
    harness.service.dispose();
    harness.dispose();
  });
});


describe('v0.11.0 E1 local retained snapshot forget and prune actions', () => {
  it('prune_retained removes only retained snapshots, returns honest fields, and touches no network', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createWakeHarness();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, afterSequence: 0 });
    await startWatch(harness, { action: 'start', agentId: AGT_B, afterSequence: 0 });
    await startWatch(harness, { action: 'start', agentId: AGT_X, afterSequence: 0 });
    fakeStream.stream(0).push(inputEvent(1));
    fakeStream.stream(1).push(inputEvent(2));
    await flush();
    await tool.execute({ action: 'stop', agentId: AGT_B }, execWithAgent());
    fakeStream.stream(2).fail(new Error('stream failed'));
    await flush();
    await flush();
    const hub = harness.service.streamHub;
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'stopped' });
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    const fetchCalls = fetchRecorder.spy.mock.calls.length;
    const resolveCalls = harness.fake.spies.resolve.mock.calls.length;
    const pendingTimers = clock.pending();

    const result = (await tool.execute(
      { action: 'prune_retained' },
      execWithAgent(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'prune_retained',
      pruned: 1,
      activeWatchesUnchanged: true,
      erroredWatchesUnchanged: true,
      serverHistoryUntouched: true,
    });
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    expect(harness.service.listWatches().map((watch) => watch.agentId).sort()).toEqual(
      [AGT_A, AGT_X].sort(),
    );
    expect(fetchRecorder.spy.mock.calls.length).toBe(fetchCalls);
    expect(harness.fake.spies.resolve.mock.calls.length).toBe(resolveCalls);
    expect(clock.pending()).toBe(pendingTimers);
    const rendered = renderText(
      tool,
      { action: 'prune_retained' },
      result,
      harness.config.maxRenderTextChars,
    );
    expect(rendered).toMatch(/Pruned 1 retained snapshot/i);
    expect(rendered).toMatch(/active and errored watches unchanged/i);
    expect(rendered).toMatch(/server history untouched/i);

    const again = (await tool.execute(
      { action: 'prune_retained' },
      execWithAgent(),
    )) as Record<string, unknown>;
    validateOutput(tool, again);
    expect(again).toMatchObject({ action: 'prune_retained', pruned: 0 });
    const emptyRender = renderText(
      tool,
      { action: 'prune_retained' },
      again,
      harness.config.maxRenderTextChars,
    );
    expect(emptyRender).toContain('No retained snapshots to prune.');
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    expect(clock.pending()).toBe(pendingTimers);
    harness.service.dispose();
    harness.dispose();
  });

  it('stop with forget true stops/disarms an active watch and forgets the local retained snapshot', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createWakeHarness();
    const tool = watchTool(harness);
    const agent = fakeAgent();
    await startWatch(
      harness,
      { action: 'start', agentId: AGT_A, afterSequence: 0, notify: 'followup' },
      agent,
    );
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('followup');
    fakeStream.stream(0).push(inputEvent(1));
    await flush();
    const fetchCalls = fetchRecorder.spy.mock.calls.length;
    const resolveCalls = harness.fake.spies.resolve.mock.calls.length;
    const stopped = (await tool.execute(
      { action: 'stop', agentId: AGT_A, forget: true },
      execWithAgent(agent),
    )) as Record<string, unknown>;
    validateOutput(tool, stopped);
    expect(stopped).toMatchObject({
      action: 'stop',
      agentId: AGT_A,
      status: 'stopped',
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
      retainedForgotten: true,
    });
    expect(fakeStream.stream(0).aborted).toBe(true);
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
    expect(harness.service.streamHub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'not_started',
    });
    expect(harness.service.listWatches()).toEqual([]);
    expect(fetchRecorder.spy.mock.calls.length).toBe(fetchCalls);
    expect(harness.fake.spies.resolve.mock.calls.length).toBe(resolveCalls);
    expect(clock.pending()).toBe(0);
    const rendered = renderText(
      tool,
      { action: 'stop', agentId: AGT_A, forget: true },
      stopped,
      harness.config.maxRenderTextChars,
    );
    expect(rendered).toContain(`Watch stopped for agent ${AGT_A}.`);
    expect(rendered).toContain('Local retained snapshot removed; server history untouched.');
    expect(rendered).not.toMatch(/stopped snapshot retained/i);
    expect(rendered).toContain('Saved sequence: 0; buffered events: 0; delta previews: 0.');
    expect(rendered).not.toContain('Saved sequence: 1');
    harness.service.dispose();
    harness.dispose();
  });

  it('stop forget omitted/false keeps existing retained-snapshot behavior and output shape', async () => {
    for (const extra of [{}, { forget: false }]) {
      const { harness, fakeStream, fetchRecorder } = createWakeHarness();
      const tool = watchTool(harness);
      await startWatch(harness, { action: 'start', agentId: AGT_A, afterSequence: 0 });
      fakeStream.stream(0).push(inputEvent(1));
      await flush();
      const fetchCalls = fetchRecorder.spy.mock.calls.length;
      const resolveCalls = harness.fake.spies.resolve.mock.calls.length;
      const stopped = (await tool.execute(
        { action: 'stop', agentId: AGT_A, ...extra },
        execWithAgent(),
      )) as Record<string, unknown>;
      validateOutput(tool, stopped);
      expect(stopped).toMatchObject({
        action: 'stop',
        status: 'stopped',
        active: false,
        connectionState: 'stopped',
        lastSavedSequence: 1,
        bufferedEvents: 1,
      });
      expect('retainedForgotten' in stopped).toBe(false);
      expect(fakeStream.stream(0).aborted).toBe(true);
      expect(harness.service.streamHub.status(AGT_A)).toMatchObject({
        active: false,
        connectionState: 'stopped',
      });
      expect(harness.service.listWatches().map((watch) => watch.agentId)).toEqual([AGT_A]);
      expect(fetchRecorder.spy.mock.calls.length).toBe(fetchCalls);
      expect(harness.fake.spies.resolve.mock.calls.length).toBe(resolveCalls);
      const rendered = renderText(
        tool,
        { action: 'stop', agentId: AGT_A, ...extra },
        stopped,
        harness.config.maxRenderTextChars,
      );
      expect(rendered).toContain(`Watch stopped for agent ${AGT_A}.`);
      expect(rendered).toContain('Saved sequence: 1; buffered events: 1; delta previews: 0.');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('stop with forget true works for a retained-only snapshot and reports honestly', async () => {
    const { harness, fakeStream, fetchRecorder } = createWakeHarness();
    const tool = watchTool(harness);
    await startWatch(harness, { action: 'start', agentId: AGT_A, afterSequence: 0 });
    fakeStream.stream(0).push(inputEvent(1));
    await flush();
    await tool.execute({ action: 'stop', agentId: AGT_A }, execWithAgent());
    expect(harness.service.streamHub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
    });
    const fetchCalls = fetchRecorder.spy.mock.calls.length;
    const resolveCalls = harness.fake.spies.resolve.mock.calls.length;
    const forgotten = (await tool.execute(
      { action: 'stop', agentId: AGT_A, forget: true },
      execWithAgent(),
    )) as Record<string, unknown>;
    validateOutput(tool, forgotten);
    expect(forgotten).toMatchObject({
      action: 'stop',
      agentId: AGT_A,
      status: 'not_active',
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
      retainedForgotten: true,
    });
    expect(harness.service.streamHub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'not_started',
    });
    expect(harness.service.listWatches()).toEqual([]);
    expect(fetchRecorder.spy.mock.calls.length).toBe(fetchCalls);
    expect(harness.fake.spies.resolve.mock.calls.length).toBe(resolveCalls);
    const rendered = renderText(
      tool,
      { action: 'stop', agentId: AGT_A, forget: true },
      forgotten,
      harness.config.maxRenderTextChars,
    );
    expect(rendered).toMatch(/No active watch for agent/i);
    expect(rendered).toContain('Local retained snapshot removed; server history untouched.');
    expect(rendered).not.toMatch(/stopped snapshot retained/i);
    expect(rendered).toContain('Saved sequence: 0; buffered events: 0; delta previews: 0.');
    expect(rendered).not.toContain('Saved sequence: 1');
    harness.service.dispose();
    harness.dispose();
  });

  it('rejects forget true on non-stop actions and extraneous prune_retained args before credentials, streams, or network', async () => {
    const { harness, fakeStream, fetchRecorder, clock } = createWakeHarness();
    const tool = watchTool(harness);
    const cases: Array<Record<string, unknown>> = [
      { action: 'start', agentId: AGT_A, forget: true },
      { action: 'start', agentId: AGT_A, forget: false },
      { action: 'status', agentId: AGT_A, forget: true },
      { action: 'status', agentId: AGT_A, forget: false },
      { action: 'stop', agentId: AGT_A, forget: 'yes' },
      { action: 'stop', agentId: AGT_A, forget: 1 },
      { action: 'stop', agentId: AGT_A, forget: null },
      { action: 'prune_retained', agentId: AGT_A },
      { action: 'prune_retained', forget: true },
      { action: 'prune_retained', forget: false },
      { action: 'prune_retained', orgId: ORG_A },
      { action: 'prune_retained', projectId: PROJ_A },
      { action: 'prune_retained', afterSequence: 1 },
      { action: 'prune_retained', notify: 'followup' },
      { action: 'prune_retained', notifyEvents: ['model_output'] },
      { action: 'prune_retained', includeIntermediateToolUse: true },
    ];
    for (const args of cases) {
      let caught: unknown;
      try {
        await tool.execute(args, execWithAgent(fakeAgent()));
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

  it('exposes the strict new parameters schema for prune_retained and forget', () => {
    const { harness } = createWakeHarness();
    const tool = watchTool(harness);
    const props = (
      tool.parameters as {
        properties?: Record<
          string,
          {
            type?: string;
            enum?: string[];
            required?: boolean;
            description?: string;
          }
        >;
      }
    ).properties!;
    expect(props.action?.enum).toEqual(['start', 'status', 'stop', 'prune_retained']);
    expect(props.action?.description).toMatch(/prune_retained/);
    expect(props.agentId?.required).not.toBe(true);
    expect(props.agentId?.description).toMatch(/prune_retained/);
    expect(props.forget?.type).toBe('boolean');
    expect(props.forget?.required).not.toBe(true);
    expect(props.forget?.description).toMatch(/stop only/i);
    expect(props.forget?.description).toMatch(/local retained/i);
    expect(props.forget?.description).toMatch(/server history untouched/i);
    expect(props.forget?.description).toMatch(/starts from (the )?latest/i);
    expect(tool.description).toMatch(/prune_retained/);
    expect(tool.description).toMatch(/forget/i);
    harness.service.dispose();
    harness.dispose();
  });
});
