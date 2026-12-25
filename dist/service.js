import { randomUUID } from 'node:crypto';
import { DeviceLoginStore, checkAuthStatus, logout as logoutFlow, pollLoginFlow, startLoginFlow, } from './auth.js';
import { resolveScopedClient } from './client.js';
import { StreamHub } from './stream-hub.js';
import { WakeBridge } from './wake-bridge.js';
/**
 * In-process Omnara service mounted as `ctx.omnara`. It owns the in-memory
 * pending-login store and delegates every operation to the auth flows so
 * credentials are resolved per call by the caller's `ctx.credentials`.
 */
export class OmnaraService {
    config;
    loginStore;
    wakeBridge;
    streamHub;
    deps;
    constructor(config, deps = {}) {
        this.config = config;
        const now = deps.now ?? Date.now;
        this.deps = { ...deps, now };
        this.loginStore = new DeviceLoginStore(config.maxPendingLogins, {
            now,
            ...(deps.generateId ? { generateId: deps.generateId } : {}),
        });
        this.wakeBridge = new WakeBridge(config, {
            now,
            ...(deps.setTimeout !== undefined ? { setTimeout: deps.setTimeout } : {}),
            ...(deps.clearTimeout !== undefined ? { clearTimeout: deps.clearTimeout } : {}),
            ...(deps.createMessage !== undefined ? { createMessage: deps.createMessage } : {}),
            ...(deps.dedupeLimit !== undefined ? { dedupeLimit: deps.dedupeLimit } : {}),
            ...(deps.subscribeAgentDisposed !== undefined
                ? { subscribeAgentDisposed: deps.subscribeAgentDisposed }
                : {}),
        });
        this.streamHub = new StreamHub(config, {
            now,
            ...(deps.openAgentEventStream !== undefined
                ? { openAgentEventStream: deps.openAgentEventStream }
                : {}),
            ...(deps.setTimeout !== undefined ? { setTimeout: deps.setTimeout } : {}),
            ...(deps.clearTimeout !== undefined ? { clearTimeout: deps.clearTimeout } : {}),
            onWakeSignal: (signal) => {
                this.wakeBridge.handleSignal(signal);
            },
            onWatchStopped: (agentId) => {
                this.wakeBridge.disarm(agentId);
            },
        });
    }
    startLogin(ctx, signal) {
        return startLoginFlow(ctx, this.config, this.loginStore, { signal }, this.deps);
    }
    pollLogin(ctx, loginSessionId, signal) {
        return pollLoginFlow(ctx, this.config, this.loginStore, loginSessionId, { signal }, this.deps);
    }
    checkStatus(ctx, signal) {
        return checkAuthStatus(ctx, this.config, {
            ...this.deps,
            signal,
            pendingLogins: () => this.listPendingLogins(),
        });
    }
    /** Safe, ordered metadata for active pending device logins. */
    listPendingLogins() {
        return this.loginStore.listPending();
    }
    logout(ctx, signal) {
        this.wakeBridge.disarmAll();
        return logoutFlow(ctx, this.config, this.loginStore, this.deps, signal);
    }
    /** Resolve the credential and build a fresh client for one tool call. */
    async resolveClient(ctx) {
        const options = this.deps.fetch !== undefined ? { fetch: this.deps.fetch } : {};
        const { client } = await resolveScopedClient(ctx, this.config, options);
        return client;
    }
    /** List live and retained host-side watches without network access. */
    listWatches() {
        return this.streamHub
            .listAgentIds()
            .map((agentId) => {
            const status = this.streamHub.status(agentId);
            const wake = this.wakeBridge.status(agentId);
            return {
                agentId: status.agentId,
                active: status.active,
                connectionState: status.connectionState,
                lastSavedSequence: status.lastSavedSequence,
                bufferedEvents: status.bufferedEvents,
                pendingInteraction: status.pendingInteraction,
                ...(wake.mode !== 'off'
                    ? {
                        wakeMode: wake.mode,
                        wakePaused: wake.paused,
                        ...(wake.paused && wake.pausedReason !== undefined
                            ? { wakePausedReason: wake.pausedReason }
                            : {}),
                    }
                    : {}),
            };
        })
            .sort((left, right) => left.agentId.localeCompare(right.agentId));
    }
    /** Generate a per-call idempotency key (never configured on the client). */
    nextIdempotencyKey() {
        if (this.deps.generateIdempotencyKey !== undefined)
            return this.deps.generateIdempotencyKey();
        return `dsh-omnara-${randomUUID()}`;
    }
    dispose() {
        this.wakeBridge.dispose();
        this.streamHub.dispose();
        this.loginStore.clear();
    }
}
//# sourceMappingURL=service.js.map