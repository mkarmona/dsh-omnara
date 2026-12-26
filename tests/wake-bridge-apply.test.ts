import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { apply } from '../src/index.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { WakeBridge } from '../src/wake-bridge.js';
import { AGT_A, ORG_A, PAT, PROJ_A } from './helpers/omnara-tools.js';
import { execWithAgent, fakeAgent } from './helpers/wake.js';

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
      expect(fake.tools.size).toBe(21);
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
        { action: 'start', agentId: AGT_A, notify: 'followup', afterSequence: 0 },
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
        stopReason: 'end_turn',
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


afterEach(() => {
  clearEphemeralSecrets();
});
