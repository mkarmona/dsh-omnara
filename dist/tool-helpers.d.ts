import type { OmnaraClient } from '@omnara/sdk';
import type { Config } from './config.js';
export declare const READ_TIMEOUT_MS = 30000;
export declare const MUTATION_TIMEOUT_MS = 30000;
export declare const PAGE_LIMIT_MIN = 1;
export declare const PAGE_LIMIT_MAX = 100;
export declare const MAX_CURSOR_LENGTH = 1024;
export declare const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
export declare const RESOURCE_SORTS: readonly ["name", "-name", "-updated_at", "updated_at", "-created_at", "created_at"];
export type RenderBlock = {
    type: 'text';
    text: string;
};
/** Redact a complete text block and bound it by the configured render budget. */
export declare function renderTextBlock(text: string, maxChars: number): RenderBlock[];
/**
 * Redact a complete text block without the compact list render budget. Used
 * only for single-event full reads whose safety ceiling is maxEventTextBytes.
 */
export declare function renderFullTextBlock(text: string): RenderBlock[];
/**
 * Recursively mask secrets in every string value while preserving shape. Used
 * on canonical tool results so echoed upstream strings can never leak tokens.
 */
export declare function redactDeep<T>(value: T): T;
/** Typed failure when a required organization or project identifier is unknown. */
export declare class OmnaraMissingIdError extends Error {
    readonly code: 'omnara_missing_org_id' | 'omnara_missing_project_id';
    constructor(kind: 'org' | 'project', message: string);
}
/** Typed failure for a tool argument that fails a documented range rule. */
export declare class OmnaraInvalidArgumentError extends Error {
    readonly code = "omnara_invalid_argument";
    constructor(message: string);
}
/** Typed failure when a requested saved record (for example one event) does not exist. */
export declare class OmnaraNotFoundError extends Error {
    readonly code = "omnara_not_found";
    constructor(message: string);
}
/**
 * Normalize any upstream, transport, or validation failure into a safe error.
 * Conflict responses get an actionable suffix while keeping status, code, and
 * redacted server detail.
 */
export declare function normalizeToolError(error: unknown, conflictHint?: string): Error;
/** Fail fast with a standard AbortError when the caller signal is already aborted. */
export declare function assertNotAborted(signal: AbortSignal | undefined): void;
/** Reject an explicitly provided blank ID instead of falling back to defaults. */
export declare function explicitId(value: string | undefined, label: string): string | undefined;
export interface ScopeArgs {
    orgId?: string;
    projectId?: string;
}
export interface ResolvedScope {
    orgId: string;
    projectId: string;
}
export interface SessionScope {
    orgId?: string;
    projectId?: string;
}
export type ScopeSource = 'session' | 'config' | 'auto' | 'unset';
export interface ScopeStatus {
    orgId?: string;
    projectId?: string;
    orgSource: ScopeSource;
    projectSource: ScopeSource;
}
export interface VisibleOrg {
    id: string;
    name: string;
    role?: string;
}
export interface VisibleProject {
    id: string;
    name: string;
}
/** Bound auto-selection/listing pagination so one call can never fan out unboundedly. */
export declare const AUTO_SCOPE_PROJECT_LIMIT = 100;
export declare const AUTO_SCOPE_MAX_PROJECT_PAGES = 5;
export declare const USE_SCOPE_MAX_ORG_SCAN = 10;
export declare const PROJECTS_COMMAND_MAX_ORGS = 20;
export declare function formatScopeSummary(scope: ScopeStatus | undefined): string;
/** Fetch the organizations visible to the credential, distinguishing /me 403 org keys. */
export declare function fetchVisibleOrgs(client: OmnaraClient, signal?: AbortSignal): Promise<{
    kind: 'ok';
    orgs: VisibleOrg[];
} | {
    kind: 'forbidden';
}>;
/** List visible projects for one org with a fixed page/limit bound. */
export declare function listVisibleProjectsBounded(client: OmnaraClient, orgId: string, signal?: AbortSignal, options?: {
    limit?: number;
    maxPages?: number;
}): Promise<{
    projects: VisibleProject[];
    hasMore: boolean;
}>;
/** Validate explicitly provided organization and project ID arguments. */
export declare function validateScopeArgs(args: ScopeArgs): void;
/**
 * Resolve the organization ID for one call: explicit argument first, then the
 * in-memory session default, then the configured defaultOrgId, then the sole
 * organization visible to the caller. Multiple visible organizations produce
 * an actionable typed error listing every visible `{ id, name }` pair.
 */
export declare function resolveOrgId(params: {
    client: OmnaraClient;
    config: Pick<Config, 'defaultOrgId'>;
    session?: SessionScope;
    orgId?: string;
    signal?: AbortSignal;
}): Promise<string>;
/**
 * Resolve the project ID for one call: explicit argument, then the in-memory
 * session default, then defaultProjectId, then the sole visible project in the
 * resolved organization. Multiple visible projects produce an actionable typed
 * error listing every visible `{ id, name }` pair.
 */
export declare function resolveProjectId(params: {
    client: OmnaraClient;
    config: Pick<Config, 'defaultProjectId'>;
    session?: SessionScope;
    orgId: string;
    projectId?: string;
    signal?: AbortSignal;
}): Promise<string>;
/**
 * Resolve both organization and project IDs for tools that require a scope.
 * Explicit args override session/config defaults; sole visible org/project is
 * auto-selected; blank IDs are rejected earlier.
 */
export declare function resolveScope(client: OmnaraClient, config: Pick<Config, 'defaultOrgId' | 'defaultProjectId'>, args: ScopeArgs, signal?: AbortSignal, session?: SessionScope): Promise<ResolvedScope>;
/** Best-effort scope summary used by status/projects rendering; never throws on lookup failures. */
export declare function computeScopeStatus(params: {
    config: Pick<Config, 'defaultOrgId' | 'defaultProjectId'>;
    session?: SessionScope;
    orgs?: readonly VisibleOrg[];
    lookupProjects?: (orgId: string) => Promise<{
        projects: readonly VisibleProject[];
        hasMore: boolean;
    }>;
}): Promise<ScopeStatus>;
export declare function paginationQuery(cursor: string | undefined, limit: number | undefined): {
    cursor?: string;
    limit?: number;
};
/** Map an upstream next_cursor to a stable non-blank cursor or null. */
export declare function nextCursorOf(value: string | null | undefined): string | null;
export declare function moreResultsLine(toolName: string, nextCursor: string): string;
export declare function parsePageLimit(limit: number | undefined): number | undefined;
export declare function parseCursor(cursor: string | undefined): string | undefined;
/**
 * Use a caller idempotency key verbatim or generate a unique per-call key.
 * The key is only ever attached to that single request's headers.
 */
export declare function resolveIdempotencyKey(callerKey: string | undefined, generate: () => string): string;
/**
 * Validate an optional ISO 8601 timestamp that must land on a whole UTC hour
 * (the Omnara usage/stats endpoints require whole UTC hours). Returns the
 * trimmed input or undefined when omitted.
 */
export declare function parseWholeUtcHour(value: unknown, label: string): string | undefined;
/** Validate an optional ordered usage window (`until` must be later than `since`). */
export declare function parseUsageWindow(sinceValue: unknown, untilValue: unknown): {
    since?: string;
    until?: string;
};
/** Schema helper for an API cursor field that is a string or null. */
export declare function nullableStringSchema(): {
    readonly oneOf: readonly [{
        readonly type: "string";
    }, {
        readonly type: "null";
    }];
};
//# sourceMappingURL=tool-helpers.d.ts.map