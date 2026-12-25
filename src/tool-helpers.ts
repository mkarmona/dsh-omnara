import { sdk as omnaraSdk } from '@omnara/sdk';
import type { OmnaraClient } from '@omnara/sdk';
import type { Config } from './config.js';
import {
  MAX_ERROR_TEXT_CHARS,
  boundErrorText,
  normalizeOmnaraError,
  omnaraSignInHint,
  OmnaraApiError,
  sanitizeErrorCode,
} from './client.js';
import { redactSecrets } from './redact.js';

export const READ_TIMEOUT_MS = 15_000;
export const MUTATION_TIMEOUT_MS = 20_000;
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
  if (maxChars <= marker.length) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - marker.length)}${marker}`;
}

/** Redact a complete text block and bound it by the configured render budget. */
export function renderTextBlock(text: string, maxChars: number): RenderBlock[] {
  return [{ type: 'text', text: truncateRender(redactSecrets(text), maxChars) }];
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
      output[key] = redactDeep(item);
    }
    return output as T;
  }
  return value;
}

/** Typed failure when a required organization or project identifier is unknown. */
export class OmnaraMissingIdError extends Error {
  readonly code: 'omnara_missing_org_id' | 'omnara_missing_project_id';

  constructor(kind: 'org' | 'project', message: string) {
    super(redactSecrets(message));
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

/**
 * Normalize any upstream, transport, or validation failure into a safe error.
 * Conflict responses get an actionable suffix while keeping status, code, and
 * redacted server detail.
 */
export function normalizeToolError(error: unknown, conflictHint?: string): Error {
  if (error instanceof OmnaraMissingIdError || error instanceof OmnaraInvalidArgumentError) {
    return error;
  }
  const normalized = normalizeOmnaraError(error);
  const withHint = (message: string, hint: string): string => {
    const suffix = ` ${hint}`;
    const budget = Math.max(1, MAX_ERROR_TEXT_CHARS - suffix.length);
    return `${boundErrorText(message, budget)}${suffix}`;
  };
  if (normalized instanceof OmnaraApiError && normalized.status === 401) {
    return new OmnaraApiError(
      normalized.status,
      withHint(
        normalized.message,
        `The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with ${omnaraSignInHint()}`,
      ),
      sanitizeErrorCode(normalized.code),
      normalized.retryAfterMs,
    );
  }
  if (normalized instanceof OmnaraApiError && normalized.status === 409) {
    const hint =
      normalized.code === 'idempotency_key_conflict'
        ? 'The idempotencyKey was already used for a different request; retry with the original request arguments or a new idempotencyKey.'
        : (conflictHint ??
          'The resource may already be in a terminal state; refresh it with omnara_get_agent before retrying.');
    return new OmnaraApiError(
      normalized.status,
      withHint(normalized.message, hint),
      sanitizeErrorCode(normalized.code),
      normalized.retryAfterMs,
    );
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

/** Validate explicitly provided organization and project ID arguments. */
export function validateScopeArgs(args: ScopeArgs): void {
  explicitId(args.orgId, 'orgId');
  explicitId(args.projectId, 'projectId');
}

/**
 * Resolve the organization ID for one call: explicit argument first, then the
 * configured defaultOrgId, then the sole organization visible to the caller.
 * Multiple visible organizations produce an actionable typed error.
 */
export async function resolveOrgId(params: {
  client: OmnaraClient;
  config: Pick<Config, 'defaultOrgId'>;
  orgId?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const explicit = explicitId(params.orgId, 'orgId');
  if (explicit !== undefined) return explicit;
  const configured = explicitId(params.config.defaultOrgId, 'defaultOrgId');
  if (configured !== undefined) return configured;

  const response = await omnaraSdk.getCurrentUser({
    client: params.client,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
  const orgs = response.data.orgs ?? [];
  if (orgs.length === 1 && orgs[0] !== undefined) return orgs[0].id;

  const available = orgs
    .map((org) => `${redactSecrets(org.id)} (${redactSecrets(org.name)})`)
    .join(', ');
  const suffix =
    available.length > 0
      ? ` Visible organizations: ${available}.`
      : ' This credential cannot see any organizations.';
  throw new OmnaraMissingIdError(
    'org',
    `No Omnara organization ID was provided. Pass orgId, set defaultOrgId in the plugin configuration, or use one of the visible organizations.${suffix}`,
  );
}

/** Resolve the project ID for one call: explicit argument, then defaultProjectId. */
export function resolveProjectId(
  config: Pick<Config, 'defaultProjectId'>,
  projectId?: string,
): string {
  const explicit = explicitId(projectId, 'projectId');
  if (explicit !== undefined) return explicit;
  const configured = explicitId(config.defaultProjectId, 'defaultProjectId');
  if (configured !== undefined) return configured;
  throw new OmnaraMissingIdError(
    'project',
    'No Omnara project ID was provided. Pass projectId or set defaultProjectId in the plugin configuration. Use omnara_list_projects to find a project ID.',
  );
}

/**
 * Resolve both organization and project IDs for tools that require a scope.
 * Explicit args override configured defaults; blank IDs are rejected earlier.
 */
export async function resolveScope(
  client: OmnaraClient,
  config: Pick<Config, 'defaultOrgId' | 'defaultProjectId'>,
  args: ScopeArgs,
  signal?: AbortSignal,
): Promise<ResolvedScope> {
  const orgId = await resolveOrgId({
    client,
    config,
    ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
  const projectId = resolveProjectId(config, args.projectId);
  return { orgId, projectId };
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

/** Schema helper for an API cursor field that is a string or null. */
export function nullableStringSchema() {
  return { oneOf: [{ type: 'string' }, { type: 'null' }] } as const;
}
