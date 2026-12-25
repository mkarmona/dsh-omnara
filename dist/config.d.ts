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
    defaultWaitTimeoutMs: number;
    maxPollWaitMs: number;
    maxPendingLogins: number;
    allowInsecureHttp: boolean;
    notifyDebounceMs: number;
    maxAutoWakesPerHour: number;
}
/** Enforce HTTPS unless the loopback-only test opt-in is explicitly enabled. */
export declare function assertSecureUrls(config: Pick<Config, 'apiBaseUrl' | 'issuerUrl' | 'allowInsecureHttp'>): void;
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    apiBaseUrl: z<string, string, "defined">;
    issuerUrl: z<string, string, "defined">;
    credentialRefName: z<string, string, "defined">;
    defaultOrgId: z<string, string, "plain">;
    defaultProjectId: z<string, string, "plain">;
    tokenName: z<string, string, "plain">;
    permissionMode: z<"ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "defined">;
    maxEventsPerRead: z<number, number, "defined">;
    maxEventTextBytes: z<number, number, "defined">;
    maxRenderTextChars: z<number, number, "defined">;
    maxResponseBytes: z<number, number, "defined">;
    maxActiveStreams: z<number, number, "defined">;
    streamIdleTtlMs: z<number, number, "defined">;
    defaultWaitTimeoutMs: z<number, number, "defined">;
    maxPollWaitMs: z<number, number, "defined">;
    maxPendingLogins: z<number, number, "defined">;
    allowInsecureHttp: z<boolean, boolean, "defined">;
    notifyDebounceMs: z<number, number, "defined">;
    maxAutoWakesPerHour: z<number, number, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    apiBaseUrl: z<string, string, "defined">;
    issuerUrl: z<string, string, "defined">;
    credentialRefName: z<string, string, "defined">;
    defaultOrgId: z<string, string, "plain">;
    defaultProjectId: z<string, string, "plain">;
    tokenName: z<string, string, "plain">;
    permissionMode: z<"ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "ask-destructive" | "ask-mutating" | "ask-all" | "allow-all", "defined">;
    maxEventsPerRead: z<number, number, "defined">;
    maxEventTextBytes: z<number, number, "defined">;
    maxRenderTextChars: z<number, number, "defined">;
    maxResponseBytes: z<number, number, "defined">;
    maxActiveStreams: z<number, number, "defined">;
    streamIdleTtlMs: z<number, number, "defined">;
    defaultWaitTimeoutMs: z<number, number, "defined">;
    maxPollWaitMs: z<number, number, "defined">;
    maxPendingLogins: z<number, number, "defined">;
    allowInsecureHttp: z<boolean, boolean, "defined">;
    notifyDebounceMs: z<number, number, "defined">;
    maxAutoWakesPerHour: z<number, number, "defined">;
}>>, "plain">;
//# sourceMappingURL=config.d.ts.map