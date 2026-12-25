import type { OmnaraClient } from '@omnara/sdk';
import type { CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import type { Config } from './config.js';
export interface CredentialResolver {
    resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>;
}
export interface ClientOptions {
    fetch?: typeof fetch;
}
export declare const APPROVALS_DISABLED_HINT = "If interactive tool approvals are disabled (ask auto-denied), use /omnara login \u2192 approve in browser \u2192 /omnara poll (the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials.";
export declare const CLI_LOGIN_NOTE = "A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).";
/** Concise, accurate sign-in guidance shared by auth errors and UI copy. */
export declare function omnaraSignInHint(): string;
/** Canonical unconfigured-credential message used by resolve and auth status. */
export declare function noCredentialMessage(refName: string): string;
/** Typed failure when no Omnara credential can be resolved for an operation. */
export declare class OmnaraNotAuthenticatedError extends Error {
    readonly code = "omnara_not_authenticated";
    constructor(refName: string);
}
/** Safe, redacted projection of one SDK `AgentConfigErrorIssue`. */
export interface OmnaraErrorIssue {
    path: string;
    message: string;
    line?: number;
    column?: number;
}
/** Maximum characters stored or surfaced from redacted error text. */
export declare const MAX_ERROR_TEXT_CHARS = 4096;
/** Maximum number of field issues preserved from an upstream ApiError. */
export declare const MAX_ERROR_ISSUES = 20;
/** Maximum redacted characters preserved for one issue path. */
export declare const MAX_ERROR_ISSUE_PATH_CHARS = 256;
/** Maximum redacted characters preserved for one issue message. */
export declare const MAX_ERROR_ISSUE_MESSAGE_CHARS = 512;
/** Maximum redacted characters preserved for an upstream current digest. */
export declare const MAX_ERROR_DIGEST_CHARS = 256;
/** Safe, redacted projection of an Omnara API error. */
export declare class OmnaraApiError extends Error {
    readonly status: number;
    readonly code: string | undefined;
    readonly retryAfterMs: number | undefined;
    readonly issues: OmnaraErrorIssue[];
    readonly currentDigest: string | undefined;
    constructor(status: number, message: string, code?: string, retryAfterMs?: number, issues?: unknown, currentDigest?: unknown);
}
/** Redact and bound SDK `AgentConfigErrorIssue[]` for safe structured exposure. */
export declare function sanitizeApiIssues(issues: unknown): OmnaraErrorIssue[];
/** Redact and bound an upstream `current_digest` value before exposure. */
export declare function sanitizeCurrentDigest(value: unknown): string | undefined;
/** Keep only a finite non-negative integer retry delay. */
export declare function sanitizeRetryAfterMs(value: unknown): number | undefined;
/**
 * Redact secrets, then bound error text to `maxChars`. Redaction always runs
 * before truncation so a secret straddling the truncation boundary is masked
 * instead of leaking a prefix.
 */
export declare function boundErrorText(text: string, maxChars?: number): string;
/** Extract a safe HTTP status from an upstream/SDK error without trusting its shape. */
export declare function errorStatus(error: unknown): number | undefined;
/** Keep only a short identifier-shaped upstream error code; mask anything else. */
export declare function sanitizeErrorCode(code: unknown): string | undefined;
/**
 * Normalize any upstream or transport failure into an error whose message is
 * safe to show to a model or UI, preserving non-secret status and code fields.
 */
export declare function normalizeOmnaraError(error: unknown): Error;
/**
 * Build a scoped Omnara client for one already-resolved bearer token. The
 * token is bound only to the auth strategy; no client-wide headers are set so
 * per-call headers such as `Idempotency-Key` can never leak across calls.
 */
export declare function createClientForToken(config: Pick<Config, 'apiBaseUrl'>, token: string, options?: ClientOptions): OmnaraClient;
/**
 * Resolve the configured credential reference and build a fresh client. The
 * credential is resolved on every call and never cached in the returned value.
 */
export declare function resolveScopedClient(ctx: {
    credentials: CredentialResolver;
}, config: Pick<Config, 'apiBaseUrl' | 'credentialRefName'>, options?: ClientOptions): Promise<{
    client: OmnaraClient;
    source: string;
}>;
//# sourceMappingURL=client.d.ts.map