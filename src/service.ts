import type { Context } from '@deepseek-ai/cordis';
import type { Config } from './config.js';
import {
  DeviceLoginStore,
  checkAuthStatus,
  logout as logoutFlow,
  pollLoginFlow,
  startLoginFlow,
} from './auth.js';
import type {
  AuthContext,
  AuthFlowDeps,
  AuthStatusResult,
  LoginPollResult,
  LoginStartResult,
  LogoutResult,
} from './auth.js';

/**
 * In-process Omnara service mounted as `ctx.omnara`. It owns the in-memory
 * pending-login store and delegates every operation to the auth flows so
 * credentials are resolved per call by the caller's `ctx.credentials`.
 */
export class OmnaraService {
  readonly config: Config;
  readonly loginStore: DeviceLoginStore;
  private readonly deps: AuthFlowDeps;

  constructor(config: Config, deps: AuthFlowDeps = {}) {
    this.config = config;
    const now = deps.now ?? Date.now;
    this.deps = { ...deps, now };
    this.loginStore = new DeviceLoginStore(config.maxPendingLogins, {
      now,
      ...(deps.generateId ? { generateId: deps.generateId } : {}),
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
    return checkAuthStatus(ctx, this.config, { ...this.deps, signal });
  }

  logout(ctx: AuthContext, signal?: AbortSignal): Promise<LogoutResult> {
    return logoutFlow(ctx, this.config, this.loginStore, this.deps, signal);
  }

  dispose(): void {
    this.loginStore.clear();
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    omnara: OmnaraService;
  }
}
