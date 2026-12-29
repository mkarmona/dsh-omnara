import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceAuthError } from '@omnara/sdk';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import { Config } from '../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../src/config.js';
import { plainUrlConfig, testConfig } from './helpers/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { renderTextBlock } from '../src/tool-helpers.js';
import { OmnaraService } from '../src/service.js';
import type { AuthFlowDeps } from '../src/auth.js';
import { registerAuthTools } from '../src/tools/auth.js';

const PAT = 'omnara_pat_v1_AbCdEf1234567890_-~+=';
const USER_ID = 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ORG_ID = 'org_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const USER_BODY = {
  user: { id: USER_ID, email: 'user@example.test', display_name: 'Test User' },
  orgs: [{ id: ORG_ID, name: 'Test Org', role: 'owner', created_at: '2026-01-01T00:00:00Z' }],
};
const DEVICE_CODE = 'device_code_tools_secret';
const MASKED = 'omnara_pat_v1_masked_preview_sentinel';

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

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

function createRecordingFetch(handler: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const spy = vi.fn(async (input: FetchInput, init?: FetchInit) => {
    const request =
      input instanceof Request
        ? new Request(input.url, {
            method: input.method,
            headers: input.headers,
            signal: init?.signal ?? input.signal,
          })
        : new Request(input, init);
    requests.push(request);
    return handler(request);
  });
  return { fetchImpl: spy as unknown as typeof fetch, spy, requests };
}

function createHarness(
  options: {
    config?: LiveConfig;
    stored?: { value: string; source: string };
    writable?: boolean;
    deps?: AuthFlowDeps;
  } = {},
) {
  const config = options.config ? plainUrlConfig(options.config) : testConfig();
  const fake = createFakeCredentials({ stored: options.stored, writable: options.writable });
  const tools: ToolDefinition[] = [];
  const disposers: Array<ReturnType<typeof vi.fn>> = [];
  const register = vi.fn((tool: ToolDefinition) => {
    const dispose = vi.fn();
    tools.push(tool);
    disposers.push(dispose);
    return dispose;
  });
  const ctx = { credentials: fake.ctx.credentials, tools: { register } };
  const service = new OmnaraService(config, options.deps);
  const dispose = registerAuthTools(ctx as never, config, service);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return { config, fake, tools, byName, register, disposers, ctx, service, dispose };
}

function execFor(signal = new AbortController().signal): never {
  return { signal } as never;
}

function validateOutput(tool: ToolDefinition, value: unknown): void {
  expect(validateJsonSchemaValue(tool.output.schema, value)).toEqual([]);
}

function renderText(
  tool: ToolDefinition,
  args: unknown,
  value: unknown,
  maxChars: number,
): string {
  const blocks = tool.output.render(args, value as never);
  expect(Array.isArray(blocks)).toBe(true);
  expect(blocks.length).toBeGreaterThan(0);
  let text = '';
  for (const block of blocks) {
    expect(block.type).toBe('text');
    if (block.type === 'text') {
      expect(block.text.length).toBeLessThanOrEqual(maxChars);
      text += block.text;
    }
  }
  return text;
}

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('registerAuthTools', () => {
  it('registers the four Batch 1 auth tools with concurrency and timeout metadata', () => {
    const config = Config({ maxPollWaitMs: 1_000 });
    const harness = createHarness({ config });

    expect(harness.register).toHaveBeenCalledTimes(4);
    expect([...harness.byName.keys()].sort()).toEqual([
      'omnara_auth_status',
      'omnara_login_poll',
      'omnara_login_start',
      'omnara_logout',
    ]);

    const status = harness.byName.get('omnara_auth_status')!;
    const start = harness.byName.get('omnara_login_start')!;
    const poll = harness.byName.get('omnara_login_poll')!;
    const logout = harness.byName.get('omnara_logout')!;

    expect(status.isConcurrencySafe?.({})).toBe(true);
    expect(start.isConcurrencySafe?.({})).toBe(false);
    expect(poll.isConcurrencySafe?.({})).toBe(false);
    expect(logout.isConcurrencySafe?.({})).toBe(false);

    for (const tool of [status, start, poll, logout]) {
      expect(tool.timeoutMs).toBeGreaterThan(0);
      expect(Number.isFinite(tool.timeoutMs)).toBe(true);
      expect(tool.description.length).toBeGreaterThan(20);
      for (const implementationWord of [
        'ctx.',
        'sdk.',
        'startDeviceAuth',
        'pollDeviceAuthToken',
        'createOmnaraClient',
        'getCurrentUser',
      ]) {
        expect(tool.description, `${tool.name} description`).not.toContain(implementationWord);
      }
    }
    expect(status.timeoutMs).toBe(15_000);
    expect(start.timeoutMs).toBe(20_000);
    expect(logout.timeoutMs).toBe(15_000);
    expect(poll.timeoutMs).toBeGreaterThanOrEqual(1_000);
    expect(poll.timeoutMs).toBeLessThanOrEqual(1_000 + 5_000);

    expect((poll.parameters as { required?: string[] }).required).toContain('loginSessionId');
    const pollParam = (poll.parameters as { properties?: Record<string, { description?: string }> })
      .properties?.loginSessionId;
    expect(pollParam?.description).toMatch(/omnara_login_start/i);
    expect(pollParam?.description).toMatch(/reuse.*same id/i);
    expect(start.description).not.toMatch(/omnara_login_poll/i);
    expect(poll.description).not.toMatch(/reuse|same id/i);

    harness.dispose();
    for (const dispose of harness.disposers) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects missing required poll arguments through defineTool validation', async () => {
    const harness = createHarness();
    const poll = harness.byName.get('omnara_login_poll')!;
    await expect(poll.execute({}, execFor())).rejects.toThrow(/invalid arguments/i);
  });
});

describe('omnara_auth_status tool', () => {
  it('renders unconfigured state without masked previews or API calls', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const harness = createHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_auth_status')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(result).toMatchObject({
      configured: false,
      authenticated: false,
      reason: 'unconfigured',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLogins: [],
    });
    expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(MASKED);
    expect('masked' in (result as object)).toBe(false);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/not configured|no omnara credential/i);
    expect(text).toContain('omnara_login_start');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).toContain('Pending logins: none');
    expect(text).not.toContain(MASKED);
  });

  it('reports a valid user, orgs, and metadata only', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(result).toMatchObject({
      configured: true,
      authenticated: true,
      source: 'env',
      writable: true,
      principalKind: 'user',
      user: { id: USER_ID, email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_ID, name: 'Test Org', role: 'owner' }],
      pendingLogins: [],
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain(PAT.slice(0, 12));
    expect(serialized).not.toContain(MASKED);
    expect('masked' in (result as object)).toBe(false);

    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain('user@example.test');
    expect(text).toContain('Test Org');
    expect(text).not.toContain('Sign-in help:');
    expect(text).not.toContain('ask auto-denied');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).not.toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).not.toContain('ctx.credentials');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('re-resolves the credential between auth status calls without caching the old token', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      if (new URL(request.url).pathname.endsWith('/projects')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse(USER_BODY);
    });
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    await tool.execute({}, execFor());
    harness.fake.setStored({ value: 'omnara_pat_v1_SecondTokenValue987', source: 'env' });
    await tool.execute({}, execFor());

    const meRequests = requests.filter((request) =>
      new URL(request.url).pathname.endsWith('/me'),
    );
    expect(meRequests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      'Bearer omnara_pat_v1_SecondTokenValue987',
    ]);
    expect(
      requests.map((request) => request.headers.get('authorization')),
    ).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT}`,
      'Bearer omnara_pat_v1_SecondTokenValue987',
      'Bearer omnara_pat_v1_SecondTokenValue987',
    ]);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
  });

  it('reports 403 org-key credentials as authenticated restricted principals', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'forbidden', error_description: 'org keys cannot access /me' }, 403),
    );
    const harness = createHarness({
      stored: { value: 'omnara_org_v1_OrgKeySecretSentinel', source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(result).toMatchObject({
      configured: true,
      authenticated: true,
      principalKind: 'org_key_or_restricted',
      reason: 'restricted_principal',
      pendingLogins: [],
    });
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/restricted|org.*key/i);
    expect(text).not.toMatch(/not logged in|logged out/i);
    expect(text).not.toContain('Sign-in help:');
    expect(text).not.toContain('ask auto-denied');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).not.toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).not.toContain('ctx.credentials');
    expect(text).not.toContain('OrgKeySecretSentinel');
    expect(JSON.stringify(result)).not.toContain('OrgKeySecretSentinel');
  });

  it('reports 401 credentials as expired or revoked without leaking the token', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'unauthorized', error_description: 'token rejected' }, 401),
    );
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(result).toMatchObject({
      configured: true,
      authenticated: false,
      reason: 'expired_or_revoked',
      pendingLogins: [],
    });
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/401|expired|revoked/i);
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain(PAT);
  });

  it('surfaces ordered safe pending login metadata in result and render, pruning expired sessions', async () => {
    let now = 1_700_000_000_000;
    let counter = 0;
    const harness = createHarness({
      deps: { now: () => now, generateId: () => `login_${String(++counter).padStart(2, '0')}` },
    });
    const tool = harness.byName.get('omnara_auth_status')!;
    const add = (expiresAt: number, code: string) =>
      harness.service.loginStore.add({
        deviceCode: code,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: 'omnara-cli',
        intervalSeconds: 5,
        expiresAt,
      });
    const late = add(now + 120_000, DEVICE_CODE);
    const early = add(now + 30_000, DEVICE_CODE);
    add(now - 1, DEVICE_CODE);

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({
      configured: false,
      authenticated: false,
      pendingLogins: [
        { loginSessionId: early, expiresAt: new Date(now + 30_000).toISOString() },
        { loginSessionId: late, expiresAt: new Date(now + 120_000).toISOString() },
      ],
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(DEVICE_CODE);
    expect(serialized).not.toContain('deviceCode');
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain(MASKED);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain('Pending logins (2):');
    expect(text).toContain(early);
    expect(text).toContain(late);
    expect(text).toContain(new Date(now + 30_000).toISOString());
    expect(text).toContain(new Date(now + 120_000).toISOString());
    expect(text).toContain('/omnara poll');
    expect(text).toContain('omnara_login_poll');
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text.indexOf(early)).toBeLessThan(text.indexOf(late));
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(MASKED);

    now += 31_000;
    const pruned = await tool.execute({}, execFor());
    validateOutput(tool, pruned);
    expect(pruned).toMatchObject({
      pendingLogins: [
        { loginSessionId: late, expiresAt: new Date(1_700_000_000_000 + 120_000).toISOString() },
      ],
    });
    const prunedText = renderText(tool, {}, pruned, harness.config.maxRenderTextChars);
    expect(prunedText).toContain('Pending logins (1):');
    expect(prunedText).not.toContain(early);
    expect(prunedText).toContain(late);
  });

  it('redacts token-shaped pending login ids in the canonical result and render', async () => {
    const harness = createHarness({
      deps: { now: () => 1_700_000_000_000, generateId: () => `login_${PAT}` },
    });
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: 1_700_000_060_000,
    });
    const tool = harness.byName.get('omnara_auth_status')!;
    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).not.toContain(PAT);
    expect(text).toContain('[REDACTED]');
  });

  it('bounds pending login rendering by maxRenderTextChars', async () => {
    const harness = createHarness({
      config: Config({ maxRenderTextChars: 48 }),
      deps: { now: () => 1_700_000_000_000, generateId: () => 'login_bound' },
    });
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: 1_700_000_060_000,
    });
    const tool = harness.byName.get('omnara_auth_status')!;
    const result = await tool.execute({}, execFor());
    const text = renderText(tool, {}, result, 48);
    expect(text.length).toBeLessThanOrEqual(48);
    expect(text).toContain('[truncated]');
  });

  it('redacts bearer tokens echoed by upstream errors thrown from the tool', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: 'invalid_request', error_description: `upstream echoed Bearer ${PAT}` },
        400,
      ),
    );
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    let caught: unknown;
    try {
      await tool.execute({}, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).not.toContain(PAT);
    expect(message).toContain('[REDACTED]');
  });

  it('redacts tokens echoed by upstream profile fields in result and rendered text', async () => {
    const echoBody = {
      user: { id: USER_ID, email: 'user@example.test', display_name: `Test ${PAT}` },
      orgs: [
        {
          id: ORG_ID,
          name: `Org ${PAT}`,
          role: 'owner',
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    };
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(echoBody));
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_auth_status')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
  });

  it('redacts secrets passed directly to the render projection', () => {
    const harness = createHarness();
    const status = harness.byName.get('omnara_auth_status')!;
    const poll = harness.byName.get('omnara_login_poll')!;

    const statusValue = {
      configured: true,
      authenticated: true,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      principalKind: 'user',
      user: { id: USER_ID, email: 'user@example.test', displayName: `Test ${PAT}` },
      orgs: [{ id: ORG_ID, name: `Org ${PAT}`, role: 'owner' }],
      pendingLogins: [{ loginSessionId: 'login_x', expiresAt: '2026-01-01T00:00:00.000Z' }],
    };
    const statusText = renderText(status, {}, statusValue, harness.config.maxRenderTextChars);
    expect(statusText).toContain('[REDACTED]');
    expect(statusText).not.toContain(PAT);

    const pollValue = {
      status: 'authenticated',
      storedSource: 'file',
      user: { id: USER_ID, email: 'user@example.test', displayName: `Test ${PAT}` },
      orgs: [{ id: ORG_ID, name: `Org ${PAT}`, role: 'owner' }],
    };
    const pollText = renderText(
      poll,
      { loginSessionId: 'login_x' },
      pollValue,
      harness.config.maxRenderTextChars,
    );
    expect(pollText).toContain('[REDACTED]');
    expect(pollText).not.toContain(PAT);
  });
});

describe('omnara_login_start tool', () => {
  function startDeps(overrides: Partial<AuthFlowDeps> = {}): AuthFlowDeps {
    return {
      now: () => 1_700_000_000_000,
      hostname: () => 'laptop',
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

  it('returns verification details, renders both plain URLs and the code, and hides the device code', async () => {
    const harness = createHarness({ deps: startDeps() });
    const tool = harness.byName.get('omnara_login_start')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(Object.keys(result as object).sort()).toEqual([
      'expiresAt',
      'expiresInSeconds',
      'intervalSeconds',
      'loginSessionId',
      'userCode',
      'verificationUri',
      'verificationUriComplete',
      'writable',
    ]);
    expect(result).toMatchObject({
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://app.omnara.com/device',
      verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
      expiresAt: new Date(1_700_000_000_000 + 600_000).toISOString(),
      expiresInSeconds: 600,
      intervalSeconds: 5,
      writable: true,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(DEVICE_CODE);
    expect('deviceCode' in (result as object)).toBe(false);

    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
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
    const id = (result as { loginSessionId: string }).loginSessionId;
    expect(text).toContain(`Then run /omnara poll ${id} until it reports authenticated`);
    expect(text).toContain(`omnara_login_poll with loginSessionId ${id}`);
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text.indexOf('Then run /omnara poll')).toBeLessThan(
      text.indexOf('Minted Omnara tokens'),
    );
    expect(text).toMatch(/omnara_tokens\(action: "revoke"\)/);
    expect(text).not.toContain('revokePersonalAccessToken');
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(MASKED);
  });

  it('surfaces a read-only credential warning in result and rendered text', async () => {
    const harness = createHarness({ writable: false, deps: startDeps() });
    const tool = harness.byName.get('omnara_login_start')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(result).toMatchObject({ writable: false });
    expect((result as { warning?: string }).warning).toMatch(/read-only/i);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/read-only/i);
  });

  it('redacts before truncating at the render boundary for the shared helper and auth tool render', () => {
    const secret = 'devcode_render_boundary_secret_123';
    const unregister = registerEphemeralSecret(secret);
    try {
      const maxChars = 62;
      const raw = `${'p'.repeat(40)}${secret} ${'z'.repeat(40)}`;
      const direct = renderTextBlock(raw, maxChars);
      const directText = direct[0]?.text ?? '';
      expect(directText.length).toBeLessThanOrEqual(maxChars);
      expect(directText).toContain('[REDACTED]');
      expect(directText).toContain('[truncated]');
      expect(directText).not.toContain('devcode_');

      const harness = createHarness({ config: Config({ maxRenderTextChars: maxChars }) });
      const poll = harness.byName.get('omnara_login_poll')!;
      const value = { status: 'access_denied', loginSessionId: 'login_x', message: raw };
      const text = renderText(poll, { loginSessionId: 'login_x' }, value, maxChars);
      expect(text.length).toBeLessThanOrEqual(maxChars);
      expect(text).toContain('[REDACTED]');
      expect(text).toContain('[truncated]');
      expect(text).not.toContain('devcode_');
    } finally {
      unregister();
    }
  });

  it('caps rendered output at maxRenderTextChars with a truncation marker', async () => {
    const config = Config({ maxRenderTextChars: 32 });
    const harness = createHarness({ config, deps: startDeps() });
    const tool = harness.byName.get('omnara_login_start')!;

    const result = await tool.execute({}, execFor());
    const text = renderText(tool, {}, result, 32);
    expect(text.length).toBeLessThanOrEqual(32);
    expect(text).toContain('[truncated]');
  });
});

describe('omnara_login_poll tool', () => {
  const now = 1_700_000_000_000;

  function createPending(service: OmnaraService, loginSessionId = 'login_pending') {
    const actualId = service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 600_000,
    });
    expect(actualId).toBeTruthy();
    return actualId;
  }

  it('returns pending with a reusable session id when the caller signal is already aborted', async () => {
    const harness = createHarness({ deps: { now: () => now, generateId: () => 'login_pending' } });
    const tool = harness.byName.get('omnara_login_poll')!;
    const loginSessionId = createPending(harness.service);
    const aborted = new AbortController();
    aborted.abort();

    const result = await tool.execute(
      { loginSessionId },
      execFor(aborted.signal),
    );
    validateOutput(tool, result);

    expect(result).toEqual({
      status: 'pending',
      loginSessionId,
      nextPollAfterSeconds: 5,
      expiresAt: new Date(now + 600_000).toISOString(),
    });
    const text = renderText(tool, { loginSessionId }, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/pending/i);
    expect(text).toContain(loginSessionId);
    expect(text).toContain(`/omnara poll ${loginSessionId}`);
    expect(text).toContain(`omnara_login_poll with loginSessionId ${loginSessionId}`);
    expect(text).toContain('ask auto-denied');
    expect(text).toContain('OMNARA_TOKEN');
    expect(text).toContain('/omnara login → approve in browser → /omnara poll');
    expect(text).not.toContain('permissionMode: allow-all');
    expect(text).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(text).toContain('ctx.credentials');
    expect(text).not.toContain(DEVICE_CODE);
    expect(harness.service.loginStore.get(loginSessionId)?.deviceCode).toBe(DEVICE_CODE);
  });

  it('bounds a hung post-token profile lookup by maxPollWaitMs and cleans the session', async () => {
    const config = Config({ maxPollWaitMs: 30 });
    const deps: AuthFlowDeps = {
      now: () => now,
      generateId: () => 'login_hung_profile_tool',
      pollDeviceAuthToken: async () => PAT,
      getCurrentUser: async () => await new Promise<never>(() => {}),
    };
    const harness = createHarness({ config, deps });
    const tool = harness.byName.get('omnara_login_poll')!;
    const loginSessionId = createPending(harness.service);
    const started = Date.now();
    const result = await tool.execute({ loginSessionId }, execFor());
    validateOutput(tool, result);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result).toEqual({ status: 'authenticated', storedSource: 'file' });
    expect(harness.service.loginStore.size).toBe(0);
    const text = renderText(tool, { loginSessionId }, result, harness.config.maxRenderTextChars);
    expect(text).toContain('Omnara login complete');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(DEVICE_CODE);
  });

  it('returns authenticated without the token and renders the signed-in user', async () => {
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const deps: AuthFlowDeps = {
      now: () => now,
      generateId: () => 'login_ok',
      fetch: fetchImpl,
      pollDeviceAuthToken: async () => PAT,
    };
    const harness = createHarness({ deps });
    const tool = harness.byName.get('omnara_login_poll')!;
    const loginSessionId = createPending(harness.service);

    const result = await tool.execute({ loginSessionId }, execFor());
    validateOutput(tool, result);

    expect(Object.keys(result as object).sort()).toEqual([
      'orgs',
      'status',
      'storedSource',
      'user',
    ]);
    expect(result).toMatchObject({
      status: 'authenticated',
      storedSource: 'file',
      user: { id: USER_ID, email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_ID, name: 'Test Org', role: 'owner' }],
    });
    expect(harness.fake.spies.set).toHaveBeenCalledTimes(1);
    expect(harness.fake.spies.set.mock.calls[0]?.[1]).toBe(PAT);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain(DEVICE_CODE);

    const text = renderText(tool, { loginSessionId }, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/signed in|complete/i);
    expect(text).toContain('user@example.test');
    expect(text).toContain('Test Org');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(DEVICE_CODE);
  });

  it('redacts tokens echoed by profile data in login poll results and rendered text', async () => {
    const echoBody = {
      user: { id: USER_ID, email: 'user@example.test', display_name: `Test ${PAT}` },
      orgs: [
        {
          id: ORG_ID,
          name: `Org ${PAT}`,
          role: 'owner',
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    };
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(echoBody));
    const deps: AuthFlowDeps = {
      now: () => now,
      generateId: () => 'login_echo',
      fetch: fetchImpl,
      pollDeviceAuthToken: async () => PAT,
    };
    const harness = createHarness({ deps });
    const tool = harness.byName.get('omnara_login_poll')!;
    const loginSessionId = createPending(harness.service);

    const result = await tool.execute({ loginSessionId }, execFor());
    validateOutput(tool, result);

    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = renderText(tool, { loginSessionId }, result, harness.config.maxRenderTextChars);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
  });

  it.each(['access_denied', 'expired_token'] as const)(
    'renders terminal %s outcomes and clears pending state',
    async (code) => {
      const deps: AuthFlowDeps = {
        now: () => now,
        generateId: () => 'login_terminal',
        pollDeviceAuthToken: async () => {
          throw new DeviceAuthError(code);
        },
      };
      const harness = createHarness({ deps });
      const tool = harness.byName.get('omnara_login_poll')!;
      const loginSessionId = createPending(harness.service);

      const result = await tool.execute({ loginSessionId }, execFor());
      validateOutput(tool, result);

      expect(result).toMatchObject({ status: code, loginSessionId });
      expect(harness.service.loginStore.get(loginSessionId)).toBeUndefined();
      const text = renderText(tool, { loginSessionId }, result, harness.config.maxRenderTextChars);
      expect(text).toMatch(code === 'access_denied' ? /denied/i : /expired/i);
      expect(text).not.toContain(DEVICE_CODE);
      expect(text).not.toContain(PAT);
    },
  );

  it('redacts errors thrown by the poll flow', async () => {
    const deps: AuthFlowDeps = {
      now: () => now,
      generateId: () => 'login_error',
      pollDeviceAuthToken: async () => {
        throw new Error(`upstream rejected Authorization: Bearer ${PAT}`);
      },
    };
    const harness = createHarness({ deps });
    const tool = harness.byName.get('omnara_login_poll')!;
    const loginSessionId = createPending(harness.service);

    let caught: unknown;
    try {
      await tool.execute({ loginSessionId }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(PAT);
    expect((caught as Error).message).toContain('[REDACTED]');
  });
});

describe('omnara_logout tool', () => {
  it('unsets the credential, clears pending logins, and renders the revocation note', async () => {
    const now = 1_700_000_000_000;
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: { now: () => now, generateId: () => 'login_logout' },
    });
    const tool = harness.byName.get('omnara_logout')!;
    harness.service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(Object.keys(result as object).sort()).toEqual([
      'credentialRefName',
      'note',
      'pendingLoginsCleared',
      'revokedRemotely',
      'status',
    ]);
    expect(result).toMatchObject({
      status: 'logged_out',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLoginsCleared: 1,
      revokedRemotely: false,
    });
    expect(harness.fake.spies.unset).toHaveBeenCalledTimes(1);
    expect(harness.service.loginStore.size).toBe(0);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain('dashboard');
    expect(text).toContain('omnara_tokens(action: "revoke")');
    expect(text).not.toContain('revokePersonalAccessToken');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain(MASKED);
  });

  it('rejects a pre-aborted logout execution without unsetting', async () => {
    const harness = createHarness({ stored: { value: PAT, source: 'env' } });
    const tool = harness.byName.get('omnara_logout')!;
    const controller = new AbortController();
    controller.abort();

    await expect(tool.execute({}, execFor(controller.signal))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(harness.fake.spies.unset).not.toHaveBeenCalled();
  });
});

describe('auth tool output schemas are strict', () => {
  it('rejects unexpected extra fields on every auth tool output', () => {
    const harness = createHarness();
    const status = harness.byName.get('omnara_auth_status')!;
    const start = harness.byName.get('omnara_login_start')!;
    const poll = harness.byName.get('omnara_login_poll')!;
    const logout = harness.byName.get('omnara_logout')!;

    const validStatus = {
      configured: false,
      authenticated: false,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      reason: 'unconfigured',
      pendingLogins: [],
    };
    expect(validateJsonSchemaValue(status.output.schema, validStatus)).toEqual([]);
    expect(
      validateJsonSchemaValue(status.output.schema, {
        ...validStatus,
        pendingLogins: [
          { loginSessionId: 'login_x', expiresAt: '2026-01-01T00:00:00.000Z' },
        ],
      }),
    ).toEqual([]);
    const { pendingLogins: _omitted, ...missingPending } = validStatus;
    expect(validateJsonSchemaValue(status.output.schema, missingPending).length).toBeGreaterThan(0);
    for (const extra of [
      { masked: 'masked-preview-must-not-validate' },
      { deviceCode: 'device-code-must-not-validate' },
      { token: PAT },
    ]) {
      expect(
        validateJsonSchemaValue(status.output.schema, { ...validStatus, ...extra }).length,
        `status extra ${Object.keys(extra)[0]}`,
      ).toBeGreaterThan(0);
    }
    for (const extra of [
      { deviceCode: 'device-code-must-not-validate' },
      { token: PAT },
      { masked: 'masked-preview-must-not-validate' },
    ]) {
      expect(
        validateJsonSchemaValue(status.output.schema, {
          ...validStatus,
          pendingLogins: [
            {
              loginSessionId: 'login_x',
              expiresAt: '2026-01-01T00:00:00.000Z',
              ...extra,
            },
          ],
        }).length,
        `pending login extra ${Object.keys(extra)[0]}`,
      ).toBeGreaterThan(0);
    }
    for (const missing of [
      { expiresAt: '2026-01-01T00:00:00.000Z' },
      { loginSessionId: 'login_x' },
    ]) {
      expect(
        validateJsonSchemaValue(status.output.schema, {
          ...validStatus,
          pendingLogins: [missing],
        }).length,
        `pending login missing ${missing.loginSessionId === undefined ? 'loginSessionId' : 'expiresAt'}`,
      ).toBeGreaterThan(0);
    }
    expect(
      validateJsonSchemaValue(status.output.schema, {
        ...validStatus,
        pendingLogins: [
          {
            loginSessionId: 'login_x',
            expiresAt: '2026-01-01T00:00:00.000Z',
            extra: 'extra-field-must-not-validate',
          },
        ],
      }).length,
    ).toBeGreaterThan(0);

    expect(
      validateJsonSchemaValue(start.output.schema, {
        loginSessionId: 'login_x',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://app.omnara.com/device',
        verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
        expiresAt: '2026-01-01T00:00:00.000Z',
        expiresInSeconds: 600,
        intervalSeconds: 5,
        writable: true,
        deviceCode: 'device-code-must-not-validate',
      }).length,
    ).toBeGreaterThan(0);

    const pending = {
      status: 'pending',
      loginSessionId: 'login_x',
      nextPollAfterSeconds: 5,
      expiresAt: '2026-01-01T00:00:00.000Z',
    };
    expect(validateJsonSchemaValue(poll.output.schema, pending)).toEqual([]);
    expect(
      validateJsonSchemaValue(poll.output.schema, { ...pending, deviceCode: 'secret' }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(poll.output.schema, { ...pending, token: PAT }).length,
    ).toBeGreaterThan(0);

    const authenticated = { status: 'authenticated', storedSource: 'file' };
    expect(validateJsonSchemaValue(poll.output.schema, authenticated)).toEqual([]);
    expect(
      validateJsonSchemaValue(poll.output.schema, { ...authenticated, token: PAT }).length,
    ).toBeGreaterThan(0);

    const loggedOut = {
      status: 'logged_out',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLoginsCleared: 0,
      revokedRemotely: false,
      note: 'done',
    };
    expect(validateJsonSchemaValue(logout.output.schema, loggedOut)).toEqual([]);
    expect(
      validateJsonSchemaValue(logout.output.schema, { ...loggedOut, token: PAT }).length,
    ).toBeGreaterThan(0);
  });
});

describe('OmnaraService disposal', () => {
  it('clears pending logins and unregisters device codes on dispose', () => {
    const service = new OmnaraService(testConfig(), {
      now: () => 1_700_000_000_000,
      generateId: () => 'login_dispose',
    });
    service.loginStore.add({
      deviceCode: DEVICE_CODE,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: 1_700_000_060_000,
    });
    expect(service.loginStore.size).toBe(1);
    service.dispose();
    expect(service.loginStore.size).toBe(0);
  });
});

describe('v0.4.0 auth status sign-in help footer visibility', () => {
  it('hides the sign-in help footer when authenticated and shows it when unauthenticated', async () => {
    const unauth = createHarness();
    const unauthTool = unauth.byName.get('omnara_auth_status')!;
    const unauthResult = await unauthTool.execute({}, execFor());
    const unauthText = renderText(unauthTool, {}, unauthResult, unauth.config.maxRenderTextChars);
    expect(unauthText).toContain('Sign-in help:');
    expect(unauthText).toContain('ask auto-denied');
    expect(unauthText).toContain('/omnara login → approve in browser → /omnara poll');
    expect(unauthText).not.toContain('permissionMode: allow-all');
    expect(unauthText).toContain('OMNARA_TOKEN');
    expect(unauthText).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(unauthText).toContain('ctx.credentials');

    const auth = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch((request) => {
          if (new URL(request.url).pathname.endsWith('/projects')) {
            return jsonResponse({ data: [], next_cursor: null });
          }
          return jsonResponse(USER_BODY);
        }).fetchImpl,
      },
    });
    const authTool = auth.byName.get('omnara_auth_status')!;
    const authResult = (await authTool.execute({}, execFor())) as { authenticated: boolean };
    expect(authResult.authenticated).toBe(true);
    const authText = renderText(authTool, {}, authResult, auth.config.maxRenderTextChars);
    expect(authText).not.toContain('Sign-in help:');
    expect(authText).not.toContain('ask auto-denied');
    expect(authText).not.toContain('permissionMode: allow-all');
    expect(authText).not.toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(authText).not.toContain('ctx.credentials');
    expect(authText).toContain('Pending logins: none');

    const orgKey = createHarness({
      stored: { value: 'omnara_org_v1_OrgKeyFooterSentinel', source: 'env' },
      deps: {
        fetch: createRecordingFetch(() => jsonResponse({ error: 'forbidden' }, 403)).fetchImpl,
      },
    });
    const orgTool = orgKey.byName.get('omnara_auth_status')!;
    const orgResult = (await orgTool.execute({}, execFor())) as { authenticated: boolean };
    expect(orgResult.authenticated).toBe(true);
    const orgText = renderText(orgTool, {}, orgResult, orgKey.config.maxRenderTextChars);
    expect(orgText).not.toContain('Sign-in help:');
    expect(orgText).not.toContain('ask auto-denied');

    const expired = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() => jsonResponse({ error: 'unauthorized' }, 401)).fetchImpl,
      },
    });
    const expiredTool = expired.byName.get('omnara_auth_status')!;
    const expiredResult = (await expiredTool.execute({}, execFor())) as { authenticated: boolean };
    expect(expiredResult.authenticated).toBe(false);
    const expiredText = renderText(expiredTool, {}, expiredResult, expired.config.maxRenderTextChars);
    expect(expiredText).toContain('Sign-in help:');
    expect(expiredText).toContain('ask auto-denied');
  });
});

describe('v0.4.0 auth status scope and session cleanup', () => {
  const NOW_ISO = new Date(1_700_000_000_000).toISOString();
  function projectList(items: Array<{ id: string; name: string }>) {
    return {
      data: items.map((item) => ({
        id: item.id,
        org_id: ORG_ID,
        name: item.name,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
        access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
      })),
      next_cursor: null,
    };
  }

  it('renders active scope from session/config/auto/unset and redacts scope ids', async () => {
    const config = Config({ defaultOrgId: ORG_ID, defaultProjectId: 'proj_default' });
    const harness = createHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() => jsonResponse(USER_BODY)).fetchImpl,
      },
    });
    const tool = harness.byName.get('omnara_auth_status')!;
    const result = (await tool.execute({}, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.scope).toEqual({
      orgId: ORG_ID,
      projectId: 'proj_default',
      orgSource: 'config',
      projectSource: 'config',
    });
    let text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain(
      `Scope: org ${ORG_ID} (source: config), project proj_default (source: config).`,
    );

    harness.service.setSessionScope({ orgId: ORG_ID, projectId: 'proj_session' });
    const sessionResult = (await tool.execute({}, execFor())) as Record<string, unknown>;
    validateOutput(tool, sessionResult);
    expect(sessionResult.scope).toMatchObject({
      orgSource: 'session',
      projectSource: 'session',
      projectId: 'proj_session',
    });
    text = renderText(tool, {}, sessionResult, harness.config.maxRenderTextChars);
    expect(text).toContain('source: session');

    harness.service.clearSessionScope();
    const autoHarness = createHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch((request) => {
          if (new URL(request.url).pathname.endsWith('/projects')) {
            return jsonResponse(
              projectList([{ id: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Auto project' }]),
            );
          }
          return jsonResponse(USER_BODY);
        }).fetchImpl,
      },
    });
    const autoResult = (await autoHarness.byName
      .get('omnara_auth_status')!
      .execute({}, execFor())) as Record<string, unknown>;
    validateOutput(autoHarness.byName.get('omnara_auth_status')!, autoResult);
    expect(autoResult.scope).toEqual({
      orgId: ORG_ID,
      projectId: 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      orgSource: 'auto',
      projectSource: 'auto',
    });
  });

  it('keeps the auth status schema strict for the additive scope object', () => {
    const harness = createHarness();
    const status = harness.byName.get('omnara_auth_status')!;
    const valid = {
      configured: false,
      authenticated: false,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      reason: 'unconfigured',
      pendingLogins: [],
      scope: {
        orgId: 'org_a',
        projectId: 'proj_a',
        orgSource: 'session',
        projectSource: 'session',
      },
    };
    expect(validateJsonSchemaValue(status.output.schema, valid)).toEqual([]);
    for (const badScope of [
      { orgSource: 'session' },
      { orgSource: 'session', projectSource: 'session', token: PAT },
      { orgSource: 'session', projectSource: 'session', masked: 'masked-preview' },
      { orgSource: 'bogus', projectSource: 'session' },
      { orgSource: 'session', projectSource: 42 },
    ]) {
      expect(
        validateJsonSchemaValue(status.output.schema, { ...valid, scope: badScope }).length,
        JSON.stringify(badScope),
      ).toBeGreaterThan(0);
    }
    const { scope: _omittedScope, ...withoutScope } = valid;
    expect(validateJsonSchemaValue(status.output.schema, withoutScope)).toEqual([]);
  });

  it('clears in-memory session scope on logout tool execution', async () => {
    const harness = createHarness({
      stored: { value: PAT, source: 'env' },
    });
    harness.service.setSessionScope({ orgId: ORG_ID, projectId: 'proj_a' });
    expect(harness.service.getSessionScope()).toEqual({ orgId: ORG_ID, projectId: 'proj_a' });
    const tool = harness.byName.get('omnara_logout')!;
    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(harness.service.getSessionScope()).toEqual({});
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/session scope cleared/i);
  });
});

describe('v0.4.0 review round 1: login approval URI safety', () => {
  const NOW_MS = 1_700_000_000_000;
  function loginDeps(verificationUri: string, verificationUriComplete: string): AuthFlowDeps {
    return {
      now: () => NOW_MS,
      hostname: () => 'laptop',
      startDeviceAuth: async (options) => ({
        deviceCode: DEVICE_CODE,
        userCode: 'ABCD-EFGH',
        verificationUri,
        verificationUriComplete,
        expiresInSeconds: 600,
        intervalSeconds: 5,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: options.clientId,
      }),
    };
  }
  const UNSAFE = [
    'https://app.omnara.com/device?user_code=x) [Click here](https://evil.test)',
    'https://app.omnara.com/device?user_code=x\nRun /omnara use evil',
    'https://app.omnara.com/device?user_code=x with space',
    'javascript:alert(1)',
    'http://app.omnara.com/device?user_code=x',
    'relative/path',
    `https://app.omnara.com/device?user_code=${'a'.repeat(2_050)}`,
    'https://app.omnara.com/device?user_code=x\u2028evil',
    'https://app.omnara.com/device?user_code=x\u00a0evil',
    'https://app.omnara.com/device?user_code=x\u0085evil',
    'https://app.omnara.com/device?user_code=x\ufeffevil',
  ];

  it('omits Markdown and bare URI lines for unsafe URIs while keeping code and notes', async () => {
    for (const uri of UNSAFE) {
      const harness = createHarness({ deps: loginDeps(uri, uri) });
      const tool = harness.byName.get('omnara_login_start')!;
      const result = await tool.execute({}, execFor());
      validateOutput(tool, result);
      const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
      expect(text, uri).not.toContain('[Approve Omnara login](');
      expect(text, uri).toContain('Approval link unavailable');
      expect(text, uri).toContain('Fallback link unavailable');
      expect(text, uri).not.toContain(uri);
      expect(text, uri).not.toContain('evil.test');
      expect(text, uri).not.toContain('javascript:');
      expect(text.split('\n'), uri).toContain('ABCD-EFGH');
      expect(text, uri).not.toContain('Run /omnara use evil');
      expect(text, uri).toContain('Then run /omnara poll');
      expect(text, uri).toContain('Minted Omnara tokens');
      expect(text, uri).not.toContain(DEVICE_CODE);
      expect(text, uri).not.toContain(PAT);
    }
  });

  it('keeps a safe Markdown link while omitting only an unsafe fallback URI', async () => {
    const complete = 'https://app.omnara.com/device?user_code=AB(CD)';
    const harness = createHarness({
      deps: loginDeps('javascript:alert(1)', complete),
    });
    const tool = harness.byName.get('omnara_login_start')!;
    const result = await tool.execute({}, execFor());
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    const lines = text.split('\n');
    const markdown = '[Approve Omnara login](https://app.omnara.com/device?user_code=AB%28CD%29)';
    expect(lines).toContain(markdown);
    expect(lines[lines.indexOf(markdown) + 1]).toBe(complete);
    expect(text).toContain('Fallback link unavailable');
    expect(text).not.toContain('javascript:');
    expect(lines).toContain('ABCD-EFGH');
  });
  it('rejects newline/whitespace/script/overlong user codes and preserves login labels', async () => {
    const unsafeCodes = [
      'ABCD-EFGH\n[Click here](https://evil.test)',
      'AB CD',
      '<script>alert(1)</script>',
      `A${'B'.repeat(64)}`,
    ];
    for (const userCode of unsafeCodes) {
      const harness = createHarness({
        deps: {
          now: () => NOW_MS,
          hostname: () => 'laptop',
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
        },
      });
      const tool = harness.byName.get('omnara_login_start')!;
      const result = (await tool.execute({}, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result.userCode, userCode).toBe('');
      const serialized = JSON.stringify(result);
      expect(serialized, userCode).not.toContain('evil.test');
      expect(serialized, userCode).not.toContain('<script>');
      const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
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

    const safeHarness = createHarness({
      deps: {
        now: () => NOW_MS,
        hostname: () => 'laptop',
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
      },
    });
    const safeTool = safeHarness.byName.get('omnara_login_start')!;
    const safeResult = await safeTool.execute({}, execFor());
    const safeText = renderText(safeTool, {}, safeResult, safeHarness.config.maxRenderTextChars);
    expect(safeText.split('\n')).toContain('ABCD-EFGH');
    expect(safeText).not.toContain('Code unavailable');
  });

});

describe('v0.4.0 review round 3: safeUserCode trim behavior', () => {
  const NOW_MS = 1_700_000_000_000;
  function depsFor(userCode: string): AuthFlowDeps {
    return {
      now: () => NOW_MS,
      hostname: () => 'laptop',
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
    };
  }

  it('trims padded safe user codes and treats spaces-only/padded-unsafe codes as unavailable', async () => {
    const safeHarness = createHarness({ deps: depsFor('  ABCD-EFGH  ') });
    const safeTool = safeHarness.byName.get('omnara_login_start')!;
    const safeResult = (await safeTool.execute({}, execFor())) as Record<string, unknown>;
    validateOutput(safeTool, safeResult);
    expect(safeResult.userCode).toBe('ABCD-EFGH');
    const safeText = renderText(safeTool, {}, safeResult, safeHarness.config.maxRenderTextChars);
    expect(safeText.split('\n')).toContain('ABCD-EFGH');
    expect(safeText.split('\n').filter((line) => line === 'ABCD-EFGH')).toHaveLength(1);
    expect(safeText).not.toContain('Code unavailable');
    expect(safeText).toContain('Or enter this code:');
    expect(safeText).toContain('Expires:');
    expect(safeText).toContain('Then run /omnara poll');

    for (const unsafePadded of ['   ', '  AB CD  ', '  <script>x</script>  ']) {
      const harness = createHarness({ deps: depsFor(unsafePadded) });
      const tool = harness.byName.get('omnara_login_start')!;
      const result = (await tool.execute({}, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result.userCode, unsafePadded).toBe('');
      const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
      expect(text, unsafePadded).toContain('Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.');
      expect(text, unsafePadded).not.toContain('<script>');
      expect(text.split('\n'), unsafePadded).not.toContain('AB CD');
      expect(text.split('\n'), unsafePadded).not.toContain('ABCD-EFGH');
    }
  });
});
