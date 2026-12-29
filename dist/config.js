import z from '@deepseek-ai/schemastery';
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
};
function isVolatileRef(value) {
    return (typeof value === 'object' &&
        value !== null &&
        typeof value.get === 'function');
}
/** Read a live `.volatile()` config ref or a plain value; nullish yields undefined. */
export function readLiveConfigValue(value) {
    if (value === null || value === undefined)
        return undefined;
    if (isVolatileRef(value))
        return value.get();
    return value;
}
/** Accept only real booleans from the live value; otherwise return the fallback. */
export function readLiveBoolean(value, fallback) {
    const live = readLiveConfigValue(value);
    return typeof live === 'boolean' ? live : fallback;
}
/** Accept only finite numbers from the live value; otherwise return the fallback. */
export function readLiveNumber(value, fallback) {
    const live = readLiveConfigValue(value);
    return typeof live === 'number' && Number.isFinite(live) ? live : fallback;
}
/**
 * Trim an optional string config value; empty/whitespace-only or non-string
 * values are treated as unset so hand-edited YAML never yields `orgID: ""`.
 */
export function readOptionalString(value) {
    const live = readLiveConfigValue(value);
    if (typeof live !== 'string')
        return undefined;
    const trimmed = live.trim();
    return trimmed.length === 0 ? undefined : trimmed;
}
function isLoopbackHostname(hostname) {
    const host = hostname.replace(/^\[/u, '').replace(/\]$/u, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}
function assertSecureUrl(raw, name, allowInsecureHttp) {
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new TypeError(`${name} must be a valid absolute URL`);
    }
    if (url.protocol === 'https:')
        return;
    if (url.protocol === 'http:' && allowInsecureHttp && isLoopbackHostname(url.hostname))
        return;
    throw new TypeError(`${name} must use https: (set allowInsecureHttp only for loopback test mocks)`);
}
/** Enforce HTTPS unless the loopback-only test opt-in is explicitly enabled. */
export function assertSecureUrls(config) {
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
//# sourceMappingURL=config.js.map