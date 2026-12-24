import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { Config } from '../src/config.js';
import type { Config as ConfigType } from '../src/config.js';
import { apply } from '../src/index.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { registerEventTools } from '../src/tools/events.js';
import { NOTIFY_EVENTS, WAKE_DEDUPE_LIMIT, WakeBridge } from '../src/wake-bridge.js';
import type { NotifyEventKind, WakeAgentTarget, WakeSignal } from '../src/wake-bridge.js';
import {
  AGT_A,
  AGT_B,
  CREATED,
  ORG_A,
  PAT,
  PROJ_A,
  createHarness,
  createRecordingFetch,
  jsonResponse,
  renderText,
} from './helpers/omnara-tools.js';
import type { HarnessOptions, RegisterToolsFn } from './helpers/omnara-tools.js';
import {
  INT_A,
  MCC_A,
  TCL_A,
  TRN_A,
  createFakeClock,
  createFakeOpenStream,
  deltaFrame,
  flush,
  inputEvent,
  toolCallUpdate,
} from './helpers/stream.js';
import type { FakeClock, FakeStreamHandle } from './helpers/stream.js';

const INT_B = 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const EVT_CCP = 'ccp_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ALL_EVENTS: NotifyEventKind[] = [...NOTIFY_EVENTS];

function baseEvent(sequence: number) {
  return {
    id: `evt_${'a'.repeat(24)}${String(sequence % 10)}`,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    created_at: CREATED,
    sequence,
  };
}

function modelOutputRaw(
  sequence: number,
  options: { text?: string; stopReason?: string } = {},
) {
  return {
    ...baseEvent(sequence),
    is_opening_event: false,
    event_kind: 'model_output',
    model_call_context_id: MCC_A,
    stop_reason: options.stopReason ?? 'end_turn',
    content_blocks: [{ type: 'text', text: options.text ?? `model ${sequence}` }],
  };
}

function toolResultRaw(sequence: number, outcome: string, text = 'tool payload body') {
  return {
    ...baseEvent(sequence),
    is_opening_event: false,
    event_kind: 'tool_result',
    tool_call_id: TCL_A,
    outcome,
    content_blocks: [{ type: 'text', text }],
  };
}

function contextCheckpointRaw(sequence: number) {
  return {
    ...baseEvent(sequence),
    is_opening_event: false,
    event_kind: 'context_checkpoint',
    context_checkpoint_id: EVT_CCP,
    summarized_through_event_sequence: sequence - 1,
    summary: 'checkpoint summary',
  };
}

function fakeAgent(id = 'dsh_agent_1') {
  const inject = vi.fn((_message: UserMessage) => {});
  const followup = vi.fn((_message: UserMessage) => {});
  const steer = vi.fn((_message: UserMessage) => {});
  return { id, inject, followup, steer };
}

function execWithAgent(agent?: unknown, signal = new AbortController().signal): never {
  return {
    signal,
    ...(agent !== undefined ? { agent } : {}),
  } as never;
}

function messageText(message: UserMessage): string {
  return message.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

function deliveredText(spy: ReturnType<typeof vi.fn>, index = 0): string {
  const call = spy.mock.calls[index];
  if (call === undefined) throw new Error(`expected wake call ${index}`);
  return messageText(call[0] as UserMessage);
}

function wakeMessage(spy: ReturnType<typeof vi.fn>, index = 0): UserMessage {
  const call = spy.mock.calls[index];
  if (call === undefined) throw new Error(`expected wake call ${index}`);
  return call[0] as UserMessage;
}

function createWakeHarness(
  options: {
    config?: ConfigType;
    dedupeLimit?: number;
    createMessage?: HarnessOptions['deps'] extends infer D
      ? D extends { createMessage?: infer F }
        ? F
        : never
      : never;
  } = {},
) {
  const config =
    options.config ??
    Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      notifyDebounceMs: 1_000,
      maxAutoWakesPerHour: 30,
    });
  const fakeStream = createFakeOpenStream();
  const clock = createFakeClock();
  const fetchRecorder = createRecordingFetch(() =>
    jsonResponse({
      data: [],
      next_after_sequence: 0,
      next_before_sequence: null,
      has_more: false,
    }),
  );
  let listenerId = 1;
  const listeners = new Map<number, (agentId: string) => void>();
  const listenerDisposers: Array<ReturnType<typeof vi.fn>> = [];
  const subscribeAgentDisposed = vi.fn((listener: (agentId: string) => void) => {
    const id = listenerId++;
    listeners.set(id, listener);
    const dispose = vi.fn(() => {
      listeners.delete(id);
      return true;
    });
    listenerDisposers.push(dispose);
    return dispose;
  });
  const deps: NonNullable<HarnessOptions['deps']> = {
    fetch: fetchRecorder.fetchImpl,
    openAgentEventStream: fakeStream.open as never,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    subscribeAgentDisposed,
    ...(options.dedupeLimit !== undefined ? { dedupeLimit: options.dedupeLimit } : {}),
    ...(options.createMessage !== undefined ? { createMessage: options.createMessage } : {}),
  };
  const harness = createHarness(registerEventTools as unknown as RegisterToolsFn, {
    config,
    stored: { value: PAT, source: 'file' },
    deps,
  });
  const emitDisposed = (agentId: string) => {
    for (const listener of [...listeners.values()]) listener(agentId);
  };
  return {
    harness,
    config,
    fakeStream,
    clock,
    fetchRecorder,
    subscribeAgentDisposed,
    listeners,
    listenerDisposers,
    emitDisposed,
  };
}

function watchTool(harness: ReturnType<typeof createWakeHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_watch_agent');
  if (!tool) throw new Error('missing omnara_watch_agent');
  return tool;
}

function waitTool(harness: ReturnType<typeof createWakeHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_wait_for_update');
  if (!tool) throw new Error('missing omnara_wait_for_update');
  return tool;
}

async function pushFrame(fakeStream: FakeStreamHandle, frame: unknown): Promise<void> {
  fakeStream.push(frame as never);
  await flush();
}

async function startWatch(
  harness: ReturnType<typeof createWakeHarness>['harness'],
  args: Record<string, unknown>,
  agent?: unknown,
): Promise<Record<string, unknown>> {
  return (await watchTool(harness).execute(args, execWithAgent(agent))) as Record<string, unknown>;
}

function directBridge(
  options: {
    debounceMs?: number;
    cap?: number;
    maxRenderTextChars?: number;
    dedupeLimit?: number;
    createMessage?: (input: { text: string; agentId: string; mode: string }) => UserMessage;
    subscribeAgentDisposed?: (listener: (disposedAgentId: string) => void) => () => void;
  } = {},
) {
  const clock = createFakeClock();
  const config = Config({
    notifyDebounceMs: options.debounceMs ?? 0,
    maxAutoWakesPerHour: options.cap ?? 30,
    maxRenderTextChars: options.maxRenderTextChars ?? 4_096,
  });
  const bridge = new WakeBridge(config, {
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    ...(options.dedupeLimit !== undefined ? { dedupeLimit: options.dedupeLimit } : {}),
    ...(options.createMessage !== undefined
      ? { createMessage: options.createMessage as never }
      : {}),
    ...(options.subscribeAgentDisposed !== undefined
      ? { subscribeAgentDisposed: options.subscribeAgentDisposed }
      : {}),
  });
  return { bridge, clock, config };
}

function signalOf(overrides: Partial<WakeSignal> = {}): WakeSignal {
  return {
    agentId: AGT_A,
    kind: 'model_output',
    sequence: 1,
    afterSequence: 0,
    summary: 'hello',
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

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
        maxRenderTextChars: 512,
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
    expect(text).toContain('[truncated]');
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

  it('uses an injected createMessage factory and defaults to createUserMessage', async () => {
    const fakeMessage = createUserMessage({
      content: [{ type: 'text', text: 'injected' }],
      source: { kind: 'user' },
    });
    const factory = vi.fn(
      (_input: { text: string; agentId: string; mode: string }) => fakeMessage,
    );
    const { bridge } = directBridge({ createMessage: factory });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf());
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls[0]?.[0]).toMatchObject({ agentId: AGT_A, mode: 'followup' });
    expect(String(factory.mock.calls[0]?.[0]?.text)).toMatch(/UNTRUSTED EXTERNAL DATA/i);
    expect(agent.followup).toHaveBeenCalledWith(fakeMessage);
    bridge.dispose();

    const real = directBridge();
    const realAgent = fakeAgent();
    real.bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent: realAgent });
    real.bridge.handleSignal(signalOf());
    const message = wakeMessage(realAgent.followup);
    expect(message.role).toBe('user');
    expect(typeof message.id).toBe('string');
    expect(message.content).toEqual([{ type: 'text', text: messageText(message) }]);
    expect(message.source).toEqual({ kind: 'omnara-wake', form: 'notice', summary: 'Omnara agent wake' });
    expect(messageText(message)).toMatch(/UNTRUSTED EXTERNAL DATA/i);
    real.bridge.dispose();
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

  it('allows the sliding window to slide so new wakes succeed after an hour without pausing', () => {
    const { bridge, clock } = directBridge({ cap: 2, debounceMs: 0 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf({ sequence: 1 }));
    clock.advance(1_000);
    bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agent.followup).toHaveBeenCalledTimes(2);
    clock.advance(3_600_001);
    bridge.handleSignal(signalOf({ sequence: 3 }));
    clock.advance(1);
    bridge.handleSignal(signalOf({ sequence: 4 }));
    expect(agent.followup).toHaveBeenCalledTimes(4);
    expect(bridge.status(AGT_A).paused).toBe(false);
    bridge.handleSignal(signalOf({ sequence: 5 }));
    expect(agent.followup).toHaveBeenCalledTimes(4);
    expect(bridge.status(AGT_A)).toMatchObject({ mode: 'followup', paused: true });
    bridge.dispose();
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

  it('bounds dedupe memory with FIFO eviction of the oldest key', () => {
    const { bridge } = directBridge({
      debounceMs: 0,
      cap: 100,
      dedupeLimit: 2,
      maxRenderTextChars: 4_096,
    });
    expect(WAKE_DEDUPE_LIMIT).toBe(512);
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf({ sequence: 1 }));
    bridge.handleSignal(signalOf({ sequence: 2 }));
    bridge.handleSignal(signalOf({ sequence: 3 }));
    bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agent.followup).toHaveBeenCalledTimes(3);
    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(agent.followup).toHaveBeenCalledTimes(4);
    bridge.dispose();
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
});

function createApplyWakeContext() {
  const tools = new Map<string, ToolDefinition>();
  const listeners = new Map<string, Array<{ listener: (...args: never[]) => unknown; dispose: ReturnType<typeof vi.fn> }>>();
  const on = vi.fn((event: string, listener: (...args: never[]) => unknown) => {
    const dispose = vi.fn(() => true);
    const entries = listeners.get(event) ?? [];
    entries.push({ listener, dispose });
    listeners.set(event, entries);
    return dispose;
  });
  const register = vi.fn((tool: ToolDefinition) => {
    tools.set(tool.name, tool);
    return vi.fn();
  });
  let cleanup: (() => unknown) | undefined;
  const effect = vi.fn((fn: () => (() => unknown) | void) => {
    const disposer = fn();
    cleanup = typeof disposer === 'function' ? disposer : undefined;
    return async () => {
      await cleanup?.();
    };
  });
  const provided = new Map<string, unknown>();
  const provide = vi.fn((name: string, value: unknown) => {
    provided.set(name, value);
    return vi.fn();
  });
  const credentials = {
    resolve: vi.fn(async () => ({ value: PAT, source: 'file' })),
    describe: vi.fn(async () => ({ configured: true, source: 'file', writable: true })),
    set: vi.fn(async () => {}),
    unset: vi.fn(async () => {}),
  };
  const ctx = { on, effect, provide, tools: { register }, credentials };
  return {
    ctx,
    tools,
    listeners,
    on,
    provided,
    cleanup: async () => {
      await cleanup?.();
    },
  };
}

describe('plugin-level agent/disposed adapter wired by apply()', () => {
  it('registers lazily only when an opted-in arm exists and disarms with zero pending timers on disposal', async () => {
    const fake = createApplyWakeContext();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    try {
      apply(
        fake.ctx as never,
        Config({
          defaultOrgId: ORG_A,
          defaultProjectId: PROJ_A,
          notifyDebounceMs: 60_000,
          maxAutoWakesPerHour: 5,
        }),
      );
      expect(fake.tools.size).toBe(19);
      expect(fake.listeners.get('tools/pre-execute')).toHaveLength(1);
      expect(fake.listeners.get('agent/disposed')).toBeUndefined();
      expect(fake.on.mock.calls.filter(([event]) => event === 'agent/disposed')).toHaveLength(0);

      const service = fake.provided.get('omnara') as {
        wakeBridge: WakeBridge;
        streamHub: unknown;
      };
      const activeStatus = {
        agentId: AGT_A,
        active: true,
        connectionState: 'connecting',
        lastSavedSequence: 0,
        bufferedEvents: 0,
        deltaPreviewCount: 0,
        needsAuthoritativeRefresh: false,
        pendingInteraction: false,
        activeStreams: 1,
        maxActiveStreams: 8,
        idleTtlMs: 900_000,
      };
      const inactiveStatus = {
        ...activeStatus,
        active: false,
        connectionState: 'not_started',
        activeStreams: 0,
      };
      let started = false;
      service.streamHub = {
        status: () => (started ? activeStatus : inactiveStatus),
        ensureCapacity: vi.fn(),
        startWatch: vi.fn(() => {
          started = true;
          return { alreadyActive: false, status: activeStatus };
        }),
        stopWatch: vi.fn(),
        dispose: vi.fn(),
      };
      const tool = fake.tools.get('omnara_watch_agent');
      if (tool === undefined) throw new Error('missing omnara_watch_agent');
      const agent = fakeAgent('dsh_agent_1');
      const startedResult = (await tool.execute(
        { action: 'start', agentId: AGT_A, notify: 'followup' },
        execWithAgent(agent),
      )) as Record<string, unknown>;
      expect(startedResult.wake).toMatchObject({
        mode: 'followup',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      const disposedEntries = fake.listeners.get('agent/disposed');
      expect(disposedEntries).toHaveLength(1);
      expect(fake.on.mock.calls.filter(([event]) => event === 'agent/disposed')).toHaveLength(1);

      service.wakeBridge.handleSignal({
        agentId: AGT_A,
        kind: 'model_output',
        sequence: 1,
        afterSequence: 0,
        summary: 'pending signal',
      });
      expect(service.wakeBridge.status(AGT_A)).toMatchObject({
        mode: 'followup',
        pending: true,
        wakesSent: 0,
      });

      disposedEntries![0]!.listener({ agent: { id: 'dsh_agent_1' } } as never);
      expect(service.wakeBridge.status(AGT_A)).toEqual({
        mode: 'off',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      expect(disposedEntries![0]!.dispose).toHaveBeenCalledTimes(1);
      expect(clearSpy).toHaveBeenCalled();
      expect(agent.followup).not.toHaveBeenCalled();
    } finally {
      clearSpy.mockRestore();
      await fake.cleanup();
    }
  });
});

describe('wake bridge direct API surface', () => {
  it('ignores signals when off or paused and validates malformed signals defensively', () => {
    const { bridge } = directBridge({ debounceMs: 0 });
    const agent = fakeAgent();
    expect(bridge.status(AGT_A)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    bridge.handleSignal(signalOf());
    expect(agent.followup).not.toHaveBeenCalled();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ['interaction'], agent });
    bridge.handleSignal(signalOf({ kind: 'model_output', sequence: 1 }));
    bridge.handleSignal(signalOf({ kind: 'bogus' as never, sequence: 2 }));
    bridge.handleSignal(signalOf({ agentId: '', kind: 'model_output', sequence: 3 }));
    bridge.handleSignal(signalOf({ kind: 'model_output', sequence: Number.NaN }));
    bridge.handleSignal(signalOf({ kind: 'model_output', sequence: undefined }));
    bridge.handleSignal(signalOf({ kind: 'interaction', interactionId: '', interactionState: 'open' }));
    bridge.handleSignal(signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'bogus' }));
    bridge.handleSignal(signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'open' }));
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(deliveredText(agent.followup)).toContain(INT_A);
    expect(bridge.status(AGT_A)).toMatchObject({
      mode: 'followup',
      paused: false,
      events: ['interaction'],
      wakesSent: 1,
    });
    bridge.dispose();
  });

  it('redacts secrets and bounds signals delivered directly to the bridge', () => {
    const { bridge } = directBridge({ debounceMs: 0, maxRenderTextChars: 500 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(
      signalOf({ sequence: 9, afterSequence: 8, summary: `Bearer ${PAT} ${PAT} ${'q'.repeat(600)}` }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).toContain('[truncated]');
    expect(text).toContain('afterSequence 8');
    bridge.dispose();
  });

  it('dispose clears all arms, pending timers, and agent-disposal listeners', () => {
    const listeners = new Set<(id: string) => void>();
    const disposeSub = vi.fn(() => {
      listeners.clear();
      return true;
    });
    const subscribeAgentDisposed = vi.fn((listener: (id: string) => void) => {
      listeners.add(listener);
      return disposeSub;
    });
    const { bridge, clock } = directBridge({
      debounceMs: 500,
      subscribeAgentDisposed,
    });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    expect(subscribeAgentDisposed).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(1);
    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(clock.pending()).toBe(1);
    bridge.dispose();
    expect(clock.pending()).toBe(0);
    expect(disposeSub).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    expect(bridge.status(AGT_A)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    bridge.handleSignal(signalOf({ sequence: 2 }));
    clock.advance(1_000);
    expect(agent.followup).not.toHaveBeenCalled();
  });

  it('disarm clears pending signals and target references, and re-arm starts fresh', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(bridge.status(AGT_A).pending).toBe(true);
    expect(clock.pending()).toBe(1);
    bridge.disarm(AGT_A);
    expect(clock.pending()).toBe(0);
    expect(bridge.status(AGT_A)).toEqual({
      mode: 'off',
      paused: false,
      pending: false,
      wakesSent: 0,
    });
    clock.advance(5_000);
    expect(agent.followup).not.toHaveBeenCalled();
    bridge.arm({ agentId: AGT_A, mode: 'steer', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf({ sequence: 1 }));
    clock.advance(500);
    expect(agent.steer).toHaveBeenCalledTimes(1);
    bridge.dispose();
  });
});
