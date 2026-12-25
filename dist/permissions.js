const READ_ONLY_TOOLS = new Set([
    'omnara_auth_status',
    'omnara_list_projects',
    'omnara_list_resources',
    'omnara_list_agents',
    'omnara_get_agent',
    'omnara_read_timeline',
    'omnara_wait_for_update',
]);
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
function isWakeNotifyOptIn(args) {
    const notify = wakeNotifyOf(args);
    return notify !== undefined && notify !== 'off';
}
/**
 * Classify one tool call for the configured permission mode. Only omnara
 * tools are policy subjects here; non-omnara tools always read as allowed and
 * the gate delegates them to the next waterfall listener.
 */
export function classifyPermission(toolName, args, mode) {
    if (!toolName.startsWith('omnara_'))
        return 'allow';
    if (mode === 'allow-all')
        return 'allow';
    if (mode === 'ask-all')
        return 'ask';
    if (mode === 'ask-destructive') {
        if (toolName === 'omnara_archive_agent')
            return 'ask';
        if (toolName === 'omnara_memory_stores' && actionOf(args) === 'delete')
            return 'ask';
        if (toolName === 'omnara_memory_files' && actionOf(args) === 'delete')
            return 'ask';
        return 'allow';
    }
    if (toolName === 'omnara_interactions') {
        return actionOf(args) === 'list' ? 'allow' : 'ask';
    }
    if (toolName === 'omnara_artifact') {
        const action = actionOf(args);
        return action === 'get' || action === 'read' || action === 'list_from_timeline'
            ? 'allow'
            : 'ask';
    }
    if (toolName === 'omnara_memory_stores') {
        const action = actionOf(args);
        return action === 'list' || action === 'list_org' || action === 'get' ? 'allow' : 'ask';
    }
    if (toolName === 'omnara_memory_files') {
        const action = actionOf(args);
        return action === 'list' || action === 'read' ? 'allow' : 'ask';
    }
    if (toolName === 'omnara_watch_agent') {
        const action = actionOf(args);
        if (action === 'status')
            return 'allow';
        if (action === 'start' && isWakeNotifyOptIn(args))
            return 'ask';
        return 'ask';
    }
    if (READ_ONLY_TOOLS.has(toolName))
        return 'allow';
    return 'ask';
}
/** True when a memory delete action needs an explicit destructive warning. */
export function isDestructiveMemoryAction(toolName, args) {
    if (toolName !== 'omnara_memory_stores' && toolName !== 'omnara_memory_files')
        return false;
    return actionOf(args) === 'delete';
}
/** True for destructive/immediately consequential actions (archive or permanent delete). */
export function isDestructiveAction(toolName, args) {
    if (toolName === 'omnara_archive_agent')
        return true;
    return isDestructiveMemoryAction(toolName, args);
}
function destructiveActionLabel(toolName, args) {
    if (toolName === 'omnara_archive_agent')
        return 'this archives the Omnara agent';
    if (toolName === 'omnara_memory_files')
        return 'this permanently deletes the Omnara memory file';
    if (toolName === 'omnara_memory_stores')
        return 'this permanently deletes the Omnara memory store';
    return 'this permanently deletes Omnara data';
}
const DESTRUCTIVE_APPROVALS_GUIDANCE = 'If interactive approvals are disabled (for example in a chat client such as Fish Pocket without an approval prompt UI), archive and delete fail closed: enable approvals or temporarily set permissionMode: allow-all in cordis.patch.yml (never silently bypass), then revert it. The default permissionMode: ask-destructive asks only for archive and delete actions.';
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
        const decision = classifyPermission(exec.name, exec.arguments, config.permissionMode);
        if (decision === 'allow')
            return next();
        const destructive = isDestructiveAction(exec.name, exec.arguments);
        const wakeNotify = exec.name === 'omnara_watch_agent' && actionOf(exec.arguments) === 'start'
            ? wakeNotifyOf(exec.arguments)
            : undefined;
        const wakeOptIn = wakeNotify !== undefined && wakeNotify !== 'off';
        if (wakeOptIn && wakeNotify === 'inject') {
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${config.permissionMode} mode. Enabling notify "inject" queues silent model-facing context for the calling dsh agent at its next step; it never wakes an idle driver and may spend model tokens only if the agent is already running.`,
                displayReason: {
                    en: `Allow ${exec.name} to queue silent model-facing inject context for this agent? inject never wakes an idle driver and may spend model tokens only while the agent runs.`,
                },
            };
        }
        if (wakeOptIn && (wakeNotify === 'followup' || wakeNotify === 'steer')) {
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${config.permissionMode} mode. Enabling notify "${wakeNotify}" wakes the calling dsh agent in the background and authorizes background turn wake-ups that may spend model tokens.`,
                displayReason: {
                    en: `Allow ${exec.name} to wake this agent in the background on Omnara events? Background wake-ups may spend model tokens.`,
                },
            };
        }
        if (destructive) {
            const actionLabel = destructiveActionLabel(exec.name, exec.arguments);
            return {
                kind: 'ask',
                reason: `Omnara tool ${exec.name} requires approval in ${config.permissionMode} mode. Destructive action: ${actionLabel}. ${DESTRUCTIVE_APPROVALS_GUIDANCE}`,
                displayReason: {
                    en: `Allow Omnara to proceed with ${exec.name}? Destructive action: ${actionLabel}. ${DESTRUCTIVE_APPROVALS_GUIDANCE}`,
                },
            };
        }
        return {
            kind: 'ask',
            reason: `Omnara tool ${exec.name} requires approval in ${config.permissionMode} mode.`,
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