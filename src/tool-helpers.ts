import { sdk as omnaraSdk } from '@omnara/sdk';
import type { OmnaraClient } from '@omnara/sdk';
import { readOptionalString } from './config.js';
import type { Config } from './config.js';
import {
  MAX_ERROR_TEXT_CHARS,
  boundErrorText,
  errorStatus,
  normalizeOmnaraError,
  omnaraSignInHint,
  OmnaraApiError,
  sanitizeErrorCode,
} from './client.js';
import { redactSecrets, setOwn } from './redact.js';
import { sliceCharsSafe } from './event-projection.js';

export const READ_TIMEOUT_MS = 30_000;
export const MUTATION_TIMEOUT_MS = 30_000;
export const PAGE_LIMIT_MIN = 1;
export const PAGE_LIMIT_MAX = 100;
export const MAX_CURSOR_LENGTH = 1_024;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
export const RESOURCE_SORTS = [
  'name',
  '-name',
  '-updated_at',
  'updated_at',
  '-created_at',
  'created_at',
] as const;

export type RenderBlock = { type: 'text'; text: string };

function truncateRender(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = '\n[truncated]';
  if (maxChars <= marker.length) return sliceCharsSafe(text, maxChars);
  return `${sliceCharsSafe(text, maxChars - marker.length)}${marker}`;
}

/** Redact a complete text block and bound it by the configured render budget. */
export function renderTextBlock(text: string, maxChars: number): RenderBlock[] {
  return [{ type: 'text', text: truncateRender(redactSecrets(text), maxChars) }];
}

/**
 * Redact a complete text block without the compact list render budget. Used
 * only for single-event full reads whose safety ceiling is maxEventTextBytes.
 */
export function renderFullTextBlock(text: string): RenderBlock[] {
  return [{ type: 'text', text: redactSecrets(text) }];
}

/**
 * Recursively mask secrets in every string value while preserving shape. Used
 * on canonical tool results so echoed upstream strings can never leak tokens.
 */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item)) as T;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      setOwn(output, key, redactDeep(item));
    }
    return output as T;
  }
  return value;
}

/** Typed failure when a required organization or project identifier is unknown. */
export class OmnaraMissingIdError extends Error {
  readonly code: 'omnara_missing_org_id' | 'omnara_missing_project_id';

  constructor(kind: 'org' | 'project', message: string) {
    super(boundErrorText(message));
    this.name = 'OmnaraMissingIdError';
    this.code = kind === 'org' ? 'omnara_missing_org_id' : 'omnara_missing_project_id';
  }
}

/** Typed failure for a tool argument that fails a documented range rule. */
export class OmnaraInvalidArgumentError extends Error {
  readonly code = 'omnara_invalid_argument';

  constructor(message: string) {
    super(redactSecrets(message));
    this.name = 'OmnaraInvalidArgumentError';
  }
}

/** Typed failure when a requested saved record (for example one event) does not exist. */
export class OmnaraNotFoundError extends Error {
  readonly code = 'omnara_not_found';

  constructor(message: string) {
    super(redactSecrets(message));
    this.name = 'OmnaraNotFoundError';
  }
}

/**
 * Normalize any upstream, transport, or validation failure into a safe error.
 * Conflict responses get an actionable suffix while keeping status, code, and
 * redacted server detail.
 */
export function normalizeToolError(error: unknown, conflictHint?: string): Error {
  if (
    error instanceof OmnaraMissingIdError ||
    error instanceof OmnaraInvalidArgumentError ||
    error instanceof OmnaraNotFoundError
  ) {
    return error;
  }
  const normalized = normalizeOmnaraError(error);
  const withHint = (message: string, hint: string): string => {
    const suffix = ` ${hint}`;
    const budget = Math.max(1, MAX_ERROR_TEXT_CHARS - suffix.length);
    return `${boundErrorText(message, budget)}${suffix}`;
  };
  const detailSuffix = (apiError: OmnaraApiError): string | undefined => {
    const parts: string[] = [];
    if (apiError.issues.length > 0) {
      const rendered = apiError.issues
        .map((issue) => {
          const where =
            issue.line !== undefined
              ? ` (line ${issue.line}${issue.column !== undefined ? `, column ${issue.column}` : ''})`
              : '';
          return `${issue.path}${where}: ${issue.message}`;
        })
        .join('; ');
      parts.push(`Field issues: ${rendered}`);
    }
    if (apiError.currentDigest !== undefined) {
      parts.push(`Current digest: ${apiError.currentDigest}`);
    }
    return parts.length > 0 ? parts.join(' ') : undefined;
  };
  const preserve = (
    apiError: OmnaraApiError,
    message: string,
  ): OmnaraApiError =>
    new OmnaraApiError(
      apiError.status,
      boundErrorText(message),
      sanitizeErrorCode(apiError.code),
      apiError.retryAfterMs,
      apiError.issues,
      apiError.currentDigest,
    );
  if (normalized instanceof OmnaraApiError) {
    const details = detailSuffix(normalized);
    if (normalized.status === 401) {
      const hint = `The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with ${omnaraSignInHint()}${
        details !== undefined ? ` ${details}` : ''
      }`;
      return preserve(normalized, withHint(normalized.message, hint));
    }
    if (normalized.status === 409) {
      const hint =
        normalized.code === 'idempotency_key_conflict'
          ? 'The idempotencyKey was already used for a different request; retry with the original request arguments or a new idempotencyKey.'
          : (conflictHint ??
            'The resource may already be in a terminal state; refresh it with omnara_get_agent before retrying.');
      return preserve(
        normalized,
        withHint(normalized.message, details !== undefined ? `${hint} ${details}` : hint),
      );
    }
    if (details !== undefined) {
      return preserve(normalized, withHint(normalized.message, details));
    }
  }
  return normalized;
}

/** Fail fast with a standard AbortError when the caller signal is already aborted. */
export function assertNotAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const error = new Error('Operation aborted');
  error.name = 'AbortError';
  throw error;
}

/** Reject an explicitly provided blank ID instead of falling back to defaults. */
export function explicitId(value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (value.trim().length === 0) {
    throw new OmnaraInvalidArgumentError(
      `${label} must not be empty or whitespace; omit it to use the configured default.`,
    );
  }
  return value;
}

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
export const AUTO_SCOPE_PROJECT_LIMIT = 100;
export const AUTO_SCOPE_MAX_PROJECT_PAGES = 5;
export const USE_SCOPE_MAX_ORG_SCAN = 10;
export const PROJECTS_COMMAND_MAX_ORGS = 20;

function isAbortLike(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    (error as Error & { code?: unknown }).code === 'ABORT_ERR'
  );
}

function nonEmptyId(value: string | undefined): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  return value;
}

function orgKeyDiscoveryMessage(): string {
  return 'No Omnara organization ID was provided, and this credential cannot discover organizations via /me (HTTP 403; for example an organization API key). Pass orgId, set defaultOrgId in cordis.patch.yml, or run /omnara use <projectId> <orgId>; /omnara projects lists projects for an active organization.';
}

export function formatScopeSummary(scope: ScopeStatus | undefined): string {
  const value: ScopeStatus = scope ?? { orgSource: 'unset', projectSource: 'unset' };
  return `Scope: org ${value.orgId ?? 'unset'} (source: ${value.orgSource}), project ${value.projectId ?? 'unset'} (source: ${value.projectSource}).`;
}

/** Fetch the organizations visible to the credential, distinguishing /me 403 org keys. */
export async function fetchVisibleOrgs(
  client: OmnaraClient,
  signal?: AbortSignal,
): Promise<{ kind: 'ok'; orgs: VisibleOrg[] } | { kind: 'forbidden' }> {
  try {
    const response = await omnaraSdk.getCurrentUser({
      client,
      ...(signal !== undefined ? { signal } : {}),
    });
    const payload = response.data as { orgs?: unknown } | undefined;
    const raw = Array.isArray(payload?.orgs) ? payload.orgs : [];
    const orgs: VisibleOrg[] = [];
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue;
      const record = item as { id?: unknown; name?: unknown; role?: unknown };
      if (typeof record.id !== 'string' || record.id.length === 0) continue;
      orgs.push({
        id: record.id,
        name: typeof record.name === 'string' ? record.name : '',
        ...(typeof record.role === 'string' ? { role: record.role } : {}),
      });
    }
    return { kind: 'ok', orgs };
  } catch (error) {
    if (signal?.aborted || isAbortLike(error)) throw error;
    if (errorStatus(error) === 403) return { kind: 'forbidden' };
    throw normalizeOmnaraError(error);
  }
}

/** List visible projects for one org with a fixed page/limit bound. */
export async function listVisibleProjectsBounded(
  client: OmnaraClient,
  orgId: string,
  signal?: AbortSignal,
  options: { limit?: number; maxPages?: number } = {},
): Promise<{ projects: VisibleProject[]; hasMore: boolean }> {
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? AUTO_SCOPE_PROJECT_LIMIT), PAGE_LIMIT_MIN),
    PAGE_LIMIT_MAX,
  );
  const maxPages = Math.max(1, Math.trunc(options.maxPages ?? AUTO_SCOPE_MAX_PROJECT_PAGES));
  const projects: VisibleProject[] = [];
  let cursor: string | undefined;
  let hasMore = false;
  for (let page = 0; page < maxPages; page += 1) {
    const response = await omnaraSdk.listVisibleProjects({
      client,
      path: { orgID: orgId },
      query: { limit, ...(cursor !== undefined ? { cursor } : {}) },
      ...(signal !== undefined ? { signal } : {}),
    });
    const data = response.data as { data?: unknown; next_cursor?: unknown } | undefined;
    const raw = Array.isArray(data?.data) ? data.data : [];
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue;
      const record = item as { id?: unknown; name?: unknown };
      if (typeof record.id !== 'string' || record.id.length === 0) continue;
      projects.push({
        id: record.id,
        name: typeof record.name === 'string' ? record.name : '',
      });
    }
    const next =
      typeof data?.next_cursor === 'string' && data.next_cursor.length > 0
        ? data.next_cursor
        : undefined;
    if (next === undefined) {
      cursor = undefined;
      break;
    }
    if (page === maxPages - 1) {
      hasMore = true;
      cursor = undefined;
      break;
    }
    cursor = next;
  }
  return { projects, hasMore };
}

/** Validate explicitly provided organization and project ID arguments. */
export function validateScopeArgs(args: ScopeArgs): void {
  explicitId(args.orgId, 'orgId');
  explicitId(args.projectId, 'projectId');
}

/**
 * Resolve the organization ID for one call: explicit argument first, then the
 * in-memory session default, then the configured defaultOrgId, then the sole
 * organization visible to the caller. Multiple visible organizations produce
 * an actionable typed error listing every visible `{ id, name }` pair.
 */
export async function resolveOrgId(params: {
  client: OmnaraClient;
  config: Pick<Config, 'defaultOrgId'>;
  session?: SessionScope;
  orgId?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const explicit = explicitId(params.orgId, 'orgId');
  if (explicit !== undefined) return explicit;
  const sessionOrg = explicitId(params.session?.orgId, 'orgId');
  if (sessionOrg !== undefined) return sessionOrg;
  const configured = explicitId(readOptionalString(params.config.defaultOrgId), 'defaultOrgId');
  if (configured !== undefined) return configured;

  const visible = await fetchVisibleOrgs(params.client, params.signal);
  if (visible.kind === 'forbidden') {
    throw new OmnaraMissingIdError('org', orgKeyDiscoveryMessage());
  }
  const orgs = visible.orgs;
  if (orgs.length === 1 && orgs[0] !== undefined) return orgs[0].id;
  if (orgs.length === 0) {
    throw new OmnaraMissingIdError(
      'org',
      'No Omnara organization is visible to this credential. Pass orgId, set defaultOrgId in cordis.patch.yml, or check access with /omnara projects.',
    );
  }
  const available = orgs
    .map((org) => `${redactSecrets(org.id)} (${redactSecrets(org.name)})`)
    .join(', ');
  throw new OmnaraMissingIdError(
    'org',
    `No Omnara organization ID was provided; multiple organizations are visible. Pass orgId, set defaultOrgId in cordis.patch.yml, or run /omnara use <projectId> <orgId> (never guessed). Visible organizations: ${available}.`,
  );
}

/**
 * Resolve the project ID for one call: explicit argument, then the in-memory
 * session default, then defaultProjectId, then the sole visible project in the
 * resolved organization. Multiple visible projects produce an actionable typed
 * error listing every visible `{ id, name }` pair.
 */
export async function resolveProjectId(params: {
  client: OmnaraClient;
  config: Pick<Config, 'defaultProjectId'>;
  session?: SessionScope;
  orgId: string;
  projectId?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const explicit = explicitId(params.projectId, 'projectId');
  if (explicit !== undefined) return explicit;
  const sessionProject = explicitId(params.session?.projectId, 'projectId');
  if (sessionProject !== undefined) return sessionProject;
  const configured = explicitId(readOptionalString(params.config.defaultProjectId), 'defaultProjectId');
  if (configured !== undefined) return configured;

  const listed = await listVisibleProjectsBounded(
    params.client,
    params.orgId,
    params.signal,
  );
  const redactedOrg = redactSecrets(params.orgId);
  if (listed.projects.length === 0) {
    throw new OmnaraMissingIdError(
      'project',
      `No Omnara project ID was provided and no projects are visible in organization ${redactedOrg}. Pass projectId, set defaultProjectId in cordis.patch.yml, or create/check a project; use omnara_list_projects or /omnara projects to inspect visible projects.`,
    );
  }
  if (listed.projects.length === 1 && !listed.hasMore && listed.projects[0] !== undefined) {
    return listed.projects[0].id;
  }
  const available = listed.projects
    .map((project) => `${redactSecrets(project.id)} (${redactSecrets(project.name)})`)
    .join(', ');
  const more = listed.hasMore ? ' (more projects exist beyond the bounded scan)' : '';
  throw new OmnaraMissingIdError(
    'project',
    `No Omnara project ID was provided; multiple projects are visible in organization ${redactedOrg}${more}. Pass projectId, set defaultProjectId in cordis.patch.yml, or select one with /omnara use <projectId> <orgId> (never guessed). Visible projects: ${available}.`,
  );
}

/**
 * Resolve both organization and project IDs for tools that require a scope.
 * Explicit args override session/config defaults; sole visible org/project is
 * auto-selected; blank IDs are rejected earlier.
 */
export async function resolveScope(
  client: OmnaraClient,
  config: Pick<Config, 'defaultOrgId' | 'defaultProjectId'>,
  args: ScopeArgs,
  signal?: AbortSignal,
  session?: SessionScope,
): Promise<ResolvedScope> {
  const orgId = await resolveOrgId({
    client,
    config,
    ...(session !== undefined ? { session } : {}),
    ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
  const projectId = await resolveProjectId({
    client,
    config,
    ...(session !== undefined ? { session } : {}),
    orgId,
    ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
  return { orgId, projectId };
}

/** Best-effort scope summary used by status/projects rendering; never throws on lookup failures. */
export async function computeScopeStatus(params: {
  config: Pick<Config, 'defaultOrgId' | 'defaultProjectId'>;
  session?: SessionScope;
  orgs?: readonly VisibleOrg[];
  lookupProjects?: (
    orgId: string,
  ) => Promise<{ projects: readonly VisibleProject[]; hasMore: boolean }>;
}): Promise<ScopeStatus> {
  const sessionOrg = nonEmptyId(params.session?.orgId);
  const sessionProject = nonEmptyId(params.session?.projectId);
  const configOrg = readOptionalString(params.config.defaultOrgId);
  const configProject = readOptionalString(params.config.defaultProjectId);

  let orgId: string | undefined;
  let orgSource: ScopeSource = 'unset';
  if (sessionOrg !== undefined) {
    orgId = sessionOrg;
    orgSource = 'session';
  } else if (configOrg !== undefined) {
    orgId = configOrg;
    orgSource = 'config';
  } else if (params.orgs !== undefined && params.orgs.length === 1 && params.orgs[0] !== undefined) {
    orgId = params.orgs[0].id;
    orgSource = 'auto';
  }

  let projectId: string | undefined;
  let projectSource: ScopeSource = 'unset';
  if (sessionProject !== undefined) {
    projectId = sessionProject;
    projectSource = 'session';
  } else if (configProject !== undefined) {
    projectId = configProject;
    projectSource = 'config';
  } else if (orgId !== undefined && params.lookupProjects !== undefined) {
    try {
      const listed = await params.lookupProjects(orgId);
      if (listed.projects.length === 1 && !listed.hasMore && listed.projects[0] !== undefined) {
        projectId = listed.projects[0].id;
        projectSource = 'auto';
      }
    } catch {
      projectSource = 'unset';
    }
  }

  return {
    ...(orgId !== undefined ? { orgId: redactSecrets(orgId) } : {}),
    ...(projectId !== undefined ? { projectId: redactSecrets(projectId) } : {}),
    orgSource,
    projectSource,
  };
}

export function paginationQuery(
  cursor: string | undefined,
  limit: number | undefined,
): { cursor?: string; limit?: number } {
  return {
    ...(cursor !== undefined ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/** Map an upstream next_cursor to a stable non-blank cursor or null. */
export function nextCursorOf(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim().length === 0) return null;
  return redactSecrets(value);
}

export function moreResultsLine(toolName: string, nextCursor: string): string {
  return `More results: call ${toolName} with cursor ${nextCursor} (nextCursor).`;
}

export function parsePageLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) return undefined;
  if (!Number.isInteger(limit) || limit < PAGE_LIMIT_MIN || limit > PAGE_LIMIT_MAX) {
    throw new OmnaraInvalidArgumentError(
      `limit must be an integer from ${PAGE_LIMIT_MIN} to ${PAGE_LIMIT_MAX}.`,
    );
  }
  return limit;
}

export function parseCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  if (cursor.trim().length === 0 || cursor.length > MAX_CURSOR_LENGTH) {
    throw new OmnaraInvalidArgumentError(
      `cursor must be 1 to ${MAX_CURSOR_LENGTH} characters from a previous nextCursor.`,
    );
  }
  return cursor;
}

/**
 * Use a caller idempotency key verbatim or generate a unique per-call key.
 * The key is only ever attached to that single request's headers.
 */
export function resolveIdempotencyKey(
  callerKey: string | undefined,
  generate: () => string,
): string {
  if (callerKey !== undefined) {
    if (callerKey.length < 1 || callerKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new OmnaraInvalidArgumentError(
        `idempotencyKey must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
      );
    }
    return callerKey;
  }
  const generated = generate();
  if (generated.length < 1 || generated.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new OmnaraInvalidArgumentError(
      `Generated idempotency key must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
    );
  }
  return generated;
}


const UTC_HOUR_ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-](\d{2}):(\d{2}))$/u;

/**
 * Validate an optional ISO 8601 timestamp that must land on a whole UTC hour
 * (the Omnara usage/stats endpoints require whole UTC hours). Returns the
 * trimmed input or undefined when omitted.
 */
export function parseWholeUtcHour(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new OmnaraInvalidArgumentError(
      `${label} must be an ISO 8601 timestamp on a whole UTC hour (for example 2026-01-01T00:00:00Z).`,
    );
  }
  const trimmed = value.trim();
  const match = UTC_HOUR_ISO_TIMESTAMP.exec(trimmed);
  if (match === null) {
    throw new OmnaraInvalidArgumentError(
      `${label} must be an ISO 8601 timestamp with timezone on a whole UTC hour (for example 2026-01-01T00:00:00Z).`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const zone = match[8] ?? 'Z';
  const offsetHour = match[9] !== undefined ? Number(match[9]) : 0;
  const offsetMinute = match[10] !== undefined ? Number(match[10]) : 0;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (zone !== 'Z' && (offsetHour > 23 || offsetMinute > 59))
  ) {
    throw new OmnaraInvalidArgumentError(
      `${label} must be a valid ISO 8601 calendar timestamp on a whole UTC hour.`,
    );
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new OmnaraInvalidArgumentError(`${label} must be a valid ISO 8601 timestamp.`);
  }
  const date = new Date(parsed);
  if (
    date.getUTCMinutes() !== 0 ||
    date.getUTCSeconds() !== 0 ||
    date.getUTCMilliseconds() !== 0
  ) {
    throw new OmnaraInvalidArgumentError(
      `${label} must be on a whole UTC hour (minutes, seconds, and milliseconds must be 0).`,
    );
  }
  return trimmed;
}

/** Validate an optional ordered usage window (`until` must be later than `since`). */
export function parseUsageWindow(
  sinceValue: unknown,
  untilValue: unknown,
): { since?: string; until?: string } {
  const since = parseWholeUtcHour(sinceValue, 'since');
  const until = parseWholeUtcHour(untilValue, 'until');
  if (since !== undefined && until !== undefined && Date.parse(until) <= Date.parse(since)) {
    throw new OmnaraInvalidArgumentError('until must be later than since.');
  }
  return {
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  };
}

/** Schema helper for an API cursor field that is a string or null. */
export function nullableStringSchema() {
  return { oneOf: [{ type: 'string' }, { type: 'null' }] } as const;
}
