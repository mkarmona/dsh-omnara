import type { DeviceAuthStart, OmnaraClient, PollDeviceAuthTokenOptions, StartDeviceAuthOptions } from '@omnara/sdk';
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import type { Config } from './config.js';
import type { ScopeStatus, SessionScope } from './tool-helpers.js';
export declare const TOKEN_REVOCATION_NOTE = "Minted Omnara tokens do not expire automatically. Revoke them in the Omnara dashboard or with omnara_tokens(action: \"revoke\").";
/** Return a safe one-line device user code or undefined when it cannot be rendered safely. */
export declare function safeUserCode(code: string): string | undefined;
export type AuthFlowErrorCode = 'unknown_login_session' | 'login_poll_in_flight' | 'credential_store_failed' | 'login_session_expired';
/** Structured, secret-free failure raised by the auth flows. */
export declare class AuthFlowError extends Error {
    readonly code: AuthFlowErrorCode;
    constructor(code: AuthFlowErrorCode, message: string, options?: ErrorOptions);
}
export interface AuthCredentials {
    resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>;
    describe(ref: CredentialRef): Promise<CredentialInfo>;
    set(ref: CredentialRef, value: string): Promise<void>;
    unset(ref: CredentialRef): Promise<void>;
}
export interface AuthContext {
    credentials: AuthCredentials;
}
export interface CurrentUserPayload {
    user: {
        id: string;
        email: string;
        display_name: string;
    };
    orgs: ReadonlyArray<{
        id: string;
        name: string;
        role: string;
    }>;
}
export interface CurrentUserResponse {
    data: CurrentUserPayload;
}
export type StartDeviceAuthFn = (options: StartDeviceAuthOptions) => Promise<DeviceAuthStart>;
export type PollDeviceAuthTokenFn = (options: PollDeviceAuthTokenOptions) => Promise<string>;
export type GetCurrentUserFn = (options: {
    client: OmnaraClient;
    signal?: AbortSignal;
}) => Promise<CurrentUserResponse>;
export type CreateClientFn = (config: Pick<Config, 'apiBaseUrl'>, token: string, options?: {
    fetch?: typeof fetch;
}) => OmnaraClient;
export interface AuthFlowDeps {
    now?: () => number;
    hostname?: () => string;
    generateId?: () => string;
    fetch?: typeof fetch;
    startDeviceAuth?: StartDeviceAuthFn;
    pollDeviceAuthToken?: PollDeviceAuthTokenFn;
    getCurrentUser?: GetCurrentUserFn;
    createClient?: CreateClientFn;
}
export interface PendingLoginRecord {
    deviceCode: string;
    tokenEndpoint: string;
    clientId: string;
    intervalSeconds: number;
    /** Absolute expiry in epoch milliseconds. */
    expiresAt: number;
}
/** Secret-free metadata for one active pending device login. */
export interface PendingLoginSummary {
    loginSessionId: string;
    expiresAt: string;
}
export interface DeviceLoginStoreOptions {
    now?: () => number;
    generateId?: () => string;
}
/**
 * In-memory store of pending device logins keyed by an opaque random id.
 * Sessions are never persisted and expiry is evaluated lazily, so creating
 * the store opens no timers.
 */
export declare class DeviceLoginStore {
    private readonly entries;
    private readonly activePolls;
    private readonly maxEntries;
    private readonly now;
    private readonly makeId;
    constructor(maxEntries: number, options?: DeviceLoginStoreOptions);
    get size(): number;
    add(input: PendingLoginRecord): string;
    /**
     * List active pending logins sorted by soonest expiry then session id.
     * Expired entries are pruned first; device codes and tokens are never
     * included, and the result is bounded by the store capacity.
     */
    listPending(): PendingLoginSummary[];
    get(id: string): PendingLoginRecord | undefined;
    remove(id: string): boolean;
    purgeExpired(): number;
    clear(): number;
    tryLockPoll(id: string, controller: AbortController): boolean;
    releasePoll(id: string): void;
}
export interface AuthUserSummary {
    id: string;
    email: string;
    displayName: string;
}
export interface AuthOrgSummary {
    id: string;
    name: string;
    role: string;
}
export interface LoginStartResult {
    loginSessionId: string;
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string;
    expiresAt: string;
    expiresInSeconds: number;
    intervalSeconds: number;
    writable: boolean;
    warning?: string;
}
export type LoginPollResult = {
    status: 'pending';
    loginSessionId: string;
    nextPollAfterSeconds: number;
    expiresAt: string;
} | {
    status: 'authenticated';
    user?: AuthUserSummary;
    orgs?: AuthOrgSummary[];
    storedSource: string;
} | {
    status: 'access_denied';
    loginSessionId: string;
    message: string;
} | {
    status: 'expired_token';
    loginSessionId: string;
    message: string;
};
export type AuthStatusReason = 'unconfigured' | 'expired_or_revoked' | 'restricted_principal';
export interface AuthStatusResult {
    configured: boolean;
    authenticated: boolean;
    credentialRefName: string;
    writable: boolean;
    source?: string;
    principalKind?: 'user' | 'org_key_or_restricted';
    reason?: AuthStatusReason;
    message?: string;
    user?: AuthUserSummary;
    orgs?: AuthOrgSummary[];
    scope?: ScopeStatus;
    pendingLogins: PendingLoginSummary[];
}
export interface LogoutResult {
    status: 'logged_out';
    credentialRefName: string;
    pendingLoginsCleared: number;
    revokedRemotely: false;
    note: string;
}
/**
 * Begin an RFC 8628 device login, keeping the pending device code strictly in
 * host memory and returning only the user-facing verification details.
 */
export declare function startLoginFlow(ctx: AuthContext, config: Config, store: DeviceLoginStore, exec?: {
    signal?: AbortSignal;
}, deps?: AuthFlowDeps): Promise<LoginStartResult>;
/**
 * Run at most one bounded poll for a pending login. Aborting the caller signal
 * or reaching the poll window leaves the pending session reusable; only a
 * terminal outcome clears the in-memory device code.
 */
export declare function pollLoginFlow(ctx: AuthContext, config: Config, store: DeviceLoginStore, loginSessionId: string, exec?: {
    signal?: AbortSignal;
}, deps?: AuthFlowDeps): Promise<LoginPollResult>;
/**
 * Report credential metadata and current-user access without exposing any
 * token substring or masked preview.
 */
export declare function checkAuthStatus(ctx: AuthContext, config: Config, options?: AuthFlowDeps & {
    signal?: AbortSignal;
    pendingLogins?: () => PendingLoginSummary[];
    sessionScope?: () => SessionScope;
}): Promise<AuthStatusResult>;
/**
 * Remove the host-stored credential and clear every pending device login.
 * Remote token revocation remains an explicit dashboard/API action.
 */
export declare function logout(ctx: AuthContext, config: Config, store: DeviceLoginStore, _deps?: AuthFlowDeps, signal?: AbortSignal): Promise<LogoutResult>;
//# sourceMappingURL=auth.d.ts.map