import { redactSecrets, setOwn } from './redact.js';
const MAX_TITLE_CHARS = 120;
const DEFAULT_RESULT_CHARS = 4_096;
const MAX_RAW_STRING_CHARS = 200;
const MAX_RAW_ARRAY_ITEMS = 20;
/** Shared byte cap for redacted integration-settings previews. */
export const MAX_SETTINGS_PREVIEW_BYTES = 512;
function redactJsonValue(value) {
    if (typeof value === 'string')
        return redactSecrets(value);
    if (Array.isArray(value))
        return value.map(redactJsonValue);
    if (isRecord(value)) {
        const output = {};
        for (const key of Object.keys(value)) {
            setOwn(output, redactSecrets(key), redactJsonValue(value[key]));
        }
        return output;
    }
    return value;
}
function truncateUtf8Bytes(text, maxBytes) {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const encoded = encoder.encode(text);
    if (encoded.length <= maxBytes)
        return { text, truncated: false };
    if (maxBytes <= 0)
        return { text: '', truncated: true };
    let end = Math.min(maxBytes, encoded.length);
    while (end > 0) {
        const byte = encoded[end] ?? 0;
        if (byte < 0x80 || byte >= 0xc0)
            break;
        end -= 1;
    }
    return { text: decoder.decode(encoded.subarray(0, end)), truncated: true };
}
/**
 * Serialize integration settings after redacting every string value and key,
 * then redact the serialized JSON again (covers JSON escaping) before bounding
 * to `maxBytes`. Redaction always runs before truncation.
 */
export function redactedSettingsPreview(value, maxBytes = MAX_SETTINGS_PREVIEW_BYTES) {
    let serialized;
    try {
        serialized = JSON.stringify(redactJsonValue(value ?? {})) ?? 'null';
    }
    catch {
        return { text: '[unserializable settings]', truncated: true };
    }
    return truncateUtf8Bytes(redactSecrets(serialized), maxBytes);
}
const KNOWN_TOOLS = new Set([
    'omnara_agent_backlog',
    'omnara_agent_config',
    'omnara_agent_profiles',
    'omnara_archive_agent',
    'omnara_artifact',
    'omnara_auth_status',
    'omnara_cancel_agent',
    'omnara_cron_triggers',
    'omnara_get_agent',
    'omnara_interactions',
    'omnara_launch_agent',
    'omnara_list_agents',
    'omnara_list_projects',
    'omnara_list_resources',
    'omnara_login_poll',
    'omnara_login_start',
    'omnara_logout',
    'omnara_memory_files',
    'omnara_memory_stores',
    'omnara_read_timeline',
    'omnara_send_message',
    'omnara_skills',
    'omnara_tokens',
    'omnara_usage',
    'omnara_wait_for_update',
    'omnara_watch_agent',
]);
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function textOf(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}
const MAX_TIMELINE_CONTAINS_ECHO_CHARS = 64;
/** Surrogate-safe character clip (mirrors `sliceCharsSafe` without widening the pure closure). */
function sliceCharsSafe(text, maxChars) {
    if (maxChars <= 0)
        return '';
    if (text.length <= maxChars)
        return text;
    let end = maxChars;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) {
        const next = text.charCodeAt(end);
        if (next >= 0xdc00 && next <= 0xdfff)
            end -= 1;
    }
    return text.slice(0, end);
}
/** Redact first, then clip a `contains` needle for safe echoing. */
function timelineContainsEcho(value) {
    const single = redactSecrets(value).replace(/\s+/gu, ' ').trim();
    if (single.length <= MAX_TIMELINE_CONTAINS_ECHO_CHARS)
        return single;
    return `${sliceCharsSafe(single, MAX_TIMELINE_CONTAINS_ECHO_CHARS - 1)}…`;
}
function timelineFilterSuffix(args) {
    const parts = [];
    if (textOf(args.view) === 'messages')
        parts.push('messages');
    if (Array.isArray(args.eventKinds)) {
        const kinds = args.eventKinds.filter((kind) => typeof kind === 'string');
        if (kinds.length > 0)
            parts.push(`eventKinds: ${kinds.join(', ')}`);
    }
    if (typeof args.contains === 'string' && args.contains.trim().length > 0) {
        parts.push(`contains: "${timelineContainsEcho(args.contains)}"`);
    }
    return parts.length > 0 ? ` [${parts.join('; ')}]` : '';
}
function clipTitle(text) {
    const single = redactSecrets(text).replace(/\s+/gu, ' ').trim();
    const safe = single.length > 0 ? single : 'Omnara tool';
    if (safe.length <= MAX_TITLE_CHARS)
        return safe;
    const marker = '...';
    return `${safe.slice(0, Math.max(0, MAX_TITLE_CHARS - marker.length))}${marker}`;
}
function clipText(text, maxChars) {
    const safe = redactSecrets(text);
    if (safe.length <= maxChars)
        return safe;
    const marker = '\n[truncated]';
    if (maxChars <= marker.length)
        return safe.slice(0, maxChars);
    return `${safe.slice(0, maxChars - marker.length)}${marker}`;
}
function redactValue(value, depth = 0) {
    if (typeof value === 'string') {
        const safe = redactSecrets(value);
        if (safe.length <= MAX_RAW_STRING_CHARS)
            return safe;
        return `${safe.slice(0, MAX_RAW_STRING_CHARS - 3)}...`;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null)
        return value;
    if (value === undefined)
        return undefined;
    if (depth >= 4)
        return '[nested]';
    if (Array.isArray(value)) {
        return value
            .slice(0, MAX_RAW_ARRAY_ITEMS)
            .map((item) => redactValue(item, depth + 1));
    }
    if (isRecord(value)) {
        const output = {};
        for (const key of Object.keys(value)) {
            const item = redactValue(value[key], depth + 1);
            if (item !== undefined)
                setOwn(output, redactSecrets(key), item);
        }
        return output;
    }
    return undefined;
}
function compact(entries) {
    const output = {};
    for (const [key, value] of entries) {
        if (value === undefined)
            continue;
        const redacted = redactValue(value);
        if (redacted === undefined)
            continue;
        output[key] = redacted;
    }
    return Object.keys(output).length > 0 ? output : undefined;
}
function answerSummary(value) {
    if (!Array.isArray(value))
        return undefined;
    return value.slice(0, MAX_RAW_ARRAY_ITEMS).map((item) => {
        if (!isRecord(item))
            return '[answer]';
        const indices = Array.isArray(item.optionIndices)
            ? item.optionIndices.filter((entry) => typeof entry === 'number')
            : [];
        return compact([
            ['optionIndices', indices],
            ['text', textOf(item.text)],
        ]);
    });
}
function artifactTitle(args) {
    const action = textOf(args.action);
    const artifactId = textOf(args.artifactId);
    const agentId = textOf(args.agentId);
    if (action === 'list_from_timeline') {
        return {
            title: `List timeline-derived Omnara artifacts${agentId ? ` for ${agentId}` : ''}`,
            kind: 'search',
        };
    }
    if (action === 'read') {
        return {
            title: `Read Omnara artifact content${artifactId ? ` ${artifactId}` : ''}`,
            kind: 'read',
        };
    }
    if (action === 'get') {
        return { title: `Read Omnara artifact${artifactId ? ` ${artifactId}` : ''}`, kind: 'read' };
    }
    return { title: `Read Omnara artifact${artifactId ? ` ${artifactId}` : ''}`, kind: 'read' };
}
function interactionTitle(args) {
    const action = textOf(args.action);
    if (action === 'resolve') {
        const interactionId = textOf(args.interactionId);
        return {
            title: `Resolve Omnara interaction${interactionId ? ` ${interactionId}` : ''}`,
            kind: 'execute',
        };
    }
    const agentId = textOf(args.agentId);
    return {
        title: `List Omnara interactions${agentId ? ` for ${agentId}` : ''}`,
        kind: 'search',
    };
}
function memoryStoresTitle(args) {
    const action = textOf(args.action);
    const storeId = textOf(args.memoryStoreId);
    const name = textOf(args.name);
    switch (action) {
        case 'list':
            return { title: 'List Omnara memory stores', kind: 'search' };
        case 'list_org':
            return { title: 'List organization Omnara memory stores', kind: 'search' };
        case 'get':
            return {
                title: `Read Omnara memory store${storeId ? ` ${storeId}` : ''}`,
                kind: 'read',
            };
        case 'create':
            return {
                title: `Create Omnara memory store${name ? ` ${name}` : ''}`,
                kind: 'edit',
            };
        case 'update':
            return {
                title: `Update Omnara memory store${storeId ? ` ${storeId}` : ''}`,
                kind: 'edit',
            };
        case 'delete':
            return {
                title: `Delete Omnara memory store${storeId ? ` ${storeId}` : ''} (destructive)`,
                kind: 'delete',
            };
        default:
            return { title: 'Inspect Omnara memory stores', kind: 'read' };
    }
}
function memoryFilesTitle(args) {
    const action = textOf(args.action);
    const storeId = textOf(args.memoryStoreId);
    const path = textOf(args.path);
    switch (action) {
        case 'list':
            return {
                title: `List Omnara memory files${storeId ? ` in store ${storeId}` : ''}`,
                kind: 'search',
            };
        case 'read':
            return {
                title: `Read Omnara memory file${path ? ` ${path}` : ''}`,
                kind: 'read',
            };
        case 'write':
            return {
                title: `Write Omnara memory file${path ? ` ${path}` : ''}`,
                kind: 'edit',
            };
        case 'delete':
            return {
                title: `Delete Omnara memory file${path ? ` ${path}` : ''} (destructive)`,
                kind: 'delete',
            };
        default:
            return { title: 'Inspect Omnara memory files', kind: 'read' };
    }
}
function destructiveWarning(toolName, args) {
    if (toolName === 'omnara_tokens' && args.action === 'revoke') {
        return 'Destructive action: permanently revokes this personal access token (irreversible).';
    }
    if (args.action !== 'delete')
        return undefined;
    if (toolName === 'omnara_memory_stores') {
        return 'Destructive action: permanently deletes this memory store.';
    }
    if (toolName === 'omnara_memory_files') {
        return 'Destructive action: permanently deletes this memory file.';
    }
    if (toolName === 'omnara_agent_profiles') {
        return 'Destructive action: permanently deletes this agent profile.';
    }
    if (toolName === 'omnara_cron_triggers') {
        return 'Destructive action: permanently deletes this cron trigger (irreversible).';
    }
    return undefined;
}
function agentBacklogTitle(args) {
    const action = textOf(args.action);
    const agentId = textOf(args.agentId);
    const inputId = textOf(args.inputId);
    switch (action) {
        case 'list':
            return {
                title: `List Omnara backlog inputs${agentId ? ` for ${agentId}` : ''}`,
                kind: 'search',
            };
        case 'move':
            return {
                title: `Move Omnara backlog input${inputId ? ` ${inputId}` : ''}`,
                kind: 'execute',
            };
        case 'promote':
            return {
                title: `Promote Omnara backlog input${inputId ? ` ${inputId}` : ''} to steering`,
                kind: 'execute',
            };
        case 'demote':
            return {
                title: `Demote Omnara steering input${inputId ? ` ${inputId}` : ''} to queued`,
                kind: 'execute',
            };
        case 'cancel':
            return {
                title: `Cancel Omnara backlog input${inputId ? ` ${inputId}` : ''}`,
                kind: 'delete',
            };
        default:
            return { title: 'Inspect Omnara backlog inputs', kind: 'read' };
    }
}
function tokensTitle(args) {
    const action = textOf(args.action);
    const tokenId = textOf(args.tokenId);
    if (action === 'revoke') {
        return {
            title: `Revoke Omnara personal access token${tokenId ? ` ${tokenId}` : ''} (destructive)`,
            kind: 'delete',
        };
    }
    return { title: 'List Omnara personal access tokens', kind: 'search' };
}
function watchRawInput(args) {
    const watch = args.watch;
    if (!isRecord(watch))
        return undefined;
    return compact([
        ['notify', textOf(watch.notify)],
        ['notifyEvents', watch.notifyEvents],
        ['includeIntermediateToolUse', watch.includeIntermediateToolUse],
    ]);
}
function watchWakeSuffix(args) {
    const watch = args.watch;
    if (!isRecord(watch))
        return '';
    const notify = textOf(watch.notify);
    return notify !== undefined && notify !== 'off' ? ` (watch: ${notify})` : '';
}
function describeCall(toolName, args) {
    const agentId = textOf(args.agentId);
    const inputId = textOf(args.inputId);
    switch (toolName) {
        case 'omnara_auth_status':
            return { title: 'Check Omnara sign-in', kind: 'read' };
        case 'omnara_login_start':
            return { title: 'Start Omnara device login', kind: 'execute' };
        case 'omnara_login_poll':
            return { title: 'Check Omnara login completion', kind: 'read' };
        case 'omnara_logout':
            return { title: 'Log out of Omnara', kind: 'delete' };
        case 'omnara_list_projects':
            return { title: 'List Omnara projects', kind: 'search' };
        case 'omnara_list_resources': {
            const resource = textOf(args.resource);
            return {
                title: `List Omnara ${resource ?? 'resources'}`,
                kind: 'search',
            };
        }
        case 'omnara_list_agents': {
            const parent = textOf(args.parentAgentId);
            return {
                title: parent ? `List Omnara subagents of ${parent}` : 'List Omnara agents',
                kind: 'search',
            };
        }
        case 'omnara_get_agent':
            return { title: `Read Omnara agent${agentId ? ` ${agentId}` : ''}`, kind: 'read' };
        case 'omnara_launch_agent': {
            const profile = textOf(args.profile);
            return {
                title: `Launch Omnara agent${profile ? ` from ${profile}` : ''}${watchWakeSuffix(args)}`,
                kind: 'execute',
            };
        }
        case 'omnara_send_message':
            return {
                title: `Message Omnara agent${agentId ? ` ${agentId}` : ''}${watchWakeSuffix(args)}`,
                kind: 'execute',
            };
        case 'omnara_cancel_agent':
            return {
                title: inputId
                    ? `Cancel Omnara input ${inputId}`
                    : `Cancel Omnara agent${agentId ? ` ${agentId}` : ''}`,
                kind: 'execute',
            };
        case 'omnara_archive_agent':
            return { title: `Archive Omnara agent${agentId ? ` ${agentId}` : ''}`, kind: 'delete' };
        case 'omnara_read_timeline':
            return {
                title: `Read Omnara timeline${agentId ? ` for ${agentId}` : ''}${timelineFilterSuffix(args)}`,
                kind: 'read',
            };
        case 'omnara_watch_agent': {
            const action = textOf(args.action);
            if (action === 'prune_retained') {
                return { title: 'Prune Omnara retained watch snapshots', kind: 'execute' };
            }
            const verb = action === 'start' ? 'Start' : action === 'stop' ? 'Stop' : 'Check';
            const notify = textOf(args.notify);
            const wakeSuffix = action === 'start' && notify !== undefined && notify !== 'off' ? ` (wake: ${notify})` : '';
            return {
                title: `${verb} Omnara watch${agentId ? ` for ${agentId}` : ''}${wakeSuffix}`,
                kind: action === 'start' || action === 'stop' ? 'execute' : 'read',
            };
        }
        case 'omnara_wait_for_update':
            return {
                title: `Wait for Omnara update${agentId ? ` on ${agentId}` : ''}`,
                kind: 'read',
            };
        case 'omnara_interactions':
            return interactionTitle(args);
        case 'omnara_artifact':
            return artifactTitle(args);
        case 'omnara_memory_stores':
            return memoryStoresTitle(args);
        case 'omnara_memory_files':
            return memoryFilesTitle(args);
        case 'omnara_agent_backlog':
            return agentBacklogTitle(args);
        case 'omnara_tokens':
            return tokensTitle(args);
        case 'omnara_agent_config': {
            const action = textOf(args.action);
            if (action === 'update') {
                return {
                    title: `Update Omnara agent config${agentId ? ` for ${agentId}` : ''}`,
                    kind: 'edit',
                };
            }
            const configId = textOf(args.agentConfigId);
            return {
                title: `Read Omnara agent config${configId ? ` ${configId}` : ''}`,
                kind: 'read',
            };
        }
        case 'omnara_agent_profiles': {
            const action = textOf(args.action);
            const agentProfileId = textOf(args.agentProfileId);
            const name = textOf(args.name);
            switch (action) {
                case 'list':
                    return { title: 'List Omnara agent profiles', kind: 'search' };
                case 'get':
                    return {
                        title: `Read Omnara agent profile${agentProfileId ? ` ${agentProfileId}` : ''}`,
                        kind: 'read',
                    };
                case 'create':
                    return {
                        title: `Create Omnara agent profile${name ? ` ${name}` : ''}`,
                        kind: 'edit',
                    };
                case 'update':
                    return {
                        title: `Update Omnara agent profile${agentProfileId ? ` ${agentProfileId}` : ''}`,
                        kind: 'edit',
                    };
                case 'rename':
                    return {
                        title: `Rename Omnara agent profile${agentProfileId ? ` ${agentProfileId}` : ''}${name ? ` to ${name}` : ''}`,
                        kind: 'edit',
                    };
                case 'delete':
                    return {
                        title: `Delete Omnara agent profile${agentProfileId ? ` ${agentProfileId}` : ''} (destructive)`,
                        kind: 'delete',
                    };
                default:
                    return { title: 'Inspect Omnara agent profiles', kind: 'read' };
            }
        }
        case 'omnara_cron_triggers': {
            const action = textOf(args.action);
            const cronTriggerId = textOf(args.cronTriggerId);
            const name = textOf(args.name);
            switch (action) {
                case 'list':
                    return { title: 'List Omnara cron triggers', kind: 'search' };
                case 'get':
                    return {
                        title: `Read Omnara cron trigger${cronTriggerId ? ` ${cronTriggerId}` : ''}`,
                        kind: 'read',
                    };
                case 'create':
                    return {
                        title: `Create Omnara cron trigger${name ? ` ${name}` : ''}`,
                        kind: 'edit',
                    };
                case 'update':
                    return {
                        title: `Update Omnara cron trigger${cronTriggerId ? ` ${cronTriggerId}` : ''}`,
                        kind: 'edit',
                    };
                case 'delete':
                    return {
                        title: `Delete Omnara cron trigger${cronTriggerId ? ` ${cronTriggerId}` : ''} (destructive)`,
                        kind: 'delete',
                    };
                case 'run':
                    return {
                        title: `Run Omnara cron trigger${cronTriggerId ? ` ${cronTriggerId}` : ''}`,
                        kind: 'execute',
                    };
                default:
                    return { title: 'Inspect Omnara cron triggers', kind: 'read' };
            }
        }
        case 'omnara_skills': {
            const action = textOf(args.action);
            const skillId = textOf(args.skillId);
            switch (action) {
                case 'list':
                    return { title: 'List Omnara skills', kind: 'search' };
                case 'list_project':
                    return { title: 'List Omnara project skills', kind: 'search' };
                case 'get':
                    return {
                        title: `Read Omnara skill${skillId ? ` ${skillId}` : ''}`,
                        kind: 'read',
                    };
                case 'list_grants':
                    return {
                        title: `List Omnara skill grants${skillId ? ` for ${skillId}` : ''}`,
                        kind: 'search',
                    };
                default:
                    return { title: 'Inspect Omnara skills', kind: 'read' };
            }
        }
        case 'omnara_usage': {
            const target = textOf(args.target);
            const view = textOf(args.view);
            return {
                title: `Read Omnara ${view === 'timeseries' ? 'usage timeseries' : 'usage'}${target ? ` (${target})` : ''}`,
                kind: 'read',
            };
        }
        default:
            return { title: 'Omnara tool', kind: 'other' };
    }
}
function rawInputFor(toolName, args) {
    switch (toolName) {
        case 'omnara_auth_status':
        case 'omnara_login_start':
        case 'omnara_logout':
            return undefined;
        case 'omnara_login_poll':
            return compact([['loginSessionId', textOf(args.loginSessionId)]]);
        case 'omnara_list_projects':
            return compact([
                ['orgId', textOf(args.orgId)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_list_resources':
            return compact([
                ['resource', textOf(args.resource)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
                ['name', textOf(args.name)],
                ['sort', textOf(args.sort)],
            ]);
        case 'omnara_list_agents':
            return compact([
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['parentAgentId', textOf(args.parentAgentId)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
                ['name', textOf(args.name)],
                ['agentProfileId', textOf(args.agentProfileId)],
            ]);
        case 'omnara_get_agent':
            return compact([
                ['agentId', textOf(args.agentId)],
                ['includeUsage', args.includeUsage],
            ]);
        case 'omnara_launch_agent':
            return compact([
                ['profile', textOf(args.profile)],
                ['name', textOf(args.name)],
                ['message', textOf(args.message)],
                ['watch', watchRawInput(args)],
            ]);
        case 'omnara_send_message':
            return compact([
                ['agentId', textOf(args.agentId)],
                ['deliveryMode', textOf(args.deliveryMode)],
                ['message', textOf(args.message)],
                ['scheduledFor', textOf(args.scheduledFor)],
                ['cancelOpenInteractions', args.cancelOpenInteractions],
                ['watch', watchRawInput(args)],
            ]);
        case 'omnara_cancel_agent':
            return compact([
                ['agentId', textOf(args.agentId)],
                ['inputId', textOf(args.inputId)],
            ]);
        case 'omnara_archive_agent':
            return compact([['agentId', textOf(args.agentId)]]);
        case 'omnara_read_timeline':
            return compact([
                ['agentId', textOf(args.agentId)],
                ['view', textOf(args.view)],
                ['turnId', textOf(args.turnId)],
                ['afterSequence', args.afterSequence],
                ['beforeSequence', args.beforeSequence],
                ['beforeTurnSequence', args.beforeTurnSequence],
                [
                    'eventKinds',
                    Array.isArray(args.eventKinds)
                        ? args.eventKinds.filter((kind) => typeof kind === 'string')
                        : undefined,
                ],
                [
                    'contains',
                    typeof args.contains === 'string' && args.contains.trim().length > 0
                        ? timelineContainsEcho(args.contains)
                        : undefined,
                ],
                ['limit', args.limit],
            ]);
        case 'omnara_watch_agent':
            return compact([
                ['action', textOf(args.action)],
                ['agentId', textOf(args.agentId)],
                ['forget', args.forget],
                ['afterSequence', args.afterSequence],
                ['notify', textOf(args.notify)],
                ['notifyEvents', args.notifyEvents],
            ]);
        case 'omnara_wait_for_update':
            return compact([
                ['agentId', textOf(args.agentId)],
                ['afterSequence', args.afterSequence],
                ['timeoutMs', args.timeoutMs],
            ]);
        case 'omnara_interactions': {
            const action = textOf(args.action);
            if (action === 'resolve') {
                return compact([
                    ['action', 'resolve'],
                    ['agentId', textOf(args.agentId)],
                    ['interactionId', textOf(args.interactionId)],
                    ['answers', answerSummary(args.answers)],
                ]);
            }
            return compact([
                ['action', action],
                ['agentId', textOf(args.agentId)],
                ['projectId', textOf(args.projectId)],
                ['state', textOf(args.state)],
                ['interactionKind', textOf(args.interactionKind)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        }
        case 'omnara_artifact': {
            const action = textOf(args.action);
            if (action === 'list_from_timeline') {
                return compact([
                    ['action', action],
                    ['agentId', textOf(args.agentId)],
                    ['afterSequence', args.afterSequence],
                    ['beforeSequence', args.beforeSequence],
                    ['limit', args.limit],
                ]);
            }
            return compact([
                ['action', action],
                ['agentId', textOf(args.agentId)],
                ['artifactId', textOf(args.artifactId)],
            ]);
        }
        case 'omnara_memory_stores':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['memoryStoreId', textOf(args.memoryStoreId)],
                ['name', textOf(args.name)],
                ['description', textOf(args.description)],
                ['agentAccess', textOf(args.agentAccess)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_memory_files':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['memoryStoreId', textOf(args.memoryStoreId)],
                ['path', textOf(args.path)],
                ['expectedDigest', textOf(args.expectedDigest)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_agent_backlog':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['agentId', textOf(args.agentId)],
                ['inputId', textOf(args.inputId)],
                ['position', textOf(args.position)],
                ['anchorInputId', textOf(args.anchorInputId)],
                ['cancelOpenInteractions', args.cancelOpenInteractions],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_tokens':
            return compact([
                ['action', textOf(args.action)],
                ['tokenId', textOf(args.tokenId)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_agent_config':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['agentConfigId', textOf(args.agentConfigId)],
                ['agentId', textOf(args.agentId)],
                ['sourceFormat', textOf(args.sourceFormat)],
                ['expectedCurrentConfigId', textOf(args.expectedCurrentConfigId)],
                ['idempotencyKey', textOf(args.idempotencyKey)],
            ]);
        case 'omnara_cron_triggers': {
            const settings = args.settings !== undefined ? redactedSettingsPreview(args.settings) : undefined;
            const raw = compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['cronTriggerId', textOf(args.cronTriggerId)],
                ['name', textOf(args.name)],
                ['agentId', textOf(args.agentId)],
                ['agentProfileId', textOf(args.agentProfileId)],
                ['integrationId', textOf(args.integrationId)],
                ['cron', textOf(args.cron)],
                ['timezone', textOf(args.timezone)],
                ['messageTemplate', textOf(args.messageTemplate)],
                ['enabled', args.enabled],
                ['deliveryMode', textOf(args.deliveryMode)],
                ['idempotencyKey', textOf(args.idempotencyKey)],
                ['sort', textOf(args.sort)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
            if (settings === undefined)
                return raw;
            const withSettings = raw ?? {};
            withSettings['settingsPreview'] = settings.text;
            withSettings['settingsTruncated'] = settings.truncated;
            return withSettings;
        }
        case 'omnara_skills':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['skillId', textOf(args.skillId)],
                ['name', textOf(args.name)],
                ['ownerKind', textOf(args.ownerKind)],
                ['ownerProjectId', textOf(args.ownerProjectId)],
                ['availabilitySource', textOf(args.availabilitySource)],
                ['sort', textOf(args.sort)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
            ]);
        case 'omnara_agent_profiles':
            return compact([
                ['action', textOf(args.action)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['agentProfileId', textOf(args.agentProfileId)],
                ['name', textOf(args.name)],
                ['configId', textOf(args.configId)],
                ['configSource', isRecord(args.configSource) ? compact([
                        ['sourceFormat', textOf(args.configSource.sourceFormat)],
                    ]) : undefined],
                ['expectedCurrentConfigId', textOf(args.expectedCurrentConfigId)],
                ['idempotencyKey', textOf(args.idempotencyKey)],
                ['cursor', textOf(args.cursor)],
                ['limit', args.limit],
                ['sort', textOf(args.sort)],
                ['includeStats', args.includeStats],
                ['statsSince', textOf(args.statsSince)],
            ]);
        case 'omnara_usage':
            return compact([
                ['target', textOf(args.target)],
                ['view', textOf(args.view)],
                ['orgId', textOf(args.orgId)],
                ['projectId', textOf(args.projectId)],
                ['agentProfileId', textOf(args.agentProfileId)],
                ['agentId', textOf(args.agentId)],
                ['since', textOf(args.since)],
                ['until', textOf(args.until)],
                ['includeSubagents', args.includeSubagents],
                ['interval', textOf(args.interval)],
                ['metric', textOf(args.metric)],
                ['groupBy', textOf(args.groupBy)],
                ['groupLimit', args.groupLimit],
            ]);
        default:
            return undefined;
    }
}
/** Pure pending-call view for one tool call; unknown tools return undefined. */
export function presentCall(toolName, args) {
    if (!KNOWN_TOOLS.has(toolName))
        return undefined;
    const parsed = isRecord(args) ? args : {};
    const { title, kind } = describeCall(toolName, parsed);
    const rawInput = rawInputFor(toolName, parsed);
    const warning = destructiveWarning(toolName, parsed);
    return {
        card: 'generic',
        title: clipTitle(title),
        kind,
        ...(rawInput !== undefined ? { rawInput } : {}),
        ...(warning !== undefined
            ? { content: [{ type: 'text', text: warning }] }
            : {}),
    };
}
/** Pure completed-call view: bounded, secret-redacted text projection of the result. */
export function presentResult(toolName, args, result, maxChars = DEFAULT_RESULT_CHARS) {
    if (!KNOWN_TOOLS.has(toolName))
        return undefined;
    const parsed = isRecord(args) ? args : {};
    const base = describeCall(toolName, parsed);
    const safeResult = result !== null && typeof result === 'object' ? result : {};
    const isError = safeResult.isError === true;
    const title = clipTitle(isError ? `${base.title} — failed` : base.title);
    const blocks = Array.isArray(safeResult.content) ? safeResult.content : [];
    const parts = [];
    for (const block of blocks) {
        if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
        }
    }
    const budget = typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars >= 1
        ? Math.floor(maxChars)
        : DEFAULT_RESULT_CHARS;
    const combined = parts.join('\n');
    if (combined.length === 0) {
        return { card: 'generic', title };
    }
    return {
        card: 'generic',
        title,
        content: [{ type: 'text', text: clipText(combined, budget) }],
    };
}
/** Bind a tool name and render budget into defineTool-compatible presenters. */
export function presentersFor(toolName, maxChars) {
    return {
        presentCall: (args) => presentCall(toolName, args),
        presentResult: (args, result) => presentResult(toolName, args, result, maxChars),
    };
}
//# sourceMappingURL=presentation.js.map