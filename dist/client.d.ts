import type { OmnaraClient } from '@omnara/sdk';
import type { CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import type { Config } from './config.js';
export interface CredentialResolver {
    resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>;
}
export interface ClientOptions {
    fetch?: typeof fetch;
}
/** Typed failure when no Omnara credential can be resolved for an operation. */
export declare class OmnaraNotAuthenticatedError extends Error {
    readonly code = "omnara_not_authenticated";
    constructor(refName: string);
}
/** Safe, redacted projection of an Omnara API error. */
export declare class OmnaraApiError extends Error {
    readonly status: number;
    readonly code: string | undefined;
    readonly retryAfterMs: number | undefined;
    constructor(status: number, message: string, code?: string, retryAfterMs?: number);
}
/** Maximum characters stored or surfaced from redacted error text. */
export declare const MAX_ERROR_TEXT_CHARS = 4096;
/**
 * Redact secrets, then bound error text to `maxChars`. Redaction always runs
 * before truncation so a secret straddling the truncation boundary is masked
 * instead of leaking a prefix.
 */
export declare function boundErrorText(text: string, maxChars?: number): string;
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