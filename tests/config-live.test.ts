import { describe, expect, it } from 'vitest';
import { CONFIG_FALLBACKS, Config } from '../src/config.js';
import { apply } from '../src/index.js';
import type { Config as ConfigType, LiveConfig } from '../src/config.js';
import { plainUrlConfig, testConfig } from './helpers/config.js';
import { createClientForToken } from '../src/client.js';
import { StreamHub } from '../src/stream-hub.js';
import { computeScopeStatus, resolveOrgId, resolveProjectId, resolveScope } from '../src/tool-helpers.js';
import { registerArtifactTools } from '../src/tools/artifacts.js';
import { registerTimelineTool } from '../src/tools/timeline.js';
import { registerWaitForUpdateTool } from '../src/tools/watch.js';
import { WakeBridge } from '../src/wake-bridge.js';
import {
  AGT_A,
  AGT_B,
  CREATED,
  ORG_A,
  ORG_B,
  PAT,
  PROJ_A,
  PROJ_B,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  jsonResponse,
  pathAndQuery,
  validateOutput,
} from './helpers/omnara-tools.js';
import type { RegisterToolsFn } from './helpers/omnara-tools.js';
import {
  createFakeClock,
  createFakeOpenStream,
  flush,
  inputEvent,
} from './helpers/stream.js';
import { ALL_EVENTS, fakeAgent, signalOf } from './helpers/wake.js';

function live<T>(initial: T) {
  let value = initial;
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  };
}

function liveConfig(overrides: Record<string, unknown>): ConfigType {
  return plainUrlConfig({ ...Config({}), ...overrides } as unknown as LiveConfig);
}

function scopeFetch() {
  return createRecordingFetch((request) => {
    const { pathname } = pathAndQuery(request);
    if (pathname === '/v1/me') {
      return jsonResponse({
        user: {
          id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
          email: 'user@example.test',
          display_name: 'Test User',
        },
        orgs: [{ id: ORG_A, name: 'Alpha Org', role: 'owner', created_at: CREATED }],
      });
    }
    if (pathname === `/v1/orgs/${ORG_A}/projects`) {
      return jsonResponse({
        data: [
          {
            id: PROJ_A,
            org_id: ORG_A,
            name: 'Alpha project',
            created_at: CREATED,
            updated_at: UPDATED,
            access: {
              can_read: true,
              can_manage: true,
              can_manage_access: false,
              can_operate: false,
            },
          },
        ],
        next_cursor: null,
      });
    }
    throw new Error(`unexpected scope request ${pathname}`);
  });
}

function createScopeClient() {
  const recorder = scopeFetch();
  const client = createClientForToken(testConfig(), PAT, { fetch: recorder.fetchImpl });
  return { client, recorder };
}

function createStreamHub(config: ConfigType) {
  const fake = createFakeOpenStream();
  const clock = createFakeClock();
  const hub = new StreamHub(config, {
    openAgentEventStream: fake.open,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  return { hub, fake, clock };
}

function startWatch(hub: StreamHub, agentId = AGT_A) {
  return hub.startWatch({
    client: {} as never,
    orgId: ORG_A,
    projectId: PROJ_A,
    agentId,
  });
}

describe('live scope defaults in tool-helpers', () => {
  it('reads defaultOrgId live across sole-org auto-selection, explicit overrides, and blank values', async () => {
    const orgRef = live<string | undefined>(undefined);
    const { client, recorder } = createScopeClient();
    const config = { defaultOrgId: orgRef };

    expect(await resolveOrgId({ client, config })).toBe(ORG_A);
    expect(recorder.requests.map((request) => pathAndQuery(request).pathname)).toEqual(['/v1/me']);

    orgRef.set(ORG_B);
    expect(await resolveOrgId({ client, config })).toBe(ORG_B);
    expect(recorder.requests).toHaveLength(1);

    for (const blank of ['', '   ']) {
      orgRef.set(blank);
      const before = recorder.requests.length;
      expect(await resolveOrgId({ client, config })).toBe(ORG_A);
      expect(recorder.requests.length).toBe(before + 1);
      expect(pathAndQuery(recorder.requests.at(-1)!).pathname).toBe('/v1/me');
    }
  });

  it('reads defaultProjectId live and never forwards a blank project/org ID', async () => {
    const projectRef = live<string | undefined>(undefined);
    const { client, recorder } = createScopeClient();
    const config = { defaultProjectId: projectRef };

    expect(await resolveProjectId({ client, config, orgId: ORG_A })).toBe(PROJ_A);
    expect(pathAndQuery(recorder.requests[0]!).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);

    projectRef.set(PROJ_B);
    expect(await resolveProjectId({ client, config, orgId: ORG_A })).toBe(PROJ_B);
    expect(recorder.requests).toHaveLength(1);

    for (const blank of ['', '  ']) {
      projectRef.set(blank);
      const before = recorder.requests.length;
      expect(await resolveProjectId({ client, config, orgId: ORG_A })).toBe(PROJ_A);
      expect(recorder.requests.length).toBe(before + 1);
      expect(pathAndQuery(recorder.requests.at(-1)!).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
    }
  });

  it('reads both scope defaults live through resolveScope without re-fetching once configured', async () => {
    const orgRef = live<string | undefined>(undefined);
    const projectRef = live<string | undefined>(undefined);
    const { client, recorder } = createScopeClient();
    const config = { defaultOrgId: orgRef, defaultProjectId: projectRef };

    expect(await resolveScope(client, config, {})).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
    });
    expect(recorder.requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects`,
    ]);

    orgRef.set(ORG_B);
    projectRef.set(PROJ_B);
    expect(await resolveScope(client, config, {})).toEqual({
      orgId: ORG_B,
      projectId: PROJ_B,
    });
    expect(recorder.requests).toHaveLength(2);
  });

  it('reads computeScopeStatus defaults live and treats whitespace as unset', async () => {
    const orgRef = live<string | undefined>(undefined);
    const projectRef = live<string | undefined>(undefined);
    const params = {
      config: { defaultOrgId: orgRef, defaultProjectId: projectRef },
      orgs: [{ id: ORG_A, name: 'Alpha Org' }],
      lookupProjects: async () => ({
        projects: [{ id: PROJ_A, name: 'Alpha project' }],
        hasMore: false,
      }),
    };

    expect(await computeScopeStatus(params)).toMatchObject({
      orgId: ORG_A,
      orgSource: 'auto',
      projectId: PROJ_A,
      projectSource: 'auto',
    });

    orgRef.set(ORG_B);
    projectRef.set(PROJ_B);
    expect(await computeScopeStatus(params)).toMatchObject({
      orgId: ORG_B,
      orgSource: 'config',
      projectId: PROJ_B,
      projectSource: 'config',
    });

    orgRef.set('   ');
    projectRef.set('');
    expect(await computeScopeStatus(params)).toMatchObject({
      orgId: ORG_A,
      orgSource: 'auto',
      projectId: PROJ_A,
      projectSource: 'auto',
    });
  });
});

describe('live StreamHub config reads', () => {
  it('applies a flipped streamDeltas ref to the next watch start query', () => {
    const deltasRef = live(false);
    const config = liveConfig({ streamDeltas: deltasRef });
    const { hub, fake } = createStreamHub(config);

    startWatch(hub);
    expect(fake.stream(0).options.query).toEqual({ stream_deltas: false });
    hub.stopWatch(AGT_A);

    deltasRef.set(true);
    startWatch(hub);
    expect(fake.stream(1).options.query).toMatchObject({ stream_deltas: true });
    hub.dispose();
  });

  it('applies a flipped maxEventsPerRead ref to both ring retention and wait batch size', async () => {
    const maxRef = live(2);
    const config = liveConfig({ maxEventsPerRead: maxRef });
    const { hub, fake } = createStreamHub(config);

    startWatch(hub, AGT_A);
    for (const sequence of [1, 2, 3]) fake.stream(0).push(inputEvent(sequence));
    await flush();
    expect(hub.status(AGT_A).bufferedEvents).toBe(2);
    hub.stopWatch(AGT_A);

    maxRef.set(50);
    startWatch(hub, AGT_B);
    for (const sequence of [1, 2, 3]) fake.stream(1).push(inputEvent(sequence));
    await flush();
    expect(hub.status(AGT_B).bufferedEvents).toBe(3);

    maxRef.set(2);
    const waited = await hub.waitForUpdate({ agentId: AGT_B, afterSequence: 0, timeoutMs: 100 });
    expect(waited.status).toBe('update');
    expect(waited.events).toHaveLength(2);
    expect(waited.truncated).toBe(true);
    hub.dispose();
  });

  it('applies a flipped defaultWaitTimeoutMs ref to the next waitForUpdate default timeout', async () => {
    const timeoutRef = live(400);
    const config = liveConfig({ defaultWaitTimeoutMs: timeoutRef });
    const { hub, clock } = createStreamHub(config);
    startWatch(hub);

    timeoutRef.set(800);
    let settled = false;
    const promise = hub.waitForUpdate({ agentId: AGT_A });
    void promise.then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);

    clock.advance(799);
    await flush();
    expect(settled).toBe(false);

    clock.advance(1);
    const waited = await promise;
    expect(waited.status).toBe('timeout');
    expect(waited.waitedMs).toBe(800);
    hub.dispose();
  });
});

describe('live WakeBridge config reads', () => {
  function createBridge(config: ConfigType) {
    const clock = createFakeClock();
    const bridge = new WakeBridge(config, {
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });
    return { bridge, clock };
  }

  it('applies a flipped notifyDebounceMs ref to the next debounce delay', async () => {
    const debounceRef = live(1_000);
    const config = liveConfig({ notifyDebounceMs: debounceRef, maxAutoWakesPerHour: 30 });
    const { bridge, clock } = createBridge(config);
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });

    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(clock.pending()).toBe(1);
    clock.advance(1_000);
    await flush();
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);

    debounceRef.set(0);
    bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agent.followup).toHaveBeenCalledTimes(2);
    expect(clock.pending()).toBe(0);
    bridge.dispose();
  });

  it('applies a flipped maxAutoWakesPerHour ref to the next rate-budget decision', () => {
    const capRef = live(30);
    const config = liveConfig({ notifyDebounceMs: 0, maxAutoWakesPerHour: capRef });
    const { bridge } = createBridge(config);
    const agent = fakeAgent();
    bridge.arm({ agentId: AGT_A, mode: 'followup', events: ALL_EVENTS, agent });

    bridge.handleSignal(signalOf({ sequence: 1 }));
    expect(agent.followup).toHaveBeenCalledTimes(1);
    expect(bridge.status(AGT_A).paused).toBe(false);

    capRef.set(1);
    bridge.handleSignal(signalOf({ sequence: 2 }));
    expect(agent.followup).toHaveBeenCalledTimes(1);
    const status = bridge.status(AGT_A);
    expect(status.paused).toBe(true);
    expect(status.pausedReason).toContain('1 per hour');
    bridge.dispose();
  });
});

describe('live config validation in registered tools', () => {
  it('validates omnara_read_timeline limit against the live maxEventsPerRead ref', async () => {
    const maxRef = live(2);
    const config = liveConfig({ maxEventsPerRead: maxRef });
    const recorder = createRecordingFetch(() =>
      jsonResponse({
        data: [],
        next_after_sequence: 0,
        next_before_sequence: null,
        has_more: false,
      }),
    );
    const harness = createHarness(registerTimelineTool as unknown as RegisterToolsFn, {
      config,
      stored: { value: PAT, source: 'file' },
      deps: { fetch: recorder.fetchImpl },
    });
    const tool = harness.byName.get('omnara_read_timeline')!;
    const args = {
      agentId: AGT_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      limit: 10,
    };

    await expect(tool.execute(args, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    expect(recorder.requests).toHaveLength(0);

    maxRef.set(50);
    const result = await tool.execute(args, execFor());
    validateOutput(tool, result);
    expect(pathAndQuery(recorder.requests[0]!).query.get('limit')).toBe('10');
    harness.service.dispose();
    harness.dispose();

    const capRef = live(3);
    const config2 = liveConfig({ maxEventsPerRead: capRef });
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let fetchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    const recorder2 = createRecordingFetch(async () => {
      fetchStarted();
      await fetchGate;
      return jsonResponse({
        data: [inputEvent(1), inputEvent(2)],
        next_after_sequence: 2,
        next_before_sequence: null,
        has_more: false,
      });
    });
    const harness2 = createHarness(registerTimelineTool as unknown as RegisterToolsFn, {
      config: config2,
      stored: { value: PAT, source: 'file' },
      deps: { fetch: recorder2.fetchImpl },
    });
    const tool2 = harness2.byName.get('omnara_read_timeline')!;
    const pending = tool2.execute(
      { agentId: AGT_A, orgId: ORG_A, projectId: PROJ_A, limit: 2 },
      execFor(),
    ) as Promise<Record<string, unknown>>;
    await started;
    capRef.set(1);
    releaseFetch();
    const page = await pending;
    validateOutput(tool2, page);
    expect(pathAndQuery(recorder2.requests[0]!).query.get('limit')).toBe('2');
    const returned = page.events as Array<Record<string, unknown>>;
    expect(returned.map((event) => event.sequence)).toEqual([1, 2]);
    expect(page.truncated).toBe(false);
    expect(page.hasMore).toBe(false);
    harness2.service.dispose();
    harness2.dispose();
  });

  it('validates omnara_artifact limit against the live maxEventsPerRead ref', async () => {
    const maxRef = live(2);
    const config = liveConfig({ maxEventsPerRead: maxRef });
    const recorder = createRecordingFetch(() =>
      jsonResponse({
        data: [],
        next_after_sequence: 0,
        next_before_sequence: null,
        has_more: false,
      }),
    );
    const harness = createHarness(registerArtifactTools as unknown as RegisterToolsFn, {
      config,
      stored: { value: PAT, source: 'file' },
      deps: { fetch: recorder.fetchImpl },
    });
    const tool = harness.byName.get('omnara_artifact')!;
    const args = {
      action: 'list_from_timeline',
      agentId: AGT_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      limit: 10,
    };

    await expect(tool.execute(args, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    expect(recorder.requests).toHaveLength(0);

    maxRef.set(50);
    const result = await tool.execute(args, execFor());
    validateOutput(tool, result);
    expect(pathAndQuery(recorder.requests[0]!).query.get('limit')).toBe('10');
    harness.service.dispose();
    harness.dispose();
  });

  it('validates omnara_wait_for_update timeoutMs against the live defaultWaitTimeoutMs ref', async () => {
    const timeoutRef = live(50);
    const config = liveConfig({ defaultWaitTimeoutMs: timeoutRef });
    const fake = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createHarness(registerWaitForUpdateTool as unknown as RegisterToolsFn, {
      config,
      stored: { value: PAT, source: 'file' },
      deps: {
        openAgentEventStream: fake.open,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    harness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    const tool = harness.byName.get('omnara_wait_for_update')!;

    const waitForTimeout = async (
      args: Record<string, unknown>,
      expectedMs: number,
    ): Promise<void> => {
      let settled = false;
      const promise = tool.execute(args, execFor()) as Promise<Record<string, unknown>>;
      void promise.then(() => {
        settled = true;
      });
      await flush();
      expect(settled).toBe(false);
      clock.advance(expectedMs - 1);
      await flush();
      expect(settled).toBe(false);
      clock.advance(1);
      const result = await promise;
      validateOutput(tool, result);
      expect(result.status).toBe('timeout');
      expect(result.waitedMs).toBe(expectedMs);
    };

    await waitForTimeout({ agentId: AGT_A, timeoutMs: 10 }, 10);

    timeoutRef.set(5);
    await expect(tool.execute({ agentId: AGT_A, timeoutMs: 10 }, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    await waitForTimeout({ agentId: AGT_A }, 5);

    timeoutRef.set(500);
    await expect(tool.execute({ agentId: AGT_A, timeoutMs: 60 }, execFor())).rejects.toMatchObject({
      code: 'omnara_invalid_argument',
    });
    await waitForTimeout({ agentId: AGT_A, timeoutMs: 10 }, 10);

    harness.service.dispose();
    harness.dispose();
  });
});

describe('apply() boot-time URL snapshot and reload gating', () => {
  function createBootContext() {
    const provided = new Map<string, unknown>();
    const disposers: Array<() => void> = [];
    const ctx = {
      on: () => () => {},
      effect: (fn: () => (() => void) | void) => {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose);
        return () => {};
      },
      provide: (name: string, value: unknown) => {
        provided.set(name, value);
        return () => {};
      },
      tools: { register: () => () => {} },
      credentials: {
        resolve: async () => undefined,
        describe: async () => undefined,
        set: async () => {},
        unset: async () => {},
      },
    };
    return {
      ctx,
      provided,
      dispose: () => {
        for (const disposer of disposers) disposer();
      },
    };
  }

  it('validates and freezes one plain-string boot snapshot; later volatile updates do not change the running service', () => {
    let liveApi = 'https://api.example.test/v1';
    let liveIssuer = 'https://app.example.test';
    const apiRef = { get: () => liveApi };
    const issuerRef = { get: () => liveIssuer };
    const base = Config({});
    const boot = createBootContext();
    apply(boot.ctx as never, { ...base, apiBaseUrl: apiRef, issuerUrl: issuerRef });
    const service = boot.provided.get('omnara') as { config: ConfigType };

    expect(service.config.apiBaseUrl).toBe('https://api.example.test/v1');
    expect(service.config.issuerUrl).toBe('https://app.example.test');
    expect(typeof service.config.apiBaseUrl).toBe('string');
    expect(typeof service.config.issuerUrl).toBe('string');
    expect(Object.isFrozen(service.config)).toBe(true);

    liveApi = 'https://api.other.test/v1';
    liveIssuer = 'https://app.other.test';
    expect(apiRef.get()).toBe('https://api.other.test/v1');
    expect(issuerRef.get()).toBe('https://app.other.test');
    expect(service.config.apiBaseUrl).toBe('https://api.example.test/v1');
    expect(service.config.issuerUrl).toBe('https://app.example.test');
    boot.dispose();
  });

  it('falls back to CONFIG_FALLBACKS for undefined live URLs, rejects insecure boot snapshots, and accepts loopback with allowInsecureHttp', () => {
    const base = Config({});
    const fallback = createBootContext();
    apply(fallback.ctx as never, {
      ...base,
      apiBaseUrl: { get: () => undefined as unknown as string },
      issuerUrl: { get: () => undefined as unknown as string },
    });
    const fallbackService = fallback.provided.get('omnara') as { config: ConfigType };
    expect(fallbackService.config.apiBaseUrl).toBe(CONFIG_FALLBACKS.apiBaseUrl);
    expect(fallbackService.config.issuerUrl).toBe(CONFIG_FALLBACKS.issuerUrl);
    fallback.dispose();

    const insecure = createBootContext();
    expect(() =>
      apply(insecure.ctx as never, {
        ...base,
        apiBaseUrl: { get: () => 'http://api.example.test/v1' },
      }),
    ).toThrow(/https/i);
    insecure.dispose();

    const loopback = createBootContext();
    apply(loopback.ctx as never, {
      ...base,
      apiBaseUrl: { get: () => 'http://127.0.0.1:4010/v1' },
      issuerUrl: { get: () => 'http://localhost:4011' },
      allowInsecureHttp: true,
    });
    const loopbackService = loopback.provided.get('omnara') as { config: ConfigType };
    expect(loopbackService.config.apiBaseUrl).toBe('http://127.0.0.1:4010/v1');
    expect(loopbackService.config.issuerUrl).toBe('http://localhost:4011');
    loopback.dispose();
  });

  it('snapshots live Config({}) volatile URL refs into plain boot strings', () => {
    const schemaConfig = Config({
      apiBaseUrl: 'https://api.example.test/v1',
      issuerUrl: 'https://app.example.test',
    });
    expect(typeof (schemaConfig.apiBaseUrl as { get?: unknown }).get).toBe('function');
    const boot = createBootContext();
    apply(boot.ctx as never, schemaConfig);
    const service = boot.provided.get('omnara') as { config: ConfigType };
    expect(service.config.apiBaseUrl).toBe('https://api.example.test/v1');
    expect(service.config.issuerUrl).toBe('https://app.example.test');
    expect(typeof service.config.apiBaseUrl).toBe('string');
    boot.dispose();
  });
});

describe('assertSecureUrls userinfo parity with the Configure UI contract', () => {
  it('accepts userinfo URLs in assertSecureUrls, matching the Configure UI contract', async () => {
    const { assertSecureUrls } = await import('../src/config.js');
    expect(() =>
      assertSecureUrls({
        apiBaseUrl: 'https://user:pass@api.example.test/v1',
        issuerUrl: 'https://user:pass@app.example.test',
        allowInsecureHttp: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertSecureUrls({
        apiBaseUrl: 'http://user:pass@api.example.test/v1',
        issuerUrl: 'https://app.example.test',
        allowInsecureHttp: false,
      }),
    ).toThrow(/https/i);
    expect(() =>
      assertSecureUrls({
        apiBaseUrl: 'https://api.example.test/v1',
        issuerUrl: 'http://user:pass@app.example.test',
        allowInsecureHttp: true,
      }),
    ).toThrow(/loopback|https/i);
  });
});
