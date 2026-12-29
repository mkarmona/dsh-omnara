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
export declare const CONFIG_FALLBACKS: {
    readonly apiBaseUrl: "https://api.omnara.com/v1";
    readonly issuerUrl: "https://app.omnara.com";
    readonly permissionMode: "ask-destructive";
    readonly allowArchiveWithoutAsk: false;
    readonly allowCronDeleteWithoutAsk: false;
    readonly maxEventsPerRead: 50;
    readonly defaultWaitTimeoutMs: 30000;
    readonly notifyDebounceMs: 1500;
    readonly maxAutoWakesPerHour: 30;
    readonly streamDeltas: false;
};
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
/** Read a live `.volatile()` config ref or a plain value; nullish yields undefined. */
export declare function readLiveConfigValue<T>(value: LiveConfigValue<T> | null | undefined): T | undefined;
/** Accept only real booleans from the live value; otherwise return the fallback. */
export declare function readLiveBoolean(value: LiveConfigValue<boolean> | null | undefined, fallback: boolean): boolean;
/** Accept only finite numbers from the live value; otherwise return the fallback. */
export declare function readLiveNumber(value: LiveConfigValue<number> | null | undefined, fallback: number): number;
/**
 * Trim an optional string config value; empty/whitespace-only or non-string
 * values are treated as unset so hand-edited YAML never yields `orgID: ""`.
 */
export declare function readOptionalString(value: LiveConfigValue<string | null | undefined> | null | undefined): string | undefined;
/** Enforce HTTPS unless the loopback-only test opt-in is explicitly enabled. */
export declare function assertSecureUrls(config: UrlSnapshot): void;
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    apiBaseUrl: z<string, string, "volatile-defined">;
    issuerUrl: z<string, string, "volatile-defined">;
    credentialRefName: z<string, string, "defined">;
    defaultOrgId: z<string, string, "volatile">;
    defaultProjectId: z<string, string, "volatile">;
    tokenName: z<string, string, "plain">;
    permissionMode: z<"ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "volatile-defined">;
    allowArchiveWithoutAsk: z<boolean, boolean, "volatile-defined">;
    allowCronDeleteWithoutAsk: z<boolean, boolean, "volatile-defined">;
    maxEventsPerRead: z<number, number, "volatile-defined">;
    maxEventTextBytes: z<number, number, "defined">;
    maxRenderTextChars: z<number, number, "defined">;
    maxResponseBytes: z<number, number, "defined">;
    maxActiveStreams: z<number, number, "defined">;
    streamIdleTtlMs: z<number, number, "defined">;
    streamDeltas: z<boolean, boolean, "volatile-defined">;
    defaultWaitTimeoutMs: z<number, number, "volatile-defined">;
    maxPollWaitMs: z<number, number, "defined">;
    maxPendingLogins: z<number, number, "defined">;
    allowInsecureHttp: z<boolean, boolean, "defined">;
    notifyDebounceMs: z<number, number, "volatile-defined">;
    maxAutoWakesPerHour: z<number, number, "volatile-defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    apiBaseUrl: z<string, string, "volatile-defined">;
    issuerUrl: z<string, string, "volatile-defined">;
    credentialRefName: z<string, string, "defined">;
    defaultOrgId: z<string, string, "volatile">;
    defaultProjectId: z<string, string, "volatile">;
    tokenName: z<string, string, "plain">;
    permissionMode: z<"ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "volatile-defined">;
    allowArchiveWithoutAsk: z<boolean, boolean, "volatile-defined">;
    allowCronDeleteWithoutAsk: z<boolean, boolean, "volatile-defined">;
    maxEventsPerRead: z<number, number, "volatile-defined">;
    maxEventTextBytes: z<number, number, "defined">;
    maxRenderTextChars: z<number, number, "defined">;
    maxResponseBytes: z<number, number, "defined">;
    maxActiveStreams: z<number, number, "defined">;
    streamIdleTtlMs: z<number, number, "defined">;
    streamDeltas: z<boolean, boolean, "volatile-defined">;
    defaultWaitTimeoutMs: z<number, number, "volatile-defined">;
    maxPollWaitMs: z<number, number, "defined">;
    maxPendingLogins: z<number, number, "defined">;
    allowInsecureHttp: z<boolean, boolean, "defined">;
    notifyDebounceMs: z<number, number, "volatile-defined">;
    maxAutoWakesPerHour: z<number, number, "volatile-defined">;
}>>, "plain">;
//# sourceMappingURL=config.d.ts.map