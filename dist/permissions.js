import { CONFIG_FALLBACKS, readLiveBoolean, readLiveConfigValue } from './config.js';
/**
 * Explicit action tables for every shipped action-bearing Omnara tool.
 * `ask-destructive` allows collaboration actions and asks only for archive,
 * permanent delete, and token revoke; `ask-mutating` asks for every mutation.
 * Unknown actions are absent from both tables and fail closed to `ask`.
 */
const ACTION_TOOLS = {
    omnara_watch_agent: {
        destructive: { start: 'allow', status: 'allow', stop: 'allow', prune_retained: 'allow' },
        mutating: { start: 'ask', status: 'allow', stop: 'ask', prune_retained: 'ask' },
    },
    omnara_interactions: {
        destructive: { list: 'allow', resolve: 'allow' },
        mutating: { list: 'allow', resolve: 'ask' },
    },
    omnara_artifact: {
        destructive: { get: 'allow', read: 'allow', list_from_timeline: 'allow' },
        mutating: { get: 'allow', read: 'allow', list_from_timeline: 'allow' },
    },
    omnara_memory_stores: {
        destructive: {
            list: 'allow',
            list_org: 'allow',
            get: 'allow',
            create: 'allow',
            update: 'allow',
            delete: 'ask',
        },
        mutating: {
            list: 'allow',
            list_org: 'allow',
            get: 'allow',
            create: 'ask',
            update: 'ask',
            delete: 'ask',
        },
    },
    omnara_memory_files: {
        destructive: {
            list: 'allow',
            read: 'allow',
            write: 'allow',
            delete: 'ask',
        },
        mutating: {
            list: 'allow',
            read: 'allow',
            write: 'ask',
            delete: 'ask',
        },
    },
    omnara_agent_backlog: {
        destructive: {
            list: 'allow',
            move: 'allow',
            promote: 'allow',
            demote: 'allow',
            cancel: 'allow',
        },
        mutating: {
            list: 'allow',
            move: 'ask',
            promote: 'ask',
            demote: 'ask',
            cancel: 'ask',
        },
    },
    omnara_tokens: {
        destructive: { list: 'allow', revoke: 'ask' },
        mutating: { list: 'allow', revoke: 'ask' },
    },
    omnara_agent_config: {
        destructive: { get: 'allow', update: 'allow' },
        mutating: { get: 'allow', update: 'ask' },
    },
    omnara_list_resources: {
        destructive: { list: 'allow', get: 'allow', check_connection: 'allow' },
        mutating: { list: 'allow', get: 'allow', check_connection: 'allow' },
    },
    omnara_agent_profiles: {
        destructive: {
            list: 'allow',
            get: 'allow',
            create: 'allow',
            update: 'allow',
            rename: 'allow',
            delete: 'ask',
        },
        mutating: {
            list: 'allow',
            get: 'allow',
            create: 'ask',
            update: 'ask',
            rename: 'ask',
            delete: 'ask',
        },
    },
    omnara_skills: {
        destructive: {
            list: 'allow',
            list_project: 'allow',
            get: 'allow',
            list_grants: 'allow',
        },
        mutating: {
            list: 'allow',
            list_project: 'allow',
            get: 'allow',
            list_grants: 'allow',
        },
    },
    omnara_cron_triggers: {
        destructive: {
            list: 'allow',
            get: 'allow',
            create: 'allow',
            update: 'allow',
            delete: 'ask',
            run: 'allow',
        },
        mutating: {
            list: 'allow',
            get: 'allow',
            create: 'ask',
            update: 'ask',
            delete: 'ask',
            run: 'ask',
        },
    },
};
/** Explicit classifications for shipped tools without an `action` argument. */
const PLAIN_TOOLS = {
    omnara_auth_status: { destructive: 'allow', mutating: 'allow' },
    omnara_login_start: { destructive: 'allow', mutating: 'ask' },
    omnara_login_poll: { destructive: 'allow', mutating: 'ask' },
    omnara_logout: { destructive: 'allow', mutating: 'ask' },
    omnara_list_projects: { destructive: 'allow', mutating: 'allow' },
    omnara_list_agents: { destructive: 'allow', mutating: 'allow' },
    omnara_get_agent: { destructive: 'allow', mutating: 'allow' },
    omnara_launch_agent: { destructive: 'allow', mutating: 'ask' },
    omnara_send_message: { destructive: 'allow', mutating: 'ask' },
    omnara_cancel_agent: { destructive: 'allow', mutating: 'ask' },
    omnara_archive_agent: { destructive: 'ask', mutating: 'ask' },
    omnara_read_timeline: { destructive: 'allow', mutating: 'allow' },
    omnara_wait_for_update: { destructive: 'allow', mutating: 'allow' },
    omnara_usage: { destructive: 'allow', mutating: 'allow' },
};
function actionOf(args) {
    if (typeof args !== 'object' || args === null || !('action' in args))
        return undefined;
    const action = args.action;
    return typeof action === 'string' ? action : undefined;
}
function wakeNotifyOf(args) {
    if (typeof args !== 'object' || args === null || !('notify' in args))
        return undefined;
    const notify = args.notify;
    if (notify === undefined)
        return 'off';
    return typeof notify === 'string' ? notify : 'invalid';
}
const WATCH_OPTION_TOOLS = new Set(['omnara_launch_agent', 'omnara_send_message']);
/**
 * Extract the opt-in `watch.notify` mode on send/launch for wake-cost
 * explanations. Absent watch stays undefined; malformed/missing notify reads
 * as `invalid` so the gate fails closed to the generic ask reason.
 */
function watchOptionNotifyOf(args) {
    if (typeof args !== 'object' || args === null || !('watch' in args))
        return undefined;
    const watch = args.watch;
    if (watch === undefined)
        return undefined;
    if (typeof watch !== 'object' || watch === null || Array.isArray(watch))
        return 'invalid';
    const notify = watch.notify;
    return typeof notify === 'string' ? notify : 'invalid';
}
/**
 * Classify one tool call for the configured permission mode. Only omnara
 * tools are policy subjects here; non-omnara tools always read as allowed and
 * the gate delegates them to the next waterfall listener. Shipped tools and
 * actions are explicitly enumerated; unknown or unlisted omnara tools/actions
 * fail closed to `ask` in the approval modes.
 */
export function classifyPermission(toolName, args, mode, options) {
    if (!toolName.startsWith('omnara_'))
        return 'allow';
    if (mode === 'allow-all')
        return 'allow';
    if (mode === 'ask-all')
        return 'ask';
    if (toolName === 'omnara_archive_agent' &&
        mode === 'ask-destructive' &&
        options?.allowArchiveWithoutAsk === true) {
        return 'allow';
    }
    if (toolName === 'omnara_cron_triggers' &&
        mode === 'ask-destructive' &&
        actionOf(args) === 'delete' &&
        options?.allowCronDeleteWithoutAsk === true) {
        return 'allow';
    }
    const actionTool = ACTION_TOOLS[toolName];
    if (actionTool !== undefined) {
        const action = actionOf(args);
        if (action === undefined)
            return 'ask';
        const table = mode === 'ask-destructive' ? actionTool.destructive : actionTool.mutating;
        return Object.prototype.hasOwnProperty.call(table, action) ? table[action] : 'ask';
    }
    const plain = PLAIN_TOOLS[toolName];
    if (plain !== undefined) {
        return mode === 'ask-destructive' ? plain.destructive : plain.mutating;
    }
    // Unknown/unlisted omnara tool: fail closed in both approval modes.
    return 'ask';
}
/** True when a memory delete action needs an explicit destructive warning. */
export function isDestructiveMemoryAction(toolName, args) {
    if (toolName !== 'omnara_memory_stores' && toolName !== 'omnara_memory_files')
        return false;
    return actionOf(args) === 'delete';
}
/** True for destructive/irreversible actions (archive, permanent delete, token revoke). */
export function isDestructiveAction(toolName, args) {
    if (toolName === 'omnara_archive_agent')
        return true;
    if (toolName === 'omnara_tokens' && actionOf(args) === 'revoke')
        return true;
    if (toolName === 'omnara_agent_profiles' && actionOf(args) === 'delete')
        return true;
    if (toolName === 'omnara_cron_triggers' && actionOf(args) === 'delete')
        return true;
    return isDestructiveMemoryAction(toolName, args);
}
function destructiveActionLabel(toolName) {
    if (toolName === 'omnara_archive_agent')
        return 'this archives the Omnara agent';
    if (toolName === 'omnara_tokens') {
        return 'this permanently revokes an Omnara personal access token (irreversible)';
    }
    if (toolName === 'omnara_memory_files')
        return 'this permanently deletes the Omnara memory file';
    if (toolName === 'omnara_memory_stores')
        return 'this permanently deletes the Omnara memory store';
    if (toolName === 'omnara_agent_profiles')
        return 'this permanently deletes the Omnara agent profile';
    if (toolName === 'omnara_cron_triggers')
        return 'this permanently deletes the Omnara cron trigger';
    return 'this permanently deletes Omnara data';
}
const DESTRUCTIVE_APPROVALS_GUIDANCE = 'If interactive approvals are disabled (for example in a chat client such as Fish Pocket without an approval prompt UI), destructive actions fail closed: enable approvals or temporarily set permissionMode: allow-all in cordis.patch.yml (never silently bypass), then revert it. Under the default permissionMode: ask-destructive, archive, permanent delete, and token revoke ask; allowArchiveWithoutAsk: true is an archive-only opt-in (archive is one-way: there is no unarchive API in @omnara/sdk@0.1.67, and memory delete and token revoke remain ask).';
const CRON_DELETE_APPROVALS_GUIDANCE = 'If interactive approvals are disabled (for example in a chat client such as Fish Pocket without an approval prompt UI), cron trigger deletion fails closed: enable approvals or temporarily set permissionMode: allow-all in cordis.patch.yml (never silently bypass), then revert it. Under the default permissionMode: ask-destructive, cron trigger delete asks; allowCronDeleteWithoutAsk: true is a cron-delete-only opt-in (it does not affect archive, memory delete, profile delete, token revoke, or cron create/update/run, and never applies under ask-mutating or ask-all).';
/**
 * Register the `tools/pre-execute` waterfall gate. Non-omnara calls pass
 * through unchanged; Omnara calls either delegate as allowed or return an
 * `ask` decision that dsh denies automatically when no approval service is
 * available (fail closed).
 */
export function registerPermissionGate(ctx, config) {
    const dispose = ctx.on('tools/pre-execute', async (exec, next) => {
        if (!exec.name.startsWith('omnara_'))
            return next();
        if (exec.signal.aborted)
            return { kind: 'cancel' };
        const mode = readLiveConfigValue(config.permissionMode) ?? CONFIG_FALLBACKS.permissionMode;
        const allowArchiveWithoutAsk = readLiveBoolean(config.allowArchiveWithoutAsk, CONFIG_FALLBACKS.allowArchiveWithoutAsk);
        const allowCronDeleteWithoutAsk = readLiveBoolean(config.allowCronDeleteWithoutAsk, CONFIG_FALLBACKS.allowCronDeleteWithoutAsk);
        const decision = classifyPermission(exec.name, exec.arguments, mode, {
            allowArchiveWithoutAsk,
            allowCronDeleteWithoutAsk,
        });
        if (decision === 'allow')
            return next();
        const destructive = isDestructiveAction(exec.name, exec.arguments);
        const isWatchAgentStart = exec.name === 'omnara_watch_agent' && actionOf(exec.arguments) === 'start';
        const isWatchOptionTool = WATCH_OPTION_TOOLS.has(exec.name);
        const wakeNotify = isWatchAgentStart
            ? wakeNotifyOf(exec.arguments)
            : isWatchOptionTool
                ? watchOptionNotifyOf(exec.arguments)
                : undefined;
        const wakeOptIn = wakeNotify !== undefined && wakeNotify !== 'off';
        if (wakeOptIn && wakeNotify === 'inject') {
            if (isWatchOptionTool) {
                return {
                    kind: 'ask',
                    reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Enabling watch notify "inject" also authorizes a host SSE watch that queues silent model-facing context for the calling dsh agent at its next step; it never wakes an idle driver and may spend model tokens only if the agent is already running.`,
                    displayReason: {
                        en: `Allow ${exec.name} to also start a host watch that queues silent model-facing inject context for this agent? inject never wakes an idle driver and may spend model tokens only while the agent runs.`,
                    },
                };
            }
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Enabling notify "inject" queues silent model-facing context for the calling dsh agent at its next step; it never wakes an idle driver and may spend model tokens only if the agent is already running.`,
                displayReason: {
                    en: `Allow ${exec.name} to queue silent model-facing inject context for this agent? inject never wakes an idle driver and may spend model tokens only while the agent runs.`,
                },
            };
        }
        if (wakeOptIn && (wakeNotify === 'followup' || wakeNotify === 'steer')) {
            if (isWatchOptionTool) {
                return {
                    kind: 'ask',
                    reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Enabling watch notify "${wakeNotify}" also authorizes a host SSE watch that wakes the calling dsh agent in the background and authorizes background turn wake-ups that may spend model tokens.`,
                    displayReason: {
                        en: `Allow ${exec.name} to also start a host watch that wakes this agent in the background on Omnara events? Background wake-ups may spend model tokens.`,
                    },
                };
            }
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Enabling notify "${wakeNotify}" wakes the calling dsh agent in the background and authorizes background turn wake-ups that may spend model tokens.`,
                displayReason: {
                    en: `Allow ${exec.name} to wake this agent in the background on Omnara events? Background wake-ups may spend model tokens.`,
                },
            };
        }
        const cronAction = exec.name === 'omnara_cron_triggers' ? actionOf(exec.arguments) : undefined;
        const isCronSpendAction = cronAction === 'create' || cronAction === 'update' || cronAction === 'run';
        if (isCronSpendAction) {
            const spendReason = cronAction === 'run'
                ? 'run can launch an agent and spend model tokens'
                : 'scheduled firings can spend model tokens later, and run can launch an agent and spend model tokens';
            const spendDisplay = cronAction === 'run'
                ? 'Running a trigger can launch an agent and spend model tokens.'
                : 'Scheduling cron firings can spend model tokens later; run can launch an agent and spend model tokens.';
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Action "${cronAction}" changes cron triggers: ${spendReason}.`,
                displayReason: {
                    en: `Allow ${exec.name} (${cronAction})? ${spendDisplay}`,
                },
            };
        }
        if (destructive) {
            const actionLabel = destructiveActionLabel(exec.name);
            const guidance = exec.name === 'omnara_cron_triggers'
                ? CRON_DELETE_APPROVALS_GUIDANCE
                : DESTRUCTIVE_APPROVALS_GUIDANCE;
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${mode} mode. Destructive action: ${actionLabel}. ${guidance}`,
                displayReason: {
                    en: `Allow Omnara to proceed with ${exec.name}? Destructive action: ${actionLabel}. ${guidance}`,
                },
            };
        }
        return {
            kind: 'ask',
            reason: `Omnara tool ${exec.name} requires approval in ${mode} mode.`,
            displayReason: {
                en: `Allow Omnara to run ${exec.name}?`,
            },
        };
    });
    return () => {
        dispose();
    };
}
//# sourceMappingURL=permissions.js.map