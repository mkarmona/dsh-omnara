import { vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { Config } from '../../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../../src/config.js';
import { plainUrlConfig, testConfig } from './config.js';
import { registerEventTools } from '../../src/tools/events.js';
import { DEFAULT_NOTIFY_EVENTS, NOTIFY_EVENTS, WakeBridge } from '../../src/wake-bridge.js';
import type { NotifyEventKind, WakeSignal } from '../../src/wake-bridge.js';
import {
  AGT_A,
  CREATED,
  ORG_A,
  PAT,
  PROJ_A,
  createHarness,
  createRecordingFetch,
  jsonResponse,
} from './omnara-tools.js';
import type { HarnessOptions, RegisterToolsFn } from './omnara-tools.js';
import {
  MCC_A,
  TCL_A,
  TRN_A,
  createFakeClock,
  createFakeOpenStream,
  flush,
  toolCallUpdate,
} from './stream.js';
import type { FakeStreamHandle } from './stream.js';

export const INT_B = 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const EVT_CCP = 'ccp_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ALL_EVENTS: NotifyEventKind[] = [...NOTIFY_EVENTS];
export const DEFAULT_EVENTS: NotifyEventKind[] = [...DEFAULT_NOTIFY_EVENTS];

export function baseEvent(sequence: number) {
  const suffixChar = 'abcdefghij'[sequence % 10] ?? 'a';
  return {
    id: `evt_${'a'.repeat(25)}${suffixChar}`,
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

export function modelOutputRaw(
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

export function toolResultRaw(sequence: number, outcome: string, text = 'tool payload body') {
  return {
    ...baseEvent(sequence),
    is_opening_event: false,
    event_kind: 'tool_result',
    tool_call_id: TCL_A,
    outcome,
    content_blocks: [{ type: 'text', text }],
  };
}

export function contextCheckpointRaw(sequence: number) {
  return {
    ...baseEvent(sequence),
    is_opening_event: false,
    event_kind: 'context_checkpoint',
    context_checkpoint_id: EVT_CCP,
    summarized_through_event_sequence: sequence - 1,
    summary: 'checkpoint summary',
  };
}

export function fakeAgent(id = 'dsh_agent_1') {
  const receivers: unknown[] = [];
  const inject = vi.fn(function (this: unknown, _message: UserMessage) {
    receivers.push(this);
  });
  const followup = vi.fn(function (this: unknown, _message: UserMessage) {
    receivers.push(this);
  });
  const steer = vi.fn(function (this: unknown, _message: UserMessage) {
    receivers.push(this);
  });
  return { id, inject, followup, steer, receivers };
}

export function execWithAgent(agent?: unknown, signal = new AbortController().signal): never {
  return {
    signal,
    ...(agent !== undefined ? { agent } : {}),
  } as never;
}

export function messageText(message: UserMessage): string {
  return message.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

export function deliveredText(spy: ReturnType<typeof vi.fn>, index = 0): string {
  const call = spy.mock.calls[index];
  if (call === undefined) throw new Error(`expected wake call ${index}`);
  return messageText(call[0] as UserMessage);
}

export function wakeMessage(spy: ReturnType<typeof vi.fn>, index = 0): UserMessage {
  const call = spy.mock.calls[index];
  if (call === undefined) throw new Error(`expected wake call ${index}`);
  return call[0] as UserMessage;
}

export function createWakeHarness(
  options: {
    config?: LiveConfig;
    dedupeLimit?: number;
    createMessage?: HarnessOptions['deps'] extends infer D
      ? D extends { createMessage?: infer F }
        ? F
        : never
      : never;
    fetchHandler?: (request: Request) => Response | Promise<Response>;
  } = {},
) {
  const config = options.config
    ? plainUrlConfig(options.config)
    : testConfig({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        notifyDebounceMs: 1_000,
        maxAutoWakesPerHour: 30,
      });
  const fakeStream = createFakeOpenStream();
  const clock = createFakeClock();
  const fetchRecorder = createRecordingFetch(
    options.fetchHandler ??
      (() =>
        jsonResponse({
          data: [],
          next_after_sequence: 0,
          next_before_sequence: null,
          has_more: false,
        })),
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

export function watchTool(harness: ReturnType<typeof createWakeHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_watch_agent');
  if (!tool) throw new Error('missing omnara_watch_agent');
  return tool;
}

export function waitTool(harness: ReturnType<typeof createWakeHarness>['harness']): ToolDefinition {
  const tool = harness.byName.get('omnara_wait_for_update');
  if (!tool) throw new Error('missing omnara_wait_for_update');
  return tool;
}

export async function pushFrame(fakeStream: FakeStreamHandle, frame: unknown): Promise<void> {
  fakeStream.push(frame as never);
  await flush();
}

export async function startWatch(
  harness: ReturnType<typeof createWakeHarness>['harness'],
  args: Record<string, unknown>,
  agent?: unknown,
): Promise<Record<string, unknown>> {
  return (await watchTool(harness).execute(args, execWithAgent(agent))) as Record<string, unknown>;
}

export function directBridge(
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
  const config = plainUrlConfig(
    Config({
      notifyDebounceMs: options.debounceMs ?? 0,
      maxAutoWakesPerHour: options.cap ?? 30,
      maxRenderTextChars: options.maxRenderTextChars ?? 4_096,
    }) as unknown as LiveConfig,
  );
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

export function signalOf(overrides: Partial<WakeSignal> = {}): WakeSignal {
  return {
    agentId: AGT_A,
    kind: 'model_output',
    sequence: 1,
    afterSequence: 0,
    summary: 'hello',
    stopReason: 'end_turn',
    ...overrides,
  };
}
