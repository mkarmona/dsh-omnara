import type { OmnaraClient } from '@omnara/sdk';
import type { Config } from './config.js';
import { DeviceLoginStore } from './auth.js';
import type { SessionScope } from './tool-helpers.js';
import { StreamHub } from './stream-hub.js';
import type { StreamHubDeps } from './stream-hub.js';
import { WakeBridge } from './wake-bridge.js';
import type { WakeBridgeDeps } from './wake-bridge.js';
import type { AuthContext, AuthFlowDeps, AuthStatusResult, LoginPollResult, LoginStartResult, LogoutResult, PendingLoginSummary } from './auth.js';
import type { AgentStreamStatus } from './stream-hub.js';
import type { NotifyMode } from './wake-bridge.js';
export interface OmnaraServiceDeps extends AuthFlowDeps, StreamHubDeps, WakeBridgeDeps {
    /** Override generated per-call idempotency keys in tests. */
    generateIdempotencyKey?: () => string;
}
/** Host-only unwatch result: watch teardown plus any lingering wake arm disarm. */
export interface HostWatchStopResult {
    agentId: string;
    watchStopped: boolean;
    wakeDisarmed: boolean;
    status: AgentStreamStatus;
}
/** Bounded, redacted view of one live or retained host-side watch. */
export interface WatchSummary {
    agentId: string;
    active: boolean;
    connectionState: AgentStreamStatus['connectionState'];
    lastSavedSequence: number;
    bufferedEvents: number;
    pendingInteraction: boolean;
    wakeMode?: NotifyMode;
    wakePaused?: boolean;
    wakePausedReason?: string;
}
/**
 * In-process Omnara service mounted as `ctx.omnara`. It owns the in-memory
 * pending-login store and delegates every operation to the auth flows so
 * credentials are resolved per call by the caller's `ctx.credentials`.
 */
export declare class OmnaraService {
    readonly config: Config;
    readonly loginStore: DeviceLoginStore;
    readonly wakeBridge: WakeBridge;
    readonly streamHub: StreamHub;
    private sessionScope;
    private readonly deps;
    constructor(config: Config, deps?: OmnaraServiceDeps);
    startLogin(ctx: AuthContext, signal?: AbortSignal): Promise<LoginStartResult>;
    pollLogin(ctx: AuthContext, loginSessionId: string, signal?: AbortSignal): Promise<LoginPollResult>;
    checkStatus(ctx: AuthContext, signal?: AbortSignal): Promise<AuthStatusResult>;
    /** Safe, ordered metadata for active pending device logins. */
    listPendingLogins(): PendingLoginSummary[];
    /** In-memory host-session scope defaults (never persisted to disk). */
    getSessionScope(): SessionScope;
    /** Save validated in-memory scope defaults for this host session. */
    setSessionScope(scope: SessionScope): void;
    /** Clear in-memory scope defaults (logout, dispose, or `/omnara use clear`). */
    clearSessionScope(): void;
    logout(ctx: AuthContext, signal?: AbortSignal): Promise<LogoutResult>;
    /** Resolve the credential and build a fresh client for one tool call. */
    resolveClient(ctx: AuthContext): Promise<OmnaraClient>;
    /** List live and retained host-side watches without network access. */
    listWatches(): WatchSummary[];
    /**
     * Stop the host-side SSE watch for an agent (aborting the stream, clearing
     * timers, retaining a stopped snapshot, waking waiters) and disarm any
     * lingering host-side wake arm. Host-only: never calls the Omnara API and
     * never cancels agent execution on the server.
     */
    stopWatch(agentId: string): HostWatchStopResult;
    /**
     * Forget the local retained cursor/buffer snapshot for one agent without
     * touching an active watch or server history. Returns true iff removed.
     */
    forgetRetainedWatch(agentId: string): boolean;
    /**
     * Remove all local retained stopped snapshots, leaving active and live
     * errored watch states untouched. Returns the number removed.
     */
    pruneRetainedWatches(): number;
    /** Generate a per-call idempotency key (never configured on the client). */
    nextIdempotencyKey(): string;
    dispose(): void;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        omnara: OmnaraService;
    }
}
//# sourceMappingURL=service.d.ts.map