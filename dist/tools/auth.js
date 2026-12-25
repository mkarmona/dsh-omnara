import { defineTool } from '@deepseek-ai/dsh-tools';
import { normalizeOmnaraError } from '../client.js';
import { TOKEN_REVOCATION_NOTE } from '../auth.js';
import { redactSecrets } from '../redact.js';
import { presentersFor } from '../presentation.js';
import { renderTextBlock } from '../tool-helpers.js';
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
    return lines.join('\n');
}
function renderAuthStatus(value, maxChars) {
    return renderBlock(formatAuthStatusText(value), maxChars);
}
export function formatLoginStartText(value) {
    const lines = [
        'Approve this Omnara login in a browser:',
        `Code: ${value.userCode}`,
        `Open: ${value.verificationUriComplete}`,
        `Or open: ${value.verificationUri}`,
        `Expires: ${value.expiresAt} (${value.expiresInSeconds}s, poll every ${value.intervalSeconds}s)`,
    ];
    if (value.warning)
        lines.push(`Warning: ${value.warning}`);
    lines.push(`Then call omnara_login_poll with loginSessionId ${value.loginSessionId} until it reports authenticated.`);
    lines.push(TOKEN_REVOCATION_NOTE);
    return lines.join('\n');
}
function renderLoginStart(value, maxChars) {
    return renderBlock(formatLoginStartText(value), maxChars);
}
function renderLoginPoll(value, maxChars) {
    switch (value.status) {
        case 'pending':
            return renderBlock(`Omnara login is still pending. Approve it in the browser, then call omnara_login_poll again with loginSessionId ${value.loginSessionId} in about ${value.nextPollAfterSeconds}s (expires ${value.expiresAt}).`, maxChars);
        case 'authenticated': {
            const lines = [`Omnara login complete. Credential stored (source: ${value.storedSource}).`];
            const userLine = formatUser(value.user);
            if (userLine)
                lines.push(`${userLine}.`);
            if (value.orgs)
                lines.push(formatOrgs(value.orgs));
            lines.push(TOKEN_REVOCATION_NOTE);
            return renderBlock(lines.join('\n'), maxChars);
        }
        case 'access_denied':
        case 'expired_token':
            return renderBlock(value.message, maxChars);
        default: {
            const neverValue = value;
            return renderBlock(String(neverValue), maxChars);
        }
    }
}
export function formatLogoutText(value) {
    return `${value.note}\nPending logins cleared: ${value.pendingLoginsCleared}.`;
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