import { getEventListeners } from 'node:events';
import { describe, expect, it } from 'vitest';
import { AgentEventStreamError } from '@omnara/sdk';
import { MAX_ERROR_TEXT_CHARS } from '../src/client.js';
import { Config } from '../src/config.js';
import { registerEphemeralSecret } from '../src/redact.js';
import { jsonByteLength } from '../src/event-projection.js';
import { StreamHub } from '../src/stream-hub.js';
import type { WaitResult } from '../src/stream-hub.js';
import type { WakeSignal } from '../src/wake-bridge.js';
import {
  AGT_A,
  AGT_B,
  AGT_X,
  ORG_A,
  PAT,
  PROJ_A,
} from './helpers/omnara-tools.js';
import {
  ART_A,
  INT_A,
  TCL_A,
  createFakeClock,
  createFakeOpenStream,
  deltaFrame,
  flush,
  inputEvent,
  modelOutputEvent,
  toolCallUpdate,
} from './helpers/stream.js';

function hubConfig(overrides: Record<string, unknown> = {}) {
  return Config({
    defaultOrgId: ORG_A,
    defaultProjectId: PROJ_A,
    streamDeltas: true,
    ...overrides,
  });
}

function createHub(overrides: Record<string, unknown> = {}) {
  const config = hubConfig({ streamDeltas: true, ...overrides });
  const fake = createFakeOpenStream();
  const clock = createFakeClock();
  const hub = new StreamHub(config, {
    openAgentEventStream: fake.open,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  return { config, fake, clock, hub };
}

function startAgent(hub: StreamHub, agentId = AGT_A, afterSequence?: number) {
  return hub.startWatch({
    client: {} as never,
    orgId: ORG_A,
    projectId: PROJ_A,
    agentId,
    ...(afterSequence !== undefined
      ? { afterSequence, explicitAfterSequence: true }
      : {}),
  });
}

describe('StreamHub lifecycle', () => {
  it('creates zero streams and timers until an explicit startWatch', () => {
    const { hub, fake, clock } = createHub();
    expect(fake.open).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    expect(hub.activeCount()).toBe(0);
    expect(hub.status(AGT_A)).toMatchObject({
      agentId: AGT_A,
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
      deltaPreviewCount: 0,
      needsAuthoritativeRefresh: false,
      pendingInteraction: false,
    });
  });

  it('opens one stream with path, delta opt-in, signal, and connection callback', () => {
    const { hub, fake, clock } = createHub();
    const started = startAgent(hub);
    expect(fake.open).toHaveBeenCalledTimes(1);
    const options = fake.stream().options;
    expect(options.path).toEqual({ orgID: ORG_A, projectID: PROJ_A, agentID: AGT_A });
    expect(options.query).toEqual({ stream_deltas: true });
    expect(options.headers).toBeUndefined();
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(typeof options.onConnectionStateChange).toBe('function');
    expect(started.alreadyActive).toBe(false);
    expect(started.status).toMatchObject({
      agentId: AGT_A,
      active: true,
      connectionState: 'connecting',
      lastSavedSequence: 0,
      bufferedEvents: 0,
    });
    expect(clock.pending()).toBe(1);
    hub.dispose();
  });

  it('resumes with afterSequence and Last-Event-ID when requested', () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A, 7);
    const options = fake.stream().options;
    expect(options.query).toEqual({ stream_deltas: true, after_sequence: 7 });
    expect(options.headers).toEqual({ 'Last-Event-ID': 7 });
    expect(hub.status(AGT_A).lastSavedSequence).toBe(7);
    hub.dispose();
  });

  it('treats a duplicate start for the same agent as already active without opening another stream', () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const again = startAgent(hub);
    expect(again.alreadyActive).toBe(true);
    expect(again.status.active).toBe(true);
    expect(fake.open).toHaveBeenCalledTimes(1);
    expect(hub.activeCount()).toBe(1);
    hub.dispose();
  });

  it('enforces maxActiveStreams with an actionable stop hint and no extra stream', () => {
    const { hub, fake } = createHub({ maxActiveStreams: 1 });
    startAgent(hub);
    let error: unknown;
    try {
      startAgent(hub, AGT_B);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toMatch(/maximum of 1 active streams/i);
    expect(message).toContain('omnara_watch_agent');
    expect(message).toContain('stop');
    expect(message).toContain(AGT_A);
    expect((error as Error & { code?: string }).code).toBe('omnara_stream_limit');
    expect(fake.open).toHaveBeenCalledTimes(1);
    expect(hub.status(AGT_B).active).toBe(false);

    hub.stopWatch(AGT_A);
    const started = startAgent(hub, AGT_B);
    expect(started.status.active).toBe(true);
    expect(fake.open).toHaveBeenCalledTimes(2);
    hub.dispose();
  });

  it('aborts only the stopped stream and clears its timer', () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    expect(clock.pending()).toBe(2);
    const stopped = hub.stopWatch(AGT_A);
    expect(stopped.stopped).toBe(true);
    expect(stopped.status).toMatchObject({
      agentId: AGT_A,
      active: false,
      connectionState: 'stopped',
    });
    expect(fake.stream(0).aborted).toBe(true);
    expect(fake.stream(1).aborted).toBe(false);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'stopped' });
    expect(hub.status(AGT_B).active).toBe(true);
    expect(clock.pending()).toBe(1);
    expect(hub.stopWatch(AGT_X).stopped).toBe(false);
    hub.dispose();
  });
});

describe('StreamHub frames and reconnect discipline', () => {
  it('buffers durable saved events with sequence ordering and ignores duplicates', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(inputEvent(1));
    fake.stream().push(inputEvent(2));
    fake.stream().push(inputEvent(2));
    fake.stream().push(inputEvent(1));
    await flush();
    const status = hub.status(AGT_A);
    expect(status.lastSavedSequence).toBe(2);
    expect(status.bufferedEvents).toBe(2);
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result.status).toBe('update');
    expect(result.reason).toBe('saved_event');
    expect(result.events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(result.events[0]?.text).toContain('message 1');
    expect(result.nextSequence).toBe(2);
    expect(result.truncated).toBe(false);
    hub.dispose();
  });

  it('bounds the ring buffer by maxEventsPerRead and flags a cursor gap', async () => {
    const { hub, fake } = createHub({ maxEventsPerRead: 2 });
    startAgent(hub);
    for (const sequence of [1, 2, 3]) fake.stream().push(inputEvent(sequence));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 2 });
    const all = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(all.events.map((event) => event.sequence)).toEqual([2, 3]);
    expect(all.truncated).toBe(true);
    expect(all.nextSequence).toBe(3);
    hub.dispose();
  });

  it('clears ephemeral delta previews and sets needsAuthoritativeRefresh on reconnected', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(deltaFrame(1, 'partial '));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(1);
    expect(hub.status(AGT_A).lastSavedSequence).toBe(0);

    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: 'disconnected' }),
    });
    fake.stream().emitConnection({ state: 'connected', reconnected: true });
    const result = await waitPromise;
    expect(result.status).toBe('update');
    expect(result.reason).toBe('reconnected');
    expect(result.needsAuthoritativeRefresh).toBe(true);
    expect(result.events).toEqual([]);
    const status = hub.status(AGT_A);
    expect(status.connectionState).toBe('connected');
    expect(status.deltaPreviewCount).toBe(0);
    expect(status.needsAuthoritativeRefresh).toBe(true);
    hub.dispose();
  });

  it('does not wake waiters or advance the durable cursor for delta previews', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 500 });
    await flush();
    fake.stream().push(deltaFrame(1, 'only a preview'));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(1);
    expect(hub.status(AGT_A).lastSavedSequence).toBe(0);
    clock.advance(500);
    const result = await waitPromise;
    expect(result).toMatchObject({ status: 'timeout', reason: 'timeout', events: [] });
    hub.dispose();
  });

  it('marks tool_call_update authoritative and wakes waiters without advancing the cursor', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(toolCallUpdate('running'));
    await flush();
    const result = await waitPromise;
    expect(result).toMatchObject({
      status: 'update',
      reason: 'tool_call_update',
      events: [],
      nextSequence: 0,
      lastSavedSequence: 0,
      needsAuthoritativeRefresh: true,
      pendingInteraction: false,
    });
    expect(hub.status(AGT_A).needsAuthoritativeRefresh).toBe(true);
    hub.dispose();
  });

  it('tracks interaction_update frames as pendingInteraction and wakes on open/resolve', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const opened = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const openResult = await opened;
    expect(openResult).toMatchObject({
      status: 'update',
      reason: 'interaction_update',
      pendingInteraction: true,
      needsAuthoritativeRefresh: true,
    });

    const resolved = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(
      toolCallUpdate('running', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'resolved',
      }),
    );
    await flush();
    const resolvedResult = await resolved;
    expect(resolvedResult).toMatchObject({
      status: 'update',
      reason: 'interaction_update',
      pendingInteraction: false,
    });
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('marks the stream errored with redacted error text and wakes waiters on terminal failure', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake
      .stream()
      .fail(
        new AgentEventStreamError({
          kind: 'api',
          message: `stream failed with Bearer ${PAT}`,
          code: 'internal_error',
        }),
      );
    const result = await waitPromise;
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'stream_error',
      watchActive: false,
      connectionState: 'error',
      needsAuthoritativeRefresh: true,
    });
    const status = hub.status(AGT_A);
    expect(status).toMatchObject({ active: false, connectionState: 'error' });
    expect(status.lastError).toContain('[REDACTED]');
    expect(status.lastError).not.toContain(PAT);
    expect(clock.pending()).toBe(0);
    hub.dispose();
  });

  it('evicts idle streams after streamIdleTtlMs and refreshes the timer on activity', async () => {
    const { hub, fake, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub);
    expect(clock.pending()).toBe(1);
    clock.advance(600);
    fake.stream().push(inputEvent(1));
    await flush();
    clock.advance(600);
    expect(hub.status(AGT_A).active).toBe(true);
    expect(fake.stream().aborted).toBe(false);
    clock.advance(400);
    expect(fake.stream().aborted).toBe(true);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'stopped' });
    expect(clock.pending()).toBe(0);
    hub.dispose();
  });

  it('wakes pending waiters when an idle stream is evicted', async () => {
    const { hub, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    clock.advance(1_000);
    const result = await waitPromise;
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'watch_stopped',
      watchActive: false,
      events: [],
    });
    expect(clock.pending()).toBe(0);
  });

  it('disposes all streams, timers, waiters, and controllers cleanly', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    const waits = [
      hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 }),
      hub.waitForUpdate({ agentId: AGT_B, afterSequence: 0, timeoutMs: 5_000 }),
    ];
    await flush();
    expect(clock.pending()).toBe(4);
    hub.dispose();
    expect(fake.stream(0).aborted).toBe(true);
    expect(fake.stream(1).aborted).toBe(true);
    expect(clock.pending()).toBe(0);
    expect(hub.activeCount()).toBe(0);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
    const results = await Promise.all(waits);
    for (const result of results) {
      expect(result).toMatchObject({ status: 'timeout', reason: 'watch_stopped', watchActive: false });
    }
    await flush();
    expect(fake.stream(0).options.signal?.aborted).toBe(true);
    hub.dispose();
  });
});

describe('StreamHub wait semantics', () => {
  it('wakes immediately when a saved event later than the cursor arrives', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 2, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(inputEvent(2));
    await flush();
    let settled = false;
    void waitPromise.then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    fake.stream().push(inputEvent(3));
    const result = await waitPromise;
    expect(result.status).toBe('update');
    expect(result.reason).toBe('saved_event');
    expect(result.events.map((event) => event.sequence)).toEqual([3]);
    expect(result.nextSequence).toBe(3);
    hub.dispose();
  });

  it('returns immediately for already buffered events and honors afterSequence filtering', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    for (const sequence of [1, 2, 3]) fake.stream().push(inputEvent(sequence));
    await flush();
    const filtered = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 2, timeoutMs: 1_000 });
    expect(filtered.events.map((event) => event.sequence)).toEqual([3]);
    expect(filtered.nextSequence).toBe(3);
    expect(filtered.waitedMs).toBe(0);
    hub.dispose();
  });

  it('settles on timeout with the cursor unchanged and keeps the watch alive', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub);
    const waitPromise = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 4, timeoutMs: 750 });
    await flush();
    let settled = false;
    void waitPromise.then(() => {
      settled = true;
    });
    clock.advance(749);
    await flush();
    expect(settled).toBe(false);
    clock.advance(1);
    const result: WaitResult = await waitPromise;
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'timeout',
      events: [],
      nextSequence: 4,
      lastSavedSequence: 0,
      watchActive: true,
      connectionState: 'connecting',
    });
    expect(result.waitedMs).toBe(750);
    expect(hub.status(AGT_A).active).toBe(true);
    expect(fake.stream().aborted).toBe(false);
    hub.dispose();
  });

  it('returns promptly as not_watching when no watch exists', async () => {
    const { hub, clock } = createHub();
    const result = await hub.waitForUpdate({ agentId: AGT_X, afterSequence: 1, timeoutMs: 5_000 });
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      events: [],
      nextSequence: 1,
      watchActive: false,
      connectionState: 'not_started',
    });
    expect(result.waitedMs).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('honors caller aborts promptly without aborting the shared watch or leaking timers', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub);
    const controller = new AbortController();
    const waitPromise = hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 5_000,
      signal: controller.signal,
    });
    await flush();
    expect(clock.pending()).toBe(2);
    controller.abort();
    let caught: unknown;
    try {
      await waitPromise;
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('AbortError');
    expect(clock.pending()).toBe(1);
    expect(fake.stream().aborted).toBe(false);
    expect(fake.stream().options.signal?.aborted).toBe(false);
    expect(hub.status(AGT_A)).toMatchObject({ active: true });

    const nextWait = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(inputEvent(1));
    const result = await nextWait;
    expect(result.status).toBe('update');
    expect(result.events.map((event) => event.sequence)).toEqual([1]);
    hub.dispose();
  });

  it('rejects a pre-aborted signal without registering timers', async () => {
    const { hub, clock } = createHub();
    startAgent(hub);
    const controller = new AbortController();
    controller.abort();
    await expect(
      hub.waitForUpdate({
        agentId: AGT_A,
        afterSequence: 0,
        timeoutMs: 5_000,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(clock.pending()).toBe(1);
    hub.dispose();
  });

  it('truncates oversized event text in wait results while preserving artifact pointers', async () => {
    const { hub, fake } = createHub({ maxEventTextBytes: 64 });
    startAgent(hub);
    fake.stream().push(
      modelOutputEvent(1, [
        { type: 'text', text: 'x'.repeat(500) },
        { type: 'media_ref', artifact_id: ART_A },
      ]),
    );
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    const event = result.events[0];
    expect(event?.truncated).toBe(true);
    expect(Buffer.byteLength(event?.text ?? '', 'utf8')).toBeLessThanOrEqual(64);
    expect(event?.artifactId).toBe(ART_A);
    expect(result.truncated).toBe(false);
    hub.dispose();
  });

  it('bounds wait results by maxResponseBytes and points the cursor at the last kept event', async () => {
    const { hub, fake } = createHub({ maxResponseBytes: 900, maxEventsPerRead: 20 });
    startAgent(hub);
    for (let sequence = 1; sequence <= 8; sequence += 1) {
      fake.stream().push(inputEvent(sequence, `body-${sequence}-${'y'.repeat(120)}`));
    }
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result.status).toBe('update');
    expect(result.truncated).toBe(true);
    expect(result.events.length).toBeLessThan(8);
    expect(result.events.length).toBeGreaterThan(0);
    expect(result.nextSequence).toBe(result.events.at(-1)?.sequence);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(900);
    hub.dispose();
  });

  it('redacts secrets in event text, ids, and stream errors', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(inputEvent(1, `token ${PAT} and https://app.omnara.com/approve/abc`));
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result.events[0]?.text).toContain('[REDACTED]');
    expect(result.events[0]?.text).not.toContain(PAT);
    expect(result.events[0]?.text).toContain('https://app.omnara.com/approve/abc');
    hub.dispose();
  });

  it('keeps activeStreams accurate across concurrent starts and stops', () => {
    const { hub } = createHub({ maxActiveStreams: 3 });
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    startAgent(hub, AGT_X);
    expect(hub.status(AGT_A).activeStreams).toBe(3);
    hub.stopWatch(AGT_B);
    expect(hub.status(AGT_A).activeStreams).toBe(2);
    expect(hub.status(AGT_A).maxActiveStreams).toBe(3);
    hub.dispose();
    expect(hub.activeCount()).toBe(0);
  });
});

describe('StreamHub restart continuity', () => {
  it('carries durable cursor, ring, gap, and refresh state across a restart after terminal error', async () => {
    const { hub, fake } = createHub({ maxEventsPerRead: 2 });
    startAgent(hub);
    for (const sequence of [1, 2, 3]) fake.stream().push(inputEvent(sequence));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      lastSavedSequence: 3,
      bufferedEvents: 2,
      needsAuthoritativeRefresh: false,
    });
    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'connection lost' }));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'error',
      lastSavedSequence: 3,
      needsAuthoritativeRefresh: true,
    });

    const restarted = startAgent(hub);
    expect(restarted.alreadyActive).toBe(false);
    expect(fake.open).toHaveBeenCalledTimes(2);
    expect(fake.stream(1).options.query).toEqual({ stream_deltas: true, after_sequence: 3 });
    expect(fake.stream(1).options.headers).toEqual({ 'Last-Event-ID': 3 });
    expect(restarted.status).toMatchObject({
      active: true,
      connectionState: 'connecting',
      lastSavedSequence: 3,
      needsAuthoritativeRefresh: true,
      bufferedEvents: 2,
    });

    const beforeNewEvent = await hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 1_000,
    });
    expect(beforeNewEvent.events.map((event) => event.sequence)).toEqual([2, 3]);
    expect(beforeNewEvent.truncated).toBe(true);

    fake.stream(1).push(inputEvent(4));
    await flush();
    const waited = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(waited.events.map((event) => event.sequence)).toEqual([3, 4]);
    expect(waited.truncated).toBe(true);
    expect(waited.needsAuthoritativeRefresh).toBe(true);
    hub.dispose();
  });

  it('honors an explicit afterSequence on restart while preserving the refresh flag', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    for (const sequence of [1, 2, 3]) fake.stream().push(inputEvent(sequence));
    await flush();
    fake.stream().fail(new AgentEventStreamError({ kind: 'transport', message: 'lost' }));
    await flush();

    const restarted = startAgent(hub, AGT_A, 2);
    expect(fake.stream(1).options.query).toEqual({ stream_deltas: true, after_sequence: 2 });
    expect(fake.stream(1).options.headers).toEqual({ 'Last-Event-ID': 2 });
    expect(restarted.status).toMatchObject({
      lastSavedSequence: 2,
      needsAuthoritativeRefresh: true,
      bufferedEvents: 0,
    });
    hub.dispose();
  });

  it('retains durable cursor and refresh state across idle eviction for a later restart', async () => {
    const { hub, fake, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub);
    fake.stream().push(inputEvent(5));
    fake.stream().push(toolCallUpdate('running'));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      lastSavedSequence: 5,
      needsAuthoritativeRefresh: true,
    });
    clock.advance(1_000);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
    });
    const restarted = startAgent(hub);
    expect(fake.open).toHaveBeenCalledTimes(2);
    expect(fake.stream(1).options.query).toEqual({ stream_deltas: true, after_sequence: 5 });
    expect(fake.stream(1).options.headers).toEqual({ 'Last-Event-ID': 5 });
    expect(restarted.status).toMatchObject({
      lastSavedSequence: 5,
      needsAuthoritativeRefresh: true,
      bufferedEvents: 1,
    });
    hub.dispose();
  });
});

describe('StreamHub state machine edge cases', () => {
  it('sets pendingInteraction for awaiting states without interaction_update and clears it on resolution', async () => {
    for (const awaiting of ['awaiting_permission', 'awaiting_authorization'] as const) {
      const { hub, fake } = createHub();
      startAgent(hub);
      const opened = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
      await flush();
      fake.stream().push(toolCallUpdate(awaiting));
      await flush();
      const openResult = await opened;
      expect(openResult).toMatchObject({
        reason: 'tool_call_update',
        pendingInteraction: true,
        needsAuthoritativeRefresh: true,
      });
      expect(hub.status(AGT_A).pendingInteraction).toBe(true);

      const resolved = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
      await flush();
      fake.stream().push(
        toolCallUpdate('running', {
          id: INT_A,
          interaction_kind: 'permission',
          state: 'resolved',
        }),
      );
      await flush();
      const resolvedResult = await resolved;
      expect(resolvedResult).toMatchObject({
        reason: 'interaction_update',
        pendingInteraction: false,
      });
      expect(hub.status(AGT_A).pendingInteraction).toBe(false);
      hub.dispose();
    }
  });

  it('wakes only waiters whose cursor is below the saved event sequence', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const low = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    const high = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 5, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(inputEvent(3));
    await flush();
    let lowSettled = false;
    let highSettled = false;
    void low.then(() => {
      lowSettled = true;
    });
    void high.then(() => {
      highSettled = true;
    });
    await flush();
    const lowResult = await low;
    expect(lowResult.events.map((event) => event.sequence)).toEqual([3]);
    expect(lowSettled).toBe(true);
    expect(highSettled).toBe(false);

    fake.stream().push(inputEvent(6));
    const highResult = await high;
    expect(highResult.events.map((event) => event.sequence)).toEqual([6]);
    expect(highResult.nextSequence).toBe(6);
    hub.dispose();
  });

  it('ignores a duplicate saved sequence for a registered waiter and buffers later events', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const wait = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 2, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(inputEvent(2));
    await flush();
    fake.stream().push(inputEvent(2));
    await flush();
    let settled = false;
    void wait.then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    expect(hub.status(AGT_A)).toMatchObject({ lastSavedSequence: 2, bufferedEvents: 1 });

    fake.stream().push(inputEvent(3));
    const result = await wait;
    expect(result.status).toBe('update');
    expect(result.events.map((event) => event.sequence)).toEqual([3]);
    hub.dispose();
  });

  it('ignores malformed frames without stopping the stream or advancing the cursor', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push({ foo: 'bar' } as never);
    fake.stream().push(null as never);
    fake.stream().push({ ...inputEvent(1), sequence: Number.NaN } as never);
    fake.stream().push({ ...inputEvent(1), sequence: 0 } as never);
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: true,
      connectionState: 'connecting',
      lastSavedSequence: 0,
      bufferedEvents: 0,
    });

    fake.stream().push(inputEvent(1));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: true,
      lastSavedSequence: 1,
      bufferedEvents: 1,
    });
    hub.dispose();
  });

  it('redacts bearer tokens in reconnecting error messages', () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: `Bearer ${PAT}` }),
    });
    const status = hub.status(AGT_A);
    expect(status.connectionState).toBe('reconnecting');
    expect(status.lastError).toContain('[REDACTED]');
    expect(status.lastError).not.toContain(PAT);
    hub.dispose();
  });

  it('removes abort listeners after a wait times out or wakes', async () => {
    const { hub, fake, clock } = createHub();
    startAgent(hub);
    const timeoutController = new AbortController();
    const timedOut = hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 100,
      signal: timeoutController.signal,
    });
    expect(getEventListeners(timeoutController.signal, 'abort')).toHaveLength(1);
    await flush();
    clock.advance(100);
    await timedOut;
    expect(getEventListeners(timeoutController.signal, 'abort')).toHaveLength(0);

    const wakeController = new AbortController();
    const woke = hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 5_000,
      signal: wakeController.signal,
    });
    expect(getEventListeners(wakeController.signal, 'abort')).toHaveLength(1);
    await flush();
    fake.stream().push(inputEvent(1));
    await woke;
    expect(getEventListeners(wakeController.signal, 'abort')).toHaveLength(0);
    hub.dispose();
  });

  it('ignores empty interaction ids when tracking pendingInteraction', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const wait = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: '',
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const result = await wait;
    expect(result).toMatchObject({
      reason: 'interaction_update',
      pendingInteraction: false,
    });
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('projects saved events with unknown event_kind as context_checkpoint', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push({
      ...inputEvent(1),
      event_kind: 'mystery_kind',
      summary: 'opaque checkpoint',
    } as never);
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result.events[0]).toMatchObject({ eventKind: 'context_checkpoint', sequence: 1 });
    expect(result.events[0]?.text).toContain('opaque checkpoint');
    hub.dispose();
  });

  it('clears delta previews on durable model output and bounds preview keys by maxEventsPerRead', async () => {
    const { hub, fake } = createHub({ maxEventsPerRead: 3 });
    startAgent(hub);
    fake.stream().push(deltaFrame(1, 'a'));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(1);

    fake.stream().push(modelOutputEvent(2, [{ type: 'text', text: 'final answer' }]));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(0);
    expect(hub.status(AGT_A).lastSavedSequence).toBe(2);

    for (let index = 1; index <= 4; index += 1) {
      fake.stream().push(
        deltaFrame(index, `d${index}`, {
          turnId: `trn_${'a'.repeat(index)}`,
          modelCallContextId: `mcc_${index}`,
        }),
      );
    }
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(3);
    expect(hub.status(AGT_A).lastSavedSequence).toBe(2);
    hub.dispose();
  });

  it('prefers a saved event buffered in the same wake batch over the earlier tool update reason', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    const wait = hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 5_000 });
    await flush();
    fake.stream().push(toolCallUpdate('running'));
    fake.stream().push(inputEvent(1, 'same batch saved event'));
    const result = await wait;
    expect(result.status).toBe('update');
    expect(result.reason).toBe('saved_event');
    expect(result.events.map((event) => event.sequence)).toEqual([1]);
    expect(result.needsAuthoritativeRefresh).toBe(true);
    hub.dispose();
  });
});

describe('StreamHub robustness', () => {
  it('cleans up state and timers when opening a stream throws synchronously', () => {
    const config = hubConfig();
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    let shouldThrow = true;
    const open = (options: Parameters<typeof fake.open>[0]) => {
      if (shouldThrow) throw new Error('boom');
      return fake.open(options);
    };
    const hub = new StreamHub(config, {
      openAgentEventStream: open,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });
    expect(() => startAgent(hub)).toThrow('boom');
    expect(hub.activeCount()).toBe(0);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
    });
    expect(clock.pending()).toBe(0);

    shouldThrow = false;
    const started = startAgent(hub);
    expect(started.status.active).toBe(true);
    expect(fake.open).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(1);
    hub.dispose();
  });

  it('retains durable state when restarting an errored agent throws synchronously', async () => {
    const config = hubConfig();
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    let shouldThrow = false;
    const open = (options: Parameters<typeof fake.open>[0]) => {
      if (shouldThrow) throw new Error('boom');
      return fake.open(options);
    };
    const hub = new StreamHub(config, {
      openAgentEventStream: open,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });
    startAgent(hub);
    fake.stream().push(inputEvent(1));
    fake.stream().push(toolCallUpdate('running'));
    await flush();
    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'lost' }));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'error',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      needsAuthoritativeRefresh: true,
    });

    shouldThrow = true;
    expect(() => startAgent(hub)).toThrow('boom');
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      needsAuthoritativeRefresh: true,
    });
    expect(clock.pending()).toBe(0);

    shouldThrow = false;
    const restarted = startAgent(hub);
    expect(fake.stream(1).options.query).toEqual({ stream_deltas: true, after_sequence: 1 });
    expect(fake.stream(1).options.headers).toEqual({ 'Last-Event-ID': 1 });
    expect(restarted.status).toMatchObject({
      lastSavedSequence: 1,
      bufferedEvents: 1,
      needsAuthoritativeRefresh: true,
    });
    hub.dispose();
  });

  it('does not recreate the idle timer on every delta frame', async () => {
    const config = hubConfig({ maxEventsPerRead: 20, streamIdleTtlMs: 10_000 });
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    let scheduled = 0;
    const hub = new StreamHub(config, {
      openAgentEventStream: fake.open,
      now: clock.now,
      setTimeout: (callback, ms) => {
        scheduled += 1;
        return clock.setTimeout!(callback, ms);
      },
      clearTimeout: clock.clearTimeout,
    });
    startAgent(hub);
    expect(scheduled).toBe(1);
    for (let index = 1; index <= 25; index += 1) {
      fake.stream().push(
        deltaFrame(index, `chunk-${index}`, {
          turnId: 'trn_aaaaaaaaaaaaaaaaaaaaaaaaaa',
          modelCallContextId: `mcc_${index}`,
        }),
      );
    }
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(20);
    expect(scheduled).toBe(1);
    expect(clock.pending()).toBe(1);
    hub.dispose();
  });
});

describe('StreamHub watch listing', () => {
  it('lists live, errored, and retained agent IDs without mutating internal state', async () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    startAgent(hub, AGT_X);
    await flush();
    fake.stream(1).fail(new Error('stream boom'));
    await flush();
    hub.stopWatch(AGT_X);

    expect(new Set(hub.listAgentIds())).toEqual(new Set([AGT_A, AGT_B, AGT_X]));
    const ids = hub.listAgentIds();
    ids.length = 0;
    ids.push('agt_mutated_outside');
    expect(new Set(hub.listAgentIds())).toEqual(new Set([AGT_A, AGT_B, AGT_X]));
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'error' });
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'stopped' });
    hub.dispose();
  });
});

describe('StreamHub retained snapshots and wait budget', () => {
  it('shortens oversized wait event text within maxResponseBytes instead of dropping the event', async () => {
    // Minimum canonical schema-valid WaitResult with one event is 479 bytes
    // (base 277 + required event fields 202), so 600 exercises text shortening.
    const { hub, fake } = createHub({ maxResponseBytes: 600, maxEventsPerRead: 20 });
    startAgent(hub);
    fake.stream().push(inputEvent(1, 'y'.repeat(600)));
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result.events.map((event) => event.sequence)).toEqual([1]);
    expect(result.events[0]?.truncated).toBe(true);
    expect(result.events[0]?.text.length ?? 0).toBeLessThan(600);
    expect(result.nextSequence).toBe(1);
    expect(jsonByteLength(result)).toBeLessThanOrEqual(600);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(600);
    hub.dispose();
  });

  it('clears retained snapshots on dispose so a later start opens fresh', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(inputEvent(3));
    await flush();
    hub.stopWatch(AGT_A);
    expect(hub.status(AGT_A)).toMatchObject({ lastSavedSequence: 3, bufferedEvents: 1 });

    hub.dispose();
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
      needsAuthoritativeRefresh: false,
    });

    const restarted = startAgent(hub);
    expect(fake.stream(1).options.query).toEqual({ stream_deltas: true });
    expect(fake.stream(1).options.headers).toBeUndefined();
    expect(restarted.status).toMatchObject({
      lastSavedSequence: 0,
      bufferedEvents: 0,
      needsAuthoritativeRefresh: false,
    });
    hub.dispose();
  });

  it('exposes retained durable snapshot fields in status after stop and idle eviction', async () => {
    const { hub, fake, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(1));
    fake.stream().push(toolCallUpdate('running'));
    await flush();
    hub.stopWatch(AGT_A);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      deltaPreviewCount: 0,
      needsAuthoritativeRefresh: true,
      pendingInteraction: false,
    });

    startAgent(hub, AGT_B);
    fake.stream(1).push(inputEvent(2));
    await flush();
    clock.advance(1_000);
    expect(fake.stream(1).aborted).toBe(true);
    expect(hub.status(AGT_B)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 2,
      bufferedEvents: 1,
      deltaPreviewCount: 0,
    });

    hub.dispose();
    expect(hub.status(AGT_B)).toMatchObject({
      lastSavedSequence: 0,
      bufferedEvents: 0,
      needsAuthoritativeRefresh: false,
    });
  });

  it('caps retained snapshots at twice maxActiveStreams and evicts the oldest agent', async () => {
    const { hub, fake } = createHub({ maxActiveStreams: 1 });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(1));
    await flush();
    hub.stopWatch(AGT_A);

    startAgent(hub, AGT_B);
    fake.stream(1).push(inputEvent(5));
    await flush();
    hub.stopWatch(AGT_B);

    startAgent(hub, AGT_X);
    fake.stream(2).push(inputEvent(9));
    await flush();
    hub.stopWatch(AGT_X);

    expect(hub.status(AGT_A)).toMatchObject({ lastSavedSequence: 0, bufferedEvents: 0 });
    expect(hub.status(AGT_B)).toMatchObject({ lastSavedSequence: 5, bufferedEvents: 1 });
    expect(hub.status(AGT_X)).toMatchObject({ lastSavedSequence: 9, bufferedEvents: 1 });

    const restartedB = startAgent(hub, AGT_B);
    expect(fake.stream(3).options.query).toEqual({ stream_deltas: true, after_sequence: 5 });
    expect(fake.stream(3).options.headers).toEqual({ 'Last-Event-ID': 5 });
    expect(restartedB.status).toMatchObject({ lastSavedSequence: 5, bufferedEvents: 1 });
    hub.stopWatch(AGT_B);

    const restartedA = startAgent(hub, AGT_A);
    expect(fake.stream(4).options.query).toEqual({ stream_deltas: true });
    expect(fake.stream(4).options.headers).toBeUndefined();
    expect(restartedA.status).toMatchObject({ lastSavedSequence: 0, bufferedEvents: 0 });
    hub.dispose();
  });

  it('does not evict another agent snapshot when restarting an errored agent at capacity', async () => {
    const { hub, fake } = createHub({ maxActiveStreams: 1 });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(1));
    await flush();
    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'stream failed' }));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'error',
      lastSavedSequence: 1,
    });

    startAgent(hub, AGT_B);
    fake.stream(1).push(inputEvent(5));
    await flush();
    hub.stopWatch(AGT_B);
    startAgent(hub, AGT_X);
    fake.stream(2).push(inputEvent(9));
    await flush();
    hub.stopWatch(AGT_X);
    expect(hub.status(AGT_B)).toMatchObject({ lastSavedSequence: 5, bufferedEvents: 1 });
    expect(hub.status(AGT_X)).toMatchObject({ lastSavedSequence: 9, bufferedEvents: 1 });

    const restartedA = startAgent(hub, AGT_A);
    expect(restartedA.status).toMatchObject({ lastSavedSequence: 1, bufferedEvents: 1 });
    expect(hub.status(AGT_B)).toMatchObject({ lastSavedSequence: 5, bufferedEvents: 1 });
    expect(hub.status(AGT_X)).toMatchObject({ lastSavedSequence: 9, bufferedEvents: 1 });

    fake
      .stream(3)
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'stream failed again' }));
    await flush();
    const restartedB = startAgent(hub, AGT_B);
    expect(fake.stream(4).options.query).toEqual({ stream_deltas: true, after_sequence: 5 });
    expect(fake.stream(4).options.headers).toEqual({ 'Last-Event-ID': 5 });
    expect(restartedB.status).toMatchObject({ lastSavedSequence: 5, bufferedEvents: 1 });
    hub.dispose();
  });
  it('bounds huge terminal/reconnecting stream errors with redaction before truncation and bounded wake summary', async () => {
    const config = hubConfig();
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
    startAgent(hub);
    const secret = 'devcode_error_boundary_secret_123';
    const unregister = registerEphemeralSecret(secret);
    try {
    const huge = `${'a'.repeat(MAX_ERROR_TEXT_CHARS - 40)}${secret} ${'b'.repeat(100_000)}`;
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: huge }),
    });
    const reconnecting = hub.status(AGT_A).lastError ?? '';
    expect(reconnecting.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(reconnecting).toContain('...[truncated]');
    expect(reconnecting).toContain('[REDACTED]');
    expect(reconnecting).not.toContain('devcode_');
    expect(reconnecting).not.toContain(secret);

    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'api', message: huge }));
    await flush();
    const status = hub.status(AGT_A);
    expect(status).toMatchObject({ active: false, connectionState: 'error' });
    const lastError = status.lastError ?? '';
    expect(lastError.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(lastError).toContain('...[truncated]');
    expect(lastError).toContain('[REDACTED]');
    expect(lastError).not.toContain('devcode_');
    expect(lastError).not.toContain(secret);
    const wake = signals.find((signal) => signal.kind === 'stream_error');
    expect(wake?.summary?.length ?? 0).toBeLessThanOrEqual(200);
    expect(wake?.summary).not.toContain('devcode_');
    hub.dispose();
    } finally {
      unregister();
    }
  });

  it('bounds retained inactive errored states at twice maxActiveStreams, evicts oldest, and preserves restart continuity', async () => {
    const config = hubConfig({ maxActiveStreams: 1, maxEventsPerRead: 2 });
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    const stopped: string[] = [];
    const hub = new StreamHub(config, {
      openAgentEventStream: fake.open,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      onWatchStopped: (agentId) => {
        stopped.push(agentId);
      },
    });
    const agents = ['a', 'b', 'c', 'd', 'e'].map((letter) => `agt_${letter.repeat(26)}`);
    for (const [index, agentId] of agents.entries()) {
      startAgent(hub, agentId);
      fake.stream(index).push(inputEvent(1));
      await flush();
      fake
        .stream(index)
        .fail(new AgentEventStreamError({ kind: 'transport', message: `failed ${index}` }));
      await flush();
      expect(hub.activeCount()).toBe(0);
    }

    const errored = agents.filter((agentId) => hub.status(agentId).connectionState === 'error');
    expect(errored).toEqual(agents.slice(-2));
    expect(stopped).toEqual(agents.slice(0, -2));
    for (const evicted of agents.slice(0, -2)) {
      expect(hub.status(evicted)).toMatchObject({
        active: false,
        connectionState: 'not_started',
        lastSavedSequence: 0,
        bufferedEvents: 0,
        needsAuthoritativeRefresh: false,
      });
      expect(hub.status(evicted).lastError).toBeUndefined();
    }
    for (const kept of agents.slice(-2)) {
      expect(hub.status(kept)).toMatchObject({
        active: false,
        connectionState: 'error',
        lastSavedSequence: 1,
        bufferedEvents: 1,
        needsAuthoritativeRefresh: true,
      });
      expect(hub.status(kept).lastError).toBeTruthy();
    }
    expect(clock.pending()).toBe(0);

    const restarted = startAgent(hub, agents.at(-1)!);
    expect(fake.stream(5).options.query).toEqual({ stream_deltas: true, after_sequence: 1 });
    expect(fake.stream(5).options.headers).toEqual({ 'Last-Event-ID': 1 });
    expect(restarted.status).toMatchObject({
      active: true,
      lastSavedSequence: 1,
      bufferedEvents: 1,
      needsAuthoritativeRefresh: true,
    });
    hub.stopWatch(agents.at(-1)!);
    const evictedRestart = startAgent(hub, agents[0]!);
    expect(fake.stream(6).options.query).toEqual({ stream_deltas: true });
    expect(fake.stream(6).options.headers).toBeUndefined();
    expect(evictedRestart.status).toMatchObject({
      lastSavedSequence: 0,
      bufferedEvents: 0,
    });
    hub.dispose();
  });

  it('clears ephemeral delta previews on terminal stream error while keeping durable state', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(inputEvent(1));
    fake.stream().push(deltaFrame(1, 'preview'));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(1);
    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'lost' }));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'error',
      lastSavedSequence: 1,
      bufferedEvents: 1,
      deltaPreviewCount: 0,
    });
    hub.dispose();
  });

  it('mirrors retained snapshot metadata in wait results with no live watch without replaying events', async () => {
    const { hub, fake, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(1));
    fake.stream().push(toolCallUpdate('running'));
    await flush();
    hub.stopWatch(AGT_A);
    const statusA = hub.status(AGT_A);
    const afterStop = await hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 5_000,
    });
    expect(afterStop).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      events: [],
      nextSequence: 0,
      watchActive: false,
      connectionState: 'stopped',
      lastSavedSequence: statusA.lastSavedSequence,
      needsAuthoritativeRefresh: statusA.needsAuthoritativeRefresh,
    });
    expect(afterStop.lastSavedSequence).toBe(1);
    expect(afterStop.needsAuthoritativeRefresh).toBe(true);

    startAgent(hub, AGT_B);
    fake.stream(1).push(inputEvent(2));
    await flush();
    clock.advance(1_000);
    const statusB = hub.status(AGT_B);
    const afterEviction = await hub.waitForUpdate({
      agentId: AGT_B,
      afterSequence: 0,
      timeoutMs: 5_000,
    });
    expect(afterEviction).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      events: [],
      nextSequence: 0,
      watchActive: false,
      connectionState: 'stopped',
      lastSavedSequence: statusB.lastSavedSequence,
      needsAuthoritativeRefresh: statusB.needsAuthoritativeRefresh,
    });
    expect(afterEviction.lastSavedSequence).toBe(2);
    expect(afterEviction.events).toEqual([]);
    hub.dispose();
  });

  it('returns a budget_too_small timeout instead of an empty update when maxResponseBytes cannot fit one event', async () => {
    const { hub, fake } = createHub({ maxResponseBytes: 400, maxEventsPerRead: 20 });
    startAgent(hub);
    fake.stream().push(inputEvent(1, 'payload'));
    await flush();
    const result = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(result).toMatchObject({
      status: 'timeout',
      reason: 'budget_too_small',
      events: [],
      nextSequence: 0,
      lastSavedSequence: 1,
      truncated: true,
      watchActive: true,
    });
    const repeat = await hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: result.nextSequence,
      timeoutMs: 1_000,
    });
    expect(repeat.status).toBe('timeout');
    expect(repeat.reason).toBe('budget_too_small');
    expect(repeat.nextSequence).toBe(0);
    hub.dispose();
  });
});


describe('v0.5.0 review round 1 retained cap', () => {
  it('caps retained events and delta previews at 200 even when maxEventsPerRead is 500', async () => {
    const { hub, fake } = createHub({ maxEventsPerRead: 500 });
    startAgent(hub);
    for (let sequence = 1; sequence <= 250; sequence += 1) {
      fake.stream().push(inputEvent(sequence, `message ${sequence}`));
    }
    for (let index = 1; index <= 230; index += 1) {
      fake.stream().push(
        deltaFrame(index, `preview-${index}`, { modelCallContextId: `mcc_${index}` }),
      );
    }
    await flush();
    const status = hub.status(AGT_A);
    expect(status.bufferedEvents).toBe(200);
    expect(status.deltaPreviewCount).toBe(200);
    expect(status.lastSavedSequence).toBe(250);
    hub.dispose();
  });
});


describe('v0.7.0 streamDeltas default false', () => {
  it('sends stream_deltas: false and skips delta buffering when disabled', async () => {
    const { hub, fake } = createHub({ streamDeltas: false });
    startAgent(hub);
    expect(fake.stream().options.query).toEqual({ stream_deltas: false });
    fake.stream().push(deltaFrame(1, 'should be ignored'));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(0);
    expect(hub.status(AGT_A).lastSavedSequence).toBe(0);
    hub.dispose();
  });

  it('sends stream_deltas: true and buffers delta previews when enabled', async () => {
    const { hub, fake } = createHub({ streamDeltas: true });
    startAgent(hub);
    expect(fake.stream().options.query).toEqual({ stream_deltas: true });
    fake.stream().push(deltaFrame(1, 'buffered preview'));
    await flush();
    expect(hub.status(AGT_A).deltaPreviewCount).toBe(1);
    hub.dispose();
  });
});


describe('v0.9.1 dogfooding regression: pendingInteraction lifecycle', () => {
  function createSignalingHub(overrides: Record<string, unknown> = {}) {
    const config = hubConfig({ streamDeltas: true, ...overrides });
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
    return { config, fake, clock, hub, signals };
  }

  it('clears the awaiting latch on model_output while keeping an explicitly open interaction until resolved', async () => {
    const awaiting = createHub();
    startAgent(awaiting.hub);
    awaiting.fake.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    expect(awaiting.hub.status(AGT_A).pendingInteraction).toBe(true);

    awaiting.fake.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'turn advanced' }]));
    await flush();
    expect(awaiting.hub.status(AGT_A).pendingInteraction).toBe(false);
    const waited = await awaiting.hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 1_000,
    });
    expect(waited.pendingInteraction).toBe(false);
    awaiting.hub.dispose();

    // An explicitly open interaction can belong to a concurrent subagent while
    // the parent produces model output, so only an explicit resolution,
    // owning tool_result, authoritative list, or stop clears it.
    const open = createHub();
    startAgent(open.hub);
    open.fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(open.hub.status(AGT_A).pendingInteraction).toBe(true);
    open.fake.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'turn advanced' }]));
    await flush();
    expect(open.hub.status(AGT_A).pendingInteraction).toBe(true);
    open.fake.stream().push(
      toolCallUpdate('running', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'resolved',
      }),
    );
    await flush();
    expect(open.hub.status(AGT_A).pendingInteraction).toBe(false);
    open.hub.dispose();
  });

  it('clears an open interaction id on its own tool_result without hiding a parallel open interaction', async () => {
    const { hub, fake } = createHub();
    const tclB = 'tcl_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    const intB = 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    fake.stream().push({
      ...toolCallUpdate('awaiting_permission', {
        id: intB,
        interaction_kind: 'permission',
        state: 'open',
      }),
      tool_call_id: tclB,
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push({
      ...modelOutputEvent(1, [{ type: 'text', text: 'tool output' }]),
      event_kind: 'tool_result',
      tool_call_id: TCL_A,
      outcome: 'succeeded',
    } as never);
    await flush();
    // Only TCL_A's interaction cleared; the parallel TCL_B interaction stays flagged.
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push({
      ...modelOutputEvent(2, [{ type: 'text', text: 'tool output' }]),
      event_kind: 'tool_result',
      tool_call_id: tclB,
      outcome: 'succeeded',
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('clears the awaiting latch when the same tool call leaves awaiting state without interaction_update', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push(toolCallUpdate('running'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    expect(hub.status(AGT_A).needsAuthoritativeRefresh).toBe(true);
    hub.dispose();
  });

  it('clears the awaiting latch when a tool_result saved event proves the awaiting tool call ran', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(toolCallUpdate('awaiting_authorization'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push({
      ...modelOutputEvent(1, [{ type: 'text', text: 'tool output' }]),
      event_kind: 'tool_result',
      tool_call_id: TCL_A,
      outcome: 'succeeded',
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('keeps a genuinely open interaction_update pending across plain tool_call_update frames until resolved', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push(toolCallUpdate('running'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().push(
      toolCallUpdate('running', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'resolved',
      }),
    );
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('keeps a genuinely open interaction pending across reconnect and errored watches', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: 'stalled' }),
    });
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    fake.stream().emitConnection({ state: 'connected', reconnected: true });
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    fake.stream().fail(new AgentEventStreamError({ kind: 'api', message: 'terminal failure' }));
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      connectionState: 'error',
      pendingInteraction: true,
    });
    hub.dispose();
  });

  it('clears pendingInteraction on stop and reports false in the stop result', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    const stopped = hub.stopWatch(AGT_A);
    expect(stopped.stopped).toBe(true);
    expect(stopped.status.pendingInteraction).toBe(false);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('reconciles explicit open interactions against an authoritative list without wiping awaiting latches', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    // Authoritative zero-open clears explicit open ids.
    hub.noteAuthoritativeInteractions(AGT_A, []);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    // Authoritative open entry keeps the warning and tracks ownership.
    hub.noteAuthoritativeInteractions(AGT_A, [{ id: INT_A, toolCallId: TCL_A }]);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.noteInteractionResolved(AGT_A, INT_A);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    // The open list does not speak to an id-less awaiting latch.
    fake.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.noteAuthoritativeInteractions(AGT_A, []);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    // Other agents and unknown watches are a no-op.
    hub.noteAuthoritativeInteractions(AGT_X, [{ id: INT_A }]);
    expect(hub.status(AGT_X).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('clears an authoritative-list-discovered open interaction through its owning tool_result', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    hub.noteAuthoritativeInteractions(AGT_A, [{ id: INT_A, toolCallId: TCL_A }]);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    fake.stream().push({
      ...modelOutputEvent(1, [{ type: 'text', text: 'tool output' }]),
      event_kind: 'tool_result',
      tool_call_id: TCL_A,
      outcome: 'succeeded',
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('scopes model_output awaiting-latch clearing to the owning agent so subagent latches stay pending', async () => {
    const subagentId = 'agt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push({
      ...toolCallUpdate('awaiting_authorization'),
      agent_id: subagentId,
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    // Parent (streamed agent) model_output does not clear the subagent's latch.
    fake.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'parent output' }]));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);

    // A model_output owned by the subagent clears its own latch.
    fake.stream().push({
      ...modelOutputEvent(2, [{ type: 'text', text: 'subagent output' }]),
      agent_id: subagentId,
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    // A frame without an owner is attributed to the streamed agent, whose own
    // model_output then clears it.
    fake.stream().push({
      ...toolCallUpdate('awaiting_permission'),
      agent_id: undefined,
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    fake.stream().push(modelOutputEvent(3, [{ type: 'text', text: 'own output' }]));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });

  it('ignores a stale authoritative snapshot observed before a newer pending mutation', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(toolCallUpdate('awaiting_permission'));
    await flush();
    const observed = hub.pendingRevision(AGT_A);
    expect(observed).toBeGreaterThan(0);

    fake.stream().push(toolCallUpdate('running'));
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    // The stale snapshot has an older revision and must be skipped.
    hub.noteAuthoritativeInteractions(AGT_A, [{ id: INT_A }], observed);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    const fresh = hub.pendingRevision(AGT_A);
    hub.noteAuthoritativeInteractions(AGT_A, [{ id: INT_A }], fresh);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.dispose();
  });

  it('guards authoritative snapshots captured before a watch existed', async () => {
    const { hub, fake } = createHub();
    expect(hub.pendingRevision(AGT_A)).toBeUndefined();
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    // No watch existed at capture (null): a pending frame landed in flight, so skip.
    hub.noteAuthoritativeInteractions(AGT_A, [], null);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.dispose();

    // A fresh watch with no in-flight pending mutation accepts the snapshot.
    const clean = createHub();
    startAgent(clean.hub);
    clean.hub.noteAuthoritativeInteractions(AGT_A, [{ id: INT_A, toolCallId: TCL_A }], null);
    expect(clean.hub.status(AGT_A).pendingInteraction).toBe(true);
    clean.hub.dispose();
  });

  it('bumps pendingRevision only for real pending mutations and still bumps same-size swaps', async () => {
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const observed = hub.pendingRevision(AGT_A);
    expect(observed).toBeGreaterThan(0);

    // Unrelated progress with no tracked pending change keeps the revision.
    fake.stream().push({
      ...toolCallUpdate('running'),
      tool_call_id: 'tcl_cccccccccccccccccccccccccc',
    } as never);
    fake.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'no own latch to clear' }]));
    await flush();
    expect(hub.pendingRevision(AGT_A)).toBe(observed);
    hub.noteAuthoritativeInteractions(AGT_A, [], observed);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);

    // A same-size open id swap (INT_A -> INT_B) still bumps the revision.
    fake.stream().push(
      toolCallUpdate('awaiting_permission', {
        id: INT_A,
        interaction_kind: 'permission',
        state: 'open',
      }),
    );
    await flush();
    const beforeSwap = hub.pendingRevision(AGT_A) ?? 0;
    hub.noteAuthoritativeInteractions(AGT_A, [{ id: 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb', toolCallId: TCL_A }], beforeSwap);
    const afterSwap = hub.pendingRevision(AGT_A) ?? 0;
    expect(afterSwap).toBeGreaterThan(beforeSwap);
    // The pre-swap snapshot is now stale.
    hub.noteAuthoritativeInteractions(AGT_A, [], beforeSwap);
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.dispose();
  });

  it('clears a resolved subagent interaction across every live watch state', async () => {
    const subagentId = 'agt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    const intB = 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    const tclB = 'tcl_bbbbbbbbbbbbbbbbbbbbbbbbbb';
    const { hub, fake } = createHub();
    startAgent(hub);
    fake.stream().push({
      ...toolCallUpdate('awaiting_permission', {
        id: intB,
        interaction_kind: 'permission',
        state: 'open',
      }),
      tool_call_id: tclB,
      agent_id: subagentId,
    } as never);
    await flush();
    expect(hub.status(AGT_A).pendingInteraction).toBe(true);
    hub.noteInteractionResolved(subagentId, intB, tclB);
    expect(hub.status(AGT_A).pendingInteraction).toBe(false);
    hub.dispose();
  });
});

describe('v0.9.1 dogfooding regression: stalled stream wake and catch-up hint', () => {
  function createSignalingHub(overrides: Record<string, unknown> = {}) {
    const config = hubConfig({ streamDeltas: true, ...overrides });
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
    return { config, fake, clock, hub, signals };
  }

  it('wakes on an SDK stall/reconnect with the buffered-tail catch-up cursor and stays armed for recovery', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    for (let sequence = 1; sequence <= 16; sequence += 1) {
      fake.stream().push(inputEvent(sequence, `buffered message ${sequence}`));
    }
    await flush();
    expect(hub.status(AGT_A)).toMatchObject({
      bufferedEvents: 16,
      lastSavedSequence: 16,
      connectionState: 'connecting',
    });
    expect(signals).toHaveLength(0);

    const stall = new AgentEventStreamError({
      kind: 'transport',
      message: 'Agent event stream stalled',
    });
    fake.stream().emitConnection({ state: 'reconnecting', attempt: 1, delayMs: 500, error: stall });
    const wakes = signals.filter((signal) => signal.kind === 'stream_error');
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      agentId: AGT_A,
      kind: 'stream_error',
      recoverable: true,
      reconnectEpoch: 1,
      bufferedEvents: 16,
      afterSequence: 0,
    });
    expect(wakes[0]?.summary ?? '').toContain('Agent event stream stalled');
    expect(hub.status(AGT_A)).toMatchObject({
      active: true,
      connectionState: 'reconnecting',
      needsAuthoritativeRefresh: true,
    });
    expect(hub.status(AGT_A).lastError).toContain('Agent event stream stalled');

    // A repeated reconnecting notification in the same outage does not re-wake.
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 2,
      delayMs: 1_000,
      error: stall,
    });
    expect(signals.filter((signal) => signal.kind === 'stream_error')).toHaveLength(1);

    // Reconnect recovers the same watch, clears the stale error, and keeps the buffered tail.
    fake.stream().emitConnection({ state: 'connected', reconnected: true });
    const recovered = hub.status(AGT_A);
    expect(recovered).toMatchObject({
      active: true,
      connectionState: 'connected',
      needsAuthoritativeRefresh: true,
      bufferedEvents: 16,
    });
    expect(recovered.lastError).toBeUndefined();
    const waited = await hub.waitForUpdate({ agentId: AGT_A, afterSequence: 0, timeoutMs: 1_000 });
    expect(waited.events.map((event) => event.sequence)).toEqual(
      Array.from({ length: 16 }, (_, index) => index + 1),
    );
    hub.dispose();
  });

  it('wakes once per independent stall outage across a healthy reconnect with the same cursor and buffered count', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    for (let sequence = 1; sequence <= 16; sequence += 1) fake.stream().push(inputEvent(sequence));
    await flush();
    const stall = () =>
      new AgentEventStreamError({ kind: 'transport', message: 'Agent event stream stalled' });
    fake.stream().emitConnection({ state: 'reconnecting', attempt: 1, delayMs: 100, error: stall() });
    expect(signals.filter((signal) => signal.kind === 'stream_error')).toHaveLength(1);

    fake.stream().emitConnection({ state: 'connected', reconnected: true });
    fake.stream().emitConnection({ state: 'reconnecting', attempt: 1, delayMs: 100, error: stall() });
    const wakes = signals.filter((signal) => signal.kind === 'stream_error');
    expect(wakes).toHaveLength(2);
    expect(wakes[0]).toMatchObject({
      recoverable: true,
      reconnectEpoch: 1,
      afterSequence: 0,
      bufferedEvents: 16,
    });
    expect(wakes[1]).toMatchObject({
      recoverable: true,
      reconnectEpoch: 2,
      afterSequence: 0,
      bufferedEvents: 16,
    });

    // Retries within the second outage keep the same epoch and do not re-wake.
    fake.stream().emitConnection({ state: 'reconnecting', attempt: 2, delayMs: 500, error: stall() });
    expect(signals.filter((signal) => signal.kind === 'stream_error')).toHaveLength(2);
    hub.dispose();
  });

  it('uses the earliest buffered sequence minus one when intact and the watch baseline when ring overflow dropped undelivered events', async () => {
    // No overflow after an explicit baseline 2: ring keeps 6..7, so after 5 retrieves the tail.
    const intact = createSignalingHub({ maxEventsPerRead: 10 });
    startAgent(intact.hub, AGT_A, 2);
    for (const sequence of [6, 7]) intact.fake.stream().push(inputEvent(sequence));
    await flush();
    intact.fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: 'Agent event stream stalled' }),
    });
    const intactWake = intact.signals.find((signal) => signal.kind === 'stream_error');
    expect(intactWake).toMatchObject({ recoverable: true, afterSequence: 5, bufferedEvents: 2 });
    intact.hub.dispose();

    // Ring cap 2 drops event 6 after baseline 2: fall back to baseline 2 so the
    // catch-up cue still covers the dropped-but-undelivered post-baseline event.
    const overflow = createSignalingHub({ maxEventsPerRead: 2 });
    startAgent(overflow.hub, AGT_A, 2);
    for (const sequence of [6, 7, 8]) overflow.fake.stream().push(inputEvent(sequence));
    await flush();
    expect(overflow.hub.status(AGT_A)).toMatchObject({ bufferedEvents: 2, lastSavedSequence: 8 });
    overflow.fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: 'Agent event stream stalled' }),
    });
    const overflowWake = overflow.signals.find((signal) => signal.kind === 'stream_error');
    expect(overflowWake).toMatchObject({ recoverable: true, afterSequence: 2, bufferedEvents: 2 });
    overflow.hub.dispose();
  });

  it('emits a terminal stream_error wake with the buffered tail hint and never clears buffered events', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    for (let sequence = 1; sequence <= 16; sequence += 1) {
      fake.stream().push(inputEvent(sequence));
    }
    await flush();
    fake
      .stream()
      .fail(new AgentEventStreamError({ kind: 'api', message: 'terminal stream failure' }));
    await flush();
    const wakes = signals.filter((signal) => signal.kind === 'stream_error');
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      agentId: AGT_A,
      kind: 'stream_error',
      afterSequence: 0,
      bufferedEvents: 16,
    });
    expect(wakes[0]?.recoverable).not.toBe(true);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'error',
      bufferedEvents: 16,
    });
    hub.dispose();
  });

  it('emits no stream_error wake on a clean stop and clears pendingInteraction without abandoning buffers in the retained snapshot', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    for (let sequence = 1; sequence <= 3; sequence += 1) {
      fake.stream().push(inputEvent(sequence));
    }
    await flush();
    const stopped = hub.stopWatch(AGT_A);
    await flush();
    expect(stopped.stopped).toBe(true);
    expect(signals.filter((signal) => signal.kind === 'stream_error')).toHaveLength(0);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      bufferedEvents: 3,
      pendingInteraction: false,
    });
    hub.dispose();
  });
});

describe('v0.9.1 dogfooding regression: wake preview boundary trimming at the producer', () => {
  function createSignalingHub(overrides: Record<string, unknown> = {}) {
    const config = hubConfig({ streamDeltas: true, ...overrides });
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
    return { config, fake, clock, hub, signals };
  }

  it('trims a long model_output preview on a word boundary with an explicit ellipsis within the cap', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    const text = `${'word '.repeat(120)}tail`;
    fake.stream().push(modelOutputEvent(1, [{ type: 'text', text }]));
    await flush();
    const wake = signals.find((signal) => signal.kind === 'model_output');
    const summary = wake?.summary ?? '';
    expect(summary.length).toBeLessThanOrEqual(200);
    expect(summary.endsWith('…')).toBe(true);
    const kept = summary.slice(0, -1);
    expect(text.startsWith(kept)).toBe(true);
    expect(text[kept.length]).toBe(' ');
    expect(kept.endsWith('word')).toBe(true);
    hub.dispose();
  });

  it('hard-cuts boundary-free text to cap-1 plus ellipsis without splitting code points', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    fake.stream().push(modelOutputEvent(1, [{ type: 'text', text: 'z'.repeat(10_000) }]));
    fake.stream().push(modelOutputEvent(2, [{ type: 'text', text: '😀'.repeat(300) }]));
    await flush();
    const summaries = signals
      .filter((signal) => signal.kind === 'model_output')
      .map((signal) => signal.summary ?? '');
    expect(summaries[0]).toBe(`${'z'.repeat(199)}…`);
    expect(summaries[1]?.length ?? 0).toBeLessThanOrEqual(200);
    expect(summaries[1]?.endsWith('…')).toBe(true);
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
        summaries[1] ?? '',
      ),
    ).toBe(false);
    hub.dispose();
  });

  it('bounds a long CJK preview on a sentence punctuation boundary', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    const text = '这是一个很长的中文回答句子，需要在唤醒预览里安全裁剪。'.repeat(20);
    fake.stream().push(modelOutputEvent(1, [{ type: 'text', text }]));
    await flush();
    const summary = signals.find((signal) => signal.kind === 'model_output')?.summary ?? '';
    expect(summary.length).toBeLessThanOrEqual(200);
    expect(summary.endsWith('…')).toBe(true);
    expect(summary).toMatch(/[。！？，]/u);
    expect(text.startsWith(summary.slice(0, -1))).toBe(true);
    hub.dispose();
  });

  it('keeps redaction and bounded error summaries for terminal and reconnecting errors', async () => {
    const { hub, fake, signals } = createSignalingHub();
    startAgent(hub);
    const longSecret = `Bearer ${PAT} ${'word '.repeat(80)}`;
    fake.stream().emitConnection({
      state: 'reconnecting',
      attempt: 1,
      delayMs: 100,
      error: new AgentEventStreamError({ kind: 'transport', message: longSecret }),
    });
    await flush();
    const wake = signals.find((signal) => signal.kind === 'stream_error');
    expect(wake?.summary?.length ?? 0).toBeLessThanOrEqual(200);
    expect(wake?.summary ?? '').toContain('[REDACTED]');
    expect(wake?.summary ?? '').not.toContain(PAT);
    hub.dispose();
  });
});


describe('v0.9.2 polish regression: retained snapshot status honesty', () => {
  it('reports stopped for a retained snapshot after stop and not_started only for an untracked agent', async () => {
    const { hub, fake } = createHub();
    expect(hub.status(AGT_X)).toMatchObject({
      active: false,
      connectionState: 'not_started',
      lastSavedSequence: 0,
      bufferedEvents: 0,
    });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(3));
    await flush();
    hub.stopWatch(AGT_A);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 3,
      bufferedEvents: 1,
      pendingInteraction: false,
    });
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'not_started' });
    hub.dispose();
  });

  it('keeps idle-stop, terminal-error, and stop-after-error origins accurate', async () => {
    const { hub, fake, clock } = createHub({ streamIdleTtlMs: 1_000 });
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(1));
    await flush();
    clock.advance(1_000);
    expect(hub.status(AGT_A)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 1,
      bufferedEvents: 1,
    });

    startAgent(hub, AGT_B);
    fake
      .stream(1)
      .fail(new AgentEventStreamError({ kind: 'transport', message: 'lost' }));
    await flush();
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'error' });
    const stopped = hub.stopWatch(AGT_B);
    expect(stopped.status).toMatchObject({
      active: false,
      connectionState: 'stopped',
      pendingInteraction: false,
    });
    expect(hub.status(AGT_B)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      pendingInteraction: false,
    });
    hub.dispose();
  });

  it('reports stopped in wait results for retained snapshots while unknown agents stay not_started', async () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A);
    fake.stream().push(inputEvent(2));
    await flush();
    hub.stopWatch(AGT_A);
    const retainedWait = await hub.waitForUpdate({
      agentId: AGT_A,
      afterSequence: 0,
      timeoutMs: 5_000,
    });
    expect(retainedWait).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      watchActive: false,
      connectionState: 'stopped',
      lastSavedSequence: 2,
      events: [],
    });
    const unknownWait = await hub.waitForUpdate({
      agentId: AGT_X,
      afterSequence: 0,
      timeoutMs: 5_000,
    });
    expect(unknownWait).toMatchObject({
      status: 'timeout',
      reason: 'not_watching',
      watchActive: false,
      connectionState: 'not_started',
    });
    hub.dispose();
  });
});


describe('StreamHub local retained snapshot forget and prune (v0.11.0 E1)', () => {
  it('forgetRetained removes only the target retained snapshot and reports honestly', async () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    fake.stream(0).push(inputEvent(1));
    fake.stream(1).push(inputEvent(2));
    await flush();
    hub.stopWatch(AGT_A);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'stopped' });
    expect(hub.status(AGT_B)).toMatchObject({ active: true });

    expect(hub.forgetRetained(AGT_A)).toBe(true);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(hub.forgetRetained(AGT_A)).toBe(false);
    // Other retained snapshots stay intact.
    expect(hub.status(AGT_B).active).toBe(true);
    expect(hub.status(AGT_B).connectionState).not.toBe('not_started');
    // An active watch has no retained snapshot yet: forget is an honest false.
    expect(hub.forgetRetained(AGT_B)).toBe(false);
    expect(hub.status(AGT_B).active).toBe(true);
    expect(hub.listAgentIds()).toEqual([AGT_B]);
    expect(hub.forgetRetained(AGT_X)).toBe(false);
    hub.dispose();
  });

  it('forgetRetained deletes only the target among multiple retained snapshots', async () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    fake.stream(0).push(inputEvent(3));
    fake.stream(1).push(inputEvent(4));
    await flush();
    hub.stopWatch(AGT_A);
    hub.stopWatch(AGT_B);
    expect(hub.forgetRetained(AGT_A)).toBe(true);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(hub.status(AGT_B)).toMatchObject({
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 4,
      bufferedEvents: 1,
    });
    expect(hub.listAgentIds()).toEqual([AGT_B]);
    hub.dispose();
  });

  it('pruneRetained removes only retained snapshots and leaves active and errored states untouched', async () => {
    const { hub, fake } = createHub();
    startAgent(hub, AGT_A);
    startAgent(hub, AGT_B);
    startAgent(hub, AGT_X);
    fake.stream(0).push(inputEvent(1));
    fake.stream(1).push(inputEvent(2));
    await flush();
    hub.stopWatch(AGT_B);
    fake.stream(2).fail(new Error('stream failed'));
    await flush();
    await flush();
    const activeBefore = hub.status(AGT_A);
    const erroredBefore = hub.status(AGT_X);
    expect(activeBefore.active).toBe(true);
    expect(erroredBefore).toMatchObject({ active: false, connectionState: 'error' });

    expect(hub.pruneRetained()).toBe(1);
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(hub.status(AGT_A)).toEqual(activeBefore);
    expect(hub.status(AGT_X)).toEqual(erroredBefore);
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    expect(hub.activeCount()).toBe(1);
    expect(hub.listAgentIds().sort()).toEqual([AGT_A, AGT_X].sort());
    expect(hub.pruneRetained()).toBe(0);
    expect(hub.status(AGT_A)).toEqual(activeBefore);
    expect(hub.status(AGT_X)).toEqual(erroredBefore);
    hub.dispose();
  });

  it('pruneRetained is a no-op returning zero when no snapshots are retained', () => {
    const { hub } = createHub();
    expect(hub.pruneRetained()).toBe(0);
    expect(hub.forgetRetained(AGT_A)).toBe(false);
    expect(hub.listAgentIds()).toEqual([]);
    hub.dispose();
  });
});
