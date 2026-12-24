import { describe, expect, it } from 'vitest';
import { AgentEventStreamError } from '@omnara/sdk';
import { Config } from '../src/config.js';
import { StreamHub } from '../src/stream-hub.js';
import type { WaitResult } from '../src/stream-hub.js';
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
    ...overrides,
  });
}

function createHub(overrides: Record<string, unknown> = {}) {
  const config = hubConfig(overrides);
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
    ...(afterSequence !== undefined ? { afterSequence } : {}),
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
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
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
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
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
    expect(result.truncated).toBe(true);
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
