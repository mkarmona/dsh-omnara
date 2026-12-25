import { ApiError, bearerToken, createOmnaraClient } from '@omnara/sdk';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { redactSecrets } from './redact.js';
export const APPROVALS_DISABLED_HINT = 'If interactive tool approvals are disabled (ask auto-denied), use /omnara login → approve in browser → /omnara poll (the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials.';
export const CLI_LOGIN_NOTE = 'A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).';
/** Concise, accurate sign-in guidance shared by auth errors and UI copy. */
export function omnaraSignInHint() {
    return `/omnara login → /omnara poll (or omnara_login_start / omnara_login_poll). ${APPROVALS_DISABLED_HINT} ${CLI_LOGIN_NOTE}`;
}
/** Canonical unconfigured-credential message used by resolve and auth status. */
export function noCredentialMessage(refName) {
    return `No Omnara credential is configured at ${refName}. Start a device login with ${omnaraSignInHint()}`;
}
/** Typed failure when no Omnara credential can be resolved for an operation. */
export class OmnaraNotAuthenticatedError extends Error {
    code = 'omnara_not_authenticated';
    constructor(refName) {
        super(noCredentialMessage(refName));
        this.name = 'OmnaraNotAuthenticatedError';
    }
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
    status;
    code;
    retryAfterMs;
    issues;
    currentDigest;
    constructor(status, message, code, retryAfterMs, issues, currentDigest) {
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
function sanitizeIssueString(value, maxChars) {
    if (typeof value !== 'string')
        return undefined;
    return boundErrorText(value, maxChars);
}
/** Redact and bound SDK `AgentConfigErrorIssue[]` for safe structured exposure. */
export function sanitizeApiIssues(issues) {
    if (!Array.isArray(issues))
        return [];
    const output = [];
    for (const raw of issues) {
        if (output.length >= MAX_ERROR_ISSUES)
            break;
        if (raw === null || typeof raw !== 'object')
            continue;
        const candidate = raw;
        const path = sanitizeIssueString(candidate.path, MAX_ERROR_ISSUE_PATH_CHARS);
        const message = sanitizeIssueString(candidate.message, MAX_ERROR_ISSUE_MESSAGE_CHARS);
        if (path === undefined || message === undefined)
            continue;
        const issue = { path, message };
        if (typeof candidate.line === 'number' && Number.isSafeInteger(candidate.line) && candidate.line >= 1) {
            issue.line = candidate.line;
        }
        if (typeof candidate.column === 'number' &&
            Number.isSafeInteger(candidate.column) &&
            candidate.column >= 1) {
            issue.column = candidate.column;
        }
        output.push(issue);
    }
    return output;
}
/** Redact and bound an upstream `current_digest` value before exposure. */
export function sanitizeCurrentDigest(value) {
    if (typeof value !== 'string')
        return undefined;
    const safe = boundErrorText(value, MAX_ERROR_DIGEST_CHARS);
    return safe.length > 0 ? safe : undefined;
}
/** Keep only a finite non-negative integer retry delay. */
export function sanitizeRetryAfterMs(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        return undefined;
    return Math.floor(value);
}
const SAFE_ERROR_CODE = /^[a-z0-9_.-]{1,64}$/iu;
/**
 * Redact secrets, then bound error text to `maxChars`. Redaction always runs
 * before truncation so a secret straddling the truncation boundary is masked
 * instead of leaking a prefix.
 */
export function boundErrorText(text, maxChars = MAX_ERROR_TEXT_CHARS) {
    const redacted = redactSecrets(text);
    if (!Number.isFinite(maxChars) || maxChars <= 0)
        return '';
    if (redacted.length <= maxChars)
        return redacted;
    if (maxChars <= ERROR_TRUNCATION_MARKER.length)
        return redacted.slice(0, maxChars);
    return `${redacted.slice(0, maxChars - ERROR_TRUNCATION_MARKER.length)}${ERROR_TRUNCATION_MARKER}`;
}
/** Extract a safe HTTP status from an upstream/SDK error without trusting its shape. */
export function errorStatus(error) {
    if (error instanceof OmnaraApiError)
        return error.status;
    if (typeof error === 'object' && error !== null && 'status' in error) {
        const status = error.status;
        if (typeof status === 'number')
            return status;
    }
    return undefined;
}
/** Keep only a short identifier-shaped upstream error code; mask anything else. */
export function sanitizeErrorCode(code) {
    if (code === undefined)
        return undefined;
    if (typeof code === 'string' &&
        SAFE_ERROR_CODE.test(code) &&
        redactSecrets(code) === code) {
        return code;
    }
    return '[REDACTED]';
}
function safeMessage(error) {
    if (error instanceof Error)
        return boundErrorText(error.message);
    if (typeof error === 'string')
        return boundErrorText(error);
    return boundErrorText(String(error));
}
/**
 * Normalize any upstream or transport failure into an error whose message is
 * safe to show to a model or UI, preserving non-secret status and code fields.
 */
export function normalizeOmnaraError(error) {
    if (error instanceof OmnaraNotAuthenticatedError)
        return error;
    if (error instanceof OmnaraApiError) {
        const message = boundErrorText(error.message);
        return message === error.message
            ? error
            : new OmnaraApiError(error.status, message, error.code, error.retryAfterMs, error.issues, error.currentDigest);
    }
    if (error instanceof Error && error.name === 'OmnaraAuthError') {
        return error;
    }
    const message = safeMessage(error);
    if (error instanceof ApiError) {
        return new OmnaraApiError(error.status, message, sanitizeErrorCode(error.code), sanitizeRetryAfterMs(error.retryAfterMs), sanitizeApiIssues(error.issues), sanitizeCurrentDigest(error.currentDigest));
    }
    const safe = new Error(message);
    if (error instanceof Error) {
        safe.name = error.name;
        const candidate = error;
        const code = sanitizeErrorCode(candidate.code);
        if (code !== undefined) {
            safe.code = code;
        }
        if (typeof candidate.status === 'number') {
            safe.status = candidate.status;
        }
        const retryAfterMs = sanitizeRetryAfterMs(candidate.retryAfterMs);
        if (retryAfterMs !== undefined) {
            safe.retryAfterMs = retryAfterMs;
        }
    }
    else {
        safe.name = 'OmnaraError';
    }
    return safe;
}
/**
 * Build a scoped Omnara client for one already-resolved bearer token. The
 * token is bound only to the auth strategy; no client-wide headers are set so
 * per-call headers such as `Idempotency-Key` can never leak across calls.
 */
export function createClientForToken(config, token, options = {}) {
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
export async function resolveScopedClient(ctx, config, options = {}) {
    const resolved = await ctx.credentials.resolve(credentialRef(config.credentialRefName));
    if (!resolved || resolved.value.length === 0) {
        throw new OmnaraNotAuthenticatedError(config.credentialRefName);
    }
    return {
        client: createClientForToken(config, resolved.value, options),
        source: resolved.source,
    };
}
//# sourceMappingURL=client.js.map