import { defineTool } from '@deepseek-ai/dsh-tools';
import { normalizeOmnaraError } from '../client.js';
import { TOKEN_REVOCATION_NOTE, safeUserCode } from '../auth.js';
import { redactSecrets } from '../redact.js';
import { presentersFor } from '../presentation.js';
import { formatScopeSummary, renderTextBlock } from '../tool-helpers.js';
const AUTH_STATUS_TIMEOUT_MS = 15_000;
const LOGIN_START_TIMEOUT_MS = 20_000;
const LOGOUT_TIMEOUT_MS = 15_000;
const POLL_TIMEOUT_OVERHEAD_MS = 5_000;
function renderBlock(text, maxChars) {
    return renderTextBlock(text, maxChars);
}
async function safely(work) {
    try {
        return await work();
    }
    catch (error) {
        throw normalizeOmnaraError(error);
    }
}
function formatOrgs(orgs) {
    if (!orgs || orgs.length === 0)
        return 'Organizations: none visible';
    return `Organizations: ${orgs.map((org) => `${org.name} (${org.role})`).join(', ')}`;
}
function formatUser(user) {
    if (!user)
        return undefined;
    return `Signed in as ${user.displayName} <${user.email}>`;
}
export const SIGN_IN_HELP_LINE = 'Sign-in help: /omnara login → approve in browser → /omnara poll (works even when interactive tool approvals are disabled because the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials (or use omnara_login_start / omnara_login_poll tools). A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).';
const MAX_APPROVAL_URI_LENGTH = 2_048;
const UNSAFE_URI_CHARS = /[\u0000-\u0020\u007f-\u009f\u00a0\u2028\u2029\ufeff]/u;
/** Return a safe https approval URI or undefined when it cannot be rendered safely. */
export function safeApprovalUri(uri) {
    if (typeof uri !== 'string' || uri.length === 0 || uri.length > MAX_APPROVAL_URI_LENGTH) {
        return undefined;
    }
    if (UNSAFE_URI_CHARS.test(uri))
        return undefined;
    let parsed;
    try {
        parsed = new URL(uri);
    }
    catch {
        return undefined;
    }
    if (parsed.protocol !== 'https:')
        return undefined;
    return uri;
}
/** Percent-encode Markdown-link parentheses so the target cannot break out of `(...)`. */
function markdownApprovalTarget(uri) {
    return uri.replace(/\(/gu, '%28').replace(/\)/gu, '%29');
}
export function formatPendingLoginsText(pending) {
    const entries = pending ?? [];
    if (entries.length === 0)
        return 'Pending logins: none.';
    const lines = [`Pending logins (${entries.length}):`];
    for (const entry of entries) {
        lines.push(`- ${entry.loginSessionId} (expires ${entry.expiresAt})`);
    }
    lines.push('Poll one with /omnara poll <loginSessionId> (or omnara_login_poll).');
    return lines.join('\n');
}
export function formatAuthStatusText(value) {
    const lines = [
        `Credential: ${value.credentialRefName} (writable: ${String(value.writable)}${value.source ? `, source: ${value.source}` : ''})`,
    ];
    if (value.authenticated) {
        if (value.principalKind === 'org_key_or_restricted') {
            lines.push('Omnara: authenticated as an organization API key or restricted principal.');
            if (value.message)
                lines.push(value.message);
        }
        else {
            const userLine = formatUser(value.user);
            lines.push(userLine ? `Omnara: authenticated. ${userLine}.` : 'Omnara: authenticated.');
            lines.push(formatOrgs(value.orgs));
        }
    }
    else {
        lines.push('Omnara: not authenticated.');
        if (value.message)
            lines.push(value.message);
    }
    lines.push(formatScopeSummary(value.scope));
    lines.push(formatPendingLoginsText(value.pendingLogins));
    if (!value.authenticated) {
        lines.push(SIGN_IN_HELP_LINE);
    }
    return lines.join('\n');
}
function renderAuthStatus(value, maxChars) {
    return renderBlock(formatAuthStatusText(value), maxChars);
}
export function formatLoginStartText(value) {
    const completeUri = safeApprovalUri(value.verificationUriComplete);
    const fallbackUri = safeApprovalUri(value.verificationUri);
    const lines = ['Approve this Omnara login in a browser:'];
    if (completeUri !== undefined) {
        lines.push(`[Approve Omnara login](${markdownApprovalTarget(completeUri)})`);
        lines.push(completeUri);
    }
    else {
        lines.push('Approval link unavailable: the Omnara server returned an unsafe verification URI. Run /omnara login again.');
    }
    lines.push('Fallback link:');
    if (fallbackUri !== undefined) {
        lines.push(fallbackUri);
    }
    else {
        lines.push('Fallback link unavailable: the Omnara server returned an unsafe verification URI.');
    }
    const userCode = safeUserCode(value.userCode);
    lines.push('Or enter this code:');
    if (userCode !== undefined) {
        lines.push(userCode);
    }
    else {
        lines.push('Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.');
    }
    lines.push(`Expires: ${value.expiresAt} (${value.expiresInSeconds}s, poll every ${value.intervalSeconds}s)`);
    if (value.warning)
        lines.push(`Warning: ${value.warning}`);
    lines.push(`Then run /omnara poll ${value.loginSessionId} until it reports authenticated (or call omnara_login_poll with loginSessionId ${value.loginSessionId} as the tool alternative).`);
    lines.push('Sign-in flow: /omnara login → approve in browser → /omnara poll works even when interactive tool approvals are disabled (ask auto-denied) because the default ask-destructive mode allows login tools; secondary fallback: set OMNARA_TOKEN in dsh credentials. A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).');
    lines.push(TOKEN_REVOCATION_NOTE);
    return lines.join('\n');
}
function renderLoginStart(value, maxChars) {
    return renderBlock(formatLoginStartText(value), maxChars);
}
export function formatLoginPollText(value) {
    switch (value.status) {
        case 'pending':
            return `Omnara login is still pending. Approve it in the browser, then run /omnara poll ${value.loginSessionId} in about ${value.nextPollAfterSeconds}s (expires ${value.expiresAt}); or call omnara_login_poll with loginSessionId ${value.loginSessionId} as the tool alternative. /omnara login → approve in browser → /omnara poll works even when interactive tool approvals are disabled (ask auto-denied) because the default ask-destructive mode allows login tools; secondary fallback: set OMNARA_TOKEN in dsh credentials. A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).`;
        case 'authenticated': {
            const lines = [`Omnara login complete. Credential stored (source: ${value.storedSource}).`];
            const userLine = formatUser(value.user);
            if (userLine)
                lines.push(`${userLine}.`);
            if (value.orgs)
                lines.push(formatOrgs(value.orgs));
            lines.push(TOKEN_REVOCATION_NOTE);
            return lines.join('\n');
        }
        case 'access_denied':
        case 'expired_token':
            return value.message;
        default: {
            const neverValue = value;
            return String(neverValue);
        }
    }
}
function renderLoginPoll(value, maxChars) {
    return renderBlock(formatLoginPollText(value), maxChars);
}
export function formatLogoutText(value) {
    return `${value.note}\nPending logins cleared: ${value.pendingLoginsCleared}.\nIn-memory session scope cleared.`;
}
function renderLogout(value, maxChars) {
    return renderBlock(formatLogoutText(value), maxChars);
}
function userValueSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            id: { type: 'string', required: true },
            email: { type: 'string', required: true },
            displayName: { type: 'string', required: true },
        },
    };
}
function orgListValueSchema() {
    return {
        type: 'array',
        items: {
            type: 'object',
            additionalProperties: false,
            properties: {
                id: { type: 'string', required: true },
                name: { type: 'string', required: true },
                role: { type: 'string', required: true },
            },
        },
    };
}
/**
 * Register the four Batch 1 auth tools and return a disposer that unregisters
 * exactly those registrations.
 */
export function registerAuthTools(ctx, config, service) {
    const statusTool = defineTool({
        name: 'omnara_auth_status',
        ...presentersFor('omnara_auth_status', config.maxRenderTextChars),
        description: 'Report whether this host is authenticated to Omnara, which account and organizations the configured credential belongs to, and whether the credential is writable. Does not start a login or reveal the credential.',
        parameters: {},
        timeoutMs: AUTH_STATUS_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    configured: { type: 'boolean', required: true },
                    authenticated: { type: 'boolean', required: true },
                    credentialRefName: { type: 'string', required: true },
                    writable: { type: 'boolean', required: true },
                    source: { type: 'string' },
                    principalKind: { type: 'string', enum: ['user', 'org_key_or_restricted'] },
                    reason: {
                        type: 'string',
                        enum: ['unconfigured', 'expired_or_revoked', 'restricted_principal'],
                    },
                    message: { type: 'string' },
                    user: userValueSchema(),
                    orgs: orgListValueSchema(),
                    scope: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            orgId: { type: 'string' },
                            projectId: { type: 'string' },
                            orgSource: {
                                type: 'string',
                                enum: ['session', 'config', 'auto', 'unset'],
                                required: true,
                            },
                            projectSource: {
                                type: 'string',
                                enum: ['session', 'config', 'auto', 'unset'],
                                required: true,
                            },
                        },
                    },
                    pendingLogins: {
                        type: 'array',
                        required: true,
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                loginSessionId: { type: 'string', required: true },
                                expiresAt: { type: 'string', required: true },
                            },
                        },
                    },
                },
            },
            render(_args, value) {
                return renderAuthStatus(value, config.maxRenderTextChars);
            },
        },
        async execute(_args, exec) {
            return safely(() => service.checkStatus(ctx, exec.signal));
        },
    });
    const startTool = defineTool({
        name: 'omnara_login_start',
        ...presentersFor('omnara_login_start', config.maxRenderTextChars),
        description: 'Begin a device-code sign-in for Omnara. Returns a code and browser links for the user to approve; does not open a browser.',
        parameters: {},
        timeoutMs: LOGIN_START_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    loginSessionId: { type: 'string', required: true },
                    userCode: { type: 'string', required: true },
                    verificationUri: { type: 'string', required: true },
                    verificationUriComplete: { type: 'string', required: true },
                    expiresAt: { type: 'string', required: true },
                    expiresInSeconds: { type: 'integer', required: true },
                    intervalSeconds: { type: 'integer', required: true },
                    writable: { type: 'boolean', required: true },
                    warning: { type: 'string' },
                },
            },
            render(_args, value) {
                return renderLoginStart(value, config.maxRenderTextChars);
            },
        },
        async execute(_args, exec) {
            return safely(() => service.startLogin(ctx, exec.signal));
        },
    });
    const pollTool = defineTool({
        name: 'omnara_login_poll',
        ...presentersFor('omnara_login_poll', config.maxRenderTextChars),
        description: 'Check whether a device-code sign-in started by omnara_login_start has completed, waiting briefly for approval.',
        parameters: {
            loginSessionId: {
                type: 'string',
                required: true,
                description: 'Login session returned by omnara_login_start. Reuse the same ID until the result is authenticated, access_denied, or expired_token.',
            },
        },
        timeoutMs: config.maxPollWaitMs + POLL_TIMEOUT_OVERHEAD_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            status: { type: 'string', const: 'pending', required: true },
                            loginSessionId: { type: 'string', required: true },
                            nextPollAfterSeconds: { type: 'integer', required: true },
                            expiresAt: { type: 'string', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            status: { type: 'string', const: 'authenticated', required: true },
                            storedSource: { type: 'string', required: true },
                            user: userValueSchema(),
                            orgs: orgListValueSchema(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            status: { type: 'string', const: 'access_denied', required: true },
                            loginSessionId: { type: 'string', required: true },
                            message: { type: 'string', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            status: { type: 'string', const: 'expired_token', required: true },
                            loginSessionId: { type: 'string', required: true },
                            message: { type: 'string', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderLoginPoll(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            return safely(() => service.pollLogin(ctx, args.loginSessionId, exec.signal));
        },
    });
    const logoutTool = defineTool({
        name: 'omnara_logout',
        ...presentersFor('omnara_logout', config.maxRenderTextChars),
        description: 'Remove the Omnara credential stored on this host and discard pending sign-ins. Does not revoke tokens already minted.',
        parameters: {},
        timeoutMs: LOGOUT_TIMEOUT_MS,
        isConcurrencySafe: () => false,
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    status: { type: 'string', const: 'logged_out', required: true },
                    credentialRefName: { type: 'string', required: true },
                    pendingLoginsCleared: { type: 'integer', required: true },
                    revokedRemotely: { type: 'boolean', const: false, required: true },
                    note: { type: 'string', required: true },
                },
            },
            render(_args, value) {
                return renderLogout(value, config.maxRenderTextChars);
            },
        },
        async execute(_args, exec) {
            return safely(() => service.logout(ctx, exec.signal));
        },
    });
    const disposers = [
        ctx.tools.register(statusTool),
        ctx.tools.register(startTool),
        ctx.tools.register(pollTool),
        ctx.tools.register(logoutTool),
    ];
    return () => {
        for (const dispose of disposers.reverse())
            dispose();
    };
}
//# sourceMappingURL=auth.js.map