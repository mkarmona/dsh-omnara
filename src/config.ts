import z from '@deepseek-ai/schemastery';

export type PermissionMode = 'ask-destructive' | 'ask-mutating' | 'ask-all' | 'allow-all';

/** Structural view of a `.volatile()` schema reference (only `get()` exists). */
export interface VolatileConfigRef<T> {
  get(): T;
}

/** A config field that may arrive as a live `.volatile()` ref or a plain value (unit-test fakes). */
export type LiveConfigValue<T> = T | VolatileConfigRef<T>;

/**
 * Schema defaults for the live/volatile fields. Used both in the schema
 * `.default(...)` calls and in runtime helper fallbacks so they cannot drift.
 */
export const CONFIG_FALLBACKS = {
  apiBaseUrl: 'https://api.omnara.com/v1',
  issuerUrl: 'https://app.omnara.com',
  permissionMode: 'ask-destructive',
  allowArchiveWithoutAsk: false,
  allowCronDeleteWithoutAsk: false,
  maxEventsPerRead: 50,
  defaultWaitTimeoutMs: 30_000,
  notifyDebounceMs: 1_500,
  maxAutoWakesPerHour: 30,
  streamDeltas: false,
} as const;

/**
 * Plain boot-time config snapshot consumed by `OmnaraService`, tool
 * registrars, `src/client.ts`, and `src/auth.ts`. `apply()` freezes this shape
 * after reading the live `.volatile()` URL refs exactly once at boot.
 */
export interface Config {
  apiBaseUrl: string;
  issuerUrl: string;
  credentialRefName: string;
  defaultOrgId?: LiveConfigValue<string | undefined>;
  defaultProjectId?: LiveConfigValue<string | undefined>;
  tokenName?: string;
  permissionMode: LiveConfigValue<PermissionMode>;
  allowArchiveWithoutAsk: LiveConfigValue<boolean>;
  allowCronDeleteWithoutAsk: LiveConfigValue<boolean>;
  maxEventsPerRead: LiveConfigValue<number>;
  maxEventTextBytes: number;
  maxRenderTextChars: number;
  maxResponseBytes: number;
  maxActiveStreams: number;
  streamIdleTtlMs: number;
  streamDeltas: LiveConfigValue<boolean>;
  defaultWaitTimeoutMs: LiveConfigValue<number>;
  maxPollWaitMs: number;
  maxPendingLogins: number;
  allowInsecureHttp: boolean;
  notifyDebounceMs: LiveConfigValue<number>;
  maxAutoWakesPerHour: LiveConfigValue<number>;
}

/**
 * Live config accepted by `apply()`: `.volatile()` fields (including both URL
 * fields) may arrive as `VolatileConfigRef<T>` refs or plain test values.
 */
export type LiveConfig = Omit<Config, 'apiBaseUrl' | 'issuerUrl'> & {
  apiBaseUrl: LiveConfigValue<string>;
  issuerUrl: LiveConfigValue<string>;
};

/** Plain-string snapshot validated by `assertSecureUrls()`. */
export interface UrlSnapshot {
  apiBaseUrl: string;
  issuerUrl: string;
  allowInsecureHttp: boolean;
}

function isVolatileRef(value: unknown): value is VolatileConfigRef<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { get?: unknown }).get === 'function'
  );
}

/** Read a live `.volatile()` config ref or a plain value; nullish yields undefined. */
export function readLiveConfigValue<T>(
  value: LiveConfigValue<T> | null | undefined,
): T | undefined {
  if (value === null || value === undefined) return undefined;
  if (isVolatileRef(value)) return value.get() as T;
  return value as T;
}

/** Accept only real booleans from the live value; otherwise return the fallback. */
export function readLiveBoolean(
  value: LiveConfigValue<boolean> | null | undefined,
  fallback: boolean,
): boolean {
  const live = readLiveConfigValue(value);
  return typeof live === 'boolean' ? live : fallback;
}

/** Accept only finite numbers from the live value; otherwise return the fallback. */
export function readLiveNumber(
  value: LiveConfigValue<number> | null | undefined,
  fallback: number,
): number {
  const live = readLiveConfigValue(value);
  return typeof live === 'number' && Number.isFinite(live) ? live : fallback;
}

/**
 * Trim an optional string config value; empty/whitespace-only or non-string
 * values are treated as unset so hand-edited YAML never yields `orgID: ""`.
 */
export function readOptionalString(
  value: LiveConfigValue<string | null | undefined> | null | undefined,
): string | undefined {
  const live = readLiveConfigValue(value);
  if (typeof live !== 'string') return undefined;
  const trimmed = live.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[/u, '').replace(/\]$/u, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function assertSecureUrl(raw: string, name: string, allowInsecureHttp: boolean): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError(`${name} must be a valid absolute URL`);
  }
  if (url.protocol === 'https:') return;
  if (url.protocol === 'http:' && allowInsecureHttp && isLoopbackHostname(url.hostname)) return;
  throw new TypeError(
    `${name} must use https: (set allowInsecureHttp only for loopback test mocks)`,
  );
}

/** Enforce HTTPS unless the loopback-only test opt-in is explicitly enabled. */
export function assertSecureUrls(config: UrlSnapshot): void {
  assertSecureUrl(config.apiBaseUrl, 'apiBaseUrl', config.allowInsecureHttp);
  assertSecureUrl(config.issuerUrl, 'issuerUrl', config.allowInsecureHttp);
}

export const Config = z.object({
  apiBaseUrl: z.string().default(CONFIG_FALLBACKS.apiBaseUrl).volatile(),
  issuerUrl: z.string().default(CONFIG_FALLBACKS.issuerUrl).volatile(),
  credentialRefName: z
    .string()
    .pattern(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .default('OMNARA_TOKEN'),
  defaultOrgId: z.string().volatile(),
  defaultProjectId: z.string().volatile(),
  tokenName: z.string().max(64),
  permissionMode: z
    .union([
      z.const('ask-destructive'),
      z.const('ask-mutating'),
      z.const('ask-all'),
      z.const('allow-all'),
    ])
    .default(CONFIG_FALLBACKS.permissionMode)
    .volatile(),
  allowArchiveWithoutAsk: z
    .boolean()
    .default(CONFIG_FALLBACKS.allowArchiveWithoutAsk)
    .volatile(),
  allowCronDeleteWithoutAsk: z
    .boolean()
    .default(CONFIG_FALLBACKS.allowCronDeleteWithoutAsk)
    .volatile(),
  maxEventsPerRead: z
    .number()
    .min(1)
    .max(500)
    .step(1)
    .default(CONFIG_FALLBACKS.maxEventsPerRead)
    .volatile(),
  maxEventTextBytes: z.number().min(1).step(1).default(65_536),
  maxRenderTextChars: z.number().min(1).step(1).default(4_096),
  maxResponseBytes: z.number().min(1).step(1).default(131_072),
  maxActiveStreams: z.number().min(1).step(1).default(8),
  streamIdleTtlMs: z.number().min(1).step(1).default(900_000),
  streamDeltas: z.boolean().default(CONFIG_FALLBACKS.streamDeltas).volatile(),
  defaultWaitTimeoutMs: z
    .number()
    .min(1)
    .max(120_000)
    .step(1)
    .default(CONFIG_FALLBACKS.defaultWaitTimeoutMs)
    .volatile(),
  maxPollWaitMs: z.number().min(1).max(120_000).step(1).default(30_000),
  maxPendingLogins: z.number().min(1).max(20).step(1).default(5),
  allowInsecureHttp: z.boolean().default(false),
  notifyDebounceMs: z
    .number()
    .min(0)
    .max(60_000)
    .step(1)
    .default(CONFIG_FALLBACKS.notifyDebounceMs)
    .volatile(),
  maxAutoWakesPerHour: z
    .number()
    .min(1)
    .max(1_000)
    .step(1)
    .default(CONFIG_FALLBACKS.maxAutoWakesPerHour)
    .volatile(),
});
