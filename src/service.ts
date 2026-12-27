import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { OmnaraClient } from '@omnara/sdk';
import type { Config } from './config.js';
import {
  DeviceLoginStore,
  checkAuthStatus,
  logout as logoutFlow,
  pollLoginFlow,
  startLoginFlow,
} from './auth.js';
import { resolveScopedClient } from './client.js';
import type { SessionScope } from './tool-helpers.js';
import { StreamHub } from './stream-hub.js';
import type { StreamHubDeps } from './stream-hub.js';
import { WakeBridge } from './wake-bridge.js';
import type { WakeBridgeDeps } from './wake-bridge.js';
import type {
  AuthContext,
  AuthFlowDeps,
  AuthStatusResult,
  LoginPollResult,
  LoginStartResult,
  LogoutResult,
  PendingLoginSummary,
} from './auth.js';
import type { AgentStreamStatus, StopWatchResult } from './stream-hub.js';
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
export class OmnaraService {
  readonly config: Config;
  readonly loginStore: DeviceLoginStore;
  readonly wakeBridge: WakeBridge;
  readonly streamHub: StreamHub;
  private sessionScope: SessionScope = {};
  private readonly deps: OmnaraServiceDeps;

  constructor(config: Config, deps: OmnaraServiceDeps = {}) {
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

  startLogin(ctx: AuthContext, signal?: AbortSignal): Promise<LoginStartResult> {
    return startLoginFlow(ctx, this.config, this.loginStore, { signal }, this.deps);
  }

  pollLogin(
    ctx: AuthContext,
    loginSessionId: string,
    signal?: AbortSignal,
  ): Promise<LoginPollResult> {
    return pollLoginFlow(ctx, this.config, this.loginStore, loginSessionId, { signal }, this.deps);
  }

  checkStatus(ctx: AuthContext, signal?: AbortSignal): Promise<AuthStatusResult> {
    return checkAuthStatus(ctx, this.config, {
      ...this.deps,
      signal,
      pendingLogins: () => this.listPendingLogins(),
      sessionScope: () => this.getSessionScope(),
    });
  }

  /** Safe, ordered metadata for active pending device logins. */
  listPendingLogins(): PendingLoginSummary[] {
    return this.loginStore.listPending();
  }

  /** In-memory host-session scope defaults (never persisted to disk). */
  getSessionScope(): SessionScope {
    return { ...this.sessionScope };
  }

  /** Save validated in-memory scope defaults for this host session. */
  setSessionScope(scope: SessionScope): void {
    this.sessionScope = {
      ...(scope.orgId !== undefined ? { orgId: scope.orgId } : {}),
      ...(scope.projectId !== undefined ? { projectId: scope.projectId } : {}),
    };
  }

  /** Clear in-memory scope defaults (logout, dispose, or `/omnara use clear`). */
  clearSessionScope(): void {
    this.sessionScope = {};
  }

  logout(ctx: AuthContext, signal?: AbortSignal): Promise<LogoutResult> {
    this.wakeBridge.disarmAll();
    this.clearSessionScope();
    return logoutFlow(ctx, this.config, this.loginStore, this.deps, signal);
  }

  /** Resolve the credential and build a fresh client for one tool call. */
  async resolveClient(ctx: AuthContext): Promise<OmnaraClient> {
    const options = this.deps.fetch !== undefined ? { fetch: this.deps.fetch } : {};
    const { client } = await resolveScopedClient(ctx, this.config, options);
    return client;
  }

  /** List live and retained host-side watches without network access. */
  listWatches(): WatchSummary[] {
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

  /**
   * Stop the host-side SSE watch for an agent (aborting the stream, clearing
   * timers, retaining a stopped snapshot, waking waiters) and disarm any
   * lingering host-side wake arm. Host-only: never calls the Omnara API and
   * never cancels agent execution on the server.
   */
  stopWatch(agentId: string): HostWatchStopResult {
    const wakeWasArmed = this.wakeBridge.status(agentId).mode !== 'off';
    const stopped: StopWatchResult = this.streamHub.stopWatch(agentId);
    let wakeDisarmed = false;
    if (wakeWasArmed) {
      if (this.wakeBridge.status(agentId).mode !== 'off') {
        this.wakeBridge.disarm(agentId);
      }
      wakeDisarmed = true;
    }
    return {
      agentId: stopped.status.agentId,
      watchStopped: stopped.stopped,
      wakeDisarmed,
      status: stopped.status,
    };
  }

  /**
   * Forget the local retained cursor/buffer snapshot for one agent without
   * touching an active watch or server history. Returns true iff removed.
   */
  forgetRetainedWatch(agentId: string): boolean {
    return this.streamHub.forgetRetained(agentId);
  }

  /**
   * Remove all local retained stopped snapshots, leaving active and live
   * errored watch states untouched. Returns the number removed.
   */
  pruneRetainedWatches(): number {
    return this.streamHub.pruneRetained();
  }

  /** Generate a per-call idempotency key (never configured on the client). */
  nextIdempotencyKey(): string {
    if (this.deps.generateIdempotencyKey !== undefined) return this.deps.generateIdempotencyKey();
    return `dsh-omnara-${randomUUID()}`;
  }

  dispose(): void {
    this.clearSessionScope();
    this.wakeBridge.dispose();
    this.streamHub.dispose();
    this.loginStore.clear();
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    omnara: OmnaraService;
  }
}
