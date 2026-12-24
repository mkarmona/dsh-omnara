import { ApiError, bearerToken, createOmnaraClient } from '@omnara/sdk';
import type { OmnaraClient } from '@omnara/sdk';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import type { CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import type { Config } from './config.js';
import { redactSecrets } from './redact.js';

export interface CredentialResolver {
  resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>;
}

export interface ClientOptions {
  fetch?: typeof fetch;
}

/** Typed failure when no Omnara credential can be resolved for an operation. */
export class OmnaraNotAuthenticatedError extends Error {
  readonly code = 'omnara_not_authenticated';

  constructor(refName: string) {
    super(
      `No Omnara credential is configured at ${refName}. Start a device login with omnara_login_start.`,
    );
    this.name = 'OmnaraNotAuthenticatedError';
  }
}

/** Safe, redacted projection of an Omnara API error. */
export class OmnaraApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(status: number, message: string, code?: string, retryAfterMs?: number) {
    super(message);
    this.name = 'OmnaraApiError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

const SAFE_ERROR_CODE = /^[a-z0-9_.-]{1,64}$/iu;

/** Keep only a short identifier-shaped upstream error code; mask anything else. */
export function sanitizeErrorCode(code: unknown): string | undefined {
  if (code === undefined) return undefined;
  if (
    typeof code === 'string' &&
    SAFE_ERROR_CODE.test(code) &&
    redactSecrets(code) === code
  ) {
    return code;
  }
  return '[REDACTED]';
}

function safeMessage(error: unknown): string {
  if (error instanceof Error) return redactSecrets(error.message);
  if (typeof error === 'string') return redactSecrets(error);
  return redactSecrets(String(error));
}

/**
 * Normalize any upstream or transport failure into an error whose message is
 * safe to show to a model or UI, preserving non-secret status and code fields.
 */
export function normalizeOmnaraError(error: unknown): Error {
  if (error instanceof OmnaraNotAuthenticatedError || error instanceof OmnaraApiError) {
    return error;
  }
  if (error instanceof Error && error.name === 'OmnaraAuthError') {
    return error;
  }
  const message = safeMessage(error);
  if (error instanceof ApiError) {
    return new OmnaraApiError(
      error.status,
      message,
      sanitizeErrorCode(error.code),
      error.retryAfterMs,
    );
  }
  const safe = new Error(message);
  if (error instanceof Error) {
    safe.name = error.name;
    const candidate = error as Error & { code?: unknown; status?: unknown; retryAfterMs?: unknown };
    const code = sanitizeErrorCode(candidate.code);
    if (code !== undefined) {
      (safe as Error & { code?: string }).code = code;
    }
    if (typeof candidate.status === 'number') {
      (safe as Error & { status?: number }).status = candidate.status;
    }
    if (typeof candidate.retryAfterMs === 'number') {
      (safe as Error & { retryAfterMs?: number }).retryAfterMs = candidate.retryAfterMs;
    }
  } else {
    safe.name = 'OmnaraError';
  }
  return safe;
}

/**
 * Build a scoped Omnara client for one already-resolved bearer token. The
 * token is bound only to the auth strategy; no client-wide headers are set so
 * per-call headers such as `Idempotency-Key` can never leak across calls.
 */
export function createClientForToken(
  config: Pick<Config, 'apiBaseUrl'>,
  token: string,
  options: ClientOptions = {},
): OmnaraClient {
  return createOmnaraClient({
    baseUrl: config.apiBaseUrl,
    auth: bearerToken(token),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
}

/**
 * Resolve the configured credential reference and build a fresh client. The
 * credential is resolved on every call and never cached in the returned value.
 */
export async function resolveScopedClient(
  ctx: { credentials: CredentialResolver },
  config: Pick<Config, 'apiBaseUrl' | 'credentialRefName'>,
  options: ClientOptions = {},
): Promise<{ client: OmnaraClient; source: string }> {
  const resolved = await ctx.credentials.resolve(credentialRef(config.credentialRefName));
  if (!resolved || resolved.value.length === 0) {
    throw new OmnaraNotAuthenticatedError(config.credentialRefName);
  }
  return {
    client: createClientForToken(config, resolved.value, options),
    source: resolved.source,
  };
}
