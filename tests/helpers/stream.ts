import { vi } from 'vitest';
import type { AgentEventStreamConnectionState, AgentEventStreamFrame } from '@omnara/sdk';
import type { OpenEventStreamOptions, StreamHubTimers } from '../../src/stream-hub.js';
import { AGT_A, AIN_A, CREATED, ORG_A, PROJ_A } from './omnara-tools.js';

export const TRN_A = 'trn_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TCL_A = 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const INT_A = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ART_A = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MCC_A = 'mcc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const CCP_A = 'ccp_aaaaaaaaaaaaaaaaaaaaaaaaaa';

export type FrameItem =
  | { kind: 'frame'; frame: AgentEventStreamFrame }
  | { kind: 'error'; error: unknown }
  | { kind: 'end' };

export interface FakeStreamHandle {
  options: OpenEventStreamOptions;
  push(frame: AgentEventStreamFrame): void;
  emitConnection(state: AgentEventStreamConnectionState): void;
  fail(error: unknown): void;
  end(): void;
  aborted: boolean;
}

export function createFakeOpenStream() {
  const streams: FakeStreamHandle[] = [];
  const open = vi.fn((options: OpenEventStreamOptions): AsyncGenerator<AgentEventStreamFrame> => {
    const queue: FrameItem[] = [];
    let wake: (() => void) | undefined;
    let done = false;
    const notify = () => {
      const current = wake;
      wake = undefined;
      current?.();
    };
    const handle: FakeStreamHandle = {
      options,
      aborted: false,
      push(frame) {
        if (done) return;
        queue.push({ kind: 'frame', frame });
        notify();
      },
      emitConnection(state) {
        options.onConnectionStateChange?.(state);
      },
      fail(error) {
        if (done) return;
        queue.push({ kind: 'error', error });
        notify();
      },
      end() {
        done = true;
        queue.push({ kind: 'end' });
        notify();
      },
    };
    const onAbort = () => {
      handle.aborted = true;
      done = true;
      queue.push({ kind: 'end' });
      notify();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const generator = (async function* () {
      try {
        while (true) {
          if (options.signal?.aborted) return;
          const item = queue.shift();
          if (item === undefined) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            continue;
          }
          if (item.kind === 'end') return;
          if (item.kind === 'error') throw item.error;
          yield item.frame;
        }
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
      }
    })();
    streams.push(handle);
    return generator;
  });
  return {
    open,
    streams,
    stream: (index = 0): FakeStreamHandle => {
      const stream = streams[index];
      if (stream === undefined) throw new Error(`missing fake stream ${index}`);
      return stream;
    },
  };
}

export interface FakeClock extends StreamHubTimers {
  now: () => number;
  advance(ms: number): void;
  pending(): number;
}

export function createFakeClock(start = 1_000_000): FakeClock {
  let current = start;
  let nextId = 1;
  const tasks = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => current,
    setTimeout: (callback: () => void, ms: number) => {
      const id = nextId++;
      tasks.set(id, { at: current + Math.max(0, ms), callback });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => {
      tasks.delete(handle as unknown as number);
    },
    advance(ms: number) {
      current += ms;
      for (let guard = 0; guard < 10_000; guard += 1) {
        let nextIdFound: number | undefined;
        let nextTask: { at: number; callback: () => void } | undefined;
        for (const [id, task] of tasks) {
          if (task.at > current) continue;
          if (
            nextTask === undefined ||
            task.at < nextTask.at ||
            (task.at === nextTask.at && id < (nextIdFound ?? id))
          ) {
            nextIdFound = id;
            nextTask = task;
          }
        }
        if (nextIdFound === undefined || nextTask === undefined) return;
        tasks.delete(nextIdFound);
        nextTask.callback();
      }
    },
    pending: () => tasks.size,
  };
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

const DIGIT_LETTERS = 'abcdefghij';

function validSuffix(sequence: number): string {
  const mapped = String(sequence).replace(/[0-9]/g, (digit) => DIGIT_LETTERS[Number(digit)] ?? 'a');
  return mapped.padEnd(26, 'a').slice(0, 26);
}

export function inputEvent(sequence: number, text = `message ${sequence}`, blocks?: unknown[]) {
  return {
    id: `evt_${validSuffix(sequence)}`,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    is_opening_event: true,
    sequence,
    event_kind: 'agent_input',
    agent_input_id: AIN_A,
    input_kind: 'content',
    content_blocks: blocks ?? [{ type: 'text', text }],
    created_at: CREATED,
  } as unknown as AgentEventStreamFrame;
}

export function modelOutputEvent(sequence: number, blocks: unknown[]) {
  return {
    id: `evt_${validSuffix(100 + sequence)}`,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    turn_id: TRN_A,
    turn_sequence: 1,
    is_opening_event: false,
    sequence,
    event_kind: 'model_output',
    model_call_context_id: MCC_A,
    stop_reason: 'end_turn',
    content_blocks: blocks,
    created_at: CREATED,
  } as unknown as AgentEventStreamFrame;
}

export function deltaFrame(
  seq: number,
  delta: string,
  options: { turnId?: string; modelCallContextId?: string } = {},
) {
  return {
    turn_id: options.turnId ?? TRN_A,
    model_call_context_id: options.modelCallContextId ?? MCC_A,
    seq,
    source_seq_start: seq,
    source_seq_end: seq,
    coalesced_count: 1,
    event: { kind: 'text_delta', block_index: 0, delta },
  } as unknown as AgentEventStreamFrame;
}

export function toolCallUpdate(
  state: string,
  interaction?: { id: string; interaction_kind: 'permission' | 'question'; state: string },
) {
  return {
    org_id: ORG_A,
    project_id: PROJ_A,
    tool_call_id: TCL_A,
    agent_id: AGT_A,
    agent_profile_id: null,
    parent_agent_id: null,
    root_agent_id: AGT_A,
    state,
    ...(interaction !== undefined ? { interaction_update: interaction } : {}),
  } as unknown as AgentEventStreamFrame;
}
