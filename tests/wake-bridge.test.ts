import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { clearEphemeralSecrets } from '../src/redact.js';
import {
  MAX_WAKE_SNIPPET_CHARS,
  WAKE_DEDUPE_LIMIT,
  WAKE_RATE_WINDOW_MS,
  WakeBridge,
} from '../src/wake-bridge.js';
import { AGT_A, AGT_B, PAT } from './helpers/omnara-tools.js';
import { INT_A } from './helpers/stream.js';
import {
  ALL_EVENTS,
  deliveredText,
  directBridge,
  fakeAgent,
  messageText,
  signalOf,
  wakeMessage,
} from './helpers/wake.js';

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
    const { bridge } = directBridge({ debounceMs: 0, maxRenderTextChars: 700 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(
      signalOf({ sequence: 9, afterSequence: 8, summary: `Bearer ${PAT} ${PAT} ${'q'.repeat(600)}` }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text.length).toBeLessThanOrEqual(700);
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
  it('clamps a long coalesced summary snippet to MAX_WAKE_SNIPPET_CHARS while keeping all four event lines', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500, maxRenderTextChars: 4_096 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    const long = 'q'.repeat(10_000);
    bridge.handleSignal(signalOf({ sequence: 1, afterSequence: 0, summary: 'short one' }));
    bridge.handleSignal(signalOf({ sequence: 2, afterSequence: 1, summary: long }));
    bridge.handleSignal(signalOf({ sequence: 3, afterSequence: 2, summary: 'short three' }));
    bridge.handleSignal(signalOf({ sequence: 4, afterSequence: 3, summary: 'short four' }));
    clock.advance(500);
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.length).toBeLessThanOrEqual(4_096);
    expect(MAX_WAKE_SNIPPET_CHARS).toBe(200);
    for (const sequence of [1, 2, 3, 4]) {
      expect(text).toContain(`sequence ${sequence}`);
    }
    const longLine = text.split('\n').find((line) => line.includes('sequence 2'));
    expect(longLine).toBeDefined();
    const snippet = longLine?.split('Summary: ')[1] ?? '';
    expect(snippet.length).toBeLessThanOrEqual(MAX_WAKE_SNIPPET_CHARS);
    expect(snippet.endsWith('…')).toBe(true);
    expect(text).not.toContain(long);
    bridge.dispose();
  });

  it('expires rate-window timestamps only when strictly older than WAKE_RATE_WINDOW_MS', () => {
    expect(WAKE_RATE_WINDOW_MS).toBe(3_600_000);
    const atBoundary = directBridge({ cap: 1, debounceMs: 0 });
    const agentA = fakeAgent();
    atBoundary.bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent: agentA });
    atBoundary.bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(agentA.followup).toHaveBeenCalledTimes(1);
    atBoundary.clock.advance(WAKE_RATE_WINDOW_MS);
    atBoundary.bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agentA.followup).toHaveBeenCalledTimes(2);
    expect(atBoundary.bridge.status(AGT_A).paused).toBe(false);
    atBoundary.bridge.dispose();

    const beforeBoundary = directBridge({ cap: 1, debounceMs: 0 });
    const agentB = fakeAgent();
    beforeBoundary.bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent: agentB });
    beforeBoundary.bridge.handleSignal(signalOf({ sequence: 1 }));
    beforeBoundary.clock.advance(WAKE_RATE_WINDOW_MS - 1);
    beforeBoundary.bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agentB.followup).toHaveBeenCalledTimes(1);
    expect(beforeBoundary.bridge.status(AGT_A).paused).toBe(true);
    beforeBoundary.bridge.dispose();
  });

  it('does not schedule timers or deliver when paused after a delivery failure', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500 });
    const agent = fakeAgent();
    agent.followup.mockImplementation(() => {
      throw new Error('delivery boom');
    });
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(signalOf({ sequence: 1 }));
    clock.advance(500);
    expect(bridge.status(AGT_A)).toMatchObject({ paused: true, pending: false, wakesSent: 0 });
    expect(clock.pending()).toBe(0);
    bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(bridge.status(AGT_A)).toMatchObject({ paused: true, pending: false, wakesSent: 0 });
    expect(clock.pending()).toBe(0);
    clock.advance(5_000);
    expect(agent.followup).toHaveBeenCalledTimes(1);
    bridge.dispose();
  });

  it('ignores handleSignal and arm after dispose without timers or listeners', () => {
    const subscribeAgentDisposed = vi.fn((_listener: (id: string) => void) => vi.fn(() => true));
    const { bridge, clock } = directBridge({ debounceMs: 500, subscribeAgentDisposed });
    const agent = fakeAgent();
    bridge.dispose();
    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(clock.pending()).toBe(0);
    expect(agent.followup).not.toHaveBeenCalled();
    const status = bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    expect(status).toEqual({ mode: 'off', paused: false, pending: false, wakesSent: 0 });
    expect(subscribeAgentDisposed).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    bridge.handleSignal(signalOf({ sequence: 2 }));
    clock.advance(1_000);
    expect(agent.followup).not.toHaveBeenCalled();
  });

  it('falls back to max(0, sequence - 1) when a saved signal omits afterSequence', () => {
    const { bridge } = directBridge({ debounceMs: 0 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal({ ...signalOf({ sequence: 9 }), afterSequence: undefined as never });
    bridge.handleSignal({ ...signalOf({ sequence: 0 }), afterSequence: undefined as never });
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(deliveredText(agent.followup, 0)).toContain('afterSequence 8');
    expect(deliveredText(agent.followup, 1)).toContain('afterSequence 0');
    bridge.dispose();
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

  it('reports hidden ephemeral signals as not in the timeline when the line budget hides them', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500, maxRenderTextChars: 520 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(
      signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'open', afterSequence: 3 }),
    );
    bridge.handleSignal(signalOf({ kind: 'stream_error', afterSequence: 3, summary: 'stream failed' }));
    clock.advance(500);
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.length).toBeLessThanOrEqual(520);
    const overflow = text.split('\n').find((line) => line.includes('hidden events not shown'));
    expect(overflow).toBeDefined();
    expect(overflow).toContain('- 2 hidden events not shown;');
    expect(overflow).toContain(
      '2 hidden interaction/stream_error events are not in the timeline (use omnara_interactions or omnara_watch_agent status)',
    );
    expect(overflow).not.toMatch(/read omnara_read_timeline afterSequence/);
    expect(text).toMatch(/Events: 2 \(0 shown\)/);
    bridge.dispose();
  });

  it('reports ephemeral signals dropped by the pending cap as not in the timeline while keeping durable newest', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500, maxRenderTextChars: 100_000 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(
      signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'open', afterSequence: 0 }),
    );
    bridge.handleSignal(
      signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'resolved', afterSequence: 0 }),
    );
    for (let sequence = 1; sequence <= 64; sequence += 1) {
      bridge.handleSignal(
        signalOf({ kind: 'model_output', sequence, afterSequence: sequence - 1, summary: `m${sequence}` }),
      );
    }
    clock.advance(500);
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text).toContain('Events: 66 (64 shown)');
    const overflow = text.split('\n').find((line) => line.includes('hidden events not shown'));
    expect(overflow).toBeDefined();
    expect(overflow).toContain('- 2 hidden events not shown;');
    expect(overflow).toContain(
      '2 hidden interaction/stream_error events are not in the timeline (use omnara_interactions or omnara_watch_agent status)',
    );
    expect(overflow).not.toMatch(/read omnara_read_timeline afterSequence/);
    expect(text).toContain('sequence 1');
    expect(text).toContain('sequence 64');
    bridge.dispose();
  });

  it('keeps the durable timeline cursor alongside the ephemeral-hidden notice for mixed hidden batches', () => {
    const { bridge, clock } = directBridge({ debounceMs: 500, maxRenderTextChars: 800 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    for (let sequence = 1; sequence <= 10; sequence += 1) {
      bridge.handleSignal(
        signalOf({ kind: 'model_output', sequence, afterSequence: sequence - 1, summary: `m${sequence}` }),
      );
    }
    bridge.handleSignal(
      signalOf({ kind: 'interaction', interactionId: INT_A, interactionState: 'open', afterSequence: 10 }),
    );
    bridge.handleSignal(signalOf({ kind: 'stream_error', afterSequence: 10, summary: 'stream failed' }));
    clock.advance(500);
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(text.length).toBeLessThanOrEqual(800);
    const overflow = text.split('\n').find((line) => line.includes('hidden events not shown'));
    expect(overflow).toBeDefined();
    expect(overflow).toMatch(/durable saved events/);
    expect(overflow).toMatch(/ephemeral/);
    expect(overflow).toMatch(/read omnara_read_timeline afterSequence \d+ for the durable ones/);
    expect(overflow).toContain(
      '2 hidden interaction/stream_error events are not in the timeline (use omnara_interactions or omnara_watch_agent status)',
    );
    bridge.dispose();
  });
});

afterEach(() => {
  clearEphemeralSecrets();
});


describe('v0.5.0 review round 1 boundary safety', () => {
  it('bounds direct emoji summaries on code-point boundaries without lone surrogates', () => {
    const { bridge } = directBridge({ debounceMs: 0, maxRenderTextChars: 4_096 });
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });
    bridge.handleSignal(
      signalOf({ sequence: 5, afterSequence: 4, summary: `a${'😀'.repeat(300)}` }),
    );
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const text = deliveredText(agent.followup);
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text),
    ).toBe(false);
    expect(text).toContain('Summary: a😀');
    bridge.dispose();
  });
});
