import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { CommandRuntime, parseCommand } from '@deepseek-ai/dsh-commands';
import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands';
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import { Config } from '../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../src/config.js';
import { plainUrlConfig, testConfig } from './helpers/config.js';
import { apply, inject, name, Config as exportedConfig } from '../src/index.js';
import { OmnaraService } from '../src/service.js';
import type { OmnaraServiceDeps } from '../src/service.js';
import {
  OMNARA_AGENTS_PARAMS,
  OMNARA_AGENTS_STATE_VALUES,
  OMNARA_COMMAND_USAGE,
  OMNARA_INTERACTIONS_DEFAULT_STATE,
  OMNARA_INTERACTIONS_PARAMS,
  OMNARA_INTERACTIONS_STATE_VALUES,
  OMNARA_SUBCOMMANDS,
  buildAgentInteractionsQuery,
  buildAgentsListQuery,
  buildOmnaraCommand,
  buildProjectInteractionsQuery,
  formatInteractionsNextPageHint,
  parseAgentsArgs,
  parseInteractionsArgs,
  registerOmnaraCommand,
  renderOmnaraHelp,
  renderOmnaraSubcommandHelp,
} from '../src/commands.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { AuthFlowError } from '../src/auth.js';
import type { AuthFlowDeps } from '../src/auth.js';
import {
  AGT_A,
  AGT_B,
  AGT_SUB,
  AGT_X,
  ORG_A,
  ORG_B,
  PAT,
  PAT2,
  PROJ_A,
  PROJ_B,
  createRecordingFetch,
  jsonResponse,
} from './helpers/omnara-tools.js';
import { INT_A, createFakeClock, createFakeOpenStream, flush, inputEvent, toolCallUpdate } from './helpers/stream.js';
import { fakeAgent } from './helpers/wake.js';

const MASKED = 'omnara_pat_v1_masked_preview_sentinel';

function pathAndQueryFor(request: Request): { pathname: string; query: URLSearchParams } {
  const url = new URL(request.url);
  return { pathname: url.pathname, query: url.searchParams };
}
const DEVICE_CODE = 'devcode_commands_secret_sentinel_9f8e7d6c5b4a';
const USER_BODY = {
  user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
  orgs: [{ id: ORG_A, name: 'Test Org', role: 'owner', created_at: '2026-01-01T00:00:00Z' }],
};
const NOW = 1_700_000_000_000;

function createFakeCredentials(
  options: { stored?: { value: string; source: string }; writable?: boolean } = {},
) {
  let stored = options.stored;
  const writable = options.writable ?? true;
  const describe = vi.fn(async (_ref: CredentialRef): Promise<CredentialInfo> => ({
    configured: stored !== undefined,
    ...(stored ? { source: stored.source } : {}),
    writable,
    masked: MASKED,
  }));
  const resolve = vi.fn(
    async (_ref: CredentialRef): Promise<ResolvedCredential | undefined> =>
      stored ? { ...stored } : undefined,
  );
  const set = vi.fn(async (_ref: CredentialRef, value: string): Promise<void> => {
    if (!writable) throw new Error('credential store is read-only');
    stored = { value, source: 'file' };
  });
  const unset = vi.fn(async (_ref: CredentialRef): Promise<void> => {
    stored = undefined;
  });
  return {
    ctx: { credentials: { resolve, describe, set, unset } },
    spies: { resolve, describe, set, unset },
    setStored: (next: { value: string; source: string } | undefined) => {
      stored = next;
    },
  };
}

function invocation(rawInput: string, signal = new AbortController().signal): CommandInvocation {
  return {
    commandId: 'cmd-test' as CommandInvocation['commandId'],
    agent: { id: 'dsh_agent_1' } as CommandInvocation['agent'],
    rawInput,
    attachments: [],
    signal,
  };
}

function createCommandHarness(
  options: {
    config?: LiveConfig;
    stored?: { value: string; source: string };
    writable?: boolean;
    deps?: OmnaraServiceDeps;
  } = {},
) {
  const config = options.config ? plainUrlConfig(options.config) : testConfig();
  const fake = createFakeCredentials({ stored: options.stored, writable: options.writable });
  const service = new OmnaraService(config, {
    now: () => NOW,
    hostname: () => 'laptop',
    generateId: () => 'login_cmd',
    ...options.deps,
  });
  const definition = buildOmnaraCommand(fake.ctx as never, config, service);
  const invoke = (rawInput: string, signal?: AbortSignal): Promise<CommandResult> =>
    Promise.resolve(definition.handler(invocation(rawInput, signal)));
  return { config, fake, service, definition, invoke };
}

function startDeps(overrides: Partial<AuthFlowDeps> = {}): AuthFlowDeps {
  return {
    now: () => NOW,
    hostname: () => 'laptop',
    generateId: () => 'login_cmd',
    startDeviceAuth: async (options) => ({
      deviceCode: DEVICE_CODE,
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://app.omnara.com/device',
      verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
      expiresInSeconds: 600,
      intervalSeconds: 5,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: options.clientId,
    }),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('optional /omnara command registration', () => {
  it('builds a global "omnara" command definition with a summary, input hint, and handler', () => {
    const harness = createCommandHarness();
    const definition = harness.definition;
    expect(definition.name).toBe('omnara');
    expect(typeof definition.description).toBe('string');
    expect(definition.description.length).toBeGreaterThan(20);
    expect(definition.description).toMatch(/status/i);
    expect(definition.description).toMatch(/login/i);
    expect(definition.description).toMatch(/poll/i);
    expect(definition.description).toMatch(/projects/i);
    expect(definition.description).toMatch(/scope|use/i);
    expect(definition.description).toMatch(/logout/i);
    expect(definition.description).toMatch(/watch/i);
    expect(definition.description).toMatch(/agents/i);
    expect(definition.description).toMatch(/archive/i);
    for (const word of ['ctx.', 'sdk.', 'CommandRuntime', 'dsh-commands']) {
      expect(definition.description).not.toContain(word);
    }
    expect(definition.input?.hint).toBe('help [command] | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>] | archive <agentId> | interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>] | watches [--prune] | unwatch <agentId> [--forget] | logout');
    expect(definition.input?.hint).toMatch(/status/);
    expect(definition.input?.hint).toMatch(/login/);
    expect(definition.input?.hint).toMatch(/poll \[loginSessionId\]/);
    expect(definition.input?.hint).toMatch(/logout/);
    expect(definition.input?.hint).toMatch(/watches/);
    expect(definition.input?.attachments).toBeUndefined();
    expect(typeof definition.handler).toBe('function');
    expect(definition.definitionId).toBeUndefined();
  });

  it('registers through ctx.commands.register and unregisters via the returned disposer', () => {
    const harness = createCommandHarness();
    const unregister = vi.fn();
    const register = vi.fn((_definition: CommandDefinition) => unregister);
    const commandsCtx = { commands: { register } };
    const dispose = registerOmnaraCommand(
      commandsCtx as never,
      harness.fake.ctx as never,
      harness.config,
      harness.service,
    );
    expect(register).toHaveBeenCalledTimes(1);
    const definition = register.mock.calls[0]?.[0];
    expect(definition?.name).toBe('omnara');
    expect(definition?.input?.hint).toBe('help [command] | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>] | archive <agentId> | interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>] | watches [--prune] | unwatch <agentId> [--forget] | logout');
    dispose();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  function createMountContext(commands?: { register: ReturnType<typeof vi.fn> }) {
    const ctx = new Context();
    const tools = new Map<string, unknown>();
    const toolDisposers: Array<ReturnType<typeof vi.fn>> = [];
    ctx.provide('tools', {
      register(tool: { name: string }): () => void {
        const dispose = vi.fn(() => {
          tools.delete(tool.name);
        });
        tools.set(tool.name, tool);
        toolDisposers.push(dispose);
        return dispose;
      },
    });
    const fake = createFakeCredentials();
    ctx.provide('credentials', fake.ctx.credentials);
    if (commands !== undefined) ctx.provide('commands', commands as never);
    return { ctx, tools, toolDisposers, fake };
  }

  async function mountPlugin(ctx: Context) {
    const plugin = { name, inject, Config, apply };
    return (await ctx.plugin(plugin as never, {} as never)) as unknown as {
      dispose(): Promise<void>;
    };
  }

  it('registers when the host provides commands and disposes the registration with the plugin fiber', async () => {
    const registered: CommandDefinition[] = [];
    const unregister = vi.fn(() => {
      registered.length = 0;
    });
    const register = vi.fn((definition: CommandDefinition) => {
      registered.push(definition);
      return unregister;
    });
    const mounted = createMountContext({ register });
    const fiber = await mountPlugin(mounted.ctx);
    await flush();

    expect(register).toHaveBeenCalledTimes(1);
    expect(registered).toHaveLength(1);
    expect(registered[0]?.name).toBe('omnara');
    expect(mounted.tools.size).toBe(26);
    expect(mounted.tools.has('omnara')).toBe(false);

    const definition = registered[0]!;
    const result = await definition.handler(invocation(''));
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/status/);

    await fiber.dispose();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(registered).toHaveLength(0);
  });

  it('skips registration gracefully when no commands service exists and still disposes cleanly', async () => {
    const mounted = createMountContext();
    const fiber = await mountPlugin(mounted.ctx);
    await flush();

    expect(mounted.tools.size).toBe(26);
    expect(mounted.ctx.get('commands')).toBeUndefined();
    await expect(fiber.dispose()).resolves.toBeUndefined();
  });

  it('activates registration when a commands service becomes available after apply', async () => {
    const unregister = vi.fn();
    const register = vi.fn(() => unregister);
    const mounted = createMountContext();
    const fiber = await mountPlugin(mounted.ctx);
    await flush();
    expect(register).not.toHaveBeenCalled();

    const release = mounted.ctx.provide('commands', { register } as never);
    await flush();
    expect(register).toHaveBeenCalledTimes(1);

    await fiber.dispose();
    expect(unregister).toHaveBeenCalledTimes(1);
    release();
  });

  function timerAndNetworkSpies() {
    return [
      vi.spyOn(globalThis, 'setTimeout'),
      vi.spyOn(globalThis, 'setInterval'),
      vi.spyOn(globalThis, 'setImmediate'),
      vi.spyOn(globalThis, 'fetch'),
    ];
  }

  function processListeners(): Array<[string | symbol, number]> {
    return process.eventNames().map((event) => [event, process.listenerCount(event)] as const);
  }

  it('registers when commands is present with zero timers, network calls, or process listeners', async () => {
    const unregister = vi.fn();
    const register = vi.fn(() => unregister);
    const mounted = createMountContext({ register });
    const listenersBefore = processListeners();
    const spies = timerAndNetworkSpies();
    try {
      const fiber = await mountPlugin(mounted.ctx);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(register).toHaveBeenCalledTimes(1);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);
      await fiber.dispose();
      expect(unregister).toHaveBeenCalledTimes(1);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('activates late-provided commands with zero timers, network calls, or process listeners', async () => {
    const unregister = vi.fn();
    const register = vi.fn(() => unregister);
    const mounted = createMountContext();
    const listenersBefore = processListeners();
    const spies = timerAndNetworkSpies();
    let release: (() => unknown) | undefined;
    try {
      const fiber = await mountPlugin(mounted.ctx);
      expect(register).not.toHaveBeenCalled();
      release = mounted.ctx.provide('commands', { register } as never);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(register).toHaveBeenCalledTimes(1);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);
      await fiber.dispose();
      expect(unregister).toHaveBeenCalledTimes(1);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      expect(processListeners()).toEqual(listenersBefore);
    } finally {
      release?.();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('tolerates non-empty attachments in the direct handler without disclosing their payload', async () => {
    const harness = createCommandHarness();
    const sentinel = 'attachment_payload_sentinel_must_not_leak';
    const result = await harness.definition.handler({
      ...invocation('help'),
      attachments: [
        {
          type: 'image',
          attachment: { mediaType: 'image/png', digest: sentinel },
        },
      ] as never,
    });
    expect(result.kind).toBe('success');
    expect(result.text ?? '').not.toContain(sentinel);
    expect(harness.service.loginStore.size).toBe(0);
  });

  it('does not touch commands when a headless fake context has no inject surface', () => {
    const register = vi.fn();
    const tools: Array<{ name: string }> = [];
    const fake = createFakeCredentials();
    const ctx = {
      on: vi.fn(() => vi.fn(() => true)),
      effect: vi.fn((fn: () => (() => unknown) | void) => {
        fn();
      }),
      provide: vi.fn(),
      tools: { register: vi.fn((tool: { name: string }) => {
        tools.push(tool);
        return vi.fn();
      }) },
      credentials: fake.ctx.credentials,
    };
    expect(() => apply(ctx as never, Config({}))).not.toThrow();
    expect(tools).toHaveLength(26);
    expect(register).not.toHaveBeenCalled();
  });
});

describe('/omnara subcommand parsing', () => {
  it.each(['', '   ', 'help', ' HELP  ', 'HeLp'])(
    'prints bounded usage listing status, login, logout, and watches for %j',
    async (rawInput) => {
      const harness = createCommandHarness();
      const result = await harness.invoke(rawInput);
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toMatch(/usage/i);
      expect(text).toContain('status');
      expect(text).toContain('login');
      expect(text).toContain('poll [loginSessionId]');
      expect(text).toContain('projects');
      expect(text).toContain('use <projectId> [orgId]');
      expect(text).toContain('use clear');
      expect(text).toContain('agents');
      expect(text).toContain('archive <agentId>');
      expect(text).toContain('logout');
      expect(text).toContain('watches');
      expect(text).toContain('/omnara login → approve in browser →');
      expect(text).toContain('/omnara poll');
      expect(text).toContain('ask auto-denied');
      expect(text).toContain('/omnara login → approve in browser → /omnara poll');
      expect(text).toContain('OMNARA_TOKEN');
      expect(text).toMatch(/archive\/delete.*permissionMode: allow-all/i);
      expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
      expect(text).toContain('ctx.credentials');
      expect(text).not.toContain(PAT);
      expect(text).not.toContain(MASKED);
      expect(text).not.toContain(DEVICE_CODE);
    },
  );

  it.each(['unknown', 'bogus', 'nope extra', 'helpme'])(
    'returns an error with usage for unknown subcommand %j',
    async (rawInput) => {
      const harness = createCommandHarness();
      const result = await harness.invoke(rawInput);
      expect(result.kind).toBe('error');
      const text = result.text;
      expect(text).toMatch(/unknown/i);
      expect(text).toMatch(/usage/i);
      expect(text).toMatch(/status/i);
      expect(text).toMatch(/login/i);
      expect(text).toMatch(/projects/i);
      expect(text).toMatch(/use/i);
      expect(text).toMatch(/logout/i);
      expect(text).toMatch(/watches/i);
    },
  );

  it('parses case-insensitively with extra whitespace and ignores trailing text', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({ deps: { fetch: fetchSpy as never } });
    const result = await harness.invoke('   STATUS   ignored-tail  ');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/credential/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('/omnara status', () => {
  it('reports unconfigured credentials without API calls or masked previews', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/OMNARA_TOKEN/);
    expect(result.text ?? '').toMatch(/writable: true/);
    expect(result.text ?? '').toMatch(/not authenticated/i);
    expect(result.text ?? '').toContain('Pending logins: none');
    expect(result.text ?? '').toContain('/omnara login → /omnara poll');
    expect(result.text ?? '').toContain('ask auto-denied');
    expect(result.text ?? '').toContain('/omnara login → approve in browser → /omnara poll');
    expect(result.text ?? '').not.toContain('permissionMode: allow-all');
    expect(result.text ?? '').toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(result.text ?? '').toContain('ctx.credentials');
    expect(result.text ?? '').not.toContain(MASKED);
    expect(result.text ?? '').not.toContain('omnara_pat_v1_masked');
    expect(spy).not.toHaveBeenCalled();
  });

  it('surfaces safe ordered pending login metadata in status text', async () => {
    let counter = 0;
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => `login_status_${++counter}` },
    });
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: NOW + 60_000,
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Pending logins (1):');
    expect(text).toContain('login_status_1');
    expect(text).toContain(new Date(NOW + 60_000).toISOString());
    expect(text).toContain('/omnara poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('reports authenticated user metadata, source, writable, and orgs without secrets', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    const text = result.text;
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toMatch(/writable: true/);
    expect(text).toMatch(/source: env/);
    expect(text).toMatch(/authenticated/i);
    expect(text).toContain('user@example.test');
    expect(text).toContain('Test Org (owner)');
    expect(text).not.toContain('Sign-in help:');
    expect(text).not.toContain('ask auto-denied');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).not.toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).not.toContain('ctx.credentials');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(PAT.slice(0, 12));
    expect(text).not.toContain(MASKED);
  });

  it('redacts tokens echoed by upstream profile fields in status text', async () => {
    const echoBody = {
      user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: `Test ${PAT}` },
      orgs: [{ id: ORG_A, name: `Org ${PAT}`, role: 'owner', created_at: '2026-01-01T00:00:00Z' }],
    };
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(echoBody));
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('redacts secrets returned by the status flow before rendering', async () => {
    const harness = createCommandHarness();
    vi.spyOn(harness.service, 'checkStatus').mockResolvedValueOnce({
      configured: true,
      authenticated: true,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      source: `env ${MASKED}`,
      principalKind: 'user',
      user: { id: 'usr_a', email: 'user@example.test', displayName: `Test ${PAT}` },
      orgs: [{ id: ORG_A, name: `Org ${PAT}`, role: 'owner' }],
      pendingLogins: [],
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain('Sign-in help:');
    expect(text).not.toContain('ask auto-denied');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('reports 403 org-key credentials as authenticated restricted principals without leaking the key', async () => {
    const orgKey = 'omnara_org_v1_OrgKeySecretSentinel';
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'forbidden', error_description: 'org keys cannot access /me' }, 403),
    );
    const harness = createCommandHarness({
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/authenticated/i);
    expect(result.text ?? '').toMatch(/organization API key|restricted principal/i);
    expect(result.text ?? '').not.toMatch(/not authenticated/i);
    expect(result.text ?? '').not.toContain(orgKey);
    expect(result.text ?? '').not.toContain('OrgKeySecretSentinel');
  });

  it('reports 401 credentials as expired/revoked without leaking the token', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'unauthorized', error_description: 'token rejected' }, 401),
    );
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/401|expired|revoked/i);
    expect(result.text ?? '').not.toContain(PAT);
  });

  it('returns a redacted error when the status flow throws', async () => {
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
    });
    harness.fake.spies.describe.mockRejectedValueOnce(
      new Error(`describe failed Bearer ${PAT} ${MASKED}`),
    );
    const result = await harness.invoke('status');
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toContain('[REDACTED]');
    expect(result.text ?? '').not.toContain(PAT);
    expect(result.text ?? '').not.toContain(MASKED);
  });

  it('bounds rendered status text by maxRenderTextChars', async () => {
    const harness = createCommandHarness({
      config: Config({ maxRenderTextChars: 32 }),
      stored: { value: PAT, source: 'env' },
    });
    const result = await harness.invoke('status');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(32);
    expect(text).toContain('[truncated]');
  });
});

describe('/omnara login', () => {
  it('starts a device login, writes a pending session, and renders code, both URIs, expiry, id, and poll hint', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      config: Config({ credentialRefName: 'OMNARA_TOKEN' }),
      deps: { ...startDeps(), fetch: fetchSpy as never },
    });
    const result = await harness.invoke('login');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('ABCD-EFGH');
    expect(text).toContain('https://app.omnara.com/device?user_code=ABCD-EFGH');
    expect(text).toContain('https://app.omnara.com/device');
    const lines = text.split('\n');
    const completeUri = 'https://app.omnara.com/device?user_code=ABCD-EFGH';
    const fallbackUri = 'https://app.omnara.com/device';
    const markdownLine = `[Approve Omnara login](${completeUri})`;
    expect(markdownLine).toBe('[Approve Omnara login](https://app.omnara.com/device?user_code=ABCD-EFGH)');
    expect(lines).toContain(markdownLine);
    const markdownIndex = lines.indexOf(markdownLine);
    expect(markdownIndex).toBeGreaterThan(-1);
    expect(lines[markdownIndex + 1]).toBe(completeUri);
    expect(lines).toContain(completeUri);
    expect(lines).toContain(fallbackUri);
    expect(lines.filter((line) => line.includes(completeUri))).toEqual([markdownLine, completeUri]);
    expect(lines.filter((line) => line === completeUri)).toHaveLength(1);
    expect(lines.filter((line) => line === fallbackUri)).toHaveLength(1);
    expect(lines).toContain('ABCD-EFGH');
    expect(lines.filter((line) => line === 'ABCD-EFGH')).toHaveLength(1);
    expect(lines.some((line) => line.includes(completeUri) && line !== completeUri && line !== markdownLine)).toBe(false);
    expect(lines.some((line) => line.includes(fallbackUri) && line !== fallbackUri && line !== completeUri && line !== markdownLine)).toBe(false);
    expect(lines.some((line) => line.includes('ABCD-EFGH') && line !== completeUri && line !== 'ABCD-EFGH' && line !== markdownLine)).toBe(false);
    const expiresLine = lines.find((line) => line.includes(new Date(NOW + 600_000).toISOString()));
    expect(expiresLine).toBeDefined();
    expect(text).toContain('login_cmd');
    expect(text).toContain(`/omnara poll login_cmd`);
    expect(text).toContain('omnara_login_poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(harness.service.loginStore.size).toBe(1);
    expect(harness.service.loginStore.get('login_cmd')?.deviceCode).toBe(DEVICE_CODE);
  });

  it('renders a read-only warning when credentials are not writable', async () => {
    const harness = createCommandHarness({
      writable: false,
      deps: startDeps(),
    });
    const result = await harness.invoke('login');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/read-only/i);
    expect(result.text ?? '').toContain('OMNARA_TOKEN');
    expect(result.text ?? '').not.toContain(DEVICE_CODE);
  });

  it('redacts device codes echoed in login fields before rendering', async () => {
    const harness = createCommandHarness({
      deps: startDeps({
        startDeviceAuth: async (options) => ({
          deviceCode: DEVICE_CODE,
          userCode: `CODE-${DEVICE_CODE}`,
          verificationUri: `https://app.omnara.com/device?code=${DEVICE_CODE}`,
          verificationUriComplete: `https://app.omnara.com/device?user_code=${DEVICE_CODE}`,
          expiresInSeconds: 600,
          intervalSeconds: 5,
          tokenEndpoint: 'https://app.omnara.com/oauth/token',
          clientId: options.clientId,
        }),
      }),
    });
    const result = await harness.invoke('login');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toContain('[REDACTED]');
    expect(result.text ?? '').not.toContain(DEVICE_CODE);
    expect(result.text ?? '').not.toContain(PAT);
    expect(result.text ?? '').not.toContain(MASKED);
  });

  it('redacts device codes and tokens returned by the login flow before rendering', async () => {
    const unregister = registerEphemeralSecret(DEVICE_CODE);
    try {
      const harness = createCommandHarness();
      vi.spyOn(harness.service, 'startLogin').mockResolvedValueOnce({
        loginSessionId: 'login_raw',
        userCode: `CODE-${DEVICE_CODE}`,
        verificationUri: `https://app.omnara.com/device?code=${DEVICE_CODE}`,
        verificationUriComplete: `https://app.omnara.com/device?user_code=${DEVICE_CODE}&token=${PAT}`,
        expiresAt: new Date(NOW + 600_000).toISOString(),
        expiresInSeconds: 600,
        intervalSeconds: 5,
        writable: true,
        warning: `read-only ${MASKED}`,
      });
      const result = await harness.invoke('login');
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toContain('[REDACTED]');
      expect(text).not.toContain(DEVICE_CODE);
      expect(text).not.toContain(PAT);
      expect(text).not.toContain(MASKED);
    } finally {
      unregister();
    }
  });

  it('redacts errors thrown by login start and never throws', async () => {
    const unregister = registerEphemeralSecret(DEVICE_CODE);
    try {
      const harness = createCommandHarness({
        deps: startDeps({
          startDeviceAuth: async () => {
            throw new Error(`start failed Bearer ${PAT} ${MASKED} ${DEVICE_CODE}`);
          },
        }),
      });
      const result = await harness.invoke('login');
      expect(result.kind).toBe('error');
      expect(result.text ?? '').toContain('[REDACTED]');
      expect(result.text ?? '').not.toContain(PAT);
      expect(result.text ?? '').not.toContain(MASKED);
      expect(result.text ?? '').not.toContain(DEVICE_CODE);
    } finally {
      unregister();
    }
  });

  it('honors a pre-aborted signal without starting a login', async () => {
    const startDeviceAuth = vi.fn();
    const harness = createCommandHarness({
      deps: startDeps({ startDeviceAuth: startDeviceAuth as never }),
    });
    const controller = new AbortController();
    controller.abort();
    const result = await harness.invoke('login', controller.signal);
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
    expect(startDeviceAuth).not.toHaveBeenCalled();
    expect(harness.service.loginStore.size).toBe(0);
  });
});

describe('/omnara poll', () => {
  function addPending(
    harness: ReturnType<typeof createCommandHarness>,
    options: { expiresAt?: number; deviceCode?: string } = {},
  ): string {
    return harness.service.loginStore.add({
      deviceCode: options.deviceCode ?? DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: options.expiresAt ?? NOW + 600_000,
    });
  }

  it('hints to run /omnara login when no pending login exists without polling', async () => {
    const harness = createCommandHarness();
    const pollSpy = vi.spyOn(harness.service, 'pollLogin');
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toMatch(/no pending omnara login/i);
    expect(text).toContain('/omnara login');
    expect(text).toContain('/omnara poll');
    expect(text).not.toContain(DEVICE_CODE);
    expect(pollSpy).not.toHaveBeenCalled();
  });

  it('treats only expired pending logins as none after pruning them', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_expired_only' },
    });
    addPending(harness, { expiresAt: NOW - 1 });
    const pollSpy = vi.spyOn(harness.service, 'pollLogin');
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/no pending omnara login/i);
    expect(pollSpy).not.toHaveBeenCalled();
    expect(harness.service.loginStore.size).toBe(0);
  });

  it('auto-selects the sole non-expired pending login and maps pending results to poll hints', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_sole' },
    });
    const loginSessionId = addPending(harness);
    const controller = new AbortController();
    const pending = {
      status: 'pending' as const,
      loginSessionId,
      nextPollAfterSeconds: 5,
      expiresAt: new Date(NOW + 600_000).toISOString(),
    };
    const pollSpy = vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce(pending);
    const result = await harness.invoke('poll', controller.signal);
    expect(result.kind).toBe('success');
    expect(pollSpy).toHaveBeenCalledWith(harness.fake.ctx, loginSessionId, controller.signal);
    const text = result.text ?? '';
    expect(text).toMatch(/pending/i);
    expect(text).toContain(loginSessionId);
    expect(text).toContain('5');
    expect(text).toContain(new Date(NOW + 600_000).toISOString());
    expect(text).toContain(`/omnara poll ${loginSessionId}`);
    expect(text).toContain('omnara_login_poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('lists every pending session with ISO expiry and never guesses when multiple are active', async () => {
    let counter = 0;
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => `login_multi_${++counter}` },
    });
    const late = addPending(harness, { expiresAt: NOW + 120_000 });
    const early = addPending(harness, { expiresAt: NOW + 30_000 });
    const pollSpy = vi.spyOn(harness.service, 'pollLogin');
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toMatch(/multiple pending omnara logins/i);
    expect(text).toContain('login_multi_1');
    expect(text).toContain('login_multi_2');
    expect(text).toContain(new Date(NOW + 120_000).toISOString());
    expect(text).toContain(new Date(NOW + 30_000).toISOString());
    expect(text).toMatch(/pass one/i);
    expect(text).toContain('/omnara poll <loginSessionId>');
    expect(text.indexOf(early)).toBeLessThan(text.indexOf(late));
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(pollSpy).not.toHaveBeenCalled();
  });

  it('polls an explicitly passed session id (trimmed) even when multiple are pending', async () => {
    let counter = 0;
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => `login_explicit_${++counter}` },
    });
    addPending(harness, { expiresAt: NOW + 120_000 });
    const chosen = addPending(harness, { expiresAt: NOW + 60_000 });
    const pending = {
      status: 'pending' as const,
      loginSessionId: chosen,
      nextPollAfterSeconds: 5,
      expiresAt: new Date(NOW + 60_000).toISOString(),
    };
    const pollSpy = vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce(pending);
    const result = await harness.invoke(`poll   ${chosen}   `);
    expect(result.kind).toBe('success');
    expect(pollSpy).toHaveBeenCalledWith(harness.fake.ctx, chosen, expect.any(AbortSignal));
    expect(result.text ?? '').toContain(`/omnara poll ${chosen}`);
  });

  it('maps authenticated poll results with user, orgs, stored source, and revocation note', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_auth' },
    });
    const loginSessionId = addPending(harness);
    vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce({
      status: 'authenticated',
      storedSource: 'file',
      user: { id: 'usr_a', email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_A, name: 'Test Org', role: 'owner' }],
    });
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara login complete');
    expect(text).toContain('source: file');
    expect(text).toContain('user@example.test');
    expect(text).toContain('Test Org');
    expect(text).toContain('dashboard');
    expect(text).toContain('omnara_tokens(action: "revoke")');
    expect(text).not.toContain('revokePersonalAccessToken');
    expect(text).not.toContain(loginSessionId);
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it.each(['access_denied', 'expired_token'] as const)(
    'maps terminal %s outcomes to a bounded redacted result',
    async (status) => {
      const harness = createCommandHarness({
        deps: { now: () => NOW, generateId: () => `login_${status}` },
      });
      const loginSessionId = addPending(harness);
      const message = `terminal ${status} Bearer ${PAT}`;
      vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce({
        status,
        loginSessionId,
        message,
      });
      const result = await harness.invoke('poll');
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toContain(status === 'access_denied' ? 'denied' : 'expired');
      expect(text).not.toContain(PAT);
      expect(text).not.toContain(DEVICE_CODE);
      expect(text).not.toContain(MASKED);
    },
  );

  it('maps single-flight poll errors to a redacted error result', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_busy' },
    });
    addPending(harness);
    vi.spyOn(harness.service, 'pollLogin').mockRejectedValueOnce(
      new AuthFlowError(
        'login_poll_in_flight',
        `A poll is already running for this login session. Wait for it to finish before polling again. Bearer ${PAT} ${MASKED} ${DEVICE_CODE}`,
      ),
    );
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/already running/i);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
    expect(text).not.toContain(DEVICE_CODE);
  });

  it.each([
    ['not-a-session', 'not-a-session'],
    ['login_bad!', 'login_bad!'],
    ['login_a extra', 'login_a extra'],
  ])('rejects malformed explicit loginSessionId %j without calling pollLogin', async (_label, arg) => {
    const harness = createCommandHarness();
    const pollSpy = vi.spyOn(harness.service, 'pollLogin');
    const result = await harness.invoke(`poll ${arg}`);
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/invalid|one loginSessionId|malformed/i);
    expect(text).toContain('/omnara login');
    expect(text).not.toContain(arg);
    expect(pollSpy).not.toHaveBeenCalled();
  });

  it('does not echo a token-shaped explicit loginSessionId in the malformed-id error', async () => {
    const harness = createCommandHarness();
    const result = await harness.invoke(`poll ${PAT}`);
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/invalid/i);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
    expect(text).not.toContain(DEVICE_CODE);
  });

  it('returns a clear redacted error for an unknown or expired explicit session id', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_expired' },
    });
    addPending(harness, { expiresAt: NOW - 1 });
    const result = await harness.invoke('poll login_expired');
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/not found or has expired/i);
    expect(text).toContain('/omnara login');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('returns an abort error and preserves the pending session when aborted mid-poll', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_abort_mid' },
    });
    const loginSessionId = addPending(harness);
    const controller = new AbortController();
    vi.spyOn(harness.service, 'pollLogin').mockImplementationOnce(async () => {
      controller.abort();
      return {
        status: 'pending',
        loginSessionId,
        nextPollAfterSeconds: 5,
        expiresAt: new Date(NOW + 600_000).toISOString(),
      };
    });
    const result = await harness.invoke('poll', controller.signal);
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/abort/i);
    expect(text).toMatch(/preserved/i);
    expect(text).not.toContain(DEVICE_CODE);
    expect(harness.service.loginStore.get(loginSessionId)?.deviceCode).toBe(DEVICE_CODE);
  });

  it('bounds poll output by maxRenderTextChars with a truncation marker', async () => {
    const harness = createCommandHarness({
      config: Config({ maxRenderTextChars: 64 }),
      deps: { now: () => NOW, generateId: () => 'login_long' },
    });
    addPending(harness);
    vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce({
      status: 'authenticated',
      storedSource: 'file',
      user: { id: 'usr_a', email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_A, name: 'Test Org', role: 'owner' }],
    });
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(64);
    expect(text).toContain('[truncated]');
  });

  it('redacts secrets echoed in poll result fields', async () => {
    const harness = createCommandHarness({
      deps: { now: () => NOW, generateId: () => 'login_echo' },
    });
    addPending(harness);
    vi.spyOn(harness.service, 'pollLogin').mockResolvedValueOnce({
      status: 'authenticated',
      storedSource: `file ${MASKED}`,
      user: { id: 'usr_a', email: 'user@example.test', displayName: `Test ${PAT}` },
      orgs: [{ id: ORG_A, name: `Org ${PAT}`, role: 'owner' }],
    });
    const result = await harness.invoke('poll');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
    expect(text).not.toContain(DEVICE_CODE);
  });
  it('returns bounded redacted authenticated output when post-token profile lookup hangs', async () => {
    const harness = createCommandHarness({
      config: Config({ maxPollWaitMs: 30 }),
      deps: {
        now: () => NOW,
        generateId: () => 'login_hung_profile',
        pollDeviceAuthToken: async () => PAT,
        getCurrentUser: async () => await new Promise<never>(() => {}),
      },
    });
    addPending(harness);
    const started = Date.now();
    const result = await harness.invoke('poll');
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1_000);
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara login complete');
    expect(text).toContain('source: file');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(MASKED);
    expect(harness.service.loginStore.size).toBe(0);
  });

  it('normalizes an invalid device-login expiry on login and keeps status/poll safe', async () => {
    const harness = createCommandHarness({
      deps: startDeps({
        startDeviceAuth: async (options) => ({
          deviceCode: DEVICE_CODE,
          userCode: 'BAD-EXPIRY',
          verificationUri: 'https://app.omnara.com/device',
          verificationUriComplete: 'https://app.omnara.com/device?user_code=BAD-EXPIRY',
          expiresInSeconds: 1e15,
          intervalSeconds: 5,
          tokenEndpoint: 'https://app.omnara.com/oauth/token',
          clientId: options.clientId,
        }),
      }),
    });
    const login = await harness.invoke('login');
    expect(login.kind).toBe('error');
    expect(login.text ?? '').toMatch(/invalid device-login expiry/i);
    expect(login.text ?? '').not.toContain(DEVICE_CODE);
    expect(harness.service.loginStore.size).toBe(0);

    const status = await harness.invoke('status');
    expect(status.kind).toBe('success');
    expect(status.text ?? '').toContain('Pending logins: none');
    const poll = await harness.invoke('poll');
    expect(poll.kind).toBe('success');
    expect(poll.text ?? '').toMatch(/no pending omnara login/i);
  });
});

describe('/omnara logout', () => {
  it('removes the credential, clears pending logins, and renders the revocation note', async () => {
    const harness = createCommandHarness({ stored: { value: PAT, source: 'env' } });
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: NOW + 60_000,
    });
    const result = await harness.invoke('logout');
    expect(result.kind).toBe('success');
    const text = result.text;
    expect(text).toContain('Removed the host credential');
    expect(text).toContain('Pending logins cleared: 1');
    expect(text).toContain('dashboard');
    expect(text).toContain('omnara_tokens(action: "revoke")');
    expect(text).not.toContain('revokePersonalAccessToken');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
    expect(text).not.toContain(DEVICE_CODE);
    expect(harness.fake.spies.unset).toHaveBeenCalledTimes(1);
    expect(harness.service.loginStore.size).toBe(0);
  });

  it('redacts secrets returned by the logout flow before rendering', async () => {
    const harness = createCommandHarness();
    vi.spyOn(harness.service, 'logout').mockResolvedValueOnce({
      status: 'logged_out',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLoginsCleared: 0,
      revokedRemotely: false,
      note: `Removed token Bearer ${PAT} and ${MASKED}`,
    });
    const result = await harness.invoke('logout');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('redacts logout failures and still clears pending logins', async () => {
    const harness = createCommandHarness({ stored: { value: PAT, source: 'env' } });
    harness.fake.spies.unset.mockRejectedValueOnce(
      new Error(`unset failed Bearer ${PAT} ${MASKED} Bearer ${PAT2}`),
    );
    const result = await harness.invoke('logout');
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toContain('[REDACTED]');
    expect(result.text ?? '').not.toContain(PAT);
    expect(result.text ?? '').not.toContain(PAT2);
    expect(result.text ?? '').not.toContain(MASKED);
  });

  it('honors a pre-aborted signal without unsetting', async () => {
    const harness = createCommandHarness({ stored: { value: PAT, source: 'env' } });
    const controller = new AbortController();
    controller.abort();
    const result = await harness.invoke('logout', controller.signal);
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
    expect(harness.fake.spies.unset).not.toHaveBeenCalled();
  });
});

describe('/omnara watches', () => {
  it('prints a clear no-watches message with a zero summary when nothing is watched', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({ deps: { fetch: fetchSpy as never } });
    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toContain('Omnara watches (0):');
    expect(result.text ?? '').toMatch(/no omnara watches/i);
    expect(result.text ?? '').toContain('omnara_watch_agent');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.service.listWatches()).toEqual([]);
  });

  it('lists live and retained watches with status, sequence, buffer, and interaction fields', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createCommandHarness({
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    const hub = harness.service.streamHub;
    hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa', agentId: AGT_A });
    hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa', agentId: AGT_B });
    await flush();

    fakeStream.stream(0).emitConnection({ state: 'connected', reconnected: false });
    fakeStream.stream(0).push(inputEvent(5));
    fakeStream.stream(0).push(toolCallUpdate('running', { id: INT_A, interaction_kind: 'question', state: 'open' }));
    fakeStream.stream(1).push(inputEvent(7));
    await flush();
    await flush();
    hub.stopWatch(AGT_B);

    const entries = harness.service.listWatches();
    expect(entries.map((entry) => entry.agentId)).toEqual([AGT_A, AGT_B]);
    expect(entries[0]).toMatchObject({
      agentId: AGT_A,
      active: true,
      connectionState: 'connected',
      lastSavedSequence: 5,
      bufferedEvents: 1,
      pendingInteraction: true,
    });
    expect(entries[1]).toMatchObject({
      agentId: AGT_B,
      active: false,
      connectionState: 'stopped',
      lastSavedSequence: 7,
      bufferedEvents: 1,
      pendingInteraction: false,
    });
    expect(entries[0]?.wakeMode).toBeUndefined();

    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara watches (1 active, 1 retained):');
    expect(text).toContain('Active:');
    expect(text).toContain('Retained snapshots (no open stream or auto-wake):');
    expect(text).toContain(AGT_A);
    expect(text).toContain(AGT_B);
    expect(text).toMatch(/active/i);
    expect(text).toMatch(/connected/i);
    expect(text).toMatch(/retained/i);
    expect(text).toMatch(/stopped/i);
    expect(text).not.toMatch(/not_started/i);
    expect(text).toContain('lastSavedSequence: 5');
    expect(text).toContain('lastSavedSequence: 7');
    expect(text).toContain('bufferedEvents: 1');
    expect(text).toMatch(/pending/i);
    harness.service.dispose();
  });

  it('groups retained-only snapshots as 0 active and 2 retained with copy-friendly fields and honesty note', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchSpy as never,
      },
    });
    const hub = harness.service.streamHub;
    for (const id of [AGT_A, AGT_B]) {
      hub.startWatch({
        client: {} as never,
        orgId: ORG_A,
        projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        agentId: id,
      });
    }
    await flush();
    fakeStream.stream(0).push(inputEvent(3));
    fakeStream.stream(1).push(inputEvent(4));
    await flush();
    hub.stopWatch(AGT_A);
    hub.stopWatch(AGT_B);
    expect(clock.pending()).toBe(0);

    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara watches (0 active, 2 retained):');
    expect(text).not.toContain('Active:');
    expect(text).toContain('Retained snapshots (no open stream or auto-wake):');
    expect(text).toContain(AGT_A);
    expect(text).toContain(AGT_B);
    expect(text).toContain('retained, connection: stopped');
    expect(text).toContain('lastSavedSequence: 3');
    expect(text).toContain('lastSavedSequence: 4');
    expect(text).toContain('bufferedEvents: 1');
    expect(text).toContain('pendingInteraction: false');
    expect(text).not.toMatch(/not_started/i);
    expect(text.length).toBeLessThanOrEqual(Config({}).maxRenderTextChars);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('includes paused wake mode and redacts secrets in agent IDs and pause reasons', async () => {
    const secretAgentId = `agt_${PAT}`;
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createCommandHarness({
      config: Config({ notifyDebounceMs: 0, maxAutoWakesPerHour: 30 }),
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    const hub = harness.service.streamHub;
    hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa', agentId: secretAgentId });
    const agent = fakeAgent('dsh_agent_1');
    agent.inject.mockImplementation(() => {
      throw new Error(`delivery failed Bearer ${PAT}`);
    });
    harness.service.wakeBridge.arm({ agentId: secretAgentId, mode: 'inject', agent });
    harness.service.wakeBridge.handleSignal({
      agentId: secretAgentId,
      kind: 'model_output',
      sequence: 1,
      afterSequence: 0,
      summary: `summary ${PAT}`,
      stopReason: 'end_turn',
    });

    const entries = harness.service.listWatches();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      active: true,
      wakeMode: 'inject',
      wakePaused: true,
    });
    expect(entries[0]?.wakePausedReason).toContain('[REDACTED]');
    expect(entries[0]?.agentId).not.toContain(PAT);
    expect(JSON.stringify(entries)).not.toContain(PAT);

    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    expect(result.text ?? '').toMatch(/inject/i);
    expect(result.text ?? '').toMatch(/paused/i);
    expect(result.text ?? '').toContain('[REDACTED]');
    expect(result.text ?? '').not.toContain(PAT);
    harness.service.dispose();
  });

  it('lists errored watches with redacted status and omits lastError details', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createCommandHarness({
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    harness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      agentId: AGT_A,
    });
    await flush();
    fakeStream.stream(0).fail(new Error(`stream failed with Bearer ${PAT}`));
    await flush();
    await flush();

    const entries = harness.service.listWatches();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      agentId: AGT_A,
      active: false,
      connectionState: 'error',
      lastSavedSequence: 0,
      bufferedEvents: 0,
      pendingInteraction: false,
    });
    expect('lastError' in (entries[0] ?? {})).toBe(false);
    expect(JSON.stringify(entries)).not.toContain('lastError');
    expect(JSON.stringify(entries)).not.toContain(PAT);

    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara watches (0 active, 0 retained, 1 errored):');
    expect(text).toContain('Errored watches (no open stream; last stream errored):');
    expect(text).toContain('errored, connection: error');
    expect(text).not.toContain('retained, connection: error');
    expect(text).not.toContain('Retained snapshots');
    expect(text).not.toContain('lastError');
    expect(text).not.toContain(PAT);
    harness.service.dispose();
  });

  it('separates active, retained stopped, and errored watches without mislabeling errors as retained', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createCommandHarness({
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    const hub = harness.service.streamHub;
    for (const id of [AGT_A, AGT_B, AGT_X]) {
      hub.startWatch({
        client: {} as never,
        orgId: ORG_A,
        projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        agentId: id,
      });
    }
    await flush();
    fakeStream.stream(0).push(inputEvent(1));
    fakeStream.stream(1).push(inputEvent(2));
    await flush();
    hub.stopWatch(AGT_B);
    fakeStream
      .stream(2)
      .fail(new Error(`stream failed with Bearer ${PAT}`));
    await flush();
    await flush();

    const entries = harness.service.listWatches();
    expect(entries.find((entry) => entry.agentId === AGT_B)).toMatchObject({
      active: false,
      connectionState: 'stopped',
    });
    expect(entries.find((entry) => entry.agentId === AGT_X)).toMatchObject({
      active: false,
      connectionState: 'error',
    });

    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('Omnara watches (1 active, 1 retained, 1 errored):');
    expect(text).toContain('Active:');
    expect(text).toContain('Retained snapshots (no open stream or auto-wake):');
    expect(text).toContain('Errored watches (no open stream; last stream errored):');
    expect(text).toContain(`${AGT_A}, active, connection: connecting`);
    expect(text).toContain(`${AGT_B}, retained, connection: stopped`);
    expect(text).toContain(`${AGT_X}, errored, connection: error`);
    expect(text).not.toContain(`${AGT_X}, retained, connection: error`);
    expect(text).not.toContain('lastError');
    expect(text).not.toContain(PAT);
    harness.service.dispose();
  });

  it('bounds watches output by maxRenderTextChars', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const harness = createCommandHarness({
      config: Config({ maxRenderTextChars: 64 }),
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    for (const id of [AGT_A, AGT_B]) {
      harness.service.streamHub.startWatch({
        client: {} as never,
        orgId: ORG_A,
        projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        agentId: id,
      });
    }
    const result = await harness.invoke('watches');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(64);
    expect(text).toContain('[truncated]');
    harness.service.dispose();
  });

  it('returns an error when listing watches is pre-aborted', async () => {
    const harness = createCommandHarness();
    const controller = new AbortController();
    controller.abort();
    const result = await harness.invoke('watches', controller.signal);
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
  });
});

describe('/omnara signal forwarding and redacted errors', () => {
  it('forwards the invocation signal to status, login, and logout service flows', async () => {
    const harness = createCommandHarness();
    const controller = new AbortController();
    const signal = controller.signal;
    const statusSpy = vi.spyOn(harness.service, 'checkStatus').mockResolvedValue({
      configured: false,
      authenticated: false,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      reason: 'unconfigured',
      pendingLogins: [],
    });
    const loginSpy = vi.spyOn(harness.service, 'startLogin').mockResolvedValue({
      loginSessionId: 'login_cmd',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://app.omnara.com/device',
      verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
      expiresAt: new Date(NOW + 600_000).toISOString(),
      expiresInSeconds: 600,
      intervalSeconds: 5,
      writable: true,
    });
    const logoutSpy = vi.spyOn(harness.service, 'logout').mockResolvedValue({
      status: 'logged_out',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLoginsCleared: 0,
      revokedRemotely: false,
      note: 'done',
    });
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: NOW + 60_000,
    });
    const pollSpy = vi.spyOn(harness.service, 'pollLogin').mockResolvedValue({
      status: 'pending',
      loginSessionId: 'login_cmd',
      nextPollAfterSeconds: 5,
      expiresAt: new Date(NOW + 60_000).toISOString(),
    });

    expect((await harness.invoke('status', signal)).kind).toBe('success');
    expect(statusSpy).toHaveBeenCalledWith(harness.fake.ctx, signal);
    expect((await harness.invoke('login', signal)).kind).toBe('success');
    expect(loginSpy).toHaveBeenCalledWith(harness.fake.ctx, signal);
    expect((await harness.invoke('poll', signal)).kind).toBe('success');
    expect(pollSpy).toHaveBeenCalledWith(harness.fake.ctx, 'login_cmd', signal);
    expect((await harness.invoke('logout', signal)).kind).toBe('success');
    expect(logoutSpy).toHaveBeenCalledWith(harness.fake.ctx, signal);
  });

  it.each(['status', 'login', 'poll', 'logout'])('pre-aborted %s returns an abort error without calling service flows', async (subcommand) => {
    const harness = createCommandHarness();
    const statusSpy = vi.spyOn(harness.service, 'checkStatus');
    const loginSpy = vi.spyOn(harness.service, 'startLogin');
    const pollSpy = vi.spyOn(harness.service, 'pollLogin');
    const logoutSpy = vi.spyOn(harness.service, 'logout');
    const controller = new AbortController();
    controller.abort();
    const result = await harness.invoke(subcommand, controller.signal);
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
    expect(statusSpy).not.toHaveBeenCalled();
    expect(loginSpy).not.toHaveBeenCalled();
    expect(pollSpy).not.toHaveBeenCalled();
    expect(logoutSpy).not.toHaveBeenCalled();
  });

  it('normalizes thrown non-Error values and bounds redacted error text', async () => {
    const harness = createCommandHarness({ config: Config({ maxRenderTextChars: 64 }) });
    vi.spyOn(harness.service, 'checkStatus').mockRejectedValueOnce(
      `boom Bearer ${PAT} ${'x'.repeat(200)}`,
    );
    const result = await harness.invoke('status');
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toContain('[REDACTED]');
    expect(text).toContain('[truncated]');
    expect(text.length).toBeLessThanOrEqual(64);
    expect(text).not.toContain(PAT);
  });

  it('renders AbortError thrown mid-flow as a redacted error', async () => {
    const harness = createCommandHarness();
    const abortError = new Error(`Operation aborted Bearer ${PAT}`);
    abortError.name = 'AbortError';
    vi.spyOn(harness.service, 'checkStatus').mockRejectedValueOnce(abortError);
    const result = await harness.invoke('status');
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
    expect(result.text ?? '').not.toContain(PAT);
  });

  it('does not register any extra model tool when mounted with commands', async () => {
    const ctx = new Context();
    const tools: Array<{ name: string }> = [];
    ctx.provide('tools', {
      register(tool: { name: string }): () => void {
        tools.push(tool);
        return () => {};
      },
    });
    const fake = createFakeCredentials();
    ctx.provide('credentials', fake.ctx.credentials);
    const register = vi.fn(() => vi.fn());
    ctx.provide('commands', { register } as never);
    const plugin = { name, inject, Config: exportedConfig, apply };
    const fiber = (await ctx.plugin(plugin as never, {} as never)) as unknown as {
      dispose(): Promise<void>;
    };
    await flush();
    expect(tools).toHaveLength(26);
    expect(tools.some((tool) => tool.name === 'omnara')).toBe(false);
    expect(register).toHaveBeenCalledTimes(1);
    await fiber.dispose();
  });
});

describe('real CommandRuntime contract', () => {
  it('registers, lists, executes, rejects attachments, and disposes through a real CommandRuntime', async () => {
    const ctx = new Context();
    const runtime = new CommandRuntime(ctx);
    const harness = createCommandHarness();
    const dispose = runtime.register(
      buildOmnaraCommand(harness.fake.ctx as never, harness.config, harness.service),
    );
    const appends: Array<{ type: string; data: unknown }> = [];
    const agent = {
      id: 'dsh_agent_1',
      session: {
        append: vi.fn((type: string, data: unknown) => {
          appends.push({ type, data });
          return { type, data };
        }),
      },
    } as unknown as CommandInvocation['agent'];
    const signal = new AbortController().signal;

    expect(parseCommand('/omnara status')).toEqual({ name: 'omnara', rawInput: ' status' });
    expect(runtime.list(agent).map((descriptor) => descriptor.name)).toContain('omnara');
    expect(runtime.find(agent, 'omnara')?.name).toBe('omnara');

    const statusSpy = vi.spyOn(harness.service, 'checkStatus');
    const execution = await runtime.execute(agent, '/omnara status', [], signal);
    expect(execution?.result.kind).toBe('success');
    expect(execution?.result.text ?? '').toContain('OMNARA_TOKEN');
    expect(statusSpy).toHaveBeenCalledTimes(1);
    expect(appends.map((entry) => entry.type)).toEqual(['command/run', 'command/done']);
    expect(appends[0]?.data).toMatchObject({
      commandId: execution?.commandId,
      name: 'omnara',
      args: ' status',
      source: { kind: 'user' },
    });
    expect(appends[1]?.data).toMatchObject({
      commandId: execution?.commandId,
      kind: 'success',
      text: execution?.result.text,
    });

    appends.length = 0;
    statusSpy.mockClear();
    const rejected = await runtime.execute(
      agent,
      '/omnara status',
      [{ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' } as never],
      signal,
    );
    expect(rejected?.result).toEqual({
      kind: 'error',
      text: '/omnara does not accept attachments',
    });
    expect(statusSpy).not.toHaveBeenCalled();
    expect(appends.map((entry) => entry.type)).toEqual(['command/run', 'command/done']);
    expect(appends[1]?.data).toMatchObject({
      kind: 'error',
      text: '/omnara does not accept attachments',
    });

    dispose();
    expect(runtime.find(agent, 'omnara')).toBeUndefined();
    expect(runtime.list(agent).some((descriptor) => descriptor.name === 'omnara')).toBe(false);
  });
});


describe('v0.4.0 /omnara projects command', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  function projectList(items: Array<{ id: string; name: string }>, next: string | null = null) {
    return {
      data: items.map((item) => ({
        id: item.id,
        org_id: ORG_A,
        name: item.name,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
        access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
      })),
      next_cursor: next,
    };
  }
  function userWith(orgs: Array<{ id: string; name: string; role: string }>) {
    return {
      user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
      orgs: orgs.map((org) => ({ ...org, created_at: NOW_ISO })),
    };
  }

  it('requires authentication with a clear sign-in hint and makes no request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(userWith([])));
    const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
    const result = await harness.invoke('projects');
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/No Omnara credential/i);
    expect(text).toContain('/omnara login');
    expect(text).toContain('/omnara poll');
    expect(text).not.toContain(MASKED);
    expect(spy).not.toHaveBeenCalled();
  });

  it('lists visible orgs/projects and marks active defaults from config, session, and auto', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(
          projectList([
            { id: PROJ_A, name: 'Alpha project' },
            { id: PROJ_B, name: 'Beta project' },
          ]),
        );
      }
      throw new Error(`unexpected request ${pathname}`);
    });

    const autoHarness = createCommandHarness({
      config: Config({}),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    // One org + two projects: org source auto, project is ambiguous/unset.
    const autoResult = await autoHarness.invoke('projects');
    expect(autoResult.kind).toBe('success');
    let text = autoResult.text ?? '';
    expect(text).toContain(`Scope: org ${ORG_A} (source: auto), project unset (source: unset).`);
    expect(text).toContain(`- ${ORG_A} (Test Org) [active org: auto]`);
    expect(text).toContain(`- ${PROJ_A} (Alpha project)`);
    expect(text).toContain(`- ${PROJ_B} (Beta project)`);
    expect(text).not.toContain('[active project:');

    const configHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_B }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const configResult = await configHarness.invoke('projects');
    text = configResult.text ?? '';
    expect(text).toContain(`Scope: org ${ORG_A} (source: config), project ${PROJ_B} (source: config).`);
    expect(text).toContain(`- ${ORG_A} (Test Org) [active org: config]`);
    expect(text).toContain(`- ${PROJ_B} (Beta project) [active project: config]`);

    configHarness.service.setSessionScope({ orgId: ORG_A, projectId: PROJ_A });
    const sessionResult = await configHarness.invoke('projects');
    text = sessionResult.text ?? '';
    expect(text).toContain(`Scope: org ${ORG_A} (source: session), project ${PROJ_A} (source: session).`);
    expect(text).toContain(`- ${PROJ_A} (Alpha project) [active project: session]`);
    expect(text).not.toContain('[active project: config]');
    expect(requests.length).toBeGreaterThanOrEqual(6);
  });

  it('marks auto-selected project when the sole visible org has one project', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('projects');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain(`Scope: org ${ORG_A} (source: auto), project ${PROJ_A} (source: auto).`);
    expect(text).toContain(`[active org: auto]`);
    expect(text).toContain(`- ${PROJ_A} (Alpha project) [active project: auto]`);
  });

  it('handles generated project lists beyond one page with a bounded note', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        expect(searchParams.get('limit')).toBe('100');
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }], 'more'));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('projects');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain('more projects available');
    expect(text).toContain('Scope: org');
  });

  it('handles /me 403 org keys cleanly and uses an active configured org when present', async () => {
    const orgKey = 'omnara_org_v1_OrgKeyProjectsSentinel';
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse({ error: 'forbidden' }, 403);
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const noOrg = createCommandHarness({
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const noOrgResult = await noOrg.invoke('projects');
    expect(noOrgResult.kind).toBe('success');
    const noOrgText = noOrgResult.text ?? '';
    expect(noOrgText).toMatch(/403/);
    expect(noOrgText).toMatch(/organization API key|restricted principal/i);
    expect(noOrgText).toContain('Scope: org unset (source: unset), project unset (source: unset).');
    expect(noOrgText).toContain('defaultOrgId');
    expect(noOrgText).toContain('/omnara use');
    expect(noOrgText).not.toContain(orgKey);

    const withOrg = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const withOrgResult = await withOrg.invoke('projects');
    expect(withOrgResult.kind).toBe('success');
    const withOrgText = withOrgResult.text ?? '';
    expect(withOrgText).toContain(
      `Scope: org ${ORG_A} (source: config), project ${PROJ_A} (source: auto).`,
    );
    expect(withOrgText).toContain(`- ${PROJ_A} (Alpha project) [active project: auto]`);
    expect(withOrgText).not.toContain(orgKey);
  });

  it('redacts mocked secrets and keeps output bounded', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(
          userWith([{ id: ORG_A, name: `Org ${PAT}`, role: 'owner' }]),
        );
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: `Project ${PAT}` }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, maxRenderTextChars: 120 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('projects');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(120);
    expect(text).toContain('[truncated]');
    expect(text).not.toContain(PAT);
    expect(harness.fake.spies.set).not.toHaveBeenCalled();
    expect(harness.fake.spies.unset).not.toHaveBeenCalled();
  });
});

describe('v0.4.0 /omnara use session scope command', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  function projectList(items: Array<{ id: string; name: string }>) {
    return {
      data: items.map((item) => ({
        id: item.id,
        org_id: ORG_A,
        name: item.name,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
        access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
      })),
      next_cursor: null,
    };
  }
  function userWith(orgs: Array<{ id: string; name: string; role: string }>) {
    return {
      user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
      orgs: orgs.map((org) => ({ ...org, created_at: NOW_ISO })),
    };
  }

  it('validates explicit project/org live and saves in-memory session defaults across turns', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`use ${PROJ_A} ${ORG_A}`);
    expect(result.kind).toBe('success');
    expect(harness.service.getSessionScope()).toEqual({ orgId: ORG_A, projectId: PROJ_A });
    const text = result.text ?? '';
    expect(text).toContain(ORG_A);
    expect(text).toContain(PROJ_A);
    expect(text).toContain('source: session');
    expect(text).toContain('cordis.patch.yml');
    expect(text).not.toContain(PAT);
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects`,
    ]);
    expect(harness.fake.spies.set).not.toHaveBeenCalled();
    expect(harness.fake.spies.unset).not.toHaveBeenCalled();

    // Persists across turns/commands on the same host session.
    const projectsResult = await harness.invoke('projects');
    expect(projectsResult.text ?? '').toContain(
      `Scope: org ${ORG_A} (source: session), project ${PROJ_A} (source: session).`,
    );
    expect(harness.service.getSessionScope()).toEqual({ orgId: ORG_A, projectId: PROJ_A });

    const clear = await harness.invoke('use clear');
    expect(clear.kind).toBe('success');
    expect(clear.text ?? '').toMatch(/cleared/i);
    expect(harness.service.getSessionScope()).toEqual({});
  });

  it('resolves org from the active default, sole visible org, or a bounded matching-project scan', async () => {
    // Active config org (org-key 403 still validates project live).
    const orgKey = 'omnara_org_v1_OrgKeyUseSentinel';
    const configFetch = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') return jsonResponse({ error: 'forbidden' }, 403);
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const activeHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: configFetch.fetchImpl },
    });
    const activeResult = await activeHarness.invoke(`use ${PROJ_A}`);
    expect(activeResult.kind).toBe('success');
    expect(activeHarness.service.getSessionScope()).toEqual({ orgId: ORG_A, projectId: PROJ_A });
    expect(activeResult.text ?? '').not.toContain(orgKey);

    // Sole visible org.
    const soleFetch = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Solo Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const soleHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: soleFetch.fetchImpl },
    });
    expect((await soleHarness.invoke(`use ${PROJ_A}`)).kind).toBe('success');
    expect(soleHarness.service.getSessionScope()).toEqual({ orgId: ORG_A, projectId: PROJ_A });

    // Multiple visible orgs: scan projects and choose the one matching the project.
    const scanFetch = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(
          userWith([
            { id: ORG_A, name: 'Alpha Org', role: 'owner' },
            { id: ORG_B, name: 'Beta Org', role: 'owner' },
          ]),
        );
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      if (pathname === `/v1/orgs/${ORG_B}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_B, name: 'Beta project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const scanHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: scanFetch.fetchImpl },
    });
    const scanResult = await scanHarness.invoke(`use ${PROJ_B}`);
    expect(scanResult.kind).toBe('success');
    expect(scanHarness.service.getSessionScope()).toEqual({ orgId: ORG_B, projectId: PROJ_B });
  });

  it('rejects invalid, unknown, and ambiguous IDs with no state change and no secret echo', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({}));
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchSpy as never },
    });
    harness.service.setSessionScope({ orgId: ORG_A, projectId: PROJ_A });

    for (const raw of [
      'use',
      'use clear extra',
      `use ${PROJ_A} ${ORG_A} extra`,
      `use ${PAT}`,
      `use ${PROJ_A} ${PAT}`,
      'use bad!id',
    ]) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text ?? '', raw).not.toContain(PAT);
      expect(harness.service.getSessionScope(), raw).toEqual({
        orgId: ORG_A,
        projectId: PROJ_A,
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Explicit org not visible to /me.
    const notVisible = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const visibleHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: notVisible.fetchImpl },
    });
    const unknownOrg = await visibleHarness.invoke(`use ${PROJ_A} ${ORG_B}`);
    expect(unknownOrg.kind).toBe('error');
    expect(unknownOrg.text ?? '').toMatch(/not visible/i);
    expect(visibleHarness.service.getSessionScope()).toEqual({});
    expect(notVisible.requests.map((request) => new URL(request.url).pathname)).toEqual(['/v1/me']);

    // Project not visible in the resolved org.
    const missingProject = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const missingHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: missingProject.fetchImpl },
    });
    const unknownProject = await missingHarness.invoke(`use ${PROJ_B} ${ORG_A}`);
    expect(unknownProject.kind).toBe('error');
    expect(unknownProject.text ?? '').toMatch(/not visible/i);
    expect(missingHarness.service.getSessionScope()).toEqual({});

    // Project visible in multiple orgs during scan is ambiguous.
    const ambiguous = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(
          userWith([
            { id: ORG_A, name: 'Alpha Org', role: 'owner' },
            { id: ORG_B, name: 'Beta Org', role: 'owner' },
          ]),
        );
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects` || pathname === `/v1/orgs/${ORG_B}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Shared project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const ambiguousHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: ambiguous.fetchImpl },
    });
    const ambiguousResult = await ambiguousHarness.invoke(`use ${PROJ_A}`);
    expect(ambiguousResult.kind).toBe('error');
    const ambiguousText = ambiguousResult.text ?? '';
    expect(ambiguousText).toMatch(/multiple organizations/i);
    expect(ambiguousText).toContain(ORG_A);
    expect(ambiguousText).toContain(ORG_B);
    expect(ambiguousHarness.service.getSessionScope()).toEqual({});
  });

  it('requires explicit/default org for org-key credentials when /me is 403', async () => {
    const orgKey = 'omnara_org_v1_OrgKeyUseNoOrg';
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') return jsonResponse({ error: 'forbidden' }, 403);
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`use ${PROJ_A}`);
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).toMatch(/403/);
    expect(text).toMatch(/organization API key|org.*key/i);
    expect(text).toContain('/omnara use');
    expect(text).toContain('defaultOrgId');
    expect(text).not.toContain(orgKey);
    expect(harness.service.getSessionScope()).toEqual({});
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual(['/v1/me']);
  });

  it('honors abort signals without saving state', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const controller = new AbortController();
    controller.abort();
    const result = await harness.invoke(`use ${PROJ_A} ${ORG_A}`, controller.signal);
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);
    expect(harness.service.getSessionScope()).toEqual({});
    expect(spy).not.toHaveBeenCalled();
  });

  it('clears in-memory session scope on /omnara logout', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    expect((await harness.invoke(`use ${PROJ_A} ${ORG_A}`)).kind).toBe('success');
    expect(harness.service.getSessionScope()).toEqual({ orgId: ORG_A, projectId: PROJ_A });
    const logout = await harness.invoke('logout');
    expect(logout.kind).toBe('success');
    expect(logout.text ?? '').toMatch(/session scope cleared/i);
    expect(harness.service.getSessionScope()).toEqual({});
  });
});

describe('v0.4.0 /omnara status scope source', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  function projectList(items: Array<{ id: string; name: string }>) {
    return {
      data: items.map((item) => ({
        id: item.id,
        org_id: ORG_A,
        name: item.name,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
        access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
      })),
      next_cursor: null,
    };
  }
  function userWith(orgs: Array<{ id: string; name: string; role: string }>) {
    return {
      user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
      orgs: orgs.map((org) => ({ ...org, created_at: NOW_ISO })),
    };
  }

  it('prints scope source session/config/auto/unset and degrades gracefully on lookup failure', async () => {
    let failProjects = false;
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/me') {
        return jsonResponse(userWith([{ id: ORG_A, name: 'Test Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        if (failProjects) return jsonResponse({ error: 'boom' }, 500);
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const autoHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const auto = await autoHarness.invoke('status');
    expect(auto.kind).toBe('success');
    expect(auto.text ?? '').toContain(
      `Scope: org ${ORG_A} (source: auto), project ${PROJ_A} (source: auto).`,
    );

    const sessionHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_B }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    sessionHarness.service.setSessionScope({ orgId: ORG_B, projectId: PROJ_B });
    const session = await sessionHarness.invoke('status');
    expect(session.kind).toBe('success');
    expect(session.text ?? '').toContain(
      `Scope: org ${ORG_B} (source: session), project ${PROJ_B} (source: session).`,
    );

    const configHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const config = await configHarness.invoke('status');
    expect(config.kind).toBe('success');
    expect(config.text ?? '').toContain(
      `Scope: org ${ORG_A} (source: config), project ${PROJ_A} (source: auto).`,
    );

    failProjects = true;
    const degraded = await configHarness.invoke('status');
    expect(degraded.kind).toBe('success');
    expect(degraded.text ?? '').toContain(
      `Scope: org ${ORG_A} (source: config), project unset (source: unset).`,
    );

    const unauth = createCommandHarness();
    const unauthResult = await unauth.invoke('status');
    expect(unauthResult.kind).toBe('success');
    expect(unauthResult.text ?? '').toContain(
      'Scope: org unset (source: unset), project unset (source: unset).',
    );
  });
});

describe('v0.4.0 review round 1: login link safety, bounded /omnara use, projects caching', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz234567';
  const validOrgId = (index: number) => `org_${ID_CHARS[index % ID_CHARS.length]!.repeat(26)}`;
  const validProjId = (index: number) => `proj_${ID_CHARS[index % ID_CHARS.length]!.repeat(26)}`;
  function projectItems(ids: string[]) {
    return ids.map((id) => ({
      id,
      org_id: ORG_A,
      name: `Project ${id}`,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
      access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
    }));
  }
  function projectList(ids: string[], next: string | null = null) {
    return { data: projectItems(ids), next_cursor: next };
  }
  function userWith(orgs: Array<{ id: string; name: string; role: string }>) {
    return {
      user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
      orgs: orgs.map((org) => ({ ...org, created_at: NOW_ISO })),
    };
  }

  describe('unsafe approval URI handling', () => {
    const UNSAFE_URIS = [
      'https://app.omnara.com/device?user_code=x) [Click here](https://evil.test)',
      'https://app.omnara.com/device?user_code=x\nRun /omnara use evil',
      'https://app.omnara.com/device?user_code=x with space',
      'javascript:alert(1)',
      'http://app.omnara.com/device?user_code=x',
      'not a url',
      `https://app.omnara.com/device?user_code=${'a'.repeat(2_050)}`,
      'https://app.omnara.com/device?user_code=x\u2028evil',
      'https://app.omnara.com/device?user_code=x\u00a0evil',
      'https://app.omnara.com/device?user_code=x\u0085evil',
      'https://app.omnara.com/device?user_code=x\ufeffevil',
    ];

    it('omits Markdown/bare URI lines for unsafe verification URIs on /omnara login', async () => {
      for (const uri of UNSAFE_URIS) {
        const harness = createCommandHarness({
          stored: { value: PAT, source: 'env' },
          deps: startDeps({
            startDeviceAuth: async (options) => ({
              deviceCode: DEVICE_CODE,
              userCode: 'ABCD-EFGH',
              verificationUri: uri,
              verificationUriComplete: uri,
              expiresInSeconds: 600,
              intervalSeconds: 5,
              tokenEndpoint: 'https://app.omnara.com/oauth/token',
              clientId: options.clientId,
            }),
          }),
        });
        const result = await harness.invoke('login');
        expect(result.kind, uri).toBe('success');
        const text = result.text ?? '';
        expect(text, uri).not.toContain('[Approve Omnara login](');
        expect(text, uri).toContain('Approval link unavailable');
        expect(text, uri).toContain('Fallback link unavailable');
        expect(text, uri).not.toContain(uri);
        expect(text, uri).not.toContain('evil.test');
        expect(text, uri).not.toContain('javascript:');
        expect(text.split('\n'), uri).toContain('ABCD-EFGH');
        expect(text, uri).not.toContain('Run /omnara use evil');
        expect(text, uri).not.toContain(DEVICE_CODE);
        expect(text, uri).not.toContain(PAT);
      }
    });

    it('percent-encodes parentheses in the Markdown target while keeping the bare URI line', async () => {
      const complete = 'https://app.omnara.com/device?user_code=AB(CD)';
      const fallback = 'https://app.omnara.com/device';
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: startDeps({
          startDeviceAuth: async (options) => ({
            deviceCode: DEVICE_CODE,
            userCode: 'ABCD-EFGH',
            verificationUri: fallback,
            verificationUriComplete: complete,
            expiresInSeconds: 600,
            intervalSeconds: 5,
            tokenEndpoint: 'https://app.omnara.com/oauth/token',
            clientId: options.clientId,
          }),
        }),
      });
      const result = await harness.invoke('login');
      expect(result.kind).toBe('success');
      const lines = (result.text ?? '').split('\n');
      const markdownLine = '[Approve Omnara login](https://app.omnara.com/device?user_code=AB%28CD%29)';
      expect(lines).toContain(markdownLine);
      expect(lines[lines.indexOf(markdownLine) + 1]).toBe(complete);
      expect(lines).toContain(fallback);
      expect(lines).toContain('ABCD-EFGH');
    });
  });


    it('rejects unsafe user codes in /omnara login output and keeps labels', async () => {
      const unsafeCodes = [
        'ABCD-EFGH\n[Click here](https://evil.test)',
        'AB CD',
        '<script>alert(1)</script>',
        `A${'B'.repeat(64)}`,
      ];
      for (const userCode of unsafeCodes) {
        const harness = createCommandHarness({
          stored: { value: PAT, source: 'env' },
          deps: startDeps({
            startDeviceAuth: async (options) => ({
              deviceCode: DEVICE_CODE,
              userCode,
              verificationUri: 'https://app.omnara.com/device',
              verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
              expiresInSeconds: 600,
              intervalSeconds: 5,
              tokenEndpoint: 'https://app.omnara.com/oauth/token',
              clientId: options.clientId,
            }),
          }),
        });
        const result = await harness.invoke('login');
        expect(result.kind, userCode).toBe('success');
        const text = result.text ?? '';
        expect(text, userCode).not.toContain('evil.test');
        expect(text, userCode).not.toContain('<script>');
        expect(text, userCode).not.toContain('[Click here]');
        expect(text.split('\n'), userCode).not.toContain('[Click here](https://evil.test)');
        expect(text, userCode).toContain('Or enter this code:');
        expect(text, userCode).toContain('Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.');
        expect(text, userCode).toContain('Expires:');
        expect(text, userCode).toContain('Then run /omnara poll');
        expect(text, userCode).not.toContain(DEVICE_CODE);
        expect(text, userCode).not.toContain(PAT);
      }
    });
  describe('/omnara use bounded scans and partial failures', () => {
    it('reports a bounded-scan error instead of not-visible when a project listing is truncated', async () => {
      let projectCalls = 0;
      const seenLimits: string[] = [];
      const seenCursors: Array<string | null> = [];
      const { fetchImpl } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') {
          return jsonResponse(userWith([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
        }
        if (url.pathname === `/v1/orgs/${ORG_A}/projects`) {
          projectCalls += 1;
          seenLimits.push(url.searchParams.get('limit') ?? '');
          seenCursors.push(url.searchParams.get('cursor'));
          if (projectCalls > 5) throw new Error('unexpected page beyond cap');
          return jsonResponse(
            projectList(Array.from({ length: 100 }, () => PROJ_A), 'cur_next'),
          );
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`use ${PROJ_B}`);
      expect(result.kind).toBe('error');
      const text = result.text ?? '';
      expect(text).toContain('was not found within the first 500 projects scanned');
      expect(text).toContain('bounded scan truncated');
      expect(text).not.toMatch(/is not visible in organization/);
      expect(harness.service.getSessionScope()).toEqual({});
      expect(projectCalls).toBe(5);
      expect(seenLimits.every((value) => value === '100')).toBe(true);
      expect(seenCursors[0]).toBeNull();
      expect(seenCursors.slice(1).every((value) => value === 'cur_next')).toBe(true);
    });

    it('continues past a failed organization listing and succeeds from a matching organization', async () => {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') {
          return jsonResponse(
            userWith([
              { id: ORG_A, name: 'Alpha Org', role: 'owner' },
              { id: ORG_B, name: 'Beta Org', role: 'owner' },
            ]),
          );
        }
        if (url.pathname === `/v1/orgs/${ORG_A}/projects`) {
          return jsonResponse({ error: 'boom' }, 500);
        }
        if (url.pathname === `/v1/orgs/${ORG_B}/projects`) {
          return jsonResponse(projectList([PROJ_B]));
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`use ${PROJ_B}`);
      expect(result.kind).toBe('success');
      expect(harness.service.getSessionScope()).toEqual({ orgId: ORG_B, projectId: PROJ_B });
      const text = result.text ?? '';
      expect(text).toMatch(/Organization project listing failed for: .*org_/);
      expect(text).toContain(ORG_A);
      expect(requests.length).toBeLessThanOrEqual(5);
    });

    it('discloses the bounded org scan on success when more than 10 orgs are visible', async () => {
      const orgs = Array.from({ length: 11 }, (_, index) => ({
        id: validOrgId(index),
        name: `Org ${index}`,
        role: 'owner',
      }));
      let projectCalls = 0;
      const { fetchImpl } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse(userWith(orgs));
        if (url.pathname.endsWith('/projects')) {
          projectCalls += 1;
          if (url.pathname === `/v1/orgs/${orgs[0]!.id}/projects`) {
            return jsonResponse(projectList([PROJ_A]));
          }
          return jsonResponse(projectList([]));
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`use ${PROJ_A}`);
      expect(result.kind).toBe('success');
      expect(harness.service.getSessionScope()).toEqual({
        orgId: orgs[0]!.id,
        projectId: PROJ_A,
      });
      const text = result.text ?? '';
      expect(text).toContain('Only the first 10 of 11 organizations were checked to stay bounded.');
      expect(projectCalls).toBe(10);
    });

    it('reports failed and truncated organizations in zero-match scan errors', async () => {
      const orgs = Array.from({ length: 12 }, (_, index) => ({
        id: validOrgId(index),
        name: `Org ${index}`,
        role: 'owner',
      }));
      let truncatedCalls = 0;
      const { fetchImpl } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse(userWith(orgs));
        if (url.pathname === `/v1/orgs/${orgs[0]!.id}/projects`) {
          return jsonResponse({ error: 'boom' }, 500);
        }
        if (url.pathname === `/v1/orgs/${orgs[1]!.id}/projects`) {
          truncatedCalls += 1;
          return jsonResponse(
            projectList(Array.from({ length: 100 }, () => PROJ_A), 'cur_more'),
          );
        }
        if (url.pathname.endsWith('/projects')) return jsonResponse(projectList([]));
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`use ${PROJ_B}`);
      expect(result.kind).toBe('error');
      const text = result.text ?? '';
      expect(text).toContain(`Organization project listing failed for: ${orgs[0]!.id}`);
      expect(text).toContain(`Bounded project scan truncated for: ${orgs[1]!.id}`);
      expect(text).toContain('not found within the first 500 projects scanned');
      expect(text).toContain('Only the first 10 of 12 organizations were checked to stay bounded.');
      expect(text).toMatch(/was not found in any checked organization within the bounded scan/);
      expect(harness.service.getSessionScope()).toEqual({});
      expect(truncatedCalls).toBe(5);
    });
  });

  describe('/omnara projects caps and org-key caching', () => {
    it('bounds projects command to 20 organization project listings when 25 orgs are visible', async () => {
      const orgs = Array.from({ length: 25 }, (_, index) => ({
        id: validOrgId(index),
        name: `Org ${index}`,
        role: 'owner',
      }));
      let projectCalls = 0;
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse(userWith(orgs));
        if (url.pathname.endsWith('/projects')) {
          projectCalls += 1;
          return jsonResponse(projectList([]));
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke('projects');
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toContain('(5 more organizations not queried to stay bounded)');
      expect(projectCalls).toBe(20);
      expect(requests).toHaveLength(21);
    });

    it('bounds /omnara use scan to 10 orgs when 12 orgs have no matching project', async () => {
      const orgs = Array.from({ length: 12 }, (_, index) => ({
        id: validOrgId(index),
        name: `Org ${index}`,
        role: 'owner',
      }));
      let projectCalls = 0;
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse(userWith(orgs));
        if (url.pathname.endsWith('/projects')) {
          projectCalls += 1;
          return jsonResponse(projectList([]));
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`use ${PROJ_A}`);
      expect(result.kind).toBe('error');
      const text = result.text ?? '';
      expect(text).toContain('Only the first 10 of 12 organizations were checked to stay bounded.');
      expect(projectCalls).toBe(10);
      expect(requests).toHaveLength(11);
    });

    it('fetches the active org projects once in the org-key 403 path and reuses it', async () => {
      const orgKey = 'omnara_org_v1_OrgKeyOnceSentinel';
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse({ error: 'forbidden' }, 403);
        if (url.pathname === `/v1/orgs/${ORG_A}/projects`) {
          return jsonResponse(projectList([PROJ_A]));
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: orgKey, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke('projects');
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toContain(
        `Scope: org ${ORG_A} (source: config), project ${PROJ_A} (source: auto).`,
      );
      expect(text).toContain(`- ${PROJ_A} (Project ${PROJ_A}) [active project: auto]`);
      expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
        '/v1/me',
        `/v1/orgs/${ORG_A}/projects`,
      ]);
      expect(text).not.toContain(orgKey);

      const failing = createRecordingFetch((request) => {
        const url = new URL(request.url);
        if (url.pathname === '/v1/me') return jsonResponse({ error: 'forbidden' }, 403);
        if (url.pathname === `/v1/orgs/${ORG_A}/projects`) {
          return jsonResponse({ error: 'forbidden' }, 403);
        }
        throw new Error(`unexpected request ${url.pathname}`);
      });
      const failingHarness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: orgKey, source: 'env' },
        deps: { fetch: failing.fetchImpl },
      });
      const failedListing = await failingHarness.invoke('projects');
      expect(failedListing.kind).toBe('success');
      expect(failedListing.text ?? '').toContain('(projects unavailable:');
      expect(failedListing.text ?? '').toContain(
        `Scope: org ${ORG_A} (source: config), project unset (source: unset).`,
      );
      expect(failing.requests).toHaveLength(2);
    });
  });
});

describe('/omnara agents flag parser (v0.9.0 B2a)', () => {
  function parseOk(args: readonly string[]) {
    const parsed = parseAgentsArgs(args);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.args;
  }
  function queryFor(args: readonly string[]) {
    return buildAgentsListQuery(parseOk(args));
  }

  it('exposes stable parser metadata and keeps default query unchanged', () => {
    expect([...OMNARA_AGENTS_STATE_VALUES]).toEqual([
      'running',
      'idle',
      'waiting_on_interaction',
      'archived',
    ]);
    expect(OMNARA_AGENTS_PARAMS.map((param) => param.flag)).toEqual([
      '--subagents',
      '--archived',
      '--state',
      '--name',
      '--cursor',
    ]);
    expect(OMNARA_AGENTS_PARAMS.map((param) => param.valueKind)).toEqual([
      'none',
      'none',
      'enum',
      'glob',
      'cursor',
    ]);
    expect(OMNARA_AGENTS_PARAMS.map((param) => param.takesValue)).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
    expect(parseOk([])).toEqual({ subagents: false, archived: false });
    const query = buildAgentsListQuery(parseOk([]));
    expect(query).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: false,
    });
    expect(Object.keys(query).sort()).toEqual([
      'include_archived',
      'include_subagents',
      'limit',
    ]);
  });

  it('maps each individual flag to the exact listAgents query', () => {
    expect(queryFor(['--subagents'])).toEqual({
      limit: 50,
      include_subagents: true,
      include_archived: false,
    });
    expect(queryFor(['--archived'])).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: true,
    });
    for (const state of OMNARA_AGENTS_STATE_VALUES) {
      expect(queryFor(['--state', state])).toEqual({
        limit: 50,
        include_subagents: false,
        include_archived: state === 'archived',
        activity_state: state,
      });
    }
    expect(queryFor(['--name', '*.md']).name).toBe('*.md');
    expect(queryFor(['--name', 'build?r']).name).toBe('build?r');
    expect(queryFor(['--name', 'literal\\*star']).name).toBe('literal\\*star');
    expect(queryFor(['--name', 'Agent*A?']).name).toBe('Agent*A?');
    expect(queryFor(['--cursor', 'cur_abc-123']).cursor).toBe('cur_abc-123');
    expect(Object.keys(queryFor(['--name', '*.md'])).sort()).toEqual([
      'activity_state',
      'cursor',
      'include_archived',
      'include_subagents',
      'limit',
      'name',
    ].filter((key) => key !== 'activity_state' && key !== 'cursor'));
  });

  it('combines flags in any order, including --state archived with or without --archived', () => {
    expect(
      queryFor([
        '--cursor',
        'cur_1',
        '--name',
        'agent?',
        '--state',
        'idle',
        '--archived',
        '--subagents',
      ]),
    ).toEqual({
      limit: 50,
      include_subagents: true,
      include_archived: true,
      activity_state: 'idle',
      name: 'agent?',
      cursor: 'cur_1',
    });
    expect(queryFor(['--state', 'archived'])).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: true,
      activity_state: 'archived',
    });
    expect(queryFor(['--state', 'archived', '--archived'])).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: true,
      activity_state: 'archived',
    });
    expect(queryFor(['--state', 'archived', '--subagents'])).toEqual({
      limit: 50,
      include_subagents: true,
      include_archived: true,
      activity_state: 'archived',
    });
    expect(queryFor(['--archived', '--state', 'idle'])).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: true,
      activity_state: 'idle',
    });
  });

  it('accepts boundary-length tokens, preserves glob case, and treats single-dash values as values', () => {
    const maxName = 'A'.repeat(256);
    const maxCursor = 'c'.repeat(512);
    expect(parseOk(['--name', maxName]).name).toBe(maxName);
    expect(parseOk(['--cursor', maxCursor]).cursor).toBe(maxCursor);
    expect(parseOk(['--name', 'Agent*A?']).name).toBe('Agent*A?');
    expect(queryFor(['--name', 'Agent*A?']).name).toBe('Agent*A?');
    expect(parseOk(['--cursor', '-abc']).cursor).toBe('-abc');
    expect(parseOk(['--name', '-Agent*']).name).toBe('-Agent*');
    expect(queryFor(['--cursor', '-abc'])).toEqual({
      limit: 50,
      include_subagents: false,
      include_archived: false,
      cursor: '-abc',
    });
  });

  it('rejects missing values and invalid states with allowed values listed and no echo', () => {
    for (const args of [
      ['--state'],
      ['--name'],
      ['--cursor'],
      ['--state', '--archived'],
      ['--name', '--subagents'],
      ['--cursor', '--archived'],
    ]) {
      const parsed = parseAgentsArgs(args);
      expect(parsed.ok, JSON.stringify(args)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toMatch(/Missing value/i);
      expect(parsed.message).toContain('/omnara agents');
    }
    for (const bad of ['paused', 'RUNNING', PAT]) {
      const parsed = parseAgentsArgs(['--state', bad]);
      expect(parsed.ok, bad).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toContain(
        'running, idle, waiting_on_interaction, archived',
      );
      expect(parsed.message).not.toContain(bad.trim());
      expect(parsed.message).not.toContain(PAT);
    }
  });

  it('validates --name as one non-empty unquoted glob token without altering glob characters', () => {
    const okNames = ['*', '?', '*.md', 'build?r', 'literal\\*star', 'agent name?'.replace(' ', '')];
    for (const name of okNames) {
      expect(parseOk(['--name', name]).name, name).toBe(name);
    }
    const longName = 'a'.repeat(257);
    const badNames = [
      '',
      'has space',
      'has\ttab',
      'has\nnewline',
      'nul\u0000byte',
      `ctl\u0007${PAT}`,
      `"*.md"`,
      `'*.md'`,
      `"${PAT}"`,
      longName,
    ];
    for (const name of badNames) {
      const parsed = parseAgentsArgs(['--name', name]);
      expect(parsed.ok, JSON.stringify(name)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toMatch(/Invalid --name/i);
      expect(parsed.message).toContain('single');
      if (name.length > 0) expect(parsed.message).not.toContain(name);
      expect(parsed.message).not.toContain(PAT);
    }
  });

  it('validates --cursor as a bounded non-empty single opaque token without echo', () => {
    expect(parseOk(['--cursor', 'cur_abc-123._~+/=']).cursor).toBe('cur_abc-123._~+/=');
    const longCursor = 'c'.repeat(513);
    const badCursors = [
      '',
      '""',
      "''",
      'has"quote',
      'has space',
      'has\ttab',
      'nul\u0000byte',
      `ctl\u0001${PAT}`,
      `cur_${PAT}\u0000`,
      longCursor,
    ];
    for (const cursor of badCursors) {
      const parsed = parseAgentsArgs(['--cursor', cursor]);
      expect(parsed.ok, JSON.stringify(cursor)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toMatch(/Invalid --cursor/i);
      if (cursor.length > 0) expect(parsed.message).not.toContain(cursor);
      expect(parsed.message).not.toContain(PAT);
    }
  });

  it('rejects unknown flags, equals-form values, duplicates, and trailing positionals with usage', () => {
    for (const args of [
      ['--bogus'],
      ['--state=idle'],
      ['-s'],
      ['extra'],
      ['--subagents', 'true'],
      [`--${PAT}`],
    ]) {
      const parsed = parseAgentsArgs(args);
      expect(parsed.ok, JSON.stringify(args)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toMatch(/Unknown .*flag|Unexpected argument/i);
      expect(parsed.message).toContain('Usage: /omnara agents');
      expect(parsed.message).toContain('--subagents');
      expect(parsed.message).toContain('--cursor');
      expect(parsed.message).toContain('--state idle, not --state=idle');
      expect(parsed.message).not.toContain(PAT);
      expect(parsed.message).not.toContain('--bogus');
    }
    for (const [args, flag] of [
      [['--subagents', '--subagents'], '--subagents'],
      [['--archived', '--archived'], '--archived'],
      [['--state', 'idle', '--state', 'running'], '--state'],
      [['--name', 'a*', '--name', 'b*'], '--name'],
      [['--cursor', 'c1', '--cursor', 'c2'], '--cursor'],
    ] as const) {
      const parsed = parseAgentsArgs(args);
      expect(parsed.ok, JSON.stringify(args)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toMatch(/Duplicate/i);
      expect(parsed.message).toContain(flag);
      expect(parsed.message).toContain('at most once');
    }
  });
});

describe('/omnara agents and archive commands (v0.8.0)', () => {
  const AGT_SUB_LOCAL = 'agt_ssssssssssssssssssssssssss';
  const CREATED_LOCAL = '2026-01-01T00:00:00.000Z';
  const UPDATED_LOCAL = '2026-01-02T00:00:00.000Z';
  const ARCHIVED_LOCAL = '2026-01-03T00:00:00.000Z';

  function agentRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: AGT_A,
      org_id: ORG_A,
      project_id: PROJ_A,
      state: 'active',
      name: 'Builder',
      activity: {
        state: 'waiting_on_interaction',
        last_activity_at: UPDATED_LOCAL,
        open_interactions: { question_count: 1, permission_request_count: 2 },
        running_processes: { count: 0, process_ids: [] },
        working_subagents: { count: 0, agent_ids: [] },
      },
      created_at: CREATED_LOCAL,
      updated_at: UPDATED_LOCAL,
      ...overrides,
    };
  }

  it('lists top-level non-archived agents with activity/open-interaction lines and a bounded pagination note', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
      expect(query.get('limit')).toBe('50');
      expect(query.get('include_subagents')).toBe('false');
      expect(query.get('include_archived')).toBe('false');
      expect(query.get('cursor')).toBeNull();
      return jsonResponse({
        data: [
          agentRecord(),
          agentRecord({
            id: AGT_SUB_LOCAL,
            parent_agent_id: AGT_A,
            subagent_key: 'worker',
            name: 'Subagent',
          }),
          agentRecord({
            id: AGT_B,
            state: 'archived',
            name: 'Archived agent',
            archived_at: ARCHIVED_LOCAL,
          }),
        ],
        next_cursor: `cur_secret_${PAT}`,
      });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('agents');
    expect(result.kind).toBe('success');
    const text = result.text;
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(text).toContain(`Omnara agents in project ${PROJ_A} (1):`);
    expect(text).toContain(
      `- ${AGT_A} Builder [waiting_on_interaction] open interactions: 3 (1 question(s), 2 permission request(s))`,
    );
    expect(text).not.toContain(AGT_SUB_LOCAL);
    expect(text).not.toContain('Archived agent');
    expect(text).toContain('More agents available');
    expect(text).toContain(
      'More agents available (showing 1 max 50); the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.',
    );
    expect(text).not.toContain('next page:');
    expect(text).not.toContain('omnara_list_agents with cursor');
    expect(text).not.toContain('cur_secret');
    expect(text).not.toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
  });

  it('caps the bounded agents list at 50 and notes truncation without echoing secrets', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: Array.from({ length: 51 }, () => agentRecord({ name: `Agent ${PAT}` })),
        next_cursor: null,
      }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 4_096 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('agents');
    expect(result.kind).toBe('success');
    const text = result.text;
    expect(text).toContain(`Omnara agents in project ${PROJ_A} (50):`);
    expect(text).toContain('More agents available (truncated to 50)');
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
  });

  it('uses session scope precedence and reports empty agents cleanly without extra scope lookups', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/agents`);
      expect(query.get('limit')).toBe('50');
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    harness.service.setSessionScope({ orgId: ORG_B, projectId: PROJ_B });
    const result = await harness.invoke('agents');
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);
    expect(result.text).toContain(`Omnara agents in project ${PROJ_B} (0):`);
    expect(result.text).toContain('No top-level non-archived agents found.');
  });

  it('auto-selects the sole visible org/project for agents and reports auth/scope errors clearly', async () => {
    const auto = createRecordingFetch((request) => {
      const { pathname } = pathAndQueryFor(request);
      if (pathname === '/v1/me') return jsonResponse(USER_BODY);
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse({
          data: [
            {
              id: PROJ_A,
              org_id: ORG_A,
              name: 'Project A',
              created_at: CREATED_LOCAL,
              updated_at: UPDATED_LOCAL,
              access: {
                can_read: true,
                can_manage: true,
                can_manage_access: true,
                can_operate: true,
              },
            },
          ],
          next_cursor: null,
        });
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`) {
        return jsonResponse({ data: [agentRecord()], next_cursor: null });
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const autoHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: auto.fetchImpl },
    });
    const autoResult = await autoHarness.invoke('agents');
    expect(autoResult.kind).toBe('success');
    expect(autoResult.text).toContain(`Omnara agents in project ${PROJ_A} (1):`);

    const unauthenticated = createCommandHarness();
    const authError = await unauthenticated.invoke('agents');
    expect(authError.kind).toBe('error');
    expect(authError.text).toMatch(/omnara_login_start|\/omnara login/);

    const ambiguous = createRecordingFetch(() =>
      jsonResponse({
        user: USER_BODY.user,
        orgs: [
          USER_BODY.orgs[0],
          { id: ORG_B, name: 'Org B', role: 'member', created_at: CREATED_LOCAL },
        ],
      }),
    );
    const ambiguousHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: ambiguous.fetchImpl },
    });
    const scopeError = await ambiguousHarness.invoke('agents');
    expect(scopeError.kind).toBe('error');
    expect(scopeError.text).toMatch(/multiple organizations/i);
    expect(scopeError.text).toContain(ORG_A);
    expect(scopeError.text).toContain(ORG_B);
    expect(scopeError.text).not.toContain(PAT);
  });

  it('honors abort signals for agents listing and rejects extra arguments', async () => {
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
    });
    const extra = await harness.invoke('agents extra');
    expect(extra.kind).toBe('error');
    expect(extra.text).toMatch(/unexpected argument/i);
    expect(extra.text).toContain('Usage: /omnara agents');

    const aborted = new AbortController();
    aborted.abort();
    const preAborted = await harness.invoke('agents', aborted.signal);
    expect(preAborted.kind).toBe('error');
    expect(preAborted.text).toContain('aborted');

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const hangingFetch = vi.fn(async () => {
      markStarted();
      return await new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hanging = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.invoke('agents', controller.signal);
    await started;
    controller.abort();
    const result = await pending;
    expect(result.kind).toBe('error');
    expect(result.text).toContain('aborted');
  });

  it('maps flagged /omnara agents invocations to exact listAgents queries and shows requested rows', async () => {
    const SUB = 'agt_ssssssssssssssssssssssssss';
    const activeRow = agentRecord();
    const subRow = agentRecord({
      id: SUB,
      parent_agent_id: AGT_A,
      subagent_key: 'worker',
      name: 'Subagent',
    });
    const archivedRow = agentRecord({
      id: AGT_B,
      state: 'archived',
      name: 'Archived agent',
      archived_at: ARCHIVED_LOCAL,
      activity: {
        ...agentRecord().activity,
        state: 'archived',
      },
    });
    const AGT_WAIT = 'agt_wwwwwwwwwwwwwwwwwwwwwwwwww';
    const archivedWaitingRow = agentRecord({
      id: AGT_WAIT,
      state: 'archived',
      name: 'Archived waiting',
      archived_at: ARCHIVED_LOCAL,
      activity: {
        ...agentRecord().activity,
        state: 'waiting_on_interaction',
      },
    });
    const cases: Array<{
      raw: string;
      expected: Record<string, string>;
      absent: string[];
      includes: string[];
      excludes: string[];
      extraData?: unknown[];
    }> = [
      {
        raw: 'agents',
        expected: { limit: '50', include_subagents: 'false', include_archived: 'false' },
        absent: ['activity_state', 'name', 'cursor'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --subagents',
        expected: { limit: '50', include_subagents: 'true', include_archived: 'false' },
        absent: ['activity_state', 'name', 'cursor'],
        includes: [AGT_A, SUB],
        excludes: [AGT_B],
      },
      {
        raw: 'agents --archived',
        expected: { limit: '50', include_subagents: 'false', include_archived: 'true' },
        absent: ['activity_state', 'name', 'cursor'],
        includes: [AGT_A, AGT_B],
        excludes: [SUB],
      },
      {
        raw: 'agents --state running',
        expected: { include_archived: 'false', activity_state: 'running' },
        absent: ['name', 'cursor'],
        includes: [],
        excludes: [AGT_A, SUB, AGT_B],
      },
      {
        raw: 'agents --state idle',
        expected: { include_archived: 'false', activity_state: 'idle' },
        absent: ['name', 'cursor'],
        includes: [],
        excludes: [AGT_A, SUB, AGT_B],
      },
      {
        raw: 'agents --state waiting_on_interaction',
        expected: { include_archived: 'false', activity_state: 'waiting_on_interaction' },
        absent: ['name', 'cursor'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --state archived',
        expected: { include_archived: 'true', activity_state: 'archived' },
        absent: ['name', 'cursor'],
        includes: [AGT_B],
        excludes: [AGT_A, SUB],
      },
      {
        raw: 'agents --archived --state waiting_on_interaction',
        expected: { include_archived: 'true', activity_state: 'waiting_on_interaction' },
        absent: ['name', 'cursor'],
        includes: [AGT_A, AGT_WAIT],
        excludes: [SUB, AGT_B],
        extraData: [archivedWaitingRow],
      },
      {
        raw: 'agents --name *.md',
        expected: { include_subagents: 'false', include_archived: 'false', name: '*.md' },
        absent: ['activity_state', 'cursor'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --name literal\\*star',
        expected: { name: 'literal\\*star' },
        absent: ['activity_state', 'cursor'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --cursor cur_input',
        expected: { cursor: 'cur_input' },
        absent: ['activity_state', 'name'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --cursor -abc',
        expected: { cursor: '-abc' },
        absent: ['activity_state', 'name'],
        includes: [AGT_A],
        excludes: [SUB, AGT_B],
      },
      {
        raw: 'agents --cursor cur_1 --name agent? --state waiting_on_interaction --archived --subagents',
        expected: {
          limit: '50',
          include_subagents: 'true',
          include_archived: 'true',
          activity_state: 'waiting_on_interaction',
          name: 'agent?',
          cursor: 'cur_1',
        },
        absent: [],
        includes: [AGT_A, SUB],
        excludes: [AGT_B],
      },
    ];
    for (const testCase of cases) {
      let captured: URLSearchParams | undefined;
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQueryFor(request);
        expect(pathname, testCase.raw).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
        captured = query;
        return jsonResponse({
          data: [activeRow, subRow, archivedRow, ...(testCase.extraData ?? [])],
          next_cursor: query.get('cursor') === 'cur_input' ? 'cur_next' : null,
        });
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(testCase.raw);
      expect(result.kind, testCase.raw).toBe('success');
      expect(requests, testCase.raw).toHaveLength(1);
      const query = captured;
      expect(query, testCase.raw).toBeDefined();
      if (query === undefined) continue;
      for (const [key, value] of Object.entries(testCase.expected)) {
        expect(query.get(key), `${testCase.raw} query ${key}`).toBe(value);
      }
      for (const key of testCase.absent) {
        expect(query.get(key), `${testCase.raw} absent ${key}`).toBeNull();
      }
      for (const id of testCase.includes) {
        expect(result.text, `${testCase.raw} includes ${id}`).toContain(id);
      }
      for (const id of testCase.excludes) {
        expect(result.text, `${testCase.raw} excludes ${id}`).not.toContain(id);
      }
      if (testCase.raw === 'agents --cursor cur_input') {
        expect(result.text).toContain('next page: /omnara agents --cursor cur_next');
      }
    }
  });

  it('carries active filter flags in deterministic order in the copyable next-page hint', async () => {
    const idleRow = agentRecord({
      name: 'Idle agent',
      activity: { ...agentRecord().activity, state: 'idle' },
    });
    const archivedRow = agentRecord({
      id: AGT_B,
      state: 'archived',
      name: 'Archived agent',
      archived_at: ARCHIVED_LOCAL,
      activity: { ...agentRecord().activity, state: 'archived' },
    });
    const cases: Array<{
      raw: string;
      expectedQuery: Record<string, string | null>;
      data: unknown[];
      hintCommand: string;
    }> = [
      {
        raw: 'agents --state idle --name agent* --subagents --archived',
        expectedQuery: {
          include_subagents: 'true',
          include_archived: 'true',
          activity_state: 'idle',
          name: 'agent*',
          cursor: null,
        },
        data: [idleRow],
        hintCommand:
          '/omnara agents --subagents --archived --state idle --name agent* --cursor cur_follow',
      },
      {
        raw: 'agents --name Agent*A? --state archived',
        expectedQuery: {
          include_subagents: 'false',
          include_archived: 'true',
          activity_state: 'archived',
          name: 'Agent*A?',
          cursor: null,
        },
        data: [archivedRow],
        hintCommand:
          '/omnara agents --state archived --name Agent*A? --cursor cur_follow',
      },
    ];
    for (const testCase of cases) {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQueryFor(request);
        expect(pathname, testCase.raw).toBe(
          `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`,
        );
        for (const [key, value] of Object.entries(testCase.expectedQuery)) {
          expect(query.get(key), `${testCase.raw} query ${key}`).toBe(value);
        }
        expect(query.get('limit'), testCase.raw).toBe('50');
        return jsonResponse({ data: testCase.data, next_cursor: 'cur_follow' });
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(testCase.raw);
      expect(result.kind, testCase.raw).toBe('success');
      expect(requests, testCase.raw).toHaveLength(1);
      const text = result.text ?? '';
      expect(text, testCase.raw).toContain(
        `next page: ${testCase.hintCommand}`,
      );
      const hintLine = text
        .split('\n')
        .find((line) => line.includes('next page: '));
      expect(hintLine, testCase.raw).toBeDefined();
      if (hintLine === undefined) continue;
      const hintCommand = hintLine.slice(
        hintLine.indexOf('next page: ') + 'next page: '.length,
      );
      const hintTokens = hintCommand.split(/\s+/u);
      expect(hintTokens.slice(0, 2), testCase.raw).toEqual(['/omnara', 'agents']);
      const reparsed = parseAgentsArgs(hintTokens.slice(2));
      expect(reparsed.ok, testCase.raw).toBe(true);
      if (!reparsed.ok) continue;
      const expectedReparsed: Record<string, unknown> = {
        limit: 50,
        include_subagents: testCase.expectedQuery.include_subagents === 'true',
        include_archived: testCase.expectedQuery.include_archived === 'true',
        cursor: 'cur_follow',
      };
      for (const key of ['activity_state', 'name'] as const) {
        const value = testCase.expectedQuery[key];
        if (typeof value === 'string') expectedReparsed[key] = value;
      }
      expect(buildAgentsListQuery(reparsed.args), testCase.raw).toEqual(expectedReparsed);
      expect(text, testCase.raw).not.toContain(PAT);
    }
  });

  it('defensively filters mismatched activity states when the API ignores activity_state', async () => {
    const AGT_C = 'agt_cccccccccccccccccccccccccc';
    const AGT_D = 'agt_dddddddddddddddddddddddddd';
    const AGT_E = 'agt_eeeeeeeeeeeeeeeeeeeeeeeeee';
    const AGT_F = 'agt_ffffffffffffffffffffffffff';
    const rows = [
      agentRecord({
        id: AGT_A,
        name: 'Idle active',
        activity: { ...agentRecord().activity, state: 'idle' },
      }),
      agentRecord({
        id: AGT_B,
        name: 'Running active',
        activity: { ...agentRecord().activity, state: 'running' },
      }),
      agentRecord({
        id: AGT_C,
        name: 'Waiting active',
        activity: { ...agentRecord().activity, state: 'waiting_on_interaction' },
      }),
      agentRecord({
        id: AGT_D,
        name: 'Unknown active',
        activity: undefined,
      }),
      agentRecord({
        id: AGT_E,
        state: 'archived',
        name: 'Archived idle',
        archived_at: ARCHIVED_LOCAL,
        activity: { ...agentRecord().activity, state: 'idle' },
      }),
      agentRecord({
        id: AGT_F,
        state: 'archived',
        name: 'Archived archived',
        archived_at: ARCHIVED_LOCAL,
        activity: { ...agentRecord().activity, state: 'archived' },
      }),
    ];
    const cases: Array<{
      raw: string;
      expectedQuery: Record<string, string>;
      includes: string[];
      excludes: string[];
    }> = [
      {
        raw: 'agents --state idle',
        expectedQuery: {
          include_subagents: 'false',
          include_archived: 'false',
          activity_state: 'idle',
        },
        includes: ['Idle active', 'Unknown active'],
        excludes: ['Running active', 'Waiting active', 'Archived idle', 'Archived archived'],
      },
      {
        raw: 'agents --archived --state idle',
        expectedQuery: {
          include_subagents: 'false',
          include_archived: 'true',
          activity_state: 'idle',
        },
        includes: ['Idle active', 'Unknown active', 'Archived idle'],
        excludes: ['Running active', 'Waiting active', 'Archived archived'],
      },
      {
        raw: 'agents --state archived',
        expectedQuery: {
          include_subagents: 'false',
          include_archived: 'true',
          activity_state: 'archived',
        },
        includes: ['Unknown active', 'Archived archived'],
        excludes: ['Idle active', 'Running active', 'Waiting active', 'Archived idle'],
      },
    ];
    for (const testCase of cases) {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQueryFor(request);
        expect(pathname, testCase.raw).toBe(
          `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`,
        );
        for (const [key, value] of Object.entries(testCase.expectedQuery)) {
          expect(query.get(key), `${testCase.raw} query ${key}`).toBe(value);
        }
        return jsonResponse({ data: rows, next_cursor: null });
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(testCase.raw);
      expect(result.kind, testCase.raw).toBe('success');
      expect(requests, testCase.raw).toHaveLength(1);
      const text = result.text ?? '';
      for (const name of testCase.includes) {
        expect(text, `${testCase.raw} includes ${name}`).toContain(name);
      }
      for (const name of testCase.excludes) {
        expect(text, `${testCase.raw} excludes ${name}`).not.toContain(name);
      }
      expect(text, testCase.raw).toContain(
        `Omnara agents in project ${PROJ_A} (${testCase.includes.length}):`,
      );
    }
  });

  it('uses the flagged empty-page message without changing the default empty message', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    for (const raw of ['agents --name nomatch*', 'agents --subagents', 'agents --cursor cur_empty']) {
      const flagged = await harness.invoke(raw);
      expect(flagged.kind, raw).toBe('success');
      const text = flagged.text ?? '';
      expect(text, raw).toContain(`Omnara agents in project ${PROJ_A} (0):`);
      expect(text, raw).toContain('No matching agents found.');
      expect(text, raw).not.toContain('No top-level non-archived agents found.');
    }
    const defaultEmpty = await harness.invoke('agents');
    expect(defaultEmpty.kind).toBe('success');
    const defaultText = defaultEmpty.text ?? '';
    expect(defaultText).toContain(`Omnara agents in project ${PROJ_A} (0):`);
    expect(defaultText).toContain('No top-level non-archived agents found.');
    expect(defaultText).not.toContain('No matching agents found.');
    expect(requests).toHaveLength(4);
  });

  it('rejects malformed /omnara agents arguments before any network or credential call', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null }));
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const longName = 'n'.repeat(257);
    const longCursor = 'c'.repeat(513);
    const malformed = [
      'agents --state',
      'agents --state=idle',
      'agents --state paused',
      'agents --state IDLE',
      'agents --state --archived',
      `agents --state ${PAT}`,
      'agents --name',
      `agents --name "${PAT}"`,
      `agents --name '${PAT}'`,
      `agents --name "My Agent"`,
      `agents --name ${PAT}\u0000`,
      `agents --name ${longName}`,
      'agents --name a b',
      'agents --name ""',
      'agents --name ""',
      'agents --cursor',
      'agents --cursor a b',
      `agents --cursor ${PAT}\u0000`,
      `agents --cursor ${longCursor}`,
      'agents --subagents --subagents',
      'agents --archived --archived',
      'agents --state idle --state running',
      'agents --name a* --name b*',
      'agents --cursor c1 --cursor c2',
      'agents --bogus',
      `agents --${PAT}`,
      'agents extra',
      'agents --subagents true',
      'agents -s',
    ];
    for (const raw of malformed) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toContain('Usage: /omnara agents');
      expect(result.text, raw).not.toContain(PAT);
      expect(result.text, raw).not.toContain(longName);
      expect(result.text, raw).not.toContain(longCursor);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('bounds and redacts flagged agents output and nextCursor hints', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [
          agentRecord({
            id: AGT_B,
            state: 'archived',
            name: `Archived ${PAT}`,
            activity: {
              ...agentRecord().activity,
              state: 'archived',
              open_interactions: { question_count: 99, permission_request_count: 99 },
            },
          }),
        ],
        next_cursor: `cur_${PAT}`,
      }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 300 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('agents --state archived');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(300);
    expect(text).toContain('[REDACTED]');
    expect(text).toContain(
      'More agents available (showing 1 max 50); the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.',
    );
    expect(text).not.toContain('next page:');
    expect(text).not.toContain('cur_');
    expect(text).not.toContain(PAT);
  });

  it('does not print copyable next-page hints for invalid or unusable next_cursor values', async () => {
    const invalidCursors = [
      'cur with space',
      'cur"quote',
      "cur'quote",
      'cur\u0007control',
      'c'.repeat(513),
    ];
    for (const candidate of invalidCursors) {
      const { fetchImpl, requests } = createRecordingFetch(() =>
        jsonResponse({ data: [agentRecord()], next_cursor: candidate }),
      );
      const harness = createCommandHarness({
        config: Config({
          defaultOrgId: ORG_A,
          defaultProjectId: PROJ_A,
          maxRenderTextChars: 2_000,
        }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke('agents --subagents');
      expect(result.kind, candidate).toBe('success');
      expect(requests, candidate).toHaveLength(1);
      const text = result.text ?? '';
      expect(text, `invalid cursor note ${JSON.stringify(candidate.length)}`).toContain(
        'More agents available (showing 1 max 50); the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.',
      );
      expect(text, candidate).not.toContain('next page:');
      expect(text, candidate).not.toContain('--cursor');
      expect(text, candidate).not.toContain(candidate);
      expect(text.length, candidate).toBeLessThanOrEqual(2_000);
    }

    const secretCursor = `cur_${PAT} with space`;
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [agentRecord()], next_cursor: secretCursor }),
    );
    const harness = createCommandHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 2_000,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('agents');
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);
    const text = result.text ?? '';
    expect(text).toContain(
      'More agents available (showing 1 max 50); the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.',
    );
    expect(text).not.toContain('next page:');
    expect(text).not.toContain('--cursor');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(secretCursor);
    expect(text).not.toContain('[REDACTED]');
    expect(text.length).toBeLessThanOrEqual(2_000);
  });

  it('rejects --prefixed next_cursor hints and round-trips single-dash cursors', async () => {
    const parserRejected = parseAgentsArgs(['--cursor', '--cur-weird']);
    expect(parserRejected.ok).toBe(false);
    if (!parserRejected.ok) {
      expect(parserRejected.message).toMatch(/Missing value/i);
      expect(parserRejected.message).not.toContain('--cur-weird');
    }
    expect(parseAgentsArgs(['--cursor', '-cur-ok'])).toEqual({
      ok: true,
      args: { subagents: false, archived: false, cursor: '-cur-ok' },
    });

    const { fetchImpl: weirdFetch, requests: weirdRequests } = createRecordingFetch(() =>
      jsonResponse({ data: [agentRecord()], next_cursor: '--cur-weird' }),
    );
    const weirdHarness = createCommandHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 2_000,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: weirdFetch },
    });
    const weirdResult = await weirdHarness.invoke('agents --subagents');
    expect(weirdResult.kind).toBe('success');
    expect(weirdRequests).toHaveLength(1);
    const weirdText = weirdResult.text ?? '';
    expect(weirdText).toContain(
      'More agents available (showing 1 max 50); the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.',
    );
    expect(weirdText).not.toContain('next page:');
    expect(weirdText).not.toContain('--cursor');
    expect(weirdText).not.toContain('--cur-weird');
    expect(weirdText.length).toBeLessThanOrEqual(2_000);

    const { fetchImpl: okFetch, requests: okRequests } = createRecordingFetch(() =>
      jsonResponse({
        data: [
          agentRecord({
            name: 'Idle agent',
            activity: { ...agentRecord().activity, state: 'idle' },
          }),
        ],
        next_cursor: '-cur-ok',
      }),
    );
    const okHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: okFetch },
    });
    const okResult = await okHarness.invoke('agents --state idle');
    expect(okResult.kind).toBe('success');
    expect(okRequests).toHaveLength(1);
    const okText = okResult.text ?? '';
    expect(okText).toContain('next page: /omnara agents --state idle --cursor -cur-ok');
    const hintLine = okText.split('\n').find((line) => line.includes('next page: '));
    expect(hintLine).toBeDefined();
    if (hintLine !== undefined) {
      const hintCommand = hintLine.slice(
        hintLine.indexOf('next page: ') + 'next page: '.length,
      );
      const hintTokens = hintCommand.split(/\s+/u);
      expect(hintTokens.slice(0, 2)).toEqual(['/omnara', 'agents']);
      const reparsed = parseAgentsArgs(hintTokens.slice(2));
      expect(reparsed.ok).toBe(true);
      if (reparsed.ok) {
        expect(buildAgentsListQuery(reparsed.args)).toEqual({
          limit: 50,
          include_subagents: false,
          include_archived: false,
          activity_state: 'idle',
          cursor: '-cur-ok',
        });
      }
    }
  });

  it('documents agents flags, glob semantics, archived-state rule, and nextCursor hint in help', async () => {
    const harness = createCommandHarness();
    const result = await harness.invoke('help');
    expect(result.kind).toBe('success');
    const text = result.text;
    for (const required of [
      'agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]',
      '--subagents',
      '--archived',
      '--name <glob>',
      '--cursor <c>',
      '--state archived includes archived rows even without --archived',
      'sends include_archived: true with activity_state=archived.',
      'top-level, non-archived, limit 50',
      'single-token case-insensitive glob',
      '* zero or more',
      '? one',
      '\\ escapes',
      'unquoted',
      'values are separate tokens (--state idle, not --state=idle)',
      'duplicates',
      'rejected; no network call',
      '/omnara agents --cursor <nextCursor>',
      'active flags carried',
      'Redacted or invalid/unusable next_cursor: non-copyable note points to',
      'omnara_list_agents, not an unusable command.',
      '--cursor takes one opaque token (no spaces, quotes, control chars);',
      'not -- prefixed.',
    ]) {
      expect(text, `help must contain ${required}`).toContain(required);
    }
  });

  it('keeps /omnara agents UI-only with zero fs, timers, or permission-gate calls', () => {
    const commandsSrc = readFileSync(join(import.meta.dirname, '..', 'src/commands.ts'), 'utf8');
    expect(commandsSrc).not.toMatch(/node:fs|from 'fs'|child_process/);
    expect(commandsSrc).not.toMatch(/setTimeout|setInterval/);
    expect(commandsSrc).not.toContain("from './permissions.js'");
    expect(commandsSrc).not.toContain('classifyPermission');
    expect(commandsSrc).toContain('parseAgentsArgs');
    expect(commandsSrc).toContain('OMNARA_AGENTS_PARAMS');
  });

  it('archives a valid agentId with exact path, confirmation, and idempotent no-op wording', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/archive`);
      expect(request.method).toBe('POST');
      return jsonResponse({
        agent: agentRecord({
          state: 'archived',
          archived_at: ARCHIVED_LOCAL,
          name: 'Builder',
        }),
      });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`archive ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    const text = result.text;
    expect(text).toContain(`Agent Builder (${AGT_A}) is archived`);
    expect(text).toContain(`in project ${PROJ_A}`);
    expect(text).toContain('state: archived');
    expect(text).toContain(`archivedAt: ${ARCHIVED_LOCAL}`);
    expect(text).toContain('repeat calls are a no-op');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('validates archive agentId strictly and never echoes malformed input', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const malformed = [
      'agt_bad',
      'agt_AAAAAAAAAAAAAAAAAAAAAAAAAA',
      `agt_${PAT}`,
      `secret_${PAT}`,
      'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa_extra',
      'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    ];
    for (const candidate of malformed) {
      const result = await harness.invoke(`archive ${candidate}`);
      expect(result.kind, candidate).toBe('error');
      expect(result.text, candidate).toMatch(/Invalid agentId format/i);
      expect(result.text, candidate).toMatch(/not echoed/i);
      expect(result.text, candidate).not.toContain(candidate);
      expect(result.text, candidate).not.toContain(PAT);
    }
    for (const raw of ['archive', 'archive a b']) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toMatch(/exactly one agentId/i);
      expect(result.text, raw).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('handles archive 404 cleanly with a redacted message and no secret echo', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        { error: `agent missing Bearer ${PAT}`, code: 'not_found' },
        404,
      ),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`archive ${AGT_A}`);
    expect(result.kind).toBe('error');
    expect(requests).toHaveLength(1);
    expect(result.text).toContain(`Agent ${AGT_A} was not found`);
    expect(result.text).toContain('HTTP 404');
    expect(result.text).toContain('nothing was changed');
    expect(result.text).toContain('/omnara agents');
    expect(result.text).not.toContain(PAT);
    expect(result.text).not.toContain('[REDACTED]');
  });

  it('handles already-archived archive responses as clean confirmations and honors abort/signal', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      expect(request.signal.aborted).toBe(false);
      return jsonResponse({
        agent: agentRecord({
          state: 'archived',
          archived_at: ARCHIVED_LOCAL,
          name: `Archived ${PAT}`,
        }),
      });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`archive ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(result.text).toContain('(state: archived');
    expect(result.text).toContain('[REDACTED]');
    expect(result.text).not.toContain(PAT);
    expect(requests).toHaveLength(1);

    const aborted = new AbortController();
    aborted.abort();
    const preAborted = await harness.invoke(`archive ${AGT_A}`, aborted.signal);
    expect(preAborted.kind).toBe('error');
    expect(preAborted.text).toContain('aborted');
    expect(requests).toHaveLength(1);

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const hangingFetch = vi.fn(async () => {
      markStarted();
      return await new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hanging = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.invoke(`archive ${AGT_A}`, controller.signal);
    await started;
    controller.abort();
    const abortedResult = await pending;
    expect(abortedResult.kind).toBe('error');
    expect(abortedResult.text).toContain('aborted');
  });

  it('resolves session scope for archive and keeps the LLM archive tool ask under ask-destructive', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/agents/${AGT_A}/archive`);
      return jsonResponse({ agent: agentRecord({ state: 'archived', archived_at: ARCHIVED_LOCAL }) });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    harness.service.setSessionScope({ orgId: ORG_B, projectId: PROJ_B });
    const result = await harness.invoke(`archive ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);

    const { classifyPermission } = await import('../src/permissions.js');
    expect(classifyPermission('omnara_archive_agent', { agentId: AGT_A }, 'ask-destructive')).toBe(
      'ask',
    );
    const commandsSrc = readFileSync(join(import.meta.dirname, '..', 'src/commands.ts'), 'utf8');
    expect(commandsSrc).not.toMatch(/node:fs|from 'fs'|child_process/);
    expect(commandsSrc).toContain("name: 'agents'");
    expect(commandsSrc).toContain("name: 'archive'");
  });
});

function interactionRecord(overrides: Record<string, unknown> = {}) {
  const base = {
    id: INT_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    agent_id: AGT_A,
    tool_call_id: 'tcl_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    tool_name: 'bash',
    agent_name: 'Builder',
    interaction_kind: 'permission',
    state: 'open',
    request: {
      title: 'Allow command?',
      context: [{ label: 'cwd', value: '/workspace' }],
      questions: [
        {
          prompt: 'Approve the command?',
          multiple: false,
          options: [{ label: 'Allow' }, { label: 'Deny' }],
        },
      ],
    },
    created_at: '2026-01-01T00:00:00.000Z',
  };
  return { ...base, ...overrides };
}

describe('/omnara unwatch command (v0.9.0 B2b)', () => {
  it('stops an active host-side watch, aborts its SSE stream, and disarms the wake bridge with no network', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const { fetchImpl, spy: fetchSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ notifyDebounceMs: 0, maxAutoWakesPerHour: 30 }),
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchImpl,
      },
    });
    const hub = harness.service.streamHub;
    hub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await flush();
    expect(hub.status(AGT_A).active).toBe(true);
    const agent = fakeAgent('dsh_agent_1');
    harness.service.wakeBridge.arm({ agentId: AGT_A, mode: 'inject', agent });
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('inject');
    const stopSpy = vi.spyOn(harness.service, 'stopWatch');

    const result = await harness.invoke(`unwatch ${AGT_A}`);
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain(`Stopped the host-side SSE watch and disarmed the auto-wake for ${AGT_A}.`);
    expect(text).not.toContain('auto-wake disarmed if armed');
    expect(text).toContain('host-side SSE watch / auto-wake');
    expect(text).toContain('agent execution on Omnara continues unaffected.');
    expect(text).toContain('No server-side watch unsubscribe or agent cancel is sent.');
    expect(text).not.toContain(PAT);
    expect(stopSpy).toHaveReturnedWith(
      expect.objectContaining({ watchStopped: true, wakeDisarmed: true }),
    );
    expect(fakeStream.stream(0).aborted).toBe(true);
    expect(hub.status(AGT_A).active).toBe(false);
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(harness.service.listWatches().find((entry) => entry.agentId === AGT_A)?.active).toBe(false);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'stopped' });
    const listedAfterStop = await harness.invoke('watches');
    expect(listedAfterStop.text ?? '').toContain('Omnara watches (0 active, 1 retained):');
    expect(listedAfterStop.text ?? '').toContain('Retained snapshots (no open stream or auto-wake):');
    expect(listedAfterStop.text ?? '').toContain('retained, connection: stopped');

    const again = await harness.invoke(`unwatch ${AGT_A}`);
    expect(again.kind).toBe('success');
    expect(again.text).toContain(`No active host-side watch for ${AGT_A}.`);
    expect(again.text).not.toContain('Stopped the host-side');
    expect(again.text).not.toContain('Disarmed the orphan');
    harness.service.dispose();
  });

  it('stops an active watch without a wake arm and reports watch-only confirmation', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchSpy as never,
      },
    });
    harness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await flush();
    const stopSpy = vi.spyOn(harness.service, 'stopWatch');
    const result = await harness.invoke(`unwatch ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(result.text).toContain(
      `Stopped the host-side SSE watch for ${AGT_A} (auto-wake disarmed if armed).`,
    );
    expect(result.text).not.toContain('and disarmed the auto-wake');
    expect(stopSpy).toHaveReturnedWith(
      expect.objectContaining({ watchStopped: true, wakeDisarmed: false }),
    );
    expect(fakeStream.stream(0).aborted).toBe(true);
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
    expect(fetchSpy).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('disarms an orphan wake arm without an active watch through the host-only path', async () => {
    const { fetchImpl, spy: fetchSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const agent = fakeAgent('dsh_agent_1');
    harness.service.wakeBridge.arm({ agentId: AGT_A, mode: 'followup', agent });
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('followup');
    const stopSpy = vi.spyOn(harness.service, 'stopWatch');

    const result = await harness.invoke(`unwatch ${AGT_A}`);
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain(`Disarmed the orphan host-side auto-wake for ${AGT_A}`);
    expect(text).not.toContain('Stopped the host-side SSE watch');
    expect(text).toContain('no active watch');
    expect(text).toContain('agent execution on Omnara continues unaffected.');
    expect(stopSpy).toHaveReturnedWith(
      expect.objectContaining({ watchStopped: false, wakeDisarmed: true }),
    );
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('reports honestly when no active watch or wake exists, including retained-only stopped snapshots', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchSpy as never },
    });
    const none = await harness.invoke(`unwatch ${AGT_A}`);
    expect(none.kind).toBe('success');
    expect(none.text).toContain(`No active host-side watch for ${AGT_A}.`);
    expect(none.text).not.toContain('Stopped the host-side');
    expect(none.text).not.toContain('Disarmed the orphan');

    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const retainedHarness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchSpy as never,
      },
    });
    retainedHarness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await flush();
    retainedHarness.service.streamHub.stopWatch(AGT_A);
    const retained = await retainedHarness.invoke(`unwatch ${AGT_A}`);
    expect(retained.kind).toBe('success');
    expect(retained.text).toContain(`No active host-side watch for ${AGT_A}.`);
    expect(retained.text).not.toContain('Stopped the host-side');
    expect(fetchSpy).not.toHaveBeenCalled();
    retainedHarness.service.dispose();
    harness.service.dispose();
  });

  it('validates unwatch agentId strictly without echo and rejects extra arguments with zero network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const malformed = [
      'agt_bad',
      'agt_AAAAAAAAAAAAAAAAAAAAAAAAAA',
      `agt_${PAT}`,
      `secret_${PAT}`,
      'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa_extra',
      'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    ];
    for (const candidate of malformed) {
      const result = await harness.invoke(`unwatch ${candidate}`);
      expect(result.kind, candidate).toBe('error');
      expect(result.text, candidate).toMatch(/Invalid agentId format/i);
      expect(result.text, candidate).toMatch(/not echoed/i);
      expect(result.text, candidate).toContain('Usage: /omnara unwatch <agentId>');
      expect(result.text, candidate).not.toContain(candidate);
      expect(result.text, candidate).not.toContain(PAT);
    }
    for (const raw of ['unwatch', 'unwatch a b', `unwatch ${AGT_A} ${AGT_B}`]) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toMatch(/exactly one agentId/i);
      expect(result.text, raw).toContain('Usage: /omnara unwatch <agentId>');
      expect(result.text, raw).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('bounds unwatch output and honors a pre-aborted invocation without stopping the watch', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const bounded = createCommandHarness({
      config: Config({ maxRenderTextChars: 64 }),
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      },
    });
    bounded.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await flush();
    const result = await bounded.invoke(`unwatch ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect((result.text ?? '').length).toBeLessThanOrEqual(64);
    expect(result.text).toContain('[truncated]');
    bounded.service.dispose();

    const fakeStream2 = createFakeOpenStream();
    const clock2 = createFakeClock();
    const abortedHarness = createCommandHarness({
      deps: {
        openAgentEventStream: fakeStream2.open as never,
        now: clock2.now,
        setTimeout: clock2.setTimeout,
        clearTimeout: clock2.clearTimeout,
      },
    });
    abortedHarness.service.streamHub.startWatch({
      client: {} as never,
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
    });
    await flush();
    const controller = new AbortController();
    controller.abort();
    const aborted = await abortedHarness.invoke(`unwatch ${AGT_A}`, controller.signal);
    expect(aborted.kind).toBe('error');
    expect(aborted.text ?? '').toMatch(/abort/i);
    expect(abortedHarness.service.streamHub.status(AGT_A).active).toBe(true);
    await flush();
    expect(fakeStream2.stream(0).aborted).toBe(false);
    abortedHarness.service.dispose();
  });

  it('never calls cancelAgent or any server-side watch endpoint from unwatch', () => {
    const commandsSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'commands.ts'), 'utf8');
    const serviceSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'service.ts'), 'utf8');
    expect(commandsSrc).not.toContain('cancelAgent');
    expect(serviceSrc).not.toContain('cancelAgent');
    expect(commandsSrc).toContain('service.stopWatch');
    expect(serviceSrc).toContain('this.streamHub.stopWatch(agentId)');
    expect(serviceSrc).toContain("const wakeWasArmed = this.wakeBridge.status(agentId).mode !== 'off';");
    expect(serviceSrc).toContain("if (this.wakeBridge.status(agentId).mode !== 'off')");
    expect(serviceSrc).toContain('this.wakeBridge.disarm(agentId)');
    expect(serviceSrc.indexOf('const wakeWasArmed')).toBeGreaterThan(0);
    expect(serviceSrc.indexOf('const wakeWasArmed')).toBeLessThan(
      serviceSrc.indexOf('this.streamHub.stopWatch(agentId)'),
    );
  });
});

describe('/omnara interactions parser (v0.9.0 B2b)', () => {
  it('exposes stable parser metadata and defaults to state open for both scopes', () => {
    expect(OMNARA_INTERACTIONS_STATE_VALUES).toEqual(['open', 'resolved', 'canceled']);
    expect(OMNARA_INTERACTIONS_PARAMS.map((param) => param.flag)).toEqual(['--state', '--cursor']);
    const empty = parseInteractionsArgs([]);
    expect(empty).toEqual({ ok: true, args: { state: 'open' } });
    if (empty.ok) {
      expect(buildAgentInteractionsQuery(empty.args)).toEqual({
        state: 'open',
        include_subagents: true,
        limit: 50,
      });
      expect(buildProjectInteractionsQuery(empty.args)).toEqual({ limit: 50 });
    }
    const agent = parseInteractionsArgs([AGT_A]);
    expect(agent).toEqual({ ok: true, args: { agentId: AGT_A, state: 'open' } });
    for (const state of ['open', 'resolved', 'canceled'] as const) {
      const parsed = parseInteractionsArgs([AGT_A, '--state', state]);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.args.state).toBe(state);
        expect(buildAgentInteractionsQuery(parsed.args)).toEqual({
          state,
          include_subagents: true,
          limit: 50,
        });
      }
    }
    const withState = parseInteractionsArgs([AGT_A, '--state', 'resolved']);
    expect(withState.ok).toBe(true);
    if (withState.ok) {
      expect(buildAgentInteractionsQuery(withState.args)).toEqual({
        state: 'resolved',
        include_subagents: true,
        limit: 50,
      });
      expect(buildProjectInteractionsQuery(withState.args)).toEqual({ limit: 50 });
    }
    const cursorValue = 'c'.repeat(512);
    const withCursor = parseInteractionsArgs([AGT_A, '--state', 'canceled', '--cursor', cursorValue]);
    expect(withCursor.ok).toBe(true);
    if (withCursor.ok) {
      expect(buildAgentInteractionsQuery(withCursor.args)).toEqual({
        state: 'canceled',
        include_subagents: true,
        limit: 50,
        cursor: cursorValue,
      });
      expect(buildProjectInteractionsQuery(withCursor.args)).toEqual({
        limit: 50,
        cursor: cursorValue,
      });
      expect(formatInteractionsNextPageHint(withCursor.args, 'next_cur')).toBe(
        `/omnara interactions ${AGT_A} --state canceled --cursor next_cur`,
      );
    }
    const singleDash = parseInteractionsArgs(['--cursor', '-cur-ok']);
    expect(singleDash.ok).toBe(true);
    const projectHint = formatInteractionsNextPageHint({ state: 'open' }, 'next_cur');
    expect(projectHint).toBe('/omnara interactions --state open --cursor next_cur');
  });

  it('rejects project-scope resolved/canceled --state pre-network with actionable agentId guidance', () => {
    for (const state of ['resolved', 'canceled'] as const) {
      const parsed = parseInteractionsArgs(['--state', state]);
      expect(parsed.ok, state).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toContain(`--state ${state} needs an agentId`);
      expect(parsed.message).toContain(
        'the project interactions endpoint has no state filter and returns open interactions only',
      );
      expect(parsed.message).toContain(
        `Pass an agent ID like /omnara interactions agt_... --state ${state}`,
      );
      expect(parsed.message).toContain('Usage: /omnara interactions');
      expect(parsed.message).not.toContain(PAT);
    }
    expect(parseInteractionsArgs(['--state', 'open']).ok).toBe(true);
    expect(parseInteractionsArgs(['--state', 'open', '--cursor', 'cur_ok']).ok).toBe(true);
  });

  it('rejects malformed states, agent IDs, duplicate/unknown/equals/trailing arguments with usage and no echo', () => {
    const longCursor = 'c'.repeat(513);
    const malformed = [
      ['--state'],
      ['--state=open'],
      ['--state', 'paused'],
      ['--state', 'OPEN'],
      ['--state', '--cursor'],
      ['--state', PAT],
      ['--state', 'open', '--state', 'resolved'],
      [AGT_A, '--state', 'open', 'extra'],
      [AGT_A, AGT_B],
      ['--state', 'open', AGT_A],
      ['agt_bad'],
      [`agt_${PAT}`],
      ['secret_' + PAT],
      ['agt_aaaaaaaaaaaaaaaaaaaaaaaaaa_extra'],
      ['proj_aaaaaaaaaaaaaaaaaaaaaaaaaa'],
      ['--bogus'],
      [`--${PAT}`],
      ['-x'],
      ['--cursor'],
      ['--cursor', PAT],
      ['--cursor', `a b`],
      ['--cursor', `"${PAT}"`],
      ['--cursor', `${PAT}\u0000`],
      ['--cursor', longCursor],
      ['--cursor', 'c1', '--cursor', 'c2'],
      ['--cursor', '--cur-weird'],
    ] satisfies string[][];
    for (const args of malformed) {
      const parsed = parseInteractionsArgs(args);
      expect(parsed.ok, JSON.stringify(args)).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message, JSON.stringify(args)).toContain('Usage: /omnara interactions');
      expect(parsed.message, JSON.stringify(args)).not.toContain(PAT);
      expect(parsed.message, JSON.stringify(args)).not.toContain(longCursor);
    }
  });
});

describe('/omnara interactions command (v0.9.0 B2b)', () => {
  it('lists project interactions with default state open and limit 50 against the open-only endpoint contract', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/interactions`);
      expect(query.get('limit')).toBe('50');
      expect(query.get('state')).toBeNull();
      expect(query.get('include_subagents')).toBeNull();
      expect(query.get('cursor')).toBeNull();
      return jsonResponse({
        data: [interactionRecord({ id: INT_A, agent_id: AGT_A, state: 'open' })],
        next_cursor: null,
      });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('interactions');
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);
    const text = result.text ?? '';
    expect(text).toContain(`Omnara interactions in project ${PROJ_A} [state: open] (1):`);
    expect(text).toContain(`${INT_A} agent ${AGT_A} [open] permission`);
    expect(text).toContain('Allow command?');
    expect(text).toContain('tool: bash');
    expect(text).not.toContain(PAT);
  });

  it('accepts explicit project --state open and rejects resolved/canceled with zero network or credential calls', async () => {
    const openFetch = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/interactions`);
      expect(query.get('state')).toBeNull();
      return jsonResponse({ data: [interactionRecord({ state: 'open' })], next_cursor: null });
    });
    const openHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: openFetch.fetchImpl },
    });
    const openResult = await openHarness.invoke('interactions --state open');
    expect(openResult.kind).toBe('success');
    expect(openFetch.requests).toHaveLength(1);
    expect(openResult.text).toContain('[state: open] (1):');
    expect(openResult.text).toContain(`${INT_A} agent ${AGT_A} [open]`);

    for (const state of ['resolved', 'canceled'] as const) {
      const { fetchImpl, spy } = createRecordingFetch(() =>
        jsonResponse({ data: [], next_cursor: null }),
      );
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`interactions --state ${state}`);
      expect(result.kind, state).toBe('error');
      expect(result.text, state).toContain(`--state ${state} needs an agentId`);
      expect(result.text, state).toContain(
        'the project interactions endpoint has no state filter and returns open interactions only',
      );
      expect(result.text, state).toContain(
        `Pass an agent ID like /omnara interactions agt_... --state ${state}`,
      );
      expect(result.text, state).toContain('Usage: /omnara interactions');
      expect(result.text, state).not.toContain(PAT);
      expect(spy, state).not.toHaveBeenCalled();
      expect(harness.fake.spies.resolve, state).not.toHaveBeenCalled();
    }
  });

  it('distinguishes an empty project page from page-scoped zero-row pages and truncated matching pages', async () => {
    const emptyHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null })).fetchImpl,
      },
    });
    const empty = await emptyHarness.invoke('interactions');
    expect(empty.kind).toBe('success');
    expect(empty.text).toContain('No open interactions found.');
    expect(empty.text).not.toContain('on this page');
    expect(empty.text).not.toContain('More interactions available');

    const filteredFetch = createRecordingFetch((request) => {
      const { query } = pathAndQueryFor(request);
      expect(query.get('cursor')).toBeNull();
      return jsonResponse({
        data: [interactionRecord({ id: INT_A, state: 'resolved' })],
        next_cursor: 'cur_next',
      });
    });
    const filteredHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: filteredFetch.fetchImpl },
    });
    const filtered = await filteredHarness.invoke('interactions');
    expect(filtered.kind).toBe('success');
    expect(filtered.text).toContain(
      'No open interactions on this page; more pages remain — continue with the next page hint above.',
    );
    expect(filtered.text).toContain(
      'More interactions available on later pages; next page: /omnara interactions --state open --cursor cur_next',
    );
    expect(filtered.text).not.toContain('No open interactions found.');
    expect(filtered.text).not.toContain('showing 0 max 50');
    expect(filtered.text).not.toContain(INT_A);
    expect(filteredFetch.requests).toHaveLength(1);

    const redactedHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() =>
          jsonResponse({ data: [], next_cursor: `cur_${PAT}` }),
        ).fetchImpl,
      },
    });
    const redacted = await redactedHarness.invoke('interactions');
    expect(redacted.kind).toBe('success');
    expect(redacted.text).toContain(
      'No open interactions on this page; more pages may remain — see the cursor note above.',
    );
    expect(redacted.text).toContain('the next_cursor was redacted and cannot be reused');
    expect(redacted.text).not.toContain('No open interactions found.');
    expect(redacted.text).not.toContain('showing 0 max 50');
    expect(redacted.text).not.toContain(PAT);

    const truncatedFetch = createRecordingFetch(() =>
      jsonResponse({
        data: Array.from({ length: 51 }, (_, index) => {
          const letters = 'abcdefghijklmnopqrstuvwxyz';
          const firstChar = letters[index % 26] ?? 'a';
          const secondChar = letters[Math.floor(index / 26)] ?? 'a';
          const thirdChar = letters[Math.floor(index / 676)] ?? 'a';
          return interactionRecord({
            id: `int_${'a'.repeat(23)}${firstChar}${secondChar}${thirdChar}`,
            state: 'open',
          });
        }),
        next_cursor: null,
      }),
    );
    const truncatedHarness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: truncatedFetch.fetchImpl },
    });
    const truncated = await truncatedHarness.invoke('interactions');
    expect(truncated.kind).toBe('success');
    expect(truncated.text).toContain('[state: open] (50):');
    expect(truncated.text).toContain('More interactions available (truncated to 50)');
    expect(truncated.text).not.toContain('No open interactions found.');
  });

  it('lists agent interactions with state open by default, include_subagents true, and the owning agent IDs', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/interactions`);
      expect(query.get('state')).toBe('open');
      expect(query.get('include_subagents')).toBe('true');
      expect(query.get('limit')).toBe('50');
      expect(query.get('cursor')).toBeNull();
      return jsonResponse({
        data: [
          interactionRecord({
            id: INT_A,
            agent_id: AGT_A,
            state: 'open',
            interaction_kind: 'permission',
            tool_name: 'bash',
          }),
          interactionRecord({
            id: 'int_bbbbbbbbbbbbbbbbbbbbbbbbbb',
            agent_id: AGT_SUB,
            state: 'open',
            interaction_kind: 'question',
            request: { title: 'Choose', questions: [{ prompt: 'Pick one', options: [{ label: 'A' }] }] },
          }),
          interactionRecord({
            id: 'int_cccccccccccccccccccccccccc',
            agent_id: AGT_A,
            state: 'resolved',
          }),
        ],
        next_cursor: null,
      });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke(`interactions ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(requests).toHaveLength(1);
    const text = result.text ?? '';
    expect(text).toContain(
      `Omnara interactions in project ${PROJ_A} for agent ${AGT_A} (include_subagents: true) [state: open] (2):`,
    );
    expect(text).toContain(`${INT_A} agent ${AGT_A} [open] permission: Allow command? (tool: bash)`);
    expect(text).toContain(
      `int_bbbbbbbbbbbbbbbbbbbbbbbbbb agent ${AGT_SUB} [open] question: Pick one`,
    );
    expect(text).not.toContain('int_cccccccccccccccccccccccccc');
    expect(text).not.toContain(PAT);
  });

  it.each(['open', 'resolved', 'canceled'] as const)(
    'maps agent-scope --state %s to the exact listAgentInteractions query',
    async (state) => {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQueryFor(request);
        expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/interactions`);
        expect(query.get('state')).toBe(state);
        expect(query.get('include_subagents')).toBe('true');
        return jsonResponse({ data: [interactionRecord({ state })], next_cursor: null });
      });
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke(`interactions ${AGT_A} --state ${state}`);
      expect(result.kind).toBe('success');
      expect(requests).toHaveLength(1);
      expect(result.text).toContain(`[state: ${state}] (1):`);
      expect(result.text).toContain(`${INT_A} agent ${AGT_A} [${state}]`);
    },
  );

  it('uses session scope precedence and reports auth/scope/403 failures bounded and redacted', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQueryFor(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/agents/${AGT_A}/interactions`);
      return jsonResponse({ data: [interactionRecord({ id: INT_A, agent_id: AGT_A })], next_cursor: null });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    harness.service.setSessionScope({ orgId: ORG_B, projectId: PROJ_B });
    const result = await harness.invoke(`interactions ${AGT_A}`);
    expect(result.kind).toBe('success');
    expect(result.text).toContain(`in project ${PROJ_B}`);
    expect(requests).toHaveLength(1);

    const unauthenticated = createCommandHarness();
    const authError = await unauthenticated.invoke('interactions');
    expect(authError.kind).toBe('error');
    expect(authError.text).toMatch(/omnara_login_start|\/omnara login/);

    const forbidden = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 120 }),
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() =>
          jsonResponse(
            { error: `forbidden Bearer ${PAT} ${'x'.repeat(300)}`, code: 'forbidden' },
            403,
          ),
        ).fetchImpl,
      },
    });
    const denied = await forbidden.invoke('interactions');
    expect(denied.kind).toBe('error');
    expect(denied.text).toMatch(/403|forbidden/i);
    expect(denied.text).not.toContain(PAT);
    expect(denied.text).toContain('[truncated]');
    expect((denied.text ?? '').length).toBeLessThanOrEqual(120);
  });

  it('prints a copyable next-page hint carrying agentId and --state and reparses it to the same request', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { query } = pathAndQueryFor(request);
      if (query.get('cursor') === null) {
        return jsonResponse({
          data: Array.from({ length: 50 }, (_, index) => {
            const letters = 'abcdefghijklmnopqrstuvwxyz';
            const suffix = `${letters[index % 26] ?? 'a'}${letters[Math.floor(index / 26)] ?? 'a'}`;
            return interactionRecord({
              id: `int_${'a'.repeat(24)}${suffix}`,
              agent_id: AGT_A,
              state: 'resolved',
            });
          }),
          next_cursor: 'cur_next',
        });
      }
      expect(query.get('cursor')).toBe('cur_next');
      expect(query.get('state')).toBe('resolved');
      expect(query.get('include_subagents')).toBe('true');
      return jsonResponse({ data: [interactionRecord({ state: 'resolved' })], next_cursor: null });
    });
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const first = await harness.invoke(`interactions ${AGT_A} --state resolved`);
    expect(first.kind).toBe('success');
    const hint = `/omnara interactions ${AGT_A} --state resolved --cursor cur_next`;
    expect(first.text).toContain(`More interactions available (showing 50 max 50); next page: ${hint}`);
    expect(requests).toHaveLength(1);
    const parsedHint = parseInteractionsArgs(hint.replace('/omnara interactions ', '').split(' '));
    expect(parsedHint.ok).toBe(true);
    if (parsedHint.ok) {
      const second = await harness.invoke(`interactions ${AGT_A} --state resolved --cursor cur_next`);
      expect(second.kind).toBe('success');
      expect(requests).toHaveLength(2);
      expect(requests[1]?.url).toContain('cursor=cur_next');
      expect(second.text).toContain('(1):');
    }
  });

  it('never prints copyable cursor hints for redacted or invalid next_cursor values', async () => {
    for (const [rawCursor, expected] of [
      [`cur_${PAT}`, 'the next_cursor was redacted and cannot be reused'],
      ['bad cursor', 'the next_cursor is invalid or unusable and cannot be reused'],
      ['"cur"', 'the next_cursor is invalid or unusable and cannot be reused'],
      ['c'.repeat(513), 'the next_cursor is invalid or unusable and cannot be reused'],
      ['--cur-weird', 'the next_cursor is invalid or unusable and cannot be reused'],
    ] as const) {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse({ data: [interactionRecord()], next_cursor: rawCursor }),
      );
      const harness = createCommandHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const result = await harness.invoke('interactions');
      expect(result.kind, rawCursor).toBe('success');
      const text = result.text ?? '';
      expect(text, rawCursor).toContain(expected);
      expect(text, rawCursor).not.toContain('next page: /omnara interactions');
      expect(text, rawCursor).not.toContain(PAT);
      expect(text, rawCursor).not.toContain(rawCursor);
    }
  });

  it('bounds and redacts interaction lines and request titles without leaking secrets', async () => {
    const longTitle = `Allow ${PAT} ${'x'.repeat(400)}`;
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [
          interactionRecord({
            id: INT_A,
            agent_id: AGT_A,
            request: {
              title: longTitle,
              questions: [{ prompt: `Question ${PAT} ${'y'.repeat(400)}`, options: [{ label: 'A' }] }],
            },
          }),
        ],
        next_cursor: null,
      }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 300 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.invoke('interactions');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(300);
    expect(text).toContain('[REDACTED]');
    expect(text).toContain('[truncated]');
    expect(text).not.toContain(PAT);
  });

  it('rejects malformed interactions arguments before any network or credential call', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    for (const raw of [
      'interactions --state',
      'interactions --state=open',
      'interactions --state paused',
      `interactions --state ${PAT}`,
      `interactions agt_${PAT}`,
      `interactions ${AGT_A} extra`,
      `interactions --state open ${AGT_A}`,
      'interactions --state open --state resolved',
      'interactions --cursor',
      'interactions --bogus',
      'interactions --cursor a b',
    ]) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toContain('Usage: /omnara interactions');
      expect(result.text, raw).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('honors abort signals for interactions and keeps the command UI-only', async () => {
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() =>
          jsonResponse({ data: [interactionRecord()], next_cursor: null }),
        ).fetchImpl,
      },
    });
    const aborted = new AbortController();
    aborted.abort();
    const preAborted = await harness.invoke('interactions', aborted.signal);
    expect(preAborted.kind).toBe('error');
    expect(preAborted.text ?? '').toMatch(/abort/i);

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const hangingFetch = vi.fn(async () => {
      markStarted();
      return await new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hanging = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.invoke('interactions', controller.signal);
    await started;
    controller.abort();
    const result = await pending;
    expect(result.kind).toBe('error');
    expect(result.text ?? '').toMatch(/abort/i);

    const commandsSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'commands.ts'), 'utf8');
    expect(commandsSrc).not.toMatch(/node:fs|from 'fs'|child_process/);
    expect(commandsSrc).not.toMatch(/setTimeout|setInterval/);
    expect(commandsSrc).not.toContain("from './permissions.js'");
    expect(commandsSrc).not.toContain('classifyPermission');
    expect(commandsSrc).not.toContain('resolveAgentInteraction');
    expect(commandsSrc).toContain('parseInteractionsArgs');
    expect(commandsSrc).toContain("name: 'interactions'");
    expect(commandsSrc).toContain("name: 'unwatch'");
    const { classifyPermission } = await import('../src/permissions.js');
    expect(classifyPermission('omnara_archive_agent', { agentId: AGT_A }, 'ask-destructive')).toBe(
      'ask',
    );
  });

  it('documents interactions and host-side unwatch syntax, defaults, and honesty wording in help', async () => {
    const harness = createCommandHarness();
    const result = await harness.invoke('help');
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    for (const required of [
      'interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]',
      'unwatch <agentId>',
      'host-side SSE watch',
      'auto-wake',
      'agent execution on Omnara continues unaffected',
      'omnara_watch_agent(action: "start")',
      '--state <open|resolved|canceled>',
      '--state open, not --state=open',
      'defaults to open',
      'include_subagents: true',
      'client-side filters',
      'project interactions endpoint has no state filter and returns open interactions only',
      'resolved/canceled are agent-scope only',
      'rejected pre-network',
      'rejected; no network call',
      'Invalid flags are rejected without a network call.',
      'When the watch and wake were both armed it prints:',
      '"Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>."',
      'With nothing active it prints "No active host-side watch for <agentId>."',
      'never cancels the agent',
      'no server-side unsubscribe',
    ]) {
      expect(text, `help must contain ${required}`).toContain(required);
    }
  });
});

describe('/omnara declarative subcommand registry (v0.9.0 B7)', () => {
  const EXPECTED_NAMES = [
    'help',
    'status',
    'login',
    'poll',
    'projects',
    'use',
    'agents',
    'archive',
    'interactions',
    'watches',
    'unwatch',
    'logout',
  ] as const;
  const EXPECTED_INPUT_HINT =
    'help [command] | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>] | archive <agentId> | interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>] | watches [--prune] | unwatch <agentId> [--forget] | logout';
  const MAX_HELP_LINE_CHARS = 96;
  const commandsSrc = () => readFileSync(join(import.meta.dirname, '..', 'src', 'commands.ts'), 'utf8');
  const specFor = (name: string) => {
    const spec = OMNARA_SUBCOMMANDS.find((candidate) => candidate.name === name);
    if (spec === undefined) throw new Error(`missing spec ${name}`);
    return spec;
  };
  const noteLines = (note: string | undefined): string[] =>
    (note ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

  it('exposes a deterministic 12-command registry with unique names, metadata, and handlers', () => {
    expect(OMNARA_SUBCOMMANDS).toHaveLength(12);
    const names = OMNARA_SUBCOMMANDS.map((spec) => spec.name);
    expect(names).toEqual([...EXPECTED_NAMES]);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('watch');
    expect(specFor('status').summary).toBe(
      'Show Omnara credential, sign-in status, active scope, and pending logins.',
    );
    const useSpec = specFor('use');
    const projectIdParam = useSpec.params.find(
      (param) => param.kind === 'positional' && param.name === 'projectId',
    );
    expect(projectIdParam?.required).toBe(true);
    expect(useSpec.note ?? '').toContain(
      'Pass either /omnara use <projectId> [orgId] or /omnara use clear.',
    );
    for (const spec of OMNARA_SUBCOMMANDS) {
      expect(spec.name).toMatch(/^[a-z]+$/u);
      expect(spec.usage.startsWith(spec.name)).toBe(true);
      expect(spec.summary.length).toBeGreaterThan(10);
      expect(spec.summary).not.toContain('\n');
      expect(Array.isArray(spec.params)).toBe(true);
      expect(typeof spec.handler).toBe('function');
      for (const param of spec.params) {
        expect(['positional', 'flag']).toContain(param.kind);
        expect(param.name.length).toBeGreaterThan(0);
        expect([
          'string',
          'enum',
          'glob',
          'cursor',
          'boolean',
          'id',
          'session',
          'subcommand',
        ]).toContain(param.type);
        expect(typeof param.takesValue).toBe('boolean');
        expect(typeof param.required).toBe('boolean');
        expect(param.description.length).toBeGreaterThan(5);
        if (param.kind === 'flag') expect(param.name.startsWith('--')).toBe(true);
        if (param.kind === 'positional') expect(param.name.startsWith('-')).toBe(false);
        if (param.type === 'enum') expect((param.values ?? []).length).toBeGreaterThan(0);
        if (param.takesValue) expect(param.type).not.toBe('boolean');
      }
      expect(noteLines(spec.note).length).toBeGreaterThan(0);
    }
  });

  it('keeps agents and interactions spec params, enums, and defaults in lockstep with their parsers', () => {
    const agents = specFor('agents');
    const agentPositionals = agents.params.filter((param) => param.kind === 'positional');
    expect(agentPositionals).toEqual([]);
    const agentFlags = agents.params.filter((param) => param.kind === 'flag');
    expect(agentFlags.map((param) => param.name)).toEqual(
      OMNARA_AGENTS_PARAMS.map((param) => param.flag),
    );
    for (const parserParam of OMNARA_AGENTS_PARAMS) {
      const specParam = agentFlags.find((param) => param.name === parserParam.flag);
      expect(specParam, `missing agents spec param ${parserParam.flag}`).toBeDefined();
      if (specParam === undefined) continue;
      expect(specParam.takesValue).toBe(parserParam.takesValue);
      expect(specParam.required).toBe(false);
      expect(specParam.type).toBe(
        parserParam.valueKind === 'none' ? 'boolean' : parserParam.valueKind,
      );
      if ('values' in parserParam) {
        expect(specParam.values).toEqual([...parserParam.values]);
      } else {
        expect(specParam.values).toBeUndefined();
      }
      expect(specParam.description.length).toBeGreaterThan(5);
    }
    for (const flag of ['--subagents', '--archived']) {
      expect(agentFlags.find((param) => param.name === flag)?.defaultValue).toBe(false);
    }
    for (const flag of ['--state', '--name', '--cursor']) {
      expect(agentFlags.find((param) => param.name === flag)?.defaultValue).toBeUndefined();
    }
    const parsedAgentsDefault = parseAgentsArgs([]);
    expect(parsedAgentsDefault).toEqual({ ok: true, args: { subagents: false, archived: false } });

    const interactions = specFor('interactions');
    const interactionPositionals = interactions.params.filter(
      (param) => param.kind === 'positional',
    );
    expect(interactionPositionals.map((param) => param.name)).toEqual(['agentId']);
    expect(interactionPositionals[0]?.required).toBe(false);
    const interactionFlags = interactions.params.filter((param) => param.kind === 'flag');
    expect(interactionFlags.map((param) => param.name)).toEqual(
      OMNARA_INTERACTIONS_PARAMS.map((param) => param.flag),
    );
    const interactionState = interactionFlags.find((param) => param.name === '--state');
    expect(interactionState?.type).toBe('enum');
    expect(interactionState?.values).toEqual([...OMNARA_INTERACTIONS_STATE_VALUES]);
    expect(interactionState?.defaultValue).toBe(OMNARA_INTERACTIONS_DEFAULT_STATE);
    const parsedInteractionsDefault = parseInteractionsArgs([]);
    expect(parsedInteractionsDefault).toEqual({ ok: true, args: { state: 'open' } });
    if (parsedInteractionsDefault.ok) {
      expect(parsedInteractionsDefault.args.state).toBe(interactionState?.defaultValue);
    }
    for (const state of OMNARA_INTERACTIONS_STATE_VALUES) {
      expect(interactionState?.values).toContain(state);
      expect(parseInteractionsArgs([AGT_A, '--state', state]).ok).toBe(true);
    }
    for (const parserParam of OMNARA_INTERACTIONS_PARAMS) {
      const specParam = interactionFlags.find((param) => param.name === parserParam.flag);
      expect(specParam, `missing interactions spec param ${parserParam.flag}`).toBeDefined();
      if (specParam === undefined) continue;
      expect(specParam.takesValue).toBe(parserParam.takesValue);
      expect(specParam.required).toBe(false);
      expect(specParam.type).toBe(parserParam.valueKind);
      if ('values' in parserParam) expect(specParam.values).toEqual([...parserParam.values]);
    }
  });

  it('derives dispatch lookup, input hint, usage, and description from the registry', async () => {
    const harness = createCommandHarness();
    const hint = harness.definition.input?.hint ?? '';
    expect(hint).toBe(EXPECTED_INPUT_HINT);
    expect(hint).toBe(OMNARA_SUBCOMMANDS.map((spec) => spec.usage).join(' | '));
    expect(hint).not.toMatch(/\n/u);
    for (const spec of OMNARA_SUBCOMMANDS) expect(hint).toContain(spec.name);
    expect(hint).toContain('help [command]');
    expect(hint).toContain('interactions [agentId]');
    expect(hint).toContain('unwatch <agentId>');
    expect(hint).toContain('use <projectId> [orgId]');
    expect(harness.definition.description).toMatch(/help/i);
    expect(harness.definition.description).toMatch(/watch/i);
    expect(harness.definition.description).toMatch(/archive/i);

    const src = commandsSrc();
    expect(src).toContain(
      'export const OMNARA_SUBCOMMANDS: readonly OmnaraSubcommandSpec[] = [',
    );
    expect(src).toContain(
      "const COMMAND_INPUT_HINT = OMNARA_SUBCOMMANDS.map((spec) => spec.usage).join(' | ');",
    );
    expect(src).toContain('export const OMNARA_COMMAND_USAGE = renderOmnaraHelp(OMNARA_SUBCOMMANDS);');
    expect(src).not.toContain("if (subcommand === 'status')");
    expect(src).not.toContain("if (subcommand === 'agents')");
    expect(src).not.toContain("if (subcommand === 'interactions')");
    expect(src).not.toContain("if (subcommand === 'unwatch')");
    expect(src).toContain('OMNARA_SUBCOMMANDS.find(');
    expect(src).toContain('spec.handler(');
    for (const name of EXPECTED_NAMES) expect(src).toContain(`name: '${name}'`);

    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const unknownHarness = createCommandHarness({ deps: { fetch: fetchImpl } });
    const sentinel = 'bogus_secret_sentinel_extra';
    const unknown = await unknownHarness.invoke(`${sentinel} extra`);
    expect(unknown.kind).toBe('error');
    const unknownText = unknown.text ?? '';
    expect(unknownText).toMatch(/Unknown \/omnara subcommand/u);
    expect(unknownText).not.toContain(sentinel);
    expect(unknownText).not.toContain('[truncated]');
    expect(unknownText).toContain('Valid subcommands:');
    expect(unknownText).toContain(OMNARA_SUBCOMMANDS.map((spec) => spec.name).join(', '));
    expect(unknownText).toContain('/omnara help');
    expect(unknownText).toContain('/omnara help <command>');
    for (const name of EXPECTED_NAMES) expect(unknownText).toContain(name);
    expect(spy).not.toHaveBeenCalled();
    expect(unknownHarness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(unknownHarness.fake.spies.describe).not.toHaveBeenCalled();
  });

  it('renders /omnara help from the registry as bounded plain text with no ANSI or wide tables', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
    for (const raw of ['', '   ', 'help', '   HELP  ', 'HeLp']) {
      const result = await harness.invoke(raw);
      expect(result.kind).toBe('success');
      const text = result.text ?? '';
      expect(text).toBe(renderOmnaraHelp(OMNARA_SUBCOMMANDS));
      expect(text.length).toBeLessThanOrEqual(4_096);
      expect(text.length).toBeLessThan(Config({}).maxRenderTextChars - 64);
      expect(OMNARA_COMMAND_USAGE.length).toBeLessThan(Config({}).maxRenderTextChars - 64);
      expect(text).not.toContain('[truncated]');
      expect(text).not.toMatch(/\u001b\[/u);
      expect(text).not.toContain('\u001b');
      expect(text).not.toContain('\u0000');
      expect(text).not.toMatch(/^\s*\|.*\|\s*$/mu);
      expect(text).not.toMatch(/\|\s*---/u);
      const lines = text.split('\n');
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(
        MAX_HELP_LINE_CHARS,
      );
      expect(text).toContain('Usage: /omnara');
      expect(text).toMatch(/zero model tokens/i);
      expect(text).toMatch(/English-only in v0\.9\.0/i);
      for (const spec of OMNARA_SUBCOMMANDS) {
        expect(text, `help missing usage for ${spec.name}`).toContain(spec.usage);
        expect(text, `help missing summary for ${spec.name}`).toContain(spec.summary);
        for (const line of noteLines(spec.note)) {
          expect(text, `help missing note line for ${spec.name}: ${line}`).toContain(line);
        }
        for (const param of spec.params) {
          expect(text, `help missing param ${param.name} for ${spec.name}`).toContain(param.name);
        }
      }
      expect(text).not.toMatch(/\/omnara watch\b/u);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(harness.fake.spies.describe).not.toHaveBeenCalled();
  });

  it('renders detailed /omnara help <command> for every registry command with params, enums, defaults, notes, and zero side effects', async () => {
    for (const spec of OMNARA_SUBCOMMANDS) {
      const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
      const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
      const result = await harness.invoke(`help ${spec.name}`);
      expect(result.kind, `help ${spec.name}`).toBe('success');
      const text = result.text ?? '';
      expect(text).toBe(renderOmnaraSubcommandHelp(spec));
      expect(text).toContain(`Usage: /omnara ${spec.usage}`);
      expect(text).toContain(spec.summary);
      expect(text).toContain(spec.name);
      expect(text).not.toMatch(/\u001b/u);
      const lines = text.split('\n');
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(
        MAX_HELP_LINE_CHARS,
      );
      if (spec.params.length === 0) {
        expect(text).toMatch(/Params: none/u);
      }
      for (const param of spec.params) {
        expect(text, `detail missing param ${param.name} for ${spec.name}`).toContain(param.name);
        expect(text, `detail missing description for ${param.name}`).toContain(
          param.description,
        );
        expect(text, `detail missing type for ${param.name}`).toContain(param.type);
        expect(text).toContain(param.required ? 'required' : 'optional');
        for (const value of param.values ?? []) expect(text).toContain(value);
        if (param.defaultValue !== undefined) {
          expect(text).toContain(`default: ${String(param.defaultValue)}`);
        }
      }
      for (const line of noteLines(spec.note)) {
        expect(text, `detail missing note line for ${spec.name}: ${line}`).toContain(line);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
      expect(harness.fake.spies.describe).not.toHaveBeenCalled();
    }
    const useDetail = renderOmnaraSubcommandHelp(specFor('use'));
    expect(useDetail).toContain('- <projectId>');
    expect(useDetail).toContain('positional, id, takes value, required');
    expect(useDetail).not.toContain('[projectId]');
    expect(useDetail).toContain('Pass either /omnara use <projectId> [orgId] or /omnara use clear.');
  });

  it('rejects unknown or malformed /omnara help topics without echo, network, credentials, or fs/timers', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
    const sentinel = 'BOGUS_HELP_SENTINEL_7f3a';
    for (const raw of [
      `help ${sentinel}`,
      `help --${sentinel}`,
      `help agents ${sentinel}`,
      `help \u001b[31m${sentinel}`,
    ]) {
      const result = await harness.invoke(raw);
      expect(result.kind).toBe('error');
      const text = result.text ?? '';
      expect(text).not.toContain(sentinel);
      expect(text).not.toContain('\u001b');
      expect(text).toMatch(/help/i);
      for (const name of EXPECTED_NAMES) expect(text).toContain(name);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(harness.fake.spies.describe).not.toHaveBeenCalled();
    const src = commandsSrc();
    expect(src).not.toMatch(/node:fs|from 'fs'|child_process/u);
    expect(src).not.toMatch(/setTimeout|setInterval/u);
    expect(src).not.toContain("from './permissions.js'");
    expect(src).not.toContain('classifyPermission');
    expect(src).not.toContain('cancelAgent');
  });

  it('keeps unknown subcommand errors compact, non-echoing, and within the default render budget', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createCommandHarness({ deps: { fetch: fetchImpl } });
    const sentinel = 'unknown_subcommand_secret_sentinel_9c1b';
    const result = await harness.invoke(`${sentinel} extra`);
    expect(result.kind).toBe('error');
    const text = result.text ?? '';
    expect(text).not.toContain(sentinel);
    expect(text).not.toContain('[truncated]');
    expect(text.length).toBeLessThan(Config({}).maxRenderTextChars - 64);
    expect(text).toContain('Unknown /omnara subcommand.');
    expect(text).toContain(
      'Valid subcommands: help, status, login, poll, projects, use, agents, archive, interactions, watches, unwatch, logout',
    );
    expect(text).toContain(
      'Run /omnara help for usage or /omnara help <command> for details.',
    );
    expect(text).not.toContain('English-only in v0.9.0');
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(harness.fake.spies.describe).not.toHaveBeenCalled();
  });

  it('keeps full and detailed help within the default render budget with headroom and no truncation', async () => {
    const maxChars = Config({}).maxRenderTextChars;
    expect(OMNARA_COMMAND_USAGE.length).toBeLessThan(maxChars - 64);
    expect(OMNARA_COMMAND_USAGE).toHaveLength(4_031);
    expect(maxChars - OMNARA_COMMAND_USAGE.length).toBe(65);
    expect(
      Math.max(...OMNARA_COMMAND_USAGE.split('\n').map((line) => line.length)),
    ).toBe(93);
    expect(OMNARA_COMMAND_USAGE).toContain(
      'Scope: explicit arg > /omnara use session > config > sole visible org/project.',
    );
    expect(OMNARA_COMMAND_USAGE).not.toContain('[truncated]');
    for (const spec of OMNARA_SUBCOMMANDS) {
      const detail = renderOmnaraSubcommandHelp(spec);
      expect(detail.length, `detail length for ${spec.name}`).toBeLessThan(maxChars - 64);
      expect(detail, `detail truncation for ${spec.name}`).not.toContain('[truncated]');
      expect(detail).toContain('Params:');
    }
    const harness = createCommandHarness();
    for (const raw of ['', 'help']) {
      const result = await harness.invoke(raw);
      expect(result.kind).toBe('success');
      expect(result.text).toBe(OMNARA_COMMAND_USAGE);
      expect(result.text ?? '').not.toContain('[truncated]');
    }
  });

  it('surfaces honesty caveats inline in specs and help and never lists a nonexistent watch command', async () => {
    const names = OMNARA_SUBCOMMANDS.map((spec) => spec.name);
    expect(names).not.toContain('watch');
    const unwatch = specFor('unwatch');
    expect(unwatch.note ?? '').toMatch(/host-side SSE watch \/ auto-wake/u);
    expect(unwatch.note ?? '').toContain('agent execution on Omnara continues unaffected');
    expect(unwatch.note ?? '').toContain('never cancels the agent');
    expect(unwatch.note ?? '').toContain('no server-side unsubscribe');
    expect(unwatch.note ?? '').toContain('omnara_watch_agent(action: "start")');
    expect(unwatch.note ?? '').toContain('When the watch and wake were both armed it prints:');
    expect(unwatch.note ?? '').toContain(
      '"Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>."',
    );
    expect(unwatch.note ?? '').toContain(
      'With nothing active it prints "No active host-side watch for <agentId>."',
    );
    expect(unwatch.note ?? '').not.toMatch(/^Stopped /mu);
    expect(unwatch.note ?? '').not.toMatch(/^No active /mu);
    const watches = specFor('watches');
    expect(watches.note ?? '').toContain('omnara_watch_agent(action: "start")');
    expect(watches.note ?? '').toMatch(/host-side only/u);
    expect(watches.note ?? '').toContain('retained: no stream/auto-wake; errored: last error.');
    expect(watches.note ?? '').not.toMatch(/\/omnara watch\b/u);
    const archive = specFor('archive');
    expect(archive.note ?? '').toMatch(/server-side/iu);
    expect(archive.note ?? '').toContain('omnara_archive_agent');
    expect(archive.note ?? '').toContain('asks by default');
    expect(archive.note ?? '').toContain('allowArchiveWithoutAsk: true');
    expect(archive.note ?? '').toContain('(ask-destructive only;');
    expect(archive.note ?? '').toContain('one-way, no unarchive');
    expect(archive.note ?? '').toContain('memory delete and token revoke still ask');
    expect(archive.note ?? '').toContain('dsh-web Configure page');
    expect(archive.note ?? '').toMatch(/toggle/i);
    expect(archive.note ?? '').not.toMatch(/stays strictly ask/u);
    expect(archive.note ?? '').toContain(
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
    );
    expect(archive.note ?? '').toContain(
      'is a temporary workaround only — revert it right after archive/delete.',
    );
    const agents = specFor('agents');
    expect(agents.note ?? '').toContain(
      'sends include_archived: true with activity_state=archived.',
    );
    expect(agents.note ?? '').toContain(
      'Redacted or invalid/unusable next_cursor: non-copyable note points to',
    );
    expect(agents.note ?? '').toContain(
      'omnara_list_agents, not an unusable command.',
    );
    expect(agents.note ?? '').toContain(
      '--cursor takes one opaque token (no spaces, quotes, control chars);',
    );
    expect(agents.note ?? '').toContain('not -- prefixed.');
    expect(agents.note ?? '').not.toContain(
      '--state <running|idle|waiting_on_interaction|archived>',
    );
    const interactions = specFor('interactions');
    expect(interactions.note ?? '').toContain('resolved/canceled are agent-scope only');
    expect(interactions.note ?? '').toContain(
      'project interactions endpoint has no state filter and returns open interactions only',
    );
    expect(interactions.note ?? '').toContain('--state defaults to open');
    expect(interactions.note ?? '').toContain(
      'Agent scope sends include_subagents: true; client-side filters; limit 50.',
    );
    expect(interactions.note ?? '').toContain(
      'Invalid flags are rejected without a network call.',
    );
    const login = specFor('login');
    expect(login.note ?? '').toContain('ask auto-denied');
    expect(login.note ?? '').toContain('/omnara login → approve in browser → /omnara poll');
    expect(login.note ?? '').toContain('OMNARA_TOKEN');
    const logout = specFor('logout');
    expect(logout.note ?? '').toMatch(/dashboard\/API revocation remains manual/iu);
    const use = specFor('use');
    expect(use.note ?? '').toMatch(/in-memory session default/u);
    expect(use.note ?? '').toContain('$DSH_HOME/profiles/<name>/cordis.patch.yml');
    const help = specFor('help');
    expect(help.note ?? '').toMatch(/zero model tokens/iu);
    expect(help.note ?? '').toMatch(/zero network/iu);
    expect(help.note ?? '').toMatch(/zero fs\/timers/iu);
    expect(agents.note ?? '').toContain('top-level, non-archived, limit 50');
    expect(agents.note ?? '').toContain('--state archived includes archived rows even without --archived');
    expect(agents.note ?? '').toContain('include_archived: true with activity_state=archived');
    expect(agents.note ?? '').toContain('single-token case-insensitive glob');

    const text = (await createCommandHarness().invoke('help')).text ?? '';
    for (const required of [
      'host-side SSE watch / auto-wake',
      'agent execution on Omnara continues unaffected',
      'never cancels the agent',
      'no server-side unsubscribe',
      'omnara_watch_agent(action: "start")',
      'omnara_archive_agent',
      'asks by default',
      'allowArchiveWithoutAsk: true',
      'resolved/canceled are agent-scope only',
      'project interactions endpoint has no state filter and returns open interactions only',
      'dashboard/API revocation remains manual',
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
      'is a temporary workaround only — revert it right after archive/delete.',
      'When the watch and wake were both armed it prints:',
      'With nothing active it prints "No active host-side watch for <agentId>."',
      'English-only in v0.9.0',
    ]) {
      expect(text, `help must contain ${required}`).toContain(required);
    }
    expect(text).not.toMatch(/\/omnara watch\b/u);
    const { classifyPermission } = await import('../src/permissions.js');
    expect(classifyPermission('omnara_archive_agent', { agentId: AGT_A }, 'ask-destructive')).toBe(
      'ask',
    );
  });
});


describe('/omnara unwatch --forget and watches --prune (v0.11.0 E1)', () => {
  it('unwatch --forget stops an active watch, disarms wake, and forgets the local retained snapshot with zero network', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const { fetchImpl, spy: fetchSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ notifyDebounceMs: 0, maxAutoWakesPerHour: 30 }),
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchImpl,
      },
    });
    const hub = harness.service.streamHub;
    hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: PROJ_A, agentId: AGT_A });
    await flush();
    fakeStream.stream(0).push(inputEvent(5));
    await flush();
    harness.service.wakeBridge.arm({ agentId: AGT_A, mode: 'inject', agent: fakeAgent('dsh_agent_1') });

    const result = await harness.invoke(`unwatch ${AGT_A} --forget`);
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain(`Stopped the host-side SSE watch and disarmed the auto-wake for ${AGT_A}.`);
    expect(text).toContain(
      `Removed the local retained cursor/buffer snapshot for ${AGT_A}; server history is untouched.`,
    );
    expect(text).toContain('A future implicit-baseline watch starts from the latest saved event.');
    expect(text).toContain('agent execution on Omnara continues unaffected.');
    expect(text).toContain('No server-side watch unsubscribe or agent cancel is sent.');
    expect(text).not.toContain('[truncated]');
    expect(text).not.toContain(PAT);
    expect(fakeStream.stream(0).aborted).toBe(true);
    expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(harness.service.listWatches()).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    harness.service.dispose();
  });

  it('unwatch --forget removes a retained-only snapshot and prints distinct honest output', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchSpy as never,
      },
    });
    const hub = harness.service.streamHub;
    hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: PROJ_A, agentId: AGT_A });
    await flush();
    hub.stopWatch(AGT_A);
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'stopped' });

    const result = await harness.invoke(`unwatch ${AGT_A} --forget`);
    expect(result.kind).toBe('success');
    const text = result.text ?? '';
    expect(text).toContain(
      `Removed the local retained cursor/buffer snapshot for ${AGT_A} (no active host-side watch or auto-wake existed)`,
    );
    expect(text).toContain('server history is untouched');
    expect(text).toContain(
      'A future implicit-baseline watch starts from the latest saved event',
    );
    expect(text).toContain('agent execution on Omnara continues unaffected.');
    expect(text).not.toContain('Stopped the host-side SSE watch');
    expect(text).not.toContain('Disarmed the orphan');
    expect(hub.status(AGT_A)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(harness.service.listWatches()).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('unwatch --forget with nothing active or retained is an honest no-op and accepts flag-first order', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchSpy as never },
    });
    for (const raw of [`unwatch ${AGT_A} --forget`, `unwatch --forget ${AGT_A}`]) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('success');
      const text = result.text ?? '';
      expect(text, raw).toContain(
        `No active host-side watch and no local retained snapshot for ${AGT_A}.`,
      );
      expect(text, raw).toContain('Nothing was stopped or removed');
      expect(text, raw).toContain('server history is untouched');
      expect(text, raw).not.toContain('Stopped the host-side SSE watch');
      expect(text, raw).not.toContain('Disarmed the orphan');
      expect(text, raw).toContain('agent execution on Omnara continues unaffected.');
      expect(text, raw).not.toContain(PAT);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('unwatch --forget validates flags strictly without echo and rejects malformed agents pre-network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const sentinelFlag = `--bogus_${PAT}`;
    const plainSentinel = 'bogus_sentinel_9f3k';
    const plainFlag = `--${plainSentinel}`;
    const unknownFlagMessage =
      'Unknown /omnara unwatch flag. Pass one agentId and optional --forget. Usage: /omnara unwatch <agentId> [--forget].';
    const oneAgentIdMessage =
      'Pass exactly one agentId. Usage: /omnara unwatch <agentId>. Unwatch stops only the host-side SSE watch / auto-wake; agent execution on Omnara continues unaffected.';
    const cases: Array<{ raw: string; expected: string; absent: string[] }> = [
      {
        raw: `unwatch ${AGT_A} --forget --forget`,
        expected:
          'Duplicate --forget flag; pass it at most once. Usage: /omnara unwatch <agentId> [--forget].',
        absent: [],
      },
      {
        raw: `unwatch ${AGT_A} ${plainFlag}`,
        expected: unknownFlagMessage,
        absent: [plainFlag, plainSentinel],
      },
      {
        raw: `unwatch ${AGT_A} ${sentinelFlag}`,
        expected: unknownFlagMessage,
        absent: [sentinelFlag],
      },
      {
        raw: `unwatch ${AGT_A} --forget extra`,
        expected: oneAgentIdMessage,
        absent: ['extra'],
      },
      {
        raw: `unwatch ${AGT_A} ${plainSentinel}`,
        expected: oneAgentIdMessage,
        absent: [plainSentinel],
      },
      {
        raw: `unwatch ${AGT_A} --forget=1`,
        expected: unknownFlagMessage,
        absent: ['--forget=1'],
      },
    ];
    for (const { raw, expected, absent } of cases) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toBe(expected);
      expect(result.text, raw).not.toContain(PAT);
      for (const value of absent) {
        expect(result.text, raw).not.toContain(value);
      }
    }
    for (const candidate of [
      'agt_bad',
      'agt_bogus_sentinel_9f3k',
      'agt_AAAAAAAAAAAAAAAAAAAAAAAAAA',
      `agt_${PAT}`,
    ]) {
      const result = await harness.invoke(`unwatch ${candidate} --forget`);
      expect(result.kind, candidate).toBe('error');
      expect(result.text, candidate).toBe(
        'Invalid agentId format. Pass an agent ID like agt_... shown by /omnara agents or omnara_list_agents; malformed values are not echoed. Usage: /omnara unwatch <agentId>.',
      );
      expect(result.text, candidate).not.toContain(candidate);
      expect(result.text, candidate).not.toContain(plainSentinel);
      expect(result.text, candidate).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('watches --prune removes only retained snapshots, prints the exact count, and leaves active/errored watches untouched', async () => {
    const fakeStream = createFakeOpenStream();
    const clock = createFakeClock();
    const { fetchImpl, spy: fetchSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        openAgentEventStream: fakeStream.open as never,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        fetch: fetchImpl,
      },
    });
    const hub = harness.service.streamHub;
    for (const id of [AGT_A, AGT_B, AGT_X]) {
      hub.startWatch({ client: {} as never, orgId: ORG_A, projectId: PROJ_A, agentId: id });
    }
    await flush();
    fakeStream.stream(0).push(inputEvent(1));
    fakeStream.stream(1).push(inputEvent(2));
    await flush();
    hub.stopWatch(AGT_B);
    fakeStream.stream(2).fail(new Error('stream failed'));
    await flush();
    await flush();
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'stopped' });
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });

    const result = await harness.invoke('watches --prune');
    expect(result.kind).toBe('success');
    expect(result.text).toBe(
      'Pruned 1 retained snapshots (active and errored watches unchanged; server history untouched).',
    );
    expect(hub.status(AGT_B)).toMatchObject({ active: false, connectionState: 'not_started' });
    expect(hub.status(AGT_A)).toMatchObject({ active: true, connectionState: 'connecting' });
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    const remaining = harness.service.listWatches();
    expect(remaining.map((entry) => entry.agentId).sort()).toEqual([AGT_A, AGT_X].sort());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();

    const again = await harness.invoke('watches --prune');
    expect(again.kind).toBe('success');
    expect(again.text).toBe('No retained snapshots to prune.');
    expect(hub.status(AGT_A).active).toBe(true);
    expect(hub.status(AGT_X)).toMatchObject({ active: false, connectionState: 'error' });
    harness.service.dispose();
  });

  it('watches --prune prints the exact empty message and rejects flags/trailing args pre-network', async () => {
    const fetchSpy = vi.fn();
    const harness = createCommandHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchSpy as never },
    });
    const empty = await harness.invoke('watches --prune');
    expect(empty.kind).toBe('success');
    expect(empty.text).toBe('No retained snapshots to prune.');

    const sentinel = `secret_${PAT}`;
    const plainSentinel = 'bogus_sentinel_9f3k';
    const plainFlag = `--${plainSentinel}`;
    const unknownFlagMessage = 'Unknown /omnara watches flag. Usage: /omnara watches [--prune].';
    const duplicateMessage =
      'Duplicate --prune flag; pass it at most once. Usage: /omnara watches [--prune].';
    const unexpectedMessage = 'Unexpected argument. Usage: /omnara watches [--prune].';
    const cases: Array<{ raw: string; expected: string; absent: string[] }> = [
      { raw: `watches --prune ${sentinel}`, expected: unexpectedMessage, absent: [sentinel] },
      {
        raw: 'watches --prune --prune',
        expected: duplicateMessage,
        absent: ['--prune --prune'],
      },
      {
        raw: `watches --bogus_${PAT}`,
        expected: unknownFlagMessage,
        absent: [`--bogus_${PAT}`],
      },
      {
        raw: `watches ${plainFlag}`,
        expected: unknownFlagMessage,
        absent: [plainFlag, plainSentinel],
      },
      { raw: 'watches --prune=1', expected: unknownFlagMessage, absent: ['--prune=1'] },
      { raw: 'watches extra', expected: unexpectedMessage, absent: ['watches extra'] },
      {
        raw: `watches --prune ${plainSentinel}`,
        expected: unexpectedMessage,
        absent: [plainSentinel],
      },
    ];
    for (const { raw, expected, absent } of cases) {
      const result = await harness.invoke(raw);
      expect(result.kind, raw).toBe('error');
      expect(result.text, raw).toBe(expected);
      expect(result.text, raw).not.toContain(PAT);
      for (const value of absent) {
        expect(result.text, raw).not.toContain(value);
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it('keeps the watches/unwatch registry specs, help, and detailed help in sync for the new flags', async () => {
    const harness = createCommandHarness();
    const watchesSpec = OMNARA_SUBCOMMANDS.find((spec) => spec.name === 'watches');
    const unwatchSpec = OMNARA_SUBCOMMANDS.find((spec) => spec.name === 'unwatch');
    expect(watchesSpec?.usage).toBe('watches [--prune]');
    expect(unwatchSpec?.usage).toBe('unwatch <agentId> [--forget]');
    expect(watchesSpec?.summary).toMatch(/prune/i);
    expect(unwatchSpec?.summary).toMatch(/forget/i);
    const pruneParam = watchesSpec?.params.find((param) => param.name === '--prune');
    expect(pruneParam).toMatchObject({
      kind: 'flag',
      type: 'boolean',
      takesValue: false,
      required: false,
    });
    expect(pruneParam?.description).toMatch(/active and errored watches untouched/i);
    expect(pruneParam?.description).toMatch(/server history untouched/i);
    const forgetParam = unwatchSpec?.params.find((param) => param.name === '--forget');
    expect(forgetParam).toMatchObject({
      kind: 'flag',
      type: 'boolean',
      takesValue: false,
      required: false,
    });
    expect(forgetParam?.description).toMatch(/local retained cursor\/buffer/i);
    expect(forgetParam?.description).toMatch(/server history untouched/i);
    expect(forgetParam?.description).toMatch(/starts from latest/i);
    expect(watchesSpec?.note ?? '').toContain('--prune');
    expect(watchesSpec?.note ?? '').toContain('server history untouched');
    expect(unwatchSpec?.note ?? '').toContain('--forget');
    expect(unwatchSpec?.note ?? '').toContain('server history untouched');
    expect(unwatchSpec?.note ?? '').toContain('starts from latest');

    const fullHelp = (await harness.invoke('help')).text ?? '';
    expect(fullHelp).toContain('watches [--prune]');
    expect(fullHelp).toContain('unwatch <agentId> [--forget]');
    expect(fullHelp).toContain('--prune');
    expect(fullHelp).toContain('--forget');
    expect(fullHelp).toContain('server history untouched');
    const watchesDetail = (await harness.invoke('help watches')).text ?? '';
    expect(watchesDetail).toContain('--prune');
    expect(watchesDetail).toContain('active and errored watches untouched');
    expect(watchesDetail).toContain('server history untouched');
    const unwatchDetail = (await harness.invoke('help unwatch')).text ?? '';
    expect(unwatchDetail).toContain('--forget');
    expect(unwatchDetail).toContain('local retained cursor/buffer');
    expect(unwatchDetail).toContain('server history untouched');
    expect(unwatchDetail).toContain('starts from latest');
    expect(unwatchDetail).toContain('agent execution on Omnara continues unaffected');
    expect(fullHelp).not.toMatch(/\/omnara watch\b/u);
    harness.service.dispose();
  });

  it('never calls cancelAgent or any server-side watch endpoint from the new local forget/prune paths', () => {
    const commandsSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'commands.ts'), 'utf8');
    const serviceSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'service.ts'), 'utf8');
    const hubSrc = readFileSync(join(import.meta.dirname, '..', 'src', 'stream-hub.ts'), 'utf8');
    expect(commandsSrc).not.toContain('cancelAgent');
    expect(serviceSrc).not.toContain('cancelAgent');
    expect(hubSrc).not.toContain('cancelAgent');
    expect(serviceSrc).toContain('forgetRetainedWatch');
    expect(serviceSrc).toContain('pruneRetainedWatches');
    expect(hubSrc).toContain('forgetRetained(');
    expect(hubSrc).toContain('pruneRetained(');
  });
});
