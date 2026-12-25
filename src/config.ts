import z from '@deepseek-ai/schemastery';

export type PermissionMode = 'ask-destructive' | 'ask-mutating' | 'ask-all' | 'allow-all';

export interface Config {
  apiBaseUrl: string;
  issuerUrl: string;
  credentialRefName: string;
  defaultOrgId?: string;
  defaultProjectId?: string;
  tokenName?: string;
  permissionMode: PermissionMode;
  maxEventsPerRead: number;
  maxEventTextBytes: number;
  maxRenderTextChars: number;
  maxResponseBytes: number;
  maxActiveStreams: number;
  streamIdleTtlMs: number;
  streamDeltas: boolean;
  defaultWaitTimeoutMs: number;
  maxPollWaitMs: number;
  maxPendingLogins: number;
  allowInsecureHttp: boolean;
  notifyDebounceMs: number;
  maxAutoWakesPerHour: number;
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
export function assertSecureUrls(
  config: Pick<Config, 'apiBaseUrl' | 'issuerUrl' | 'allowInsecureHttp'>,
): void {
  assertSecureUrl(config.apiBaseUrl, 'apiBaseUrl', config.allowInsecureHttp);
  assertSecureUrl(config.issuerUrl, 'issuerUrl', config.allowInsecureHttp);
}

export const Config = z.object({
  apiBaseUrl: z.string().default('https://api.omnara.com/v1'),
  issuerUrl: z.string().default('https://app.omnara.com'),
  credentialRefName: z
    .string()
    .pattern(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .default('OMNARA_TOKEN'),
  defaultOrgId: z.string(),
  defaultProjectId: z.string(),
  tokenName: z.string().max(64),
  permissionMode: z
    .union([
      z.const('ask-destructive'),
      z.const('ask-mutating'),
      z.const('ask-all'),
      z.const('allow-all'),
    ])
    .default('ask-destructive'),
  maxEventsPerRead: z.number().min(1).max(500).step(1).default(50),
  maxEventTextBytes: z.number().min(1).step(1).default(65_536),
  maxRenderTextChars: z.number().min(1).step(1).default(4_096),
  maxResponseBytes: z.number().min(1).step(1).default(131_072),
  maxActiveStreams: z.number().min(1).step(1).default(8),
  streamIdleTtlMs: z.number().min(1).step(1).default(900_000),
  streamDeltas: z.boolean().default(false),
  defaultWaitTimeoutMs: z.number().min(1).max(120_000).step(1).default(30_000),
  maxPollWaitMs: z.number().min(1).max(120_000).step(1).default(30_000),
  maxPendingLogins: z.number().min(1).max(20).step(1).default(5),
  allowInsecureHttp: z.boolean().default(false),
  notifyDebounceMs: z.number().min(0).max(60_000).step(1).default(1_500),
  maxAutoWakesPerHour: z.number().min(1).max(1_000).step(1).default(30),
});
