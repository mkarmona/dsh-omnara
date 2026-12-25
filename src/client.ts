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

export const APPROVALS_DISABLED_HINT =
  'If interactive tool approvals are disabled (ask auto-denied), use /omnara login → approve in browser → /omnara poll (the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials.';

export const CLI_LOGIN_NOTE =
  'A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).';

/** Concise, accurate sign-in guidance shared by auth errors and UI copy. */
export function omnaraSignInHint(): string {
  return `/omnara login → /omnara poll (or omnara_login_start / omnara_login_poll). ${APPROVALS_DISABLED_HINT} ${CLI_LOGIN_NOTE}`;
}

/** Canonical unconfigured-credential message used by resolve and auth status. */
export function noCredentialMessage(refName: string): string {
  return `No Omnara credential is configured at ${refName}. Start a device login with ${omnaraSignInHint()}`;
}

/** Typed failure when no Omnara credential can be resolved for an operation. */
export class OmnaraNotAuthenticatedError extends Error {
  readonly code = 'omnara_not_authenticated';

  constructor(refName: string) {
    super(noCredentialMessage(refName));
    this.name = 'OmnaraNotAuthenticatedError';
  }
}

/** Safe, redacted projection of one SDK `AgentConfigErrorIssue`. */
export interface OmnaraErrorIssue {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

/** Maximum characters stored or surfaced from redacted error text. */
export const MAX_ERROR_TEXT_CHARS = 4096;
/** Maximum number of field issues preserved from an upstream ApiError. */
export const MAX_ERROR_ISSUES = 20;
/** Maximum redacted characters preserved for one issue path. */
export const MAX_ERROR_ISSUE_PATH_CHARS = 256;
/** Maximum redacted characters preserved for one issue message. */
export const MAX_ERROR_ISSUE_MESSAGE_CHARS = 512;
/** Maximum redacted characters preserved for an upstream current digest. */
export const MAX_ERROR_DIGEST_CHARS = 256;
const ERROR_TRUNCATION_MARKER = '...[truncated]';

/** Safe, redacted projection of an Omnara API error. */
export class OmnaraApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfterMs: number | undefined;
  readonly issues: OmnaraErrorIssue[];
  readonly currentDigest: string | undefined;

  constructor(
    status: number,
    message: string,
    code?: string,
    retryAfterMs?: number,
    issues?: unknown,
    currentDigest?: unknown,
  ) {
    super(message);
    this.name = 'OmnaraApiError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = sanitizeRetryAfterMs(retryAfterMs);
    this.issues = sanitizeApiIssues(issues);
    this.currentDigest = sanitizeCurrentDigest(currentDigest);
  }
}

/** Bound a redacted issue field string to `maxChars`. */
function sanitizeIssueString(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  return boundErrorText(value, maxChars);
}

/** Redact and bound SDK `AgentConfigErrorIssue[]` for safe structured exposure. */
export function sanitizeApiIssues(issues: unknown): OmnaraErrorIssue[] {
  if (!Array.isArray(issues)) return [];
  const output: OmnaraErrorIssue[] = [];
  for (const raw of issues) {
    if (output.length >= MAX_ERROR_ISSUES) break;
    if (raw === null || typeof raw !== 'object') continue;
    const candidate = raw as { path?: unknown; message?: unknown; line?: unknown; column?: unknown };
    const path = sanitizeIssueString(candidate.path, MAX_ERROR_ISSUE_PATH_CHARS);
    const message = sanitizeIssueString(candidate.message, MAX_ERROR_ISSUE_MESSAGE_CHARS);
    if (path === undefined || message === undefined) continue;
    const issue: OmnaraErrorIssue = { path, message };
    if (typeof candidate.line === 'number' && Number.isSafeInteger(candidate.line) && candidate.line >= 1) {
      issue.line = candidate.line;
    }
    if (
      typeof candidate.column === 'number' &&
      Number.isSafeInteger(candidate.column) &&
      candidate.column >= 1
    ) {
      issue.column = candidate.column;
    }
    output.push(issue);
  }
  return output;
}

/** Redact and bound an upstream `current_digest` value before exposure. */
export function sanitizeCurrentDigest(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const safe = boundErrorText(value, MAX_ERROR_DIGEST_CHARS);
  return safe.length > 0 ? safe : undefined;
}

/** Keep only a finite non-negative integer retry delay. */
export function sanitizeRetryAfterMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

const SAFE_ERROR_CODE = /^[a-z0-9_.-]{1,64}$/iu;

/**
 * Redact secrets, then bound error text to `maxChars`. Redaction always runs
 * before truncation so a secret straddling the truncation boundary is masked
 * instead of leaking a prefix.
 */
export function boundErrorText(text: string, maxChars = MAX_ERROR_TEXT_CHARS): string {
  const redacted = redactSecrets(text);
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  if (redacted.length <= maxChars) return redacted;
  if (maxChars <= ERROR_TRUNCATION_MARKER.length) return redacted.slice(0, maxChars);
  return `${redacted.slice(0, maxChars - ERROR_TRUNCATION_MARKER.length)}${ERROR_TRUNCATION_MARKER}`;
}

/** Extract a safe HTTP status from an upstream/SDK error without trusting its shape. */
export function errorStatus(error: unknown): number | undefined {
  if (error instanceof OmnaraApiError) return error.status;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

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
  if (error instanceof Error) return boundErrorText(error.message);
  if (typeof error === 'string') return boundErrorText(error);
  return boundErrorText(String(error));
}

/**
 * Normalize any upstream or transport failure into an error whose message is
 * safe to show to a model or UI, preserving non-secret status and code fields.
 */
export function normalizeOmnaraError(error: unknown): Error {
  if (error instanceof OmnaraNotAuthenticatedError) return error;
  if (error instanceof OmnaraApiError) {
    const message = boundErrorText(error.message);
    return message === error.message
      ? error
      : new OmnaraApiError(
          error.status,
          message,
          error.code,
          error.retryAfterMs,
          error.issues,
          error.currentDigest,
        );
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
      sanitizeRetryAfterMs(error.retryAfterMs),
      sanitizeApiIssues((error as { issues?: unknown }).issues),
      sanitizeCurrentDigest((error as { currentDigest?: unknown }).currentDigest),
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
    const retryAfterMs = sanitizeRetryAfterMs(candidate.retryAfterMs);
    if (retryAfterMs !== undefined) {
      (safe as Error & { retryAfterMs?: number }).retryAfterMs = retryAfterMs;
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
