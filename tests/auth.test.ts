import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, DeviceAuthError, OMNARA_CLI_OAUTH_CLIENT_ID, sdk } from '@omnara/sdk';
import type { PollDeviceAuthTokenOptions } from '@omnara/sdk';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import { testConfig } from './helpers/config.js';
import { clearEphemeralSecrets, redactSecrets } from '../src/redact.js';
import {
  AuthFlowError,
  DeviceLoginStore,
  TOKEN_REVOCATION_NOTE,
  checkAuthStatus,
  logout,
  pollLoginFlow,
  startLoginFlow,
} from '../src/auth.js';
import type { AuthFlowDeps } from '../src/auth.js';
import {
  MAX_ERROR_TEXT_CHARS,
  OmnaraApiError,
  OmnaraNotAuthenticatedError,
  createClientForToken,
  normalizeOmnaraError,
  resolveScopedClient,
} from '../src/client.js';

const PAT = 'omnara_pat_v1_AbCdEf1234567890_-~+=';
const PAT_SECOND = 'omnara_pat_v1_ZyXwVu9876543210_-~+=';
const USER_ID = 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ORG_ID = 'org_bbbbbbbbbbbbbbbbbbbbbbbbbb';
type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];
const USER_BODY = {
  user: { id: USER_ID, email: 'user@example.test', display_name: 'Test User' },
  orgs: [
    {
      id: ORG_ID,
      name: 'Test Org',
      role: 'owner',
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface StoredCredential {
  value: string;
  source: string;
}

function createFakeCredentials(
  options: { stored?: StoredCredential; writable?: boolean; masked?: string } = {},
) {
  let stored = options.stored;
  const writable = options.writable ?? true;
  const masked = options.masked ?? 'omnara_pat_v1_masked_preview_1234';
  const describe = vi.fn(async (_ref: CredentialRef): Promise<CredentialInfo> => ({
    configured: stored !== undefined,
    ...(stored ? { source: stored.source } : {}),
    writable,
    masked,
  }));
  const resolve = vi.fn(
    async (_ref: CredentialRef): Promise<ResolvedCredential | undefined> =>
      stored ? { ...stored } : undefined,
  );
  const set = vi.fn(async (_ref: CredentialRef, value: string): Promise<void> => {
    if (!writable) throw new Error('credential store is read-only (shadowed by environment)');
    if (value.length === 0) throw new Error('cannot store an empty credential');
    stored = { value, source: 'file' };
  });
  const unset = vi.fn(async (_ref: CredentialRef): Promise<void> => {
    stored = undefined;
  });

  return {
    ctx: { credentials: { resolve, describe, set, unset } },
    spies: { resolve, describe, set, unset },
    getStored: () => stored,
    setStored: (next: StoredCredential | undefined) => {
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

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('client factory and credential resolution', () => {
  it('creates a client for an explicit token without client-wide Idempotency-Key headers', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const config = testConfig({});
    const client = createClientForToken(config, PAT, { fetch: fetchImpl });

    const response = await sdk.getCurrentUser({ client });

    expect(response.data.user.id).toBe(USER_ID);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://api.omnara.com/v1/me');
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(requests[0]?.headers.get('idempotency-key')).toBeNull();
  });

  it('re-resolves credentials for every operation and never caches the token', async () => {
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(USER_BODY));

    const first = await resolveScopedClient(fake.ctx, config, { fetch: fetchImpl });
    expect(first.source).toBe('env');
    await sdk.getCurrentUser({ client: first.client });

    fake.setStored({ value: PAT_SECOND, source: 'env' });
    const second = await resolveScopedClient(fake.ctx, config, { fetch: fetchImpl });
    await sdk.getCurrentUser({ client: second.client });

    expect(fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(fake.spies.resolve).toHaveBeenNthCalledWith(1, credentialRef('OMNARA_TOKEN'));
    expect(fake.spies.resolve).toHaveBeenNthCalledWith(2, credentialRef('OMNARA_TOKEN'));
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT_SECOND}`,
    ]);
    expect(requests[1]?.headers.get('authorization')).not.toContain(PAT);
  });

  it('throws a typed not-authenticated error when no credential is configured', async () => {
    const fake = createFakeCredentials();
    const config = testConfig({});

    await expect(resolveScopedClient(fake.ctx, config)).rejects.toBeInstanceOf(
      OmnaraNotAuthenticatedError,
    );
    await expect(resolveScopedClient(fake.ctx, config)).rejects.toMatchObject({
      code: 'omnara_not_authenticated',
    });
    let caught: unknown;
    try {
      await resolveScopedClient(fake.ctx, config);
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).toContain('/omnara login → /omnara poll');
    expect((caught as Error).message).toContain('ask auto-denied');
    expect((caught as Error).message).toContain('/omnara login → approve in browser → /omnara poll');
    expect((caught as Error).message).toContain('Secondary fallback: set OMNARA_TOKEN in dsh credentials');
    expect((caught as Error).message).not.toContain('permissionMode: allow-all');
    expect((caught as Error).message).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect((caught as Error).message).toContain('ctx.credentials');
  });

  it('normalizes API errors with redacted messages and preserved status/code', () => {
    const error = normalizeOmnaraError(
      new ApiError(401, `rejected Authorization: Bearer ${PAT}`, 'unauthorized'),
    );

    expect(error).toBeInstanceOf(OmnaraApiError);
    expect(error.message).not.toContain(PAT);
    expect(error.message).toContain('[REDACTED]');
    expect((error as OmnaraApiError).status).toBe(401);
    expect((error as OmnaraApiError).code).toBe('unauthorized');
  });
});

describe('DeviceLoginStore', () => {
  it('evicts expired sessions first, then the oldest, and unregisters device codes', () => {
    let now = 1_000_000;
    let counter = 0;
    const store = new DeviceLoginStore(2, {
      now: () => now,
      generateId: () => `login_${++counter}`,
    });

    const expiredId = store.add({
      deviceCode: 'device_code_expired_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 1_000,
    });
    const keptId = store.add({
      deviceCode: 'device_code_kept_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });

    now += 5_000;
    const addedId = store.add({
      deviceCode: 'device_code_added_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });

    expect(store.get(expiredId)).toBeUndefined();
    expect(store.get(keptId)?.deviceCode).toBe('device_code_kept_secret');
    expect(store.get(addedId)?.deviceCode).toBe('device_code_added_secret');
    expect(redactSecrets('code=device_code_expired_secret')).toBe('code=device_code_expired_secret');
    expect(redactSecrets('code=device_code_kept_secret')).toBe('code=[REDACTED]');

    const oldestEvicted = store.add({
      deviceCode: 'device_code_new_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });

    expect(store.get(keptId)).toBeUndefined();
    expect(store.get(addedId)?.deviceCode).toBe('device_code_added_secret');
    expect(store.get(oldestEvicted)?.deviceCode).toBe('device_code_new_secret');
    expect(redactSecrets('code=device_code_kept_secret')).toBe('code=device_code_kept_secret');
  });

  it('lists safe pending metadata sorted deterministically, prunes expired sessions, and caps at maxEntries', () => {
    let now = 1_000_000;
    let counter = 0;
    const store = new DeviceLoginStore(4, {
      now: () => now,
      generateId: () => `login_${String(++counter).padStart(2, '0')}`,
    });
    const late = store.add({
      deviceCode: 'device_code_list_late',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 120_000,
    });
    const early = store.add({
      deviceCode: 'device_code_list_early',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 30_000,
    });
    const expired = store.add({
      deviceCode: 'device_code_list_expired',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 10_000,
    });
    const tie = store.add({
      deviceCode: 'device_code_list_tie',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 30_000,
    });

    now += 20_000;
    const pending = store.listPending();
    expect(pending).toEqual([
      { loginSessionId: early, expiresAt: new Date(1_000_000 + 30_000).toISOString() },
      { loginSessionId: tie, expiresAt: new Date(1_000_000 + 30_000).toISOString() },
      { loginSessionId: late, expiresAt: new Date(1_000_000 + 120_000).toISOString() },
    ]);
    expect(pending.length).toBeLessThanOrEqual(4);
    expect(store.get(expired)).toBeUndefined();
    expect(pending.some((entry) => entry.loginSessionId === expired)).toBe(false);
    const serialized = JSON.stringify(pending);
    expect(serialized).not.toContain('device_code');
    expect(serialized).not.toContain('tokenEndpoint');
    expect(serialized).not.toContain('clientId');
    expect(serialized).not.toContain('intervalSeconds');
    for (const entry of pending) {
      expect(Object.keys(entry).sort()).toEqual(['expiresAt', 'loginSessionId']);
    }
    expect(redactSecrets('code=device_code_list_early')).toBe('code=[REDACTED]');
  });

  it('skips poisoned non-finite or out-of-range expiry entries in listPending without RangeError', () => {
    const now = 1_000_000;
    let counter = 0;
    const store = new DeviceLoginStore(5, {
      now: () => now,
      generateId: () => `login_${String(++counter).padStart(2, '0')}`,
    });
    const valid = store.add({
      deviceCode: 'device_code_valid_expiry',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });
    for (const badExpiry of [Number.NaN, Number.POSITIVE_INFINITY, 1e18]) {
      store.add({
        deviceCode: `device_code_bad_${String(badExpiry)}`,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: 'omnara-cli',
        intervalSeconds: 5,
        expiresAt: badExpiry,
      });
    }
    let pending: ReturnType<DeviceLoginStore['listPending']> = [];
    expect(() => {
      pending = store.listPending();
    }).not.toThrow(RangeError);
    expect(pending).toEqual([
      { loginSessionId: valid, expiresAt: new Date(now + 60_000).toISOString() },
    ]);
    for (const entry of pending) {
      expect(Number.isNaN(Date.parse(entry.expiresAt))).toBe(false);
    }
    store.clear();
  });

  it('clears every pending session and registered secret', () => {
    const store = new DeviceLoginStore(3, { now: () => 1_000_000, generateId: () => 'login_x' });
    const first = store.add({
      deviceCode: 'device_code_clear_one',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: 1_060_000,
    });
    expect(redactSecrets('code=device_code_clear_one')).toBe('code=[REDACTED]');
    expect(store.clear()).toBe(1);
    expect(store.get(first)).toBeUndefined();
    expect(store.size).toBe(0);
    expect(redactSecrets('code=device_code_clear_one')).toBe('code=device_code_clear_one');
  });
});

describe('startLoginFlow', () => {
  it('starts a device login with the Omara CLI client id, both URIs, and an ISO expiry', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ writable: true, masked: 'masked_device_start_token' });
    const config = testConfig({});
    const store = new DeviceLoginStore(config.maxPendingLogins, { now: () => now });
    const abort = new AbortController();
    const baseFetch = vi.fn(async (_input: FetchInput, _init?: FetchInit) => jsonResponse({}));
    const seenSignals: Array<AbortSignal | undefined | null> = [];
    const startDeviceAuth = vi.fn(async (options: {
      issuerUrl: string;
      clientId: string;
      tokenName?: string;
      fetch?: typeof fetch;
    }) => {
      expect(options.issuerUrl).toBe('https://app.omnara.com');
      expect(options.clientId).toBe(OMNARA_CLI_OAUTH_CLIENT_ID);
      expect(options.clientId).toBe('omnara-cli');
      expect(options.tokenName).toBe('dsh-omnara (test-host)');
      await options.fetch!('https://app.omnara.com/.well-known/oauth-authorization-server', {
        headers: { Accept: 'application/json' },
      });
      return {
        deviceCode: 'device_code_start_secret',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://app.omnara.com/device',
        verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
        expiresInSeconds: 600,
        intervalSeconds: 5,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: options.clientId,
      };
    });
    const trackingFetch = vi.fn(async (input: FetchInput, init?: FetchInit) => {
      seenSignals.push(init?.signal);
      return baseFetch(input, init);
    });

    const result = await startLoginFlow(
      fake.ctx,
      config,
      store,
      { signal: abort.signal },
      {
        now: () => now,
        hostname: () => 'test-host',
        fetch: trackingFetch as unknown as typeof fetch,
        startDeviceAuth: startDeviceAuth as unknown as AuthFlowDeps['startDeviceAuth'],
      },
    );

    expect(startDeviceAuth).toHaveBeenCalledTimes(1);
    expect(seenSignals[0]).toBe(abort.signal);
    expect(result).toMatchObject({
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://app.omnara.com/device',
      verificationUriComplete: 'https://app.omnara.com/device?user_code=ABCD-EFGH',
      expiresAt: new Date(now + 600_000).toISOString(),
      expiresInSeconds: 600,
      intervalSeconds: 5,
      writable: true,
    });
    expect(result.loginSessionId).toEqual(expect.any(String));
    expect(result.loginSessionId.length).toBeGreaterThan(8);
    expect(result.loginSessionId).not.toContain('device_code_start_secret');
    expect(result.warning).toBeUndefined();
    expect('deviceCode' in result).toBe(false);
    expect(JSON.stringify(result)).not.toContain('device_code_start_secret');
    expect(fake.spies.describe).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));

    const pending = store.get(result.loginSessionId);
    expect(pending?.deviceCode).toBe('device_code_start_secret');
    expect(pending?.tokenEndpoint).toBe('https://app.omnara.com/oauth/token');
    expect(pending?.clientId).toBe('omnara-cli');
    expect(redactSecrets('device_code=device_code_start_secret')).toBe(
      'device_code=[REDACTED]',
    );
  });

  it.each([1e15, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid device-login expiry %p before adding a pending session',
    async (expiresInSeconds) => {
      const fake = createFakeCredentials();
      const now = 1_700_000_000_000;
      const config = testConfig({});
      const store = new DeviceLoginStore(config.maxPendingLogins, { now: () => now });
      const deviceCode = `device_code_bad_expiry_${String(expiresInSeconds)}`;
      const startDeviceAuth = vi.fn(async (options: { clientId: string }) => ({
        deviceCode,
        userCode: 'BAD-EXPIRY',
        verificationUri: 'https://app.omnara.com/device',
        verificationUriComplete: 'https://app.omnara.com/device?user_code=BAD-EXPIRY',
        expiresInSeconds,
        intervalSeconds: 5,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: options.clientId,
      }));
      let caught: unknown;
      try {
        await startLoginFlow(
          fake.ctx,
          config,
          store,
          {},
          {
            now: () => now,
            hostname: () => 'laptop',
            startDeviceAuth: startDeviceAuth as unknown as AuthFlowDeps['startDeviceAuth'],
          },
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toMatch(/invalid device-login expiry/i);
      expect(store.size).toBe(0);
      expect(store.listPending()).toEqual([]);
      expect(redactSecrets(`code=${deviceCode}`)).toBe(`code=${deviceCode}`);
    },
  );

  it('warns when the credential reference is not writable and uses a custom token name', async () => {
    const fake = createFakeCredentials({ writable: false });
    const config = testConfig({ tokenName: 'custom-token-name' });
    const now = 1_700_000_000_000;
    const store = new DeviceLoginStore(config.maxPendingLogins, { now: () => now });
    const startDeviceAuth = vi.fn(async (options: { clientId: string; tokenName?: string }) => {
      expect(options.tokenName).toBe('custom-token-name');
      return {
        deviceCode: 'device_code_unwritable_secret',
        userCode: 'WXYZ-1234',
        verificationUri: 'https://app.omnara.com/device',
        verificationUriComplete: 'https://app.omnara.com/device?user_code=WXYZ-1234',
        expiresInSeconds: 60,
        intervalSeconds: 5,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: options.clientId,
      };
    });

    const result = await startLoginFlow(
      fake.ctx,
      config,
      store,
      {},
      {
        now: () => now,
        hostname: () => 'unused-host',
        startDeviceAuth: startDeviceAuth as unknown as AuthFlowDeps['startDeviceAuth'],
      },
    );

    expect(result.writable).toBe(false);
    expect(result.warning).toMatch(/read-only|not writable/i);
    expect(JSON.stringify(result)).not.toContain('masked_device_start_token');
  });

  it('truncates the default hostname-derived token name to 64 characters', async () => {
    const fake = createFakeCredentials();
    const config = testConfig({});
    const store = new DeviceLoginStore(1, { now: () => 1_000_000 });
    const startDeviceAuth = vi.fn(async (options: { tokenName?: string; clientId: string }) => {
      expect(options.tokenName).toBeDefined();
      expect(options.tokenName!.length).toBeLessThanOrEqual(64);
      expect(options.tokenName!.startsWith('dsh-omnara (')).toBe(true);
      expect(options.tokenName).not.toContain('omnara-cli');
      return {
        deviceCode: 'device_code_long_host',
        userCode: 'LONG-NAME',
        verificationUri: 'https://app.omnara.com/device',
        verificationUriComplete: 'https://app.omnara.com/device?user_code=LONG-NAME',
        expiresInSeconds: 60,
        intervalSeconds: 5,
        tokenEndpoint: 'https://app.omnara.com/oauth/token',
        clientId: options.clientId,
      };
    });

    await startLoginFlow(
      fake.ctx,
      config,
      store,
      {},
      {
        hostname: () => 'a'.repeat(120),
        startDeviceAuth: startDeviceAuth as unknown as AuthFlowDeps['startDeviceAuth'],
      },
    );
  });
});

describe('pollLoginFlow', () => {
  function createStoreWithSession(now: number, maxPendingLogins = 5, overrides: {
    intervalSeconds?: number;
    expiresAt?: number;
    deviceCode?: string;
  } = {}) {
    const store = new DeviceLoginStore(maxPendingLogins, { now: () => now });
    const loginSessionId = store.add({
      deviceCode: overrides.deviceCode ?? 'device_code_poll_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: overrides.intervalSeconds ?? 1,
      expiresAt: overrides.expiresAt ?? now + 60_000,
    });
    return { store, loginSessionId };
  }

  function sdkLikePoll(logic: (options: {
    sleep: (seconds: number) => Promise<void>;
    fetch: typeof fetch;
    tokenEndpoint: string;
    intervalSeconds: number;
  }) => Promise<string>): NonNullable<AuthFlowDeps['pollDeviceAuthToken']> {
    return (async (options: PollDeviceAuthTokenOptions) =>
      logic({
        sleep: options.sleep!,
        fetch: options.fetch!,
        tokenEndpoint: options.tokenEndpoint,
        intervalSeconds: options.intervalSeconds,
      })) as unknown as NonNullable<AuthFlowDeps['pollDeviceAuthToken']>;
  }

  it('stores the minted token through ctx.credentials.set without ever returning it', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now);
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const pollDeviceAuthToken = vi.fn(async () => PAT);

    const result = await pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      {},
      {
        now: () => now,
        fetch: fetchImpl,
        pollDeviceAuthToken: pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
      },
    );

    expect(fake.spies.set).toHaveBeenCalledTimes(1);
    expect(fake.spies.set).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'), PAT);
    expect(result).toMatchObject({
      status: 'authenticated',
      storedSource: 'file',
      user: { id: USER_ID, email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_ID, name: 'Test Org', role: 'owner' }],
    });
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain('omnara_pat_v1_');
    expect(JSON.stringify(result)).not.toContain('device_code_poll_secret');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://api.omnara.com/v1/me');
    expect(store.get(loginSessionId)).toBeUndefined();
    expect(redactSecrets('device_code=device_code_poll_secret')).toBe(
      'device_code=device_code_poll_secret',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['access_denied', 'expired_token'] as const)(
    'treats DeviceAuthError %s as terminal and clears the pending session',
    async (code) => {
      const now = 1_700_000_000_000;
      const fake = createFakeCredentials();
      const config = testConfig({});
      const { store, loginSessionId } = createStoreWithSession(now);
      const pollDeviceAuthToken = vi.fn(async () => {
        throw new DeviceAuthError(code);
      });

      const result = await pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          pollDeviceAuthToken: pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
        },
      );

      expect(result).toMatchObject({ status: code, loginSessionId });
      expect(fake.spies.set).not.toHaveBeenCalled();
      expect(store.get(loginSessionId)).toBeUndefined();
      expect(redactSecrets('device_code=device_code_poll_secret')).toBe(
        'device_code=device_code_poll_secret',
      );
      expect(JSON.stringify(result)).not.toContain('omnara_pat_v1_');
    },
  );

  it('stops an aborted poll during sleep immediately with no background timers or fetches', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 30_000 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, { intervalSeconds: 1 });
    const controller = new AbortController();
    const fetchSpy = vi.fn(async () =>
      jsonResponse({ error: 'authorization_pending' }, 400),
    );
    const pollDeviceAuthToken = sdkLikePoll(async ({ sleep, fetch, tokenEndpoint }) => {
      for (;;) {
        await sleep(1);
        const response = await fetch(tokenEndpoint, { method: 'POST' });
        if (response.status === 400) continue;
        const body = (await response.json()) as { access_token?: string };
        return body.access_token ?? 'missing';
      }
    });

    const promise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      { signal: controller.signal },
      {
        now: () => now,
        fetch: fetchSpy as unknown as typeof fetch,
        pollDeviceAuthToken,
      },
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    controller.abort();
    const result = await promise;

    expect(result).toEqual({
      status: 'pending',
      loginSessionId,
      nextPollAfterSeconds: 1,
      expiresAt: new Date(now + 60_000).toISOString(),
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(store.get(loginSessionId)?.deviceCode).toBe('device_code_poll_secret');
    expect(redactSecrets('device_code=device_code_poll_secret')).toBe(
      'device_code=[REDACTED]',
    );
  });

  it('passes an aborting signal to each fetch attempt and settles promptly', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 30_000 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, { intervalSeconds: 1 });
    const controller = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    const fetchSpy = vi.fn(async (_input: FetchInput, init?: FetchInit) => {
      fetchSignal = init?.signal ?? undefined;
      return await new Promise<Response>(() => {
        // Intentionally ignore the signal so the wrapper's own abort race is exercised.
      });
    });
    const pollDeviceAuthToken = sdkLikePoll(async ({ sleep, fetch, tokenEndpoint }) => {
      await sleep(1);
      await fetch(tokenEndpoint, { method: 'POST' });
      return 'never';
    });

    const promise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      { signal: controller.signal },
      {
        now: () => now,
        fetch: fetchSpy as unknown as typeof fetch,
        pollDeviceAuthToken,
      },
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSignal?.aborted).toBe(false);

    controller.abort();
    expect(fetchSignal?.aborted).toBe(true);
    const result = await promise;
    expect(result).toMatchObject({ status: 'pending', loginSessionId });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns pending within the maxPollWaitMs window and keeps the session reusable', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 500 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, { intervalSeconds: 5 });
    const fetchSpy = vi.fn(async () => jsonResponse({ error: 'authorization_pending' }, 400));
    const pollDeviceAuthToken = sdkLikePoll(async ({ sleep, fetch, tokenEndpoint }) => {
      for (;;) {
        await sleep(5);
        const response = await fetch(tokenEndpoint, { method: 'POST' });
        if (response.status === 400) continue;
        const body = (await response.json()) as { access_token?: string };
        return body.access_token ?? 'missing';
      }
    });

    const promise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      {},
      {
        now: () => now,
        fetch: fetchSpy as unknown as typeof fetch,
        pollDeviceAuthToken,
      },
    );

    await vi.advanceTimersByTimeAsync(500);
    const result = await promise;

    expect(result).toEqual({
      status: 'pending',
      loginSessionId,
      nextPollAfterSeconds: 5,
      expiresAt: new Date(now + 60_000).toISOString(),
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(store.get(loginSessionId)?.deviceCode).toBe('device_code_poll_secret');
  });

  it('keeps an aborted pending session reusable so a later poll can complete it', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 30_000 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, { intervalSeconds: 1 });
    const firstController = new AbortController();
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(USER_BODY));

    const hangingPoll = sdkLikePoll(async ({ sleep }) => {
      await sleep(5);
      return 'never';
    });
    const firstPromise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      { signal: firstController.signal },
      { now: () => now, fetch: fetchImpl, pollDeviceAuthToken: hangingPoll },
    );
    await vi.advanceTimersByTimeAsync(1_000);
    firstController.abort();
    const firstResult = await firstPromise;
    expect(firstResult).toMatchObject({ status: 'pending', loginSessionId });
    expect(store.get(loginSessionId)?.deviceCode).toBe('device_code_poll_secret');
    expect(redactSecrets('device_code=device_code_poll_secret')).toBe('device_code=[REDACTED]');

    const completingPoll = vi.fn(async () => PAT);
    const secondResult = await pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      {},
      {
        now: () => now,
        fetch: fetchImpl,
        pollDeviceAuthToken: completingPoll as unknown as AuthFlowDeps['pollDeviceAuthToken'],
      },
    );

    expect(secondResult).toMatchObject({ status: 'authenticated', storedSource: 'file' });
    expect(fake.spies.set).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'), PAT);
    expect(store.get(loginSessionId)).toBeUndefined();
  });

  it('bounds a hung post-token profile lookup by maxPollWaitMs, releases the lock, and removes the session', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 30 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, {
      deviceCode: 'device_code_hung_profile_timeout',
    });
    const getCurrentUser = vi.fn(async () => await new Promise<never>(() => {}));
    const started = Date.now();
    const result = await pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      {},
      {
        now: () => now,
        pollDeviceAuthToken: async () => PAT,
        getCurrentUser: getCurrentUser as unknown as AuthFlowDeps['getCurrentUser'],
      },
    );
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1_000);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: 'authenticated', storedSource: 'file' });
    expect(fake.spies.set).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'), PAT);
    expect(store.get(loginSessionId)).toBeUndefined();
    expect(store.size).toBe(0);
    expect(redactSecrets('code=device_code_hung_profile_timeout')).toBe(
      'code=device_code_hung_profile_timeout',
    );
    const lockProbe = new AbortController();
    expect(store.tryLockPoll(loginSessionId, lockProbe)).toBe(true);
    store.releasePoll(loginSessionId);
    await expect(
      pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          pollDeviceAuthToken: async () => PAT,
          getCurrentUser: getCurrentUser as unknown as AuthFlowDeps['getCurrentUser'],
        },
      ),
    ).rejects.toMatchObject({ name: 'OmnaraAuthError', code: 'unknown_login_session' });
  });

  it('honors an external abort while the post-token profile lookup is hung', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 1_000 });
    const { store, loginSessionId } = createStoreWithSession(now, 5, {
      deviceCode: 'device_code_hung_profile_abort',
    });
    let profileStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      profileStarted = resolve;
    });
    let seenSignal: AbortSignal | undefined;
    const getCurrentUser = vi.fn(
      async (options: { signal?: AbortSignal }) => {
        seenSignal = options.signal;
        profileStarted?.();
        return await new Promise<never>(() => {});
      },
    );
    const controller = new AbortController();
    const promise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      { signal: controller.signal },
      {
        now: () => now,
        pollDeviceAuthToken: async () => PAT,
        getCurrentUser: getCurrentUser as unknown as AuthFlowDeps['getCurrentUser'],
      },
    );
    await started;
    const abortAt = Date.now();
    controller.abort();
    const result = await promise;
    const elapsed = Date.now() - abortAt;

    expect(elapsed).toBeLessThan(500);
    expect(result).toEqual({ status: 'authenticated', storedSource: 'file' });
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(seenSignal?.aborted).toBe(true);
    expect(store.get(loginSessionId)).toBeUndefined();
    expect(redactSecrets('code=device_code_hung_profile_abort')).toBe(
      'code=device_code_hung_profile_abort',
    );
    const lockProbe = new AbortController();
    expect(store.tryLockPoll(loginSessionId, lockProbe)).toBe(true);
    store.releasePoll(loginSessionId);
  });

  it('rejects concurrent polls on one loginSessionId as single-flight', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now);
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(USER_BODY));
    let resolvePoll!: (token: string) => void;
    const pollDeviceAuthToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePoll = resolve;
        }),
    );

    const firstPromise = pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      {},
      {
        now: () => now,
        fetch: fetchImpl,
        pollDeviceAuthToken: pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
      },
    );

    await expect(
      pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          fetch: fetchImpl,
          pollDeviceAuthToken:
            pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
        },
      ),
    ).rejects.toMatchObject({ name: 'OmnaraAuthError', code: 'login_poll_in_flight' });
    expect(pollDeviceAuthToken).toHaveBeenCalledTimes(1);

    resolvePoll(PAT);
    await expect(firstPromise).resolves.toMatchObject({ status: 'authenticated' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still persists a token returned with HTTP 200 when abort fires during the fetch', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({ maxPollWaitMs: 30_000 });
    const { store, loginSessionId } = createStoreWithSession(now);
    const controller = new AbortController();
    const fetchSpy = vi.fn(async () => {
      controller.abort();
      return jsonResponse({ access_token: PAT, token_type: 'bearer' });
    });
    const pollDeviceAuthToken = vi.fn(async (options: {
      fetch?: typeof fetch;
      tokenEndpoint: string;
    }) => {
      const response = await options.fetch!(options.tokenEndpoint, { method: 'POST' });
      const body = (await response.json()) as { access_token: string };
      return body.access_token;
    });

    const result = await pollLoginFlow(
      fake.ctx,
      config,
      store,
      loginSessionId,
      { signal: controller.signal },
      {
        now: () => now,
        fetch: fetchSpy as unknown as typeof fetch,
        pollDeviceAuthToken: pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
      },
    );

    expect(result).toMatchObject({ status: 'authenticated', storedSource: 'file' });
    expect(fake.spies.set).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'), PAT);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(store.get(loginSessionId)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('surfaces credential set failures clearly without losing the underlying error or the token', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ writable: false });
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now);
    const pollDeviceAuthToken = vi.fn(async () => PAT);

    let caught: unknown;
    try {
      await pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          pollDeviceAuthToken:
            pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AuthFlowError);
    expect(caught).toMatchObject({ code: 'credential_store_failed' });
    const flowError = caught as AuthFlowError;
    expect(flowError.message).toMatch(/read-only|failed/i);
    expect(flowError.message).not.toContain(PAT);
    expect(flowError.cause).toBeInstanceOf(Error);
    expect((flowError.cause as Error).message).toMatch(/read-only/i);
    expect(JSON.stringify(flowError.message)).not.toContain(PAT);
  });

  it('bounds a huge credential-store failure reason and keeps boundary secrets redacted', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now);
    const pollDeviceAuthToken = vi.fn(async () => PAT);
    const prefix = 'Omnara login succeeded, but storing the credential at OMNARA_TOKEN failed: ';
    const suffix = '. Remove any read-only source shadowing it and try again.';
    const budget = MAX_ERROR_TEXT_CHARS - prefix.length - suffix.length;
    const huge = `${'a'.repeat(budget - 40)}${PAT} ${'b'.repeat(100_000)}`;
    fake.spies.set.mockRejectedValueOnce(new Error(huge));

    let caught: unknown;
    try {
      await pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          pollDeviceAuthToken:
            pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AuthFlowError);
    expect(caught).toMatchObject({ code: 'credential_store_failed' });
    const flowError = caught as AuthFlowError;
    expect(flowError.message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(flowError.message).toContain('...[truncated]');
    expect(flowError.message).toContain('[REDACTED]');
    expect(flowError.message).not.toContain('omnara_pat_v1_');
    expect(flowError.message).not.toContain(PAT);
    expect((flowError.cause as Error).message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect((flowError.cause as Error).message).not.toContain(PAT);
  });

  it('retains the pending session and releases the poll lock on non-terminal poll errors', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now);
    const pollDeviceAuthToken = vi.fn(async () => {
      throw new ApiError(
        500,
        `upstream exploded for Bearer ${PAT} with device code device_code_poll_secret`,
      );
    });

    let caught: unknown;
    try {
      await pollLoginFlow(
        fake.ctx,
        config,
        store,
        loginSessionId,
        {},
        {
          now: () => now,
          pollDeviceAuthToken:
            pollDeviceAuthToken as unknown as AuthFlowDeps['pollDeviceAuthToken'],
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(OmnaraApiError);
    expect((caught as OmnaraApiError).status).toBe(500);
    expect((caught as Error).message).not.toContain(PAT);
    expect((caught as Error).message).not.toContain('device_code_poll_secret');
    expect((caught as Error).message).toContain('[REDACTED]');
    expect(store.get(loginSessionId)?.deviceCode).toBe('device_code_poll_secret');
    expect(redactSecrets('device_code=device_code_poll_secret')).toBe('device_code=[REDACTED]');
    const probeController = new AbortController();
    expect(store.tryLockPoll(loginSessionId, probeController)).toBe(true);
    store.releasePoll(loginSessionId);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects unknown or expired login session ids', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials();
    const config = testConfig({});
    const { store, loginSessionId } = createStoreWithSession(now, 5, { expiresAt: now - 1 });

    await expect(
      pollLoginFlow(fake.ctx, config, store, loginSessionId, {}, { now: () => now }),
    ).rejects.toMatchObject({ name: 'OmnaraAuthError', code: 'unknown_login_session' });
    await expect(
      pollLoginFlow(fake.ctx, config, store, 'login_missing', {}, { now: () => now }),
    ).rejects.toMatchObject({ name: 'OmnaraAuthError', code: 'unknown_login_session' });
    await expect(
      pollLoginFlow(fake.ctx, config, store, 'login_missing', {}, { now: () => now }),
    ).rejects.toThrow(/\/omnara login/);
    await expect(
      pollLoginFlow(fake.ctx, config, store, 'login_missing', {}, { now: () => now }),
    ).rejects.toThrow(/standalone omnara CLI login is not read by dsh-omnara/);
    await expect(
      pollLoginFlow(fake.ctx, config, store, 'login_missing', {}, { now: () => now }),
    ).rejects.toThrow(/ask auto-denied/);
  });
});

describe('checkAuthStatus', () => {
  it('reports unconfigured without resolving a credential or calling the API', async () => {
    const fake = createFakeCredentials({ writable: true, masked: 'masked_unconfigured_token' });
    const config = testConfig({});
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(USER_BODY));

    const result = await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });

    expect(result).toMatchObject({
      configured: false,
      authenticated: false,
      credentialRefName: 'OMNARA_TOKEN',
      writable: true,
      reason: 'unconfigured',
    });
    expect(fake.spies.resolve).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    expect('masked' in result).toBe(false);
    expect(JSON.stringify(result)).not.toContain('masked_unconfigured_token');
    expect(result.pendingLogins).toEqual([]);
    expect(result.message).toContain('/omnara login → /omnara poll');
    expect(result.message).toContain('ask auto-denied');
    expect(result.message).toContain('/omnara login → approve in browser → /omnara poll');
    expect(result.message).toContain('Secondary fallback: set OMNARA_TOKEN in dsh credentials');
    expect(result.message).not.toContain('permissionMode: allow-all');
    expect(result.message).toContain('standalone omnara CLI login is not read by dsh-omnara');
    expect(result.message).toContain('ctx.credentials');
  });

  it('includes safe ordered pendingLogins on every status outcome and redacts ids', async () => {
    const now = 1_700_000_000_000;
    let counter = 0;
    const store = new DeviceLoginStore(5, {
      now: () => now,
      generateId: () => `login_${String(++counter).padStart(2, '0')}`,
    });
    const late = store.add({
      deviceCode: 'device_code_status_late',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 120_000,
    });
    const early = store.add({
      deviceCode: 'device_code_status_early',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 30_000,
    });
    store.add({
      deviceCode: 'device_code_status_expired',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now - 1,
    });
    const expected = [
      { loginSessionId: early, expiresAt: new Date(now + 30_000).toISOString() },
      { loginSessionId: late, expiresAt: new Date(now + 120_000).toISOString() },
    ];

    const unconfigured = await checkAuthStatus(
      createFakeCredentials({ writable: true }).ctx,
      testConfig({}),
      { pendingLogins: () => store.listPending() },
    );
    expect(unconfigured.pendingLogins).toEqual(expected);

    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'unauthorized', error_description: 'Invalid token' }, 401),
    );
    const unauthorized = await checkAuthStatus(
      createFakeCredentials({ stored: { value: PAT, source: 'env' } }).ctx,
      testConfig({}),
      { fetch: fetchImpl, pendingLogins: () => store.listPending() },
    );
    expect(unauthorized.pendingLogins).toEqual(expected);
    for (const result of [unconfigured, unauthorized]) {
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain('device_code');
      expect(serialized).not.toContain('tokenEndpoint');
      expect(serialized).not.toContain('masked');
    }

    const redactedStore = new DeviceLoginStore(2, {
      now: () => now,
      generateId: () => `login_${PAT}`,
    });
    redactedStore.add({
      deviceCode: 'device_code_status_redacted',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });
    const redacted = await checkAuthStatus(
      createFakeCredentials({ writable: true }).ctx,
      testConfig({}),
      { pendingLogins: () => redactedStore.listPending() },
    );
    expect(JSON.stringify(redacted)).not.toContain(PAT);
    expect(redacted.pendingLogins[0]?.loginSessionId).toContain('[REDACTED]');
  });

  it('reports describe metadata only and returns the current user for a valid token', async () => {
    const fake = createFakeCredentials({
      stored: { value: PAT, source: 'env' },
      writable: true,
      masked: 'omnara_pat_v1_super_secret_masked_preview',
    });
    const config = testConfig({});
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      if (new URL(request.url).pathname.endsWith('/projects')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse(USER_BODY);
    });

    const result = await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });

    expect(fake.spies.describe).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));
    expect(fake.spies.resolve).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));
    expect(requests).toHaveLength(2);
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(requests[1]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(result).toMatchObject({
      configured: true,
      authenticated: true,
      source: 'env',
      writable: true,
      credentialRefName: 'OMNARA_TOKEN',
      principalKind: 'user',
      user: { id: USER_ID, email: 'user@example.test', displayName: 'Test User' },
      orgs: [{ id: ORG_ID, name: 'Test Org', role: 'owner' }],
      scope: { orgId: ORG_ID, orgSource: 'auto', projectSource: 'unset' },
    });
    expect('masked' in result).toBe(false);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain(PAT.slice(0, 12));
    expect(serialized).not.toContain('masked');
    expect(serialized).not.toContain('super_secret_masked_preview');
  });

  it('reports authenticated org-key or restricted credentials on 403 without claiming logged out', async () => {
    const fake = createFakeCredentials({ stored: { value: 'omnara_org_v1_OrgKeySecret', source: 'env' } });
    const config = testConfig({});
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'forbidden', error_description: 'Organization keys cannot access /me' }, 403),
    );

    const result = await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });

    expect(result).toMatchObject({
      configured: true,
      authenticated: true,
      source: 'env',
      writable: true,
      principalKind: 'org_key_or_restricted',
      reason: 'restricted_principal',
    });
    expect(JSON.stringify(result)).not.toContain('OrgKeySecret');
    expect(result.user).toBeUndefined();
  });

  it('reports 401 credentials as not authenticated and expired-or-revoked', async () => {
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: 'unauthorized', error_description: 'Invalid token' }, 401),
    );

    const result = await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });

    expect(result).toMatchObject({
      configured: true,
      authenticated: false,
      source: 'env',
      writable: true,
      reason: 'expired_or_revoked',
    });
    expect(result.principalKind).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(result.pendingLogins).toEqual([]);
    expect(result.message).toContain('/omnara login → /omnara poll');
    expect(result.message).toContain('ask auto-denied');
    expect(result.message).toContain('standalone omnara CLI login is not read by dsh-omnara');
  });

  it('redacts bearer tokens echoed by an upstream API error', async () => {
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: 'invalid_request', error_description: `upstream rejected Authorization: Bearer ${PAT}` },
        400,
      ),
    );

    let caught: unknown;
    try {
      await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(OmnaraApiError);
    const error = caught as OmnaraApiError;
    expect(error.status).toBe(400);
    expect(error.message).not.toContain(PAT);
    expect(error.message).toContain('[REDACTED]');
  });
});

describe('custom credentialRefName', () => {
  it('uses the configured reference for login start, poll persist, status, and logout', async () => {
    const now = 1_700_000_000_000;
    const customRef = credentialRef('OMNARA_TOKEN_WORK');
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({ credentialRefName: 'OMNARA_TOKEN_WORK' });
    const store = new DeviceLoginStore(config.maxPendingLogins, {
      now: () => now,
      generateId: () => 'login_custom_ref',
    });
    const { fetchImpl } = createRecordingFetch(() => jsonResponse(USER_BODY));
    const startDeviceAuth = vi.fn(async (options: { clientId: string }) => ({
      deviceCode: 'device_code_custom_ref_secret',
      userCode: 'WORK-CODE',
      verificationUri: 'https://app.omnara.com/device',
      verificationUriComplete: 'https://app.omnara.com/device?user_code=WORK-CODE',
      expiresInSeconds: 600,
      intervalSeconds: 5,
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: options.clientId,
    }));

    const started = await startLoginFlow(
      fake.ctx,
      config,
      store,
      {},
      {
        now: () => now,
        hostname: () => 'work',
        startDeviceAuth: startDeviceAuth as unknown as AuthFlowDeps['startDeviceAuth'],
      },
    );
    expect(started.loginSessionId).toBeTruthy();
    expect(fake.spies.describe).toHaveBeenCalledWith(customRef);
    expect(fake.spies.describe).not.toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));

    const polled = await pollLoginFlow(
      fake.ctx,
      config,
      store,
      started.loginSessionId,
      {},
      {
        now: () => now,
        fetch: fetchImpl,
        pollDeviceAuthToken: (async () => PAT) as unknown as AuthFlowDeps['pollDeviceAuthToken'],
      },
    );
    expect(polled).toMatchObject({ status: 'authenticated', storedSource: 'file' });
    expect(fake.spies.set).toHaveBeenCalledWith(customRef, PAT);
    expect(fake.spies.set).not.toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'), PAT);

    const status = await checkAuthStatus(fake.ctx, config, { fetch: fetchImpl });
    expect(fake.spies.describe).toHaveBeenCalledWith(customRef);
    expect(fake.spies.resolve).toHaveBeenCalledWith(customRef);
    expect(fake.spies.resolve).not.toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));
    expect(status).toMatchObject({
      configured: true,
      authenticated: true,
      credentialRefName: 'OMNARA_TOKEN_WORK',
    });

    const loggedOut = await logout(fake.ctx, config, store);
    expect(fake.spies.unset).toHaveBeenCalledWith(customRef);
    expect(fake.spies.unset).not.toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));
    expect(loggedOut.credentialRefName).toBe('OMNARA_TOKEN_WORK');
  });
});

describe('logout', () => {
  it('unsets the credential, clears pending logins, and notes remote revocation', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const store = new DeviceLoginStore(3, { now: () => now, generateId: () => 'login_one' });
    store.add({
      deviceCode: 'device_code_logout_secret',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });

    const result = await logout(fake.ctx, config, store);

    expect(fake.spies.unset).toHaveBeenCalledTimes(1);
    expect(fake.spies.unset).toHaveBeenCalledWith(credentialRef('OMNARA_TOKEN'));
    expect(store.size).toBe(0);
    expect(redactSecrets('device_code=device_code_logout_secret')).toBe(
      'device_code=device_code_logout_secret',
    );
    expect(result).toMatchObject({
      status: 'logged_out',
      credentialRefName: 'OMNARA_TOKEN',
      pendingLoginsCleared: 1,
      revokedRemotely: false,
    });
    expect(result.note).toContain('dashboard');
    expect(result.note).toContain('omnara_tokens(action: "revoke")');
    expect(result.note).not.toContain('revokePersonalAccessToken');
    expect(TOKEN_REVOCATION_NOTE).toContain('dashboard');
  });

  it('rejects a pre-aborted logout without unsetting or clearing pending logins', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const store = new DeviceLoginStore(3, { now: () => now, generateId: () => 'login_abort_before' });
    store.add({
      deviceCode: 'device_code_logout_abort_before',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      logout(fake.ctx, config, store, {}, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      logout(fake.ctx, config, store, {}, controller.signal),
    ).rejects.toThrow(/logout.*abort/i);
    expect(fake.spies.unset).not.toHaveBeenCalled();
    expect(store.size).toBe(1);
    expect(redactSecrets('device_code=device_code_logout_abort_before')).toBe(
      'device_code=[REDACTED]',
    );
  });

  it('clears pending logins and rejects when aborted after unset commits', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const store = new DeviceLoginStore(3, { now: () => now, generateId: () => 'login_abort_after' });
    store.add({
      deviceCode: 'device_code_logout_abort_after',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });
    const controller = new AbortController();
    fake.spies.unset.mockImplementationOnce(async () => {
      controller.abort();
    });

    await expect(
      logout(fake.ctx, config, store, {}, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.spies.unset).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);
    expect(redactSecrets('device_code=device_code_logout_abort_after')).toBe(
      'device_code=device_code_logout_abort_after',
    );
  });

  it('redacts unset failures and still clears pending logins', async () => {
    const now = 1_700_000_000_000;
    const fake = createFakeCredentials({ stored: { value: PAT, source: 'env' } });
    const config = testConfig({});
    const store = new DeviceLoginStore(3, { now: () => now, generateId: () => 'login_unset_fail' });
    store.add({
      deviceCode: 'device_code_unset_failure',
      tokenEndpoint: 'https://app.omnara.com/oauth/token',
      clientId: 'omnara-cli',
      intervalSeconds: 5,
      expiresAt: now + 60_000,
    });
    fake.spies.unset.mockRejectedValueOnce(new Error(`storage refused Bearer ${PAT}`));

    let caught: unknown;
    try {
      await logout(fake.ctx, config, store);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(PAT);
    expect((caught as Error).message).toContain('[REDACTED]');
    expect(store.size).toBe(0);
    expect(redactSecrets('device_code=device_code_unset_failure')).toBe(
      'device_code=device_code_unset_failure',
    );
  });
});
