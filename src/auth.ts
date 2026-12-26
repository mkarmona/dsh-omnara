import { randomBytes } from 'node:crypto';
import { hostname as osHostname } from 'node:os';
import {
  ApiError,
  DeviceAuthError,
  OMNARA_CLI_OAUTH_CLIENT_ID,
  pollDeviceAuthToken as sdkPollDeviceAuthToken,
  sdk as omnaraSdk,
  startDeviceAuth as sdkStartDeviceAuth,
} from '@omnara/sdk';
import type {
  DeviceAuthStart,
  OmnaraClient,
  PollDeviceAuthTokenOptions,
  StartDeviceAuthOptions,
} from '@omnara/sdk';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import type {
  CredentialInfo,
  CredentialRef,
  ResolvedCredential,
} from '@deepseek-ai/dsh-credentials';
import type { Config } from './config.js';
import {
  MAX_ERROR_TEXT_CHARS,
  boundErrorText,
  createClientForToken,
  noCredentialMessage,
  normalizeOmnaraError,
  omnaraSignInHint,
  OmnaraApiError,
} from './client.js';
import { redactSecrets, registerEphemeralSecret } from './redact.js';
import {
  computeScopeStatus,
  listVisibleProjectsBounded,
} from './tool-helpers.js';
import type { ScopeStatus, SessionScope, VisibleOrg } from './tool-helpers.js';

export const TOKEN_REVOCATION_NOTE =
  'Minted Omnara tokens do not expire automatically. Revoke them in the Omnara dashboard or with omnara_tokens(action: "revoke").';

const MAX_USER_CODE_LENGTH = 64;
const SAFE_USER_CODE_PATTERN = /^[A-Za-z0-9-]+$/u;

/** Return a safe one-line device user code or undefined when it cannot be rendered safely. */
export function safeUserCode(code: string): string | undefined {
  if (typeof code !== 'string') return undefined;
  const trimmed = code.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_USER_CODE_LENGTH) return undefined;
  if (!SAFE_USER_CODE_PATTERN.test(trimmed)) return undefined;
  return trimmed;
}

const MAX_TOKEN_NAME_LENGTH = 64;

export type AuthFlowErrorCode =
  | 'unknown_login_session'
  | 'login_poll_in_flight'
  | 'credential_store_failed'
  | 'login_session_expired';

/** Structured, secret-free failure raised by the auth flows. */
export class AuthFlowError extends Error {
  readonly code: AuthFlowErrorCode;

  constructor(code: AuthFlowErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OmnaraAuthError';
    this.code = code;
  }
}

export interface AuthCredentials {
  resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>;
  describe(ref: CredentialRef): Promise<CredentialInfo>;
  set(ref: CredentialRef, value: string): Promise<void>;
  unset(ref: CredentialRef): Promise<void>;
}

export interface AuthContext {
  credentials: AuthCredentials;
}

export interface CurrentUserPayload {
  user: { id: string; email: string; display_name: string };
  orgs: ReadonlyArray<{ id: string; name: string; role: string }>;
}

export interface CurrentUserResponse {
  data: CurrentUserPayload;
}

export type StartDeviceAuthFn = (options: StartDeviceAuthOptions) => Promise<DeviceAuthStart>;
export type PollDeviceAuthTokenFn = (options: PollDeviceAuthTokenOptions) => Promise<string>;
export type GetCurrentUserFn = (options: {
  client: OmnaraClient;
  signal?: AbortSignal;
}) => Promise<CurrentUserResponse>;
const sdkGetCurrentUser: GetCurrentUserFn = async ({ client, signal }) => {
  const response = await omnaraSdk.getCurrentUser({
    client,
    ...(signal !== undefined ? { signal } : {}),
  });
  return { data: response.data };
};

export type CreateClientFn = (
  config: Pick<Config, 'apiBaseUrl'>,
  token: string,
  options?: { fetch?: typeof fetch },
) => OmnaraClient;

export interface AuthFlowDeps {
  now?: () => number;
  hostname?: () => string;
  generateId?: () => string;
  fetch?: typeof fetch;
  startDeviceAuth?: StartDeviceAuthFn;
  pollDeviceAuthToken?: PollDeviceAuthTokenFn;
  getCurrentUser?: GetCurrentUserFn;
  createClient?: CreateClientFn;
}

export interface PendingLoginRecord {
  deviceCode: string;
  tokenEndpoint: string;
  clientId: string;
  intervalSeconds: number;
  /** Absolute expiry in epoch milliseconds. */
  expiresAt: number;
}

interface PendingEntry extends PendingLoginRecord {
  readonly disposeSecret: () => void;
}

/** Secret-free metadata for one active pending device login. */
export interface PendingLoginSummary {
  loginSessionId: string;
  expiresAt: string;
}

export interface DeviceLoginStoreOptions {
  now?: () => number;
  generateId?: () => string;
}

/**
 * In-memory store of pending device logins keyed by an opaque random id.
 * Sessions are never persisted and expiry is evaluated lazily, so creating
 * the store opens no timers.
 */
export class DeviceLoginStore {
  private readonly entries = new Map<string, PendingEntry>();
  private readonly activePolls = new Map<string, AbortController>();
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly makeId: () => string;

  constructor(maxEntries: number, options: DeviceLoginStoreOptions = {}) {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
    this.now = options.now ?? Date.now;
    this.makeId = options.generateId ?? (() => `login_${randomBytes(18).toString('base64url')}`);
  }

  get size(): number {
    this.purgeExpired();
    return this.entries.size;
  }

  add(input: PendingLoginRecord): string {
    this.purgeExpired();
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
    let id = this.makeId();
    while (this.entries.has(id)) id = this.makeId();
    const disposeSecret = registerEphemeralSecret(input.deviceCode);
    this.entries.set(id, { ...input, disposeSecret });
    return id;
  }

  /**
   * List active pending logins sorted by soonest expiry then session id.
   * Expired entries are pruned first; device codes and tokens are never
   * included, and the result is bounded by the store capacity.
   */
  listPending(): PendingLoginSummary[] {
    this.purgeExpired();
    const pending: PendingLoginSummary[] = [];
    for (const [loginSessionId, entry] of this.entries) {
      const expiresAt = new Date(entry.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) continue;
      pending.push({ loginSessionId, expiresAt: expiresAt.toISOString() });
    }
    pending.sort((left, right) => {
      if (left.expiresAt !== right.expiresAt) {
        return left.expiresAt < right.expiresAt ? -1 : 1;
      }
      if (left.loginSessionId === right.loginSessionId) return 0;
      return left.loginSessionId < right.loginSessionId ? -1 : 1;
    });
    return pending.slice(0, this.maxEntries);
  }

  get(id: string): PendingLoginRecord | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.remove(id);
      return undefined;
    }
    return {
      deviceCode: entry.deviceCode,
      tokenEndpoint: entry.tokenEndpoint,
      clientId: entry.clientId,
      intervalSeconds: entry.intervalSeconds,
      expiresAt: entry.expiresAt,
    };
  }

  remove(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.entries.delete(id);
    entry.disposeSecret();
    return true;
  }

  purgeExpired(): number {
    const now = this.now();
    let removed = 0;
    for (const [id, entry] of [...this.entries]) {
      if (now >= entry.expiresAt) {
        if (this.remove(id)) removed += 1;
      }
    }
    return removed;
  }

  clear(): number {
    for (const controller of this.activePolls.values()) {
      controller.abort(createAbortError('Omnara login poll aborted because pending logins were cleared'));
    }
    this.activePolls.clear();
    let removed = 0;
    for (const id of [...this.entries.keys()]) {
      if (this.remove(id)) removed += 1;
    }
    return removed;
  }

  tryLockPoll(id: string, controller: AbortController): boolean {
    if (this.activePolls.has(id)) return false;
    this.activePolls.set(id, controller);
    return true;
  }

  releasePoll(id: string): void {
    this.activePolls.delete(id);
  }
}

export interface AuthUserSummary {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthOrgSummary {
  id: string;
  name: string;
  role: string;
}

export interface LoginStartResult {
  loginSessionId: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresAt: string;
  expiresInSeconds: number;
  intervalSeconds: number;
  writable: boolean;
  warning?: string;
}

export type LoginPollResult =
  | {
      status: 'pending';
      loginSessionId: string;
      nextPollAfterSeconds: number;
      expiresAt: string;
    }
  | {
      status: 'authenticated';
      user?: AuthUserSummary;
      orgs?: AuthOrgSummary[];
      storedSource: string;
    }
  | { status: 'access_denied'; loginSessionId: string; message: string }
  | { status: 'expired_token'; loginSessionId: string; message: string };

export type AuthStatusReason = 'unconfigured' | 'expired_or_revoked' | 'restricted_principal';

export interface AuthStatusResult {
  configured: boolean;
  authenticated: boolean;
  credentialRefName: string;
  writable: boolean;
  source?: string;
  principalKind?: 'user' | 'org_key_or_restricted';
  reason?: AuthStatusReason;
  message?: string;
  user?: AuthUserSummary;
  orgs?: AuthOrgSummary[];
  scope?: ScopeStatus;
  pendingLogins: PendingLoginSummary[];
}

export interface LogoutResult {
  status: 'logged_out';
  credentialRefName: string;
  pendingLoginsCleared: number;
  revokedRemotely: false;
  note: string;
}

function createAbortError(message = 'Operation aborted'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function isAbortLike(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    (error as Error & { code?: unknown }).code === 'ABORT_ERR'
  );
}

function abortReason(signal: AbortSignal, fallback: string): unknown {
  return signal.reason ?? createAbortError(fallback);
}

/** Race work against an abort signal, always settling and removing listeners. */
function raceWithAbort<T>(work: Promise<T>, signal: AbortSignal, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      finish();
    };
    const onAbort = () => {
      settle(() => reject(abortReason(signal, message)));
    };
    if (signal.aborted) {
      work.catch(() => {});
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => settle(() => resolve(value)),
      (error) => settle(() => reject(error)),
    );
  });
}

function defaultTokenName(hostname: string, configured?: string): string {
  if (configured !== undefined) return configured.slice(0, MAX_TOKEN_NAME_LENGTH);
  const host = hostname.trim().length > 0 ? hostname.trim() : 'unknown-host';
  return `dsh-omnara (${host})`.slice(0, MAX_TOKEN_NAME_LENGTH);
}

function wrapFetchWithSignal(baseFetch: typeof fetch, signal?: AbortSignal): typeof fetch {
  const wrapped: typeof fetch = async (input, init) => {
    if (!signal) return baseFetch(input, init);
    if (signal.aborted) throw abortReason(signal, 'Request aborted');
    const initSignal = init?.signal;
    const merged: AbortSignal = initSignal ? AbortSignal.any([initSignal, signal]) : signal;
    return baseFetch(input, { ...(init ?? {}), signal: merged });
  };
  return wrapped;
}

function summarizeCurrentUser(payload: CurrentUserPayload): {
  user: AuthUserSummary;
  orgs: AuthOrgSummary[];
} {
  return {
    user: {
      id: redactSecrets(payload.user.id),
      email: redactSecrets(payload.user.email),
      displayName: redactSecrets(payload.user.display_name),
    },
    orgs: payload.orgs.map((org) => ({
      id: redactSecrets(org.id),
      name: redactSecrets(org.name),
      role: redactSecrets(org.role),
    })),
  };
}

function statusOf(error: unknown): number | undefined {
  if (error instanceof ApiError) return error.status;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

/**
 * Begin an RFC 8628 device login, keeping the pending device code strictly in
 * host memory and returning only the user-facing verification details.
 */
export async function startLoginFlow(
  ctx: AuthContext,
  config: Config,
  store: DeviceLoginStore,
  exec: { signal?: AbortSignal } = {},
  deps: AuthFlowDeps = {},
): Promise<LoginStartResult> {
  const now = deps.now ?? Date.now;
  const describeInfo = await ctx.credentials.describe(credentialRef(config.credentialRefName));
  const tokenName = defaultTokenName(
    (deps.hostname ?? osHostname)(),
    config.tokenName,
  );
  const baseFetch = deps.fetch ?? globalThis.fetch;
  const fetchImpl = wrapFetchWithSignal(baseFetch, exec.signal);
  const start = deps.startDeviceAuth ?? sdkStartDeviceAuth;

  let started: DeviceAuthStart;
  try {
    started = await start({
      issuerUrl: config.issuerUrl,
      clientId: OMNARA_CLI_OAUTH_CLIENT_ID,
      tokenName,
      fetch: fetchImpl,
    });
  } catch (error) {
    throw normalizeOmnaraError(error);
  }

  const expiresAtMs = now() + started.expiresInSeconds * 1000;
  const expiresAtDate = new Date(expiresAtMs);
  if (!Number.isFinite(expiresAtMs) || Number.isNaN(expiresAtDate.getTime())) {
    throw normalizeOmnaraError(
      new Error('The Omnara device login returned an invalid device-login expiry.'),
    );
  }
  const loginSessionId = store.add({
    deviceCode: started.deviceCode,
    tokenEndpoint: started.tokenEndpoint,
    clientId: started.clientId,
    intervalSeconds: started.intervalSeconds,
    expiresAt: expiresAtMs,
  });

  const result: LoginStartResult = {
    loginSessionId,
    userCode: safeUserCode(started.userCode) ?? '',
    verificationUri: redactSecrets(started.verificationUri),
    verificationUriComplete: redactSecrets(started.verificationUriComplete),
    expiresAt: expiresAtDate.toISOString(),
    expiresInSeconds: started.expiresInSeconds,
    intervalSeconds: started.intervalSeconds,
    writable: describeInfo.writable,
  };
  if (!describeInfo.writable) {
    result.warning = `The credential reference ${config.credentialRefName} is read-only (for example an environment variable shadows it). The login can complete in the browser, but storing the token may fail until the read-only source is removed.`;
  }
  return result;
}

/**
 * Run at most one bounded poll for a pending login. Aborting the caller signal
 * or reaching the poll window leaves the pending session reusable; only a
 * terminal outcome clears the in-memory device code.
 */
export async function pollLoginFlow(
  ctx: AuthContext,
  config: Config,
  store: DeviceLoginStore,
  loginSessionId: string,
  exec: { signal?: AbortSignal } = {},
  deps: AuthFlowDeps = {},
): Promise<LoginPollResult> {
  const now = deps.now ?? Date.now;
  const initial = store.get(loginSessionId);
  if (!initial) {
    throw new AuthFlowError(
      'unknown_login_session',
      `The Omnara login session was not found or has expired. Start a new login with ${omnaraSignInHint()}`,
    );
  }

  const pollController = new AbortController();
  if (!store.tryLockPoll(loginSessionId, pollController)) {
    throw new AuthFlowError(
      'login_poll_in_flight',
      'A poll is already running for this login session. Wait for it to finish before polling again.',
    );
  }

  let windowTimer: ReturnType<typeof setTimeout> | undefined;
  let externalListener: (() => void) | undefined;

  const cleanup = () => {
    if (windowTimer !== undefined) {
      clearTimeout(windowTimer);
      windowTimer = undefined;
    }
    if (externalListener && exec.signal) {
      exec.signal.removeEventListener('abort', externalListener);
      externalListener = undefined;
    }
    store.releasePoll(loginSessionId);
  };

  try {
    const session = store.get(loginSessionId);
    if (!session) {
      throw new AuthFlowError(
        'unknown_login_session',
        `The Omnara login session was not found or has expired. Start a new login with ${omnaraSignInHint()}`,
      );
    }

    const pendingResult = (current: PendingLoginRecord): LoginPollResult => {
      if (now() >= current.expiresAt) {
        store.remove(loginSessionId);
        return {
          status: 'expired_token',
          loginSessionId,
          message: `The Omnara login session expired before it was approved. Start a new login with ${omnaraSignInHint()}`,
        };
      }
      return {
        status: 'pending',
        loginSessionId,
        nextPollAfterSeconds: current.intervalSeconds,
        expiresAt: new Date(current.expiresAt).toISOString(),
      };
    };

    if (exec.signal?.aborted) return pendingResult(session);

    if (exec.signal) {
      externalListener = () => {
        pollController.abort(
          abortReason(exec.signal as AbortSignal, 'Omnara login poll aborted'),
        );
      };
      exec.signal.addEventListener('abort', externalListener, { once: true });
    }

    const windowMs = Math.max(1, config.maxPollWaitMs);
    windowTimer = setTimeout(() => {
      pollController.abort(createAbortError('Omnara login poll window elapsed'));
    }, windowMs);

    const sleepFor = (seconds: number): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        const signal = pollController.signal;
        if (signal.aborted) {
          reject(abortReason(signal, 'Omnara login poll aborted'));
          return;
        }
        const delayMs = Math.max(0, seconds * 1000);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onAbort = () => {
          if (timer !== undefined) clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          reject(abortReason(signal, 'Omnara login poll aborted'));
        };
        const finish = () => {
          if (timer !== undefined) clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve();
        };
        signal.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(finish, delayMs);
      });

    const baseFetch = deps.fetch ?? globalThis.fetch;
    const abortableFetch: typeof fetch = async (input, init) => {
      const signal = pollController.signal;
      if (signal.aborted) throw abortReason(signal, 'Omnara login poll aborted');
      const initSignal = init?.signal;
      const merged: AbortSignal = initSignal ? AbortSignal.any([initSignal, signal]) : signal;
      const requestPromise = baseFetch(input, { ...(init ?? {}), signal: merged });
      return await new Promise<Response>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          signal.removeEventListener('abort', onAbort);
        };
        const fail = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(abortReason(signal, 'Omnara login poll aborted'));
        };
        const onAbort = () => {
          queueMicrotask(fail);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        requestPromise.then(
          (response) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(response);
          },
          (error) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(error);
          },
        );
        if (signal.aborted) {
          // Let an already-produced response win over the abort it raced.
          queueMicrotask(fail);
        }
      });
    };

    const poll = deps.pollDeviceAuthToken ?? sdkPollDeviceAuthToken;
    let token: string;
    try {
      token = await poll({
        tokenEndpoint: session.tokenEndpoint,
        clientId: session.clientId,
        deviceCode: session.deviceCode,
        intervalSeconds: session.intervalSeconds,
        fetch: abortableFetch,
        sleep: sleepFor,
      });
    } catch (error) {
      if (error instanceof DeviceAuthError) {
        store.remove(loginSessionId);
        if (error.code === 'access_denied') {
          return {
            status: 'access_denied',
            loginSessionId,
            message: `The Omnara login request was denied in the browser. Start a new login with ${omnaraSignInHint()}`,
          };
        }
        return {
          status: 'expired_token',
          loginSessionId,
          message: `The Omnara login request expired before it was approved. Start a new login with ${omnaraSignInHint()}`,
        };
      }
      if (pollController.signal.aborted || isAbortLike(error)) {
        const current = store.get(loginSessionId);
        if (!current) {
          throw new AuthFlowError(
            'unknown_login_session',
            `The Omnara login session is no longer available. Start a new login with ${omnaraSignInHint()}`,
          );
        }
        return pendingResult(current);
      }
      throw normalizeOmnaraError(error);
    }

    const ref = credentialRef(config.credentialRefName);
    try {
      await ctx.credentials.set(ref, token);
    } catch (error) {
      const prefix = `Omnara login succeeded, but storing the credential at ${config.credentialRefName} failed: `;
      const suffix = '. Remove any read-only source shadowing it and try again.';
      const available = Math.max(1, MAX_ERROR_TEXT_CHARS - prefix.length - suffix.length);
      const rawReason = error instanceof Error ? error.message : String(error);
      const reason = boundErrorText(rawReason, available);
      throw new AuthFlowError(
        'credential_store_failed',
        `${prefix}${reason}${suffix}`,
        { cause: normalizeOmnaraError(error) },
      );
    }

    let storedSource = 'credentials';
    try {
      const described = await ctx.credentials.describe(ref);
      if (described.source) storedSource = described.source;
    } catch {
      storedSource = 'credentials';
    }

    let profile: { user?: AuthUserSummary; orgs?: AuthOrgSummary[] } = {};
    if (!pollController.signal.aborted) {
      try {
        const makeClient = deps.createClient ?? createClientForToken;
        const profileFetch = wrapFetchWithSignal(
          deps.fetch ?? globalThis.fetch,
          pollController.signal,
        );
        const client = makeClient(config, token, { fetch: profileFetch });
        const getUser = deps.getCurrentUser ?? sdkGetCurrentUser;
        const response = await raceWithAbort(
          getUser({ client, signal: pollController.signal }),
          pollController.signal,
          'Omnara login profile lookup aborted',
        );
        profile = summarizeCurrentUser(response.data);
      } catch {
        profile = {};
      }
    }

    // Clear the pending session (and its ephemeral device-code secret) only
    // after the profile response has been redacted, so an upstream echo of the
    // device code cannot leak through the authenticated result.
    store.remove(loginSessionId);

    return {
      status: 'authenticated',
      ...profile,
      storedSource,
    };
  } finally {
    cleanup();
  }
}

/**
 * Report credential metadata and current-user access without exposing any
 * token substring or masked preview.
 */
export async function checkAuthStatus(
  ctx: AuthContext,
  config: Config,
  options: AuthFlowDeps & {
    signal?: AbortSignal;
    pendingLogins?: () => PendingLoginSummary[];
    sessionScope?: () => SessionScope;
  } = {},
): Promise<AuthStatusResult> {
  const ref = credentialRef(config.credentialRefName);
  const info = await ctx.credentials.describe(ref);
  const pendingLogins = (options.pendingLogins?.() ?? []).map((entry) => ({
    loginSessionId: redactSecrets(entry.loginSessionId),
    expiresAt: redactSecrets(entry.expiresAt),
  }));
  const base = {
    configured: info.configured,
    credentialRefName: config.credentialRefName,
    writable: info.writable,
    ...(info.source ? { source: info.source } : {}),
    pendingLogins,
  };
  const session = options.sessionScope?.();
  const baseScope = await computeScopeStatus({
    config,
    ...(session !== undefined ? { session } : {}),
  });

  if (!info.configured) {
    return {
      ...base,
      authenticated: false,
      reason: 'unconfigured',
      message: noCredentialMessage(config.credentialRefName),
      scope: baseScope,
    };
  }

  const resolved = await ctx.credentials.resolve(ref);
  if (!resolved || resolved.value.length === 0) {
    return {
      ...base,
      configured: false,
      authenticated: false,
      reason: 'unconfigured',
      message: noCredentialMessage(config.credentialRefName),
      scope: baseScope,
    };
  }

  const baseFetch = options.fetch ?? globalThis.fetch;
  const fetchImpl = wrapFetchWithSignal(baseFetch, options.signal);
  const makeClient = options.createClient ?? createClientForToken;
  const client = makeClient(config, resolved.value, { fetch: fetchImpl });
  const getUser = options.getCurrentUser ?? sdkGetCurrentUser;
  const scopeFor = async (
    orgs?: readonly VisibleOrg[],
  ): Promise<ScopeStatus> =>
    computeScopeStatus({
      config,
      ...(session !== undefined ? { session } : {}),
      ...(orgs !== undefined ? { orgs } : {}),
      lookupProjects: (orgId) =>
        listVisibleProjectsBounded(client, orgId, options.signal),
    });

  try {
    const response = await getUser({ client });
    const summary = summarizeCurrentUser(response.data);
    const scope = await scopeFor(summary.orgs);
    return {
      ...base,
      authenticated: true,
      principalKind: 'user',
      ...summary,
      scope,
    };
  } catch (error) {
    const status = statusOf(error);
    if (status === 403) {
      return {
        ...base,
        authenticated: true,
        principalKind: 'org_key_or_restricted',
        reason: 'restricted_principal',
        message:
          'The Omnara credential is accepted, but this principal cannot read the user profile endpoint (for example an organization API key).',
        scope: await scopeFor(),
      };
    }
    if (status === 401) {
      return {
        ...base,
        authenticated: false,
        reason: 'expired_or_revoked',
        message: `The stored Omnara credential was rejected (HTTP 401). It may be expired or revoked; start a new login with ${omnaraSignInHint()}`,
        scope: baseScope,
      };
    }
    throw normalizeOmnaraError(error);
  }
}

/**
 * Remove the host-stored credential and clear every pending device login.
 * Remote token revocation remains an explicit dashboard/API action.
 */
export async function logout(
  ctx: AuthContext,
  config: Config,
  store: DeviceLoginStore,
  _deps: AuthFlowDeps = {},
  signal?: AbortSignal,
): Promise<LogoutResult> {
  if (signal?.aborted) throw createAbortError('Omnara logout aborted');
  const ref = credentialRef(config.credentialRefName);
  let failure: unknown;
  try {
    await ctx.credentials.unset(ref);
  } catch (error) {
    // Normalize/redact the host error while pending device codes are still
    // registered as ephemeral secrets; clearing the store unregisters them.
    failure = normalizeOmnaraError(error);
  }
  const pendingLoginsCleared = store.clear();
  if (failure !== undefined) {
    throw failure;
  }
  if (signal?.aborted) throw createAbortError('Omnara logout aborted');
  return {
    status: 'logged_out',
    credentialRefName: config.credentialRefName,
    pendingLoginsCleared,
    revokedRemotely: false,
    note: `Removed the host credential at ${config.credentialRefName}. ${TOKEN_REVOCATION_NOTE}`,
  };
}
