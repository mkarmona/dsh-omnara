import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { jsonByteLength, sliceCharsSafe, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { trimToBudget } from '../response-budget.js';
import { MAX_IDEMPOTENCY_KEY_LENGTH, MUTATION_TIMEOUT_MS, RESOURCE_SORTS, OmnaraInvalidArgumentError, assertNotAborted, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveIdempotencyKey, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { MAX_SETTINGS_PREVIEW_BYTES, presentersFor, redactedSettingsPreview } from '../presentation.js';
const CRON_ACTIONS = ['list', 'get', 'create', 'update', 'delete', 'run'];
export const MAX_CRON_PREVIEW_BYTES = MAX_SETTINGS_PREVIEW_BYTES;
export const MAX_CRON_FAILURE_TEXT_BYTES = 512;
/**
 * Outbound cap on canonical-JSON UTF-8 bytes for integration target `settings`
 * (64 KiB, matching the repo's other 64 KiB text/template bounds). Server-side
 * schema validation still owns per-integration field semantics.
 */
export const MAX_INTEGRATION_SETTINGS_BYTES = 65_536;
const MAX_NAME_FILTER_CHARS = 200;
const MAX_RESOURCE_NAME_CHARS = 64;
const MIN_CRON_EXPRESSION_CHARS = 9;
const MAX_CRON_EXPRESSION_CHARS = 256;
const MAX_TIMEZONE_CHARS = 64;
const MAX_MESSAGE_TEMPLATE_CHARS = 65_536;
const MAX_METADATA_TEXT_CHARS = 256;
const MAX_RESPONSE_BYTES_ERROR = 'maxResponseBytes is too small to fit this response; raise maxResponseBytes.';
const TZ_PREFIX_PATTERN = /^\s*(?:TZ|CRON_TZ)\s*=/iu;
const RESOURCE_NAME_EDGE_SPACE_PATTERN = /^\p{White_Space}|\p{White_Space}$/u;
const RESOURCE_NAME_INVISIBLE_PATTERN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/u;
const UNICODE_WHITE_SPACE_PATTERN = /\p{White_Space}/u;
const CRON_TRIGGER_ID_PATTERN = /^cron_[a-z2-7]{26}$/u;
const AGENT_ID_PATTERN = /^agt_[a-z2-7]{26}$/u;
const AGENT_PROFILE_ID_PATTERN = /^aprf_[a-z2-7]{26}$/u;
const INTEGRATION_ID_PATTERN = /^itg_[a-z2-7]{26}$/u;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const DELIVERY_MODES = ['queued', 'steering'];
const LAST_RUN_STATES = ['queued', 'processing', 'completed', 'failed'];
const ALL_ARG_KEYS = [
    'action',
    'orgId',
    'projectId',
    'name',
    'agentId',
    'agentProfileId',
    'integrationId',
    'settings',
    'sort',
    'cursor',
    'limit',
    'cronTriggerId',
    'cron',
    'timezone',
    'messageTemplate',
    'enabled',
    'deliveryMode',
    'idempotencyKey',
];
const ALLOWED_ARG_KEYS = {
    list: [
        'action',
        'orgId',
        'projectId',
        'name',
        'agentId',
        'agentProfileId',
        'integrationId',
        'sort',
        'cursor',
        'limit',
    ],
    get: ['action', 'orgId', 'projectId', 'cronTriggerId'],
    create: [
        'action',
        'orgId',
        'projectId',
        'name',
        'agentId',
        'agentProfileId',
        'integrationId',
        'settings',
        'cron',
        'timezone',
        'messageTemplate',
        'enabled',
        'deliveryMode',
        'idempotencyKey',
    ],
    update: [
        'action',
        'orgId',
        'projectId',
        'cronTriggerId',
        'name',
        'agentId',
        'agentProfileId',
        'integrationId',
        'settings',
        'cron',
        'timezone',
        'messageTemplate',
        'enabled',
        'deliveryMode',
    ],
    delete: ['action', 'orgId', 'projectId', 'cronTriggerId'],
    run: ['action', 'orgId', 'projectId', 'cronTriggerId', 'idempotencyKey'],
};
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function parseAction(value) {
    if (typeof value === 'string' && CRON_ACTIONS.includes(value)) {
        return value;
    }
    throw invalid('action must be one of list, get, create, update, delete, or run.');
}
/** Reject unknown and cross-action arguments before any credential or network work. */
function rejectIrrelevantArgs(args, action) {
    const allowed = ALLOWED_ARG_KEYS[action];
    for (const key of Object.keys(args)) {
        if (!ALL_ARG_KEYS.includes(key)) {
            throw invalid(`unknown argument "${sliceCharsSafe(redactSecrets(key), 64)}" is not supported for omnara_cron_triggers.`);
        }
        if (allowed.includes(key))
            continue;
        if (args[key] !== undefined) {
            throw invalid(`"${key}" is not supported for action "${action}".`);
        }
    }
}
/** Validate a required cron trigger ID without echoing the rejected value. */
function requireCronTriggerId(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('cronTriggerId is required for get, update, delete, and run and must be a non-empty cron_... ID from action list.');
    }
    if (!CRON_TRIGGER_ID_PATTERN.test(value)) {
        throw invalid('cronTriggerId must be a cron_... ID from action list; the provided value is not a valid ID.');
    }
    return value;
}
/** Validate an optional filter ID against its prefix and base32 body. */
function parseOptionalFilterId(value, label, pattern, example) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`${label} must be a non-empty ${example} ID when provided for action list.`);
    }
    if (!pattern.test(value)) {
        throw invalid(`${label} must be a ${example} ID from action list; the provided value is not a valid ID.`);
    }
    return value;
}
function parseNameFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid('name filter must be a non-empty string when provided for action list.');
    }
    const trimmed = value.trim();
    if (Array.from(trimmed).length > MAX_NAME_FILTER_CHARS) {
        throw invalid(`name filter must be at most ${MAX_NAME_FILTER_CHARS} characters.`);
    }
    if (CONTROL_CHARS_PATTERN.test(trimmed)) {
        throw invalid('name filter must not contain control characters.');
    }
    return trimmed;
}
function parseSort(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || !RESOURCE_SORTS.includes(value)) {
        throw invalid(`sort must be one of ${RESOURCE_SORTS.join(', ')}.`);
    }
    return value;
}
/** Mirror the installed SDK ResourceName zod: 1-64 code points (before and after NFC),
 * no edge Unicode whitespace, no invisible/control/format/default-ignorable/U+2800
 * characters, no U+FFFD, and ordinary spaces only. */
function parseResourceName(value) {
    if (typeof value !== 'string') {
        throw invalid('name must be a string.');
    }
    const beforeNormalization = Array.from(value).length;
    if (beforeNormalization < 1 || beforeNormalization > MAX_RESOURCE_NAME_CHARS) {
        throw invalid(`name must be 1-${MAX_RESOURCE_NAME_CHARS} characters.`);
    }
    const normalized = value.normalize('NFC');
    if (Array.from(normalized).length > MAX_RESOURCE_NAME_CHARS) {
        throw invalid(`name must be at most ${MAX_RESOURCE_NAME_CHARS} characters after NFC normalization.`);
    }
    if (RESOURCE_NAME_EDGE_SPACE_PATTERN.test(normalized)) {
        throw invalid('name must not start or end with whitespace.');
    }
    if (RESOURCE_NAME_INVISIBLE_PATTERN.test(normalized)) {
        throw invalid('name must not contain control, invisible, or format characters.');
    }
    if (normalized.includes('\uFFFD')) {
        throw invalid('name must not contain the Unicode replacement character.');
    }
    if (Array.from(normalized).some((character) => character !== ' ' && UNICODE_WHITE_SPACE_PATTERN.test(character))) {
        throw invalid('name must only use ordinary spaces.');
    }
    return normalized;
}
function parseCronExpression(value) {
    if (typeof value !== 'string') {
        throw invalid('cron must be a string.');
    }
    if (value.length < MIN_CRON_EXPRESSION_CHARS || value.length > MAX_CRON_EXPRESSION_CHARS) {
        throw invalid(`cron must be ${MIN_CRON_EXPRESSION_CHARS}-${MAX_CRON_EXPRESSION_CHARS} characters.`);
    }
    if (TZ_PREFIX_PATTERN.test(value)) {
        throw invalid('cron must not use a TZ= or CRON_TZ= prefix; set timezone instead.');
    }
    return value;
}
function parseTimezone(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string') {
        throw invalid('timezone must be a string.');
    }
    if (value.length > MAX_TIMEZONE_CHARS) {
        throw invalid(`timezone must be at most ${MAX_TIMEZONE_CHARS} characters.`);
    }
    return value;
}
function parseMessageTemplate(value, required) {
    if (value === undefined) {
        if (required)
            throw invalid('messageTemplate is required for create.');
        return undefined;
    }
    if (typeof value !== 'string') {
        throw invalid('messageTemplate must be a string.');
    }
    if (value.length > MAX_MESSAGE_TEMPLATE_CHARS) {
        throw invalid(`messageTemplate must be at most ${MAX_MESSAGE_TEMPLATE_CHARS} characters.`);
    }
    return value;
}
function parseEnabled(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'boolean') {
        throw invalid('enabled must be a boolean.');
    }
    return value;
}
function parseDeliveryMode(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || !DELIVERY_MODES.includes(value)) {
        throw invalid('deliveryMode must be one of queued or steering.');
    }
    return value;
}
function parseOptionalIdempotencyKey(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' ||
        value.length < 1 ||
        value.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        throw invalid(`idempotencyKey must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`);
    }
    return value;
}
function parseActionTargetId(value, label, pattern, example, action) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`${label} must be a non-empty ${example} ID for action ${action}.`);
    }
    if (!pattern.test(value)) {
        throw invalid(`${label} must be a ${example} ID; the provided value is not a valid ID.`);
    }
    return value;
}
/** Validate integration target settings as a plain JSON object within the outbound byte cap. */
function parseIntegrationSettings(value) {
    if (!isRecord(value)) {
        throw invalid('settings must be a plain JSON object for an integration target.');
    }
    let bytes;
    try {
        bytes = jsonByteLength(value);
    }
    catch {
        throw invalid('settings must be JSON-serializable.');
    }
    if (bytes > MAX_INTEGRATION_SETTINGS_BYTES) {
        throw invalid(`settings must serialize to at most ${MAX_INTEGRATION_SETTINGS_BYTES} bytes.`);
    }
    return value;
}
function parseCreateArgs(args) {
    const agentId = parseActionTargetId(args.agentId, 'agentId', AGENT_ID_PATTERN, 'agt_...', 'create');
    const agentProfileId = parseActionTargetId(args.agentProfileId, 'agentProfileId', AGENT_PROFILE_ID_PATTERN, 'aprf_...', 'create');
    const integrationId = parseActionTargetId(args.integrationId, 'integrationId', INTEGRATION_ID_PATTERN, 'itg_...', 'create');
    if (agentId !== undefined && agentProfileId !== undefined) {
        throw invalid('provide only one of agentId or agentProfileId for create.');
    }
    if (integrationId !== undefined && (agentId !== undefined || agentProfileId !== undefined)) {
        throw invalid('provide only one of agentId, agentProfileId, or integrationId for create.');
    }
    if (integrationId === undefined) {
        if (agentId === undefined && agentProfileId === undefined) {
            throw invalid('create requires an agentId (agent target), agentProfileId (profile target), or integrationId with settings (integration target).');
        }
        if (args.settings !== undefined) {
            throw invalid('settings requires integrationId for an integration target.');
        }
    }
    const deliveryMode = parseDeliveryMode(args.deliveryMode);
    if (agentProfileId !== undefined && deliveryMode !== undefined) {
        throw invalid('deliveryMode is only supported for agent targets.');
    }
    if (integrationId !== undefined) {
        if (deliveryMode !== undefined) {
            throw invalid('deliveryMode is only supported for agent targets.');
        }
        if (args.messageTemplate !== undefined) {
            throw invalid('messageTemplate is not supported for integration targets; integration settings are used instead.');
        }
    }
    const name = parseResourceName(args.name);
    const cron = parseCronExpression(args.cron);
    const timezone = parseTimezone(args.timezone);
    const enabled = parseEnabled(args.enabled) ?? true;
    const idempotencyKey = parseOptionalIdempotencyKey(args.idempotencyKey);
    if (integrationId !== undefined) {
        const settings = parseIntegrationSettings(args.settings);
        return {
            name,
            target: { type: 'integration', integration_id: integrationId, settings },
            cron,
            ...(timezone !== undefined ? { timezone } : {}),
            enabled,
            ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
        };
    }
    const messageTemplate = parseMessageTemplate(args.messageTemplate, true);
    if (messageTemplate === undefined)
        throw invalid('messageTemplate is required for create.');
    const target = agentId !== undefined
        ? {
            type: 'agent',
            agent_id: agentId,
            ...(deliveryMode !== undefined ? { delivery_mode: deliveryMode } : {}),
        }
        : { type: 'profile', agent_profile_id: agentProfileId };
    return {
        name,
        target,
        cron,
        ...(timezone !== undefined ? { timezone } : {}),
        messageTemplate,
        enabled,
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    };
}
function parseUpdateArgs(args) {
    const cronTriggerId = requireCronTriggerId(args.cronTriggerId);
    const agentId = parseActionTargetId(args.agentId, 'agentId', AGENT_ID_PATTERN, 'agt_...', 'update');
    const agentProfileId = parseActionTargetId(args.agentProfileId, 'agentProfileId', AGENT_PROFILE_ID_PATTERN, 'aprf_...', 'update');
    const integrationId = parseActionTargetId(args.integrationId, 'integrationId', INTEGRATION_ID_PATTERN, 'itg_...', 'update');
    if (agentId !== undefined && agentProfileId !== undefined) {
        throw invalid('provide only one of agentId or agentProfileId for update.');
    }
    if (integrationId !== undefined && (agentId !== undefined || agentProfileId !== undefined)) {
        throw invalid('provide only one of agentId, agentProfileId, or integrationId for update.');
    }
    const hasSettings = args.settings !== undefined;
    if ((integrationId !== undefined) !== hasSettings) {
        throw invalid('integrationId and settings must be provided together for an update.');
    }
    const deliveryMode = parseDeliveryMode(args.deliveryMode);
    if (integrationId !== undefined && deliveryMode !== undefined) {
        throw invalid('deliveryMode is only supported for agent targets.');
    }
    if (agentProfileId !== undefined && deliveryMode !== undefined) {
        throw invalid('deliveryMode is only supported for agent targets.');
    }
    if (integrationId !== undefined && args.messageTemplate !== undefined) {
        throw invalid('messageTemplate is not supported for integration targets; integration settings are used instead.');
    }
    const settings = integrationId !== undefined ? parseIntegrationSettings(args.settings) : undefined;
    const name = args.name !== undefined ? parseResourceName(args.name) : undefined;
    const cron = args.cron !== undefined ? parseCronExpression(args.cron) : undefined;
    const timezone = parseTimezone(args.timezone);
    const messageTemplate = parseMessageTemplate(args.messageTemplate, false);
    const enabled = parseEnabled(args.enabled);
    if (name === undefined &&
        cron === undefined &&
        timezone === undefined &&
        messageTemplate === undefined &&
        enabled === undefined &&
        deliveryMode === undefined &&
        settings === undefined) {
        throw invalid('update requires at least one mutable field (name, cron, timezone, messageTemplate, enabled, deliveryMode, or integration settings); nothing to update.');
    }
    return {
        cronTriggerId,
        ...(name !== undefined ? { name } : {}),
        ...(cron !== undefined ? { cron } : {}),
        ...(timezone !== undefined ? { timezone } : {}),
        ...(messageTemplate !== undefined ? { messageTemplate } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
        ...(deliveryMode !== undefined ? { deliveryMode } : {}),
        ...(agentId !== undefined
            ? { declaredTarget: { type: 'agent', agentId } }
            : agentProfileId !== undefined
                ? { declaredTarget: { type: 'profile', agentProfileId } }
                : integrationId !== undefined && settings !== undefined
                    ? {
                        declaredTarget: {
                            type: 'integration',
                            integrationId,
                            settings,
                        },
                    }
                    : {}),
    };
}
function metadataString(value) {
    return typeof value === 'string' ? sliceCharsSafe(value, MAX_METADATA_TEXT_CHARS) : '';
}
function nullableTimestamp(value) {
    return typeof value === 'string' ? sliceCharsSafe(value, MAX_METADATA_TEXT_CHARS) : null;
}
function previewText(text, maxBytes) {
    const redacted = redactSecrets(text);
    const clipped = truncateToBytes(redacted, maxBytes);
    return { text: clipped.text, truncated: clipped.truncated };
}
function boundedFailureText(value) {
    if (typeof value !== 'string')
        return '';
    const redacted = redactSecrets(value);
    return truncateToBytes(redacted, MAX_CRON_FAILURE_TEXT_BYTES).text;
}
/** Serialize integration settings safely after redacting before truncation. */
function settingsPreview(value) {
    return redactedSettingsPreview(value, MAX_CRON_PREVIEW_BYTES);
}
function nonEmptyString(value) {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function mapTarget(raw) {
    const source = isRecord(raw) ? raw : {};
    if (source.type === 'profile') {
        const agentProfileId = nonEmptyString(source.agent_profile_id);
        if (agentProfileId === undefined)
            return { type: 'unknown' };
        return {
            type: 'profile',
            agentProfileId: metadataString(agentProfileId),
        };
    }
    if (source.type === 'integration') {
        const integrationId = nonEmptyString(source.integration_id);
        if (integrationId === undefined)
            return { type: 'unknown' };
        const preview = settingsPreview(source.settings);
        return {
            type: 'integration',
            integrationId: metadataString(integrationId),
            settingsPreview: preview.text,
            settingsTruncated: preview.truncated,
        };
    }
    if (source.type === 'agent') {
        const agentId = nonEmptyString(source.agent_id);
        if (agentId === undefined)
            return { type: 'unknown' };
        const deliveryMode = typeof source.delivery_mode === 'string' &&
            DELIVERY_MODES.includes(source.delivery_mode)
            ? source.delivery_mode
            : undefined;
        return {
            type: 'agent',
            agentId: metadataString(agentId),
            ...(deliveryMode !== undefined ? { deliveryMode } : {}),
        };
    }
    return { type: 'unknown' };
}
function mapFailureReport(raw) {
    if (!isRecord(raw))
        return null;
    const code = metadataString(raw.code);
    return {
        message: boundedFailureText(raw.message),
        willRetry: raw.will_retry === true,
        failedAt: metadataString(raw.failed_at),
        ...(code.length > 0 ? { code } : {}),
    };
}
function mapLastRun(raw) {
    if (!isRecord(raw))
        return null;
    if (typeof raw.state !== 'string' ||
        !LAST_RUN_STATES.includes(raw.state)) {
        // Never fabricate a 'failed' outcome for an unrecognized/future state.
        return null;
    }
    return {
        state: raw.state,
        createdAt: metadataString(raw.created_at),
        updatedAt: metadataString(raw.updated_at),
        failureMessage: typeof raw.failure_message === 'string' ? boundedFailureText(raw.failure_message) : null,
    };
}
/** Map one SDK CronTrigger into a bounded, schema-stable row (redaction is applied to the final result). */
export function mapCronTrigger(raw) {
    const source = isRecord(raw) ? raw : {};
    const row = {
        id: metadataString(source.id),
        name: metadataString(source.name),
        target: mapTarget(source.target),
        cron: metadataString(source.cron),
        timezone: metadataString(source.timezone),
        enabled: source.enabled === true,
        messageTemplateTruncated: false,
        lastFiredAt: nullableTimestamp(source.last_fired_at),
        nextFireAt: nullableTimestamp(source.next_fire_at),
        failureReport: mapFailureReport(source.failure_report),
        lastRun: mapLastRun(source.last_run),
        createdAt: metadataString(source.created_at),
        updatedAt: metadataString(source.updated_at),
    };
    if (typeof source.message_template === 'string') {
        const preview = previewText(source.message_template, MAX_CRON_PREVIEW_BYTES);
        row.messageTemplatePreview = preview.text;
        row.messageTemplateTruncated = preview.truncated;
    }
    return row;
}
/** Clip every free-text preview on a trigger to at most targetBytes and mark truncation. */
function shrinkTriggerTexts(trigger, targetBytes) {
    const clip = (text, alreadyTruncated) => {
        const clipped = truncateToBytes(text, targetBytes);
        return { text: clipped.text, truncated: alreadyTruncated || clipped.truncated };
    };
    const next = { ...trigger };
    if (trigger.messageTemplatePreview !== undefined) {
        const clipped = clip(trigger.messageTemplatePreview, trigger.messageTemplateTruncated);
        next.messageTemplatePreview = clipped.text;
        next.messageTemplateTruncated = clipped.truncated;
    }
    if (trigger.failureReport !== null) {
        next.failureReport = {
            ...trigger.failureReport,
            message: clip(trigger.failureReport.message, false).text,
        };
    }
    if (trigger.lastRun !== null && trigger.lastRun.failureMessage !== null) {
        next.lastRun = {
            ...trigger.lastRun,
            failureMessage: clip(trigger.lastRun.failureMessage, false).text,
        };
    }
    if (trigger.target.type === 'integration') {
        const clipped = clip(trigger.target.settingsPreview, trigger.target.settingsTruncated);
        next.target = {
            ...trigger.target,
            settingsPreview: clipped.text,
            settingsTruncated: clipped.truncated,
        };
    }
    return next;
}
/**
 * Content-based identity for shrink detection: two rows are equivalent when
 * every shrinkable preview/failure field matches, regardless of object
 * identity. Comparing content (not references) prevents a content-identical
 * copy from being reported as shrunk just because `truncated` serializes one
 * byte shorter than its original value.
 */
function previewKey(trigger) {
    return JSON.stringify([
        trigger.messageTemplatePreview ?? null,
        trigger.messageTemplateTruncated,
        trigger.failureReport?.message ?? null,
        trigger.lastRun?.failureMessage ?? null,
        trigger.target.type === 'integration'
            ? [trigger.target.settingsPreview, trigger.target.settingsTruncated]
            : null,
    ]);
}
function previewTextFieldsOf(trigger) {
    const texts = [];
    if (trigger.messageTemplatePreview !== undefined)
        texts.push(trigger.messageTemplatePreview);
    if (trigger.failureReport !== null)
        texts.push(trigger.failureReport.message);
    if (trigger.lastRun !== null && trigger.lastRun.failureMessage !== null) {
        texts.push(trigger.lastRun.failureMessage);
    }
    if (trigger.target.type === 'integration')
        texts.push(trigger.target.settingsPreview);
    return texts;
}
function shrinkTriggerToFit(trigger, fits) {
    const maxBytes = Math.max(0, ...previewTextFieldsOf(trigger).map((text) => utf8ByteLength(text)));
    const zero = shrinkTriggerTexts(trigger, 0);
    if (!fits(zero))
        return undefined;
    let best = zero;
    let lo = 0;
    let hi = maxBytes;
    while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = shrinkTriggerTexts(trigger, mid);
        if (fits(candidate)) {
            best = candidate;
            lo = mid + 1;
        }
        else {
            hi = mid - 1;
        }
    }
    return best;
}
function targetSummary(target) {
    if (target.type === 'agent') {
        return `agent ${target.agentId}${target.deliveryMode !== undefined ? ` (${target.deliveryMode})` : ''}`;
    }
    if (target.type === 'profile')
        return `profile ${target.agentProfileId}`;
    if (target.type === 'integration')
        return `integration ${target.integrationId}`;
    return 'unknown target';
}
function triggerLines(trigger) {
    const lines = [
        `- ${trigger.name} (${trigger.id}) — ${targetSummary(trigger.target)}, ${trigger.enabled ? 'enabled' : 'disabled'}`,
        `  Cron: ${trigger.cron} (${trigger.timezone}); next fire: ${trigger.nextFireAt ?? 'none'}; last fired: ${trigger.lastFiredAt ?? 'never'}`,
    ];
    if (trigger.messageTemplatePreview !== undefined) {
        lines.push(`  Message template${trigger.messageTemplateTruncated ? ' (truncated)' : ''}: ${trigger.messageTemplatePreview}`);
    }
    if (trigger.target.type === 'integration') {
        lines.push(`  Integration settings${trigger.target.settingsTruncated ? ' (truncated)' : ''}: ${trigger.target.settingsPreview}`);
    }
    if (trigger.failureReport !== null) {
        const code = trigger.failureReport.code !== undefined ? ` [${trigger.failureReport.code}]` : '';
        lines.push(`  Failure report: ${trigger.failureReport.message}${code} (willRetry: ${trigger.failureReport.willRetry ? 'true' : 'false'}, failedAt: ${trigger.failureReport.failedAt})`);
    }
    else {
        lines.push('  Failure report: none');
    }
    if (trigger.lastRun !== null) {
        const failureMessage = trigger.lastRun.failureMessage !== null
            ? `, failureMessage: ${trigger.lastRun.failureMessage}`
            : '';
        lines.push(`  Last run: ${trigger.lastRun.state} (createdAt: ${trigger.lastRun.createdAt}, updatedAt: ${trigger.lastRun.updatedAt}${failureMessage})`);
    }
    else {
        lines.push('  Last run: none');
    }
    return lines;
}
function triggerDetailLines(trigger) {
    return triggerLines(trigger).map((line) => line.replace(/^- /u, ''));
}
function renderCronTriggers(value, maxChars) {
    let lines;
    switch (value.action) {
        case 'list':
            lines = [`Cron triggers in project ${value.projectId} (${value.items.length}):`];
            if (value.items.length === 0)
                lines.push('No cron triggers found.');
            for (const item of value.items)
                lines.push(...triggerLines(item));
            if (value.truncated) {
                lines.push(value.rowsDropped
                    ? 'Output truncated by maxResponseBytes; narrow the filters or limit.'
                    : 'Output truncated by maxResponseBytes.');
            }
            if (value.nextCursor !== null) {
                lines.push(moreResultsLine('omnara_cron_triggers', value.nextCursor));
            }
            break;
        case 'get':
            lines = [
                `Cron trigger ${value.trigger.name} (${value.trigger.id}) in project ${value.projectId}:`,
                ...triggerDetailLines(value.trigger),
            ];
            if (value.truncated)
                lines.push('Output truncated by maxResponseBytes.');
            break;
        case 'create':
            lines = [
                `Created cron trigger ${value.trigger.name} (${value.trigger.id}) in project ${value.projectId}:`,
                ...triggerDetailLines(value.trigger),
                `Retry key: ${value.idempotencyKey}`,
            ];
            if (!value.trigger.enabled) {
                lines.push('Paused: enabled: false pauses future firings (reversible); set enabled: true to resume. The action delete removes the trigger permanently.');
            }
            break;
        case 'update':
            lines = [
                `Updated cron trigger ${value.trigger.name} (${value.trigger.id}) in project ${value.projectId}:`,
                ...triggerDetailLines(value.trigger),
            ];
            if (!value.trigger.enabled) {
                lines.push('Paused: enabled: false pauses future firings (reversible); set enabled: true to resume. The action delete removes the trigger permanently.');
            }
            break;
        case 'delete':
            lines = [
                `Deleted cron trigger ${value.cronTriggerId} in project ${value.projectId}. This is permanent and cannot be undone; agents it already launched keep running and active watches on those agents are unaffected (use omnara_watch_agent or omnara_cancel_agent for those agents).`,
            ];
            break;
        case 'run': {
            const retryLine = `Retry key: ${value.idempotencyKey}`;
            if (value.agentIdKind === 'agent' && value.agentId !== null) {
                lines = [
                    `Ran cron trigger ${value.cronTriggerId}: launched agent ${value.agentId}. Follow up with omnara_watch_agent or omnara_read_timeline; no watch was started automatically.`,
                    retryLine,
                ];
            }
            else if (value.agentIdKind === 'integration') {
                lines = [
                    `Ran cron trigger ${value.cronTriggerId} for an integration target: no agent was launched (agentId is null).`,
                    retryLine,
                ];
            }
            else {
                lines = [
                    `Ran cron trigger ${value.cronTriggerId}: the API returned agentId: null. That is expected for an integration target; if this trigger targets an agent, confirm with omnara_list_agents before re-running.`,
                    retryLine,
                ];
            }
            break;
        }
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function targetOutputSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        required: true,
        properties: {
            type: {
                type: 'string',
                enum: ['agent', 'profile', 'integration', 'unknown'],
                required: true,
            },
            agentId: { type: 'string' },
            deliveryMode: { type: 'string', enum: DELIVERY_MODES },
            agentProfileId: { type: 'string' },
            integrationId: { type: 'string' },
            settingsPreview: { type: 'string' },
            settingsTruncated: { type: 'boolean' },
        },
    };
}
function failureReportOutputSchema() {
    return {
        oneOf: [
            {
                type: 'object',
                additionalProperties: false,
                properties: {
                    message: { type: 'string', required: true },
                    willRetry: { type: 'boolean', required: true },
                    failedAt: { type: 'string', required: true },
                    code: { type: 'string' },
                },
            },
            { type: 'null' },
        ],
    };
}
function lastRunOutputSchema() {
    return {
        oneOf: [
            {
                type: 'object',
                additionalProperties: false,
                properties: {
                    state: { type: 'string', enum: LAST_RUN_STATES, required: true },
                    createdAt: { type: 'string', required: true },
                    updatedAt: { type: 'string', required: true },
                    failureMessage: { ...nullableStringSchema(), required: true },
                },
            },
            { type: 'null' },
        ],
    };
}
function triggerOutputSchema(required = true) {
    return {
        type: 'object',
        additionalProperties: false,
        ...(required ? { required: true } : {}),
        properties: {
            id: { type: 'string', required: true },
            name: { type: 'string', required: true },
            target: targetOutputSchema(),
            cron: { type: 'string', required: true },
            timezone: { type: 'string', required: true },
            enabled: { type: 'boolean', required: true },
            messageTemplatePreview: { type: 'string' },
            messageTemplateTruncated: { type: 'boolean', required: true },
            lastFiredAt: { ...nullableStringSchema(), required: true },
            nextFireAt: { ...nullableStringSchema(), required: true },
            failureReport: { ...failureReportOutputSchema(), required: true },
            lastRun: { ...lastRunOutputSchema(), required: true },
            createdAt: { type: 'string', required: true },
            updatedAt: { type: 'string', required: true },
        },
    };
}
function outputBase(action) {
    return {
        action: { type: 'string', const: action, required: true },
        orgId: { type: 'string', required: true },
        projectId: { type: 'string', required: true },
    };
}
function triggerMutationOutputSchema(action) {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            ...outputBase(action),
            trigger: triggerOutputSchema(true),
            ...(action === 'create' ? { idempotencyKey: { type: 'string', required: true } } : {}),
        },
    };
}
/** Register the omnara_cron_triggers tool (list, get, create, update, delete, run). */
export function registerCronTriggerTools(ctx, config, service) {
    const cronTriggersTool = defineTool({
        name: 'omnara_cron_triggers',
        ...presentersFor('omnara_cron_triggers', config.maxRenderTextChars),
        description: 'List, get, create, update, delete, or run Omnara project cron triggers with bounded, redacted previews; delete is permanent and disabling a trigger pauses future firings.',
        parameters: {
            action: {
                type: 'string',
                enum: CRON_ACTIONS,
                required: true,
                description: 'list, get, create, update, delete, or run a cron trigger.',
            },
            orgId: {
                type: 'string',
                description: 'Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.',
            },
            name: {
                type: 'string',
                description: 'list: case-insensitive glob (* ? \\), 1-200 chars; create/update: name, 1-64 chars.',
            },
            agentId: {
                type: 'string',
                description: 'list filter or create/update agent target (agt_...).',
            },
            agentProfileId: {
                type: 'string',
                description: 'list filter or create/update profile target (aprf_...).',
            },
            integrationId: {
                type: 'string',
                description: 'list filter or create/update integration target (itg_...).',
            },
            settings: {
                type: 'json',
                description: 'create/update integration target: plain JSON object (max 65536 bytes); pair with integrationId.',
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: 'list only: sort order; prefix - for descending (default newest).',
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
            cursor: {
                type: 'string',
                description: 'Cursor from nextCursor.',
            },
            cronTriggerId: {
                type: 'string',
                description: 'get/update/delete/run: cron trigger ID (cron_...).',
            },
            cron: {
                type: 'string',
                description: 'create/update: 5-field cron expression (9-256 chars); no TZ=/CRON_TZ=.',
            },
            timezone: {
                type: 'string',
                description: 'create/update: optional IANA timezone (max 64 chars).',
            },
            messageTemplate: {
                type: 'string',
                description: 'create required/update optional agent/profile only; omitted for integration (max 65536 chars).',
            },
            enabled: {
                type: 'boolean',
                description: 'create/update: false pauses future firings (reversible); create default true; update preserves current.',
            },
            deliveryMode: {
                type: 'string',
                enum: DELIVERY_MODES,
                description: 'create/update agent targets only: omitted on update preserves current mode.',
            },
            idempotencyKey: {
                type: 'string',
                description: 'create/run only: optional 1-255 char Idempotency-Key; rejected elsewhere.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: (args) => typeof args === 'object' &&
            args !== null &&
            (args.action === 'list' ||
                args.action === 'get'),
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('list'),
                            items: {
                                type: 'array',
                                required: true,
                                items: triggerOutputSchema(false),
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                            rowsDropped: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('get'),
                            trigger: triggerOutputSchema(true),
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    triggerMutationOutputSchema('create'),
                    triggerMutationOutputSchema('update'),
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('delete'),
                            cronTriggerId: { type: 'string', required: true },
                            deleted: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('run'),
                            cronTriggerId: { type: 'string', required: true },
                            agentId: { ...nullableStringSchema(), required: true },
                            agentIdKind: {
                                type: 'string',
                                enum: ['agent', 'integration', 'unknown'],
                                required: true,
                            },
                            idempotencyKey: { type: 'string', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderCronTriggers(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const rawArgs = args;
                const action = parseAction(args.action);
                rejectIrrelevantArgs(rawArgs, action);
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'list') {
                    const nameFilter = parseNameFilter(args.name);
                    const agentId = parseOptionalFilterId(args.agentId, 'agentId', AGENT_ID_PATTERN, 'agt_...');
                    const agentProfileId = parseOptionalFilterId(args.agentProfileId, 'agentProfileId', AGENT_PROFILE_ID_PATTERN, 'aprf_...');
                    const integrationId = parseOptionalFilterId(args.integrationId, 'integrationId', INTEGRATION_ID_PATTERN, 'itg_...');
                    const sort = parseSort(args.sort);
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listCronTriggers({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: {
                            ...paginationQuery(cursor, limit),
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...(agentId !== undefined ? { agent_id: agentId } : {}),
                            ...(agentProfileId !== undefined ? { agent_profile_id: agentProfileId } : {}),
                            ...(integrationId !== undefined ? { integration_id: integrationId } : {}),
                            ...(sort !== undefined ? { sort: sort } : {}),
                        },
                        ...signal,
                    });
                    const data = response.data;
                    const base = {
                        action: 'list',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                    };
                    const mapped = (Array.isArray(data?.data) ? data.data : []).map((item) => mapCronTrigger(item));
                    const rawNextCursor = nextCursorOf(data?.next_cursor);
                    const kept = trimToBudget(mapped, {
                        maxBytes: config.maxResponseBytes,
                        popBack: true,
                        cursorOf: () => undefined,
                        serialize: (items) => {
                            const dropped = items.length !== mapped.length;
                            const shrunk = items.some((row, index) => index < mapped.length &&
                                previewKey(row) !== previewKey(mapped[index]));
                            return {
                                ...base,
                                items,
                                nextCursor: dropped ? null : rawNextCursor,
                                truncated: dropped || shrunk,
                                rowsDropped: dropped,
                            };
                        },
                        shrinkLastToFit: (item, fits) => shrinkTriggerToFit(item, fits),
                    });
                    if (mapped.length > 0 && kept.length === 0) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    const dropped = kept.length !== mapped.length;
                    const shrunk = kept.some((row, index) => index < mapped.length &&
                        previewKey(row) !== previewKey(mapped[index]));
                    const result = {
                        ...base,
                        items: kept,
                        nextCursor: dropped ? null : rawNextCursor,
                        truncated: dropped || shrunk,
                        rowsDropped: dropped,
                    };
                    const redacted = redactDeep(result);
                    if (jsonByteLength(redacted) > config.maxResponseBytes) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    return redacted;
                }
                if (action === 'get') {
                    const cronTriggerId = requireCronTriggerId(args.cronTriggerId);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.getCronTrigger({
                        client,
                        path: { orgID: orgId, projectID: projectId, cronTriggerID: cronTriggerId },
                        ...signal,
                    });
                    const base = {
                        action: 'get',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                    };
                    const trigger = mapCronTrigger(response.data);
                    const kept = trimToBudget([trigger], {
                        maxBytes: config.maxResponseBytes,
                        cursorOf: () => undefined,
                        serialize: (items) => ({
                            ...base,
                            trigger: items[0],
                            truncated: items[0] !== undefined && previewKey(items[0]) !== previewKey(trigger),
                        }),
                        shrinkLastToFit: (item, fits) => shrinkTriggerToFit(item, fits),
                    });
                    const fitted = kept[0];
                    if (fitted === undefined) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    const result = {
                        ...base,
                        trigger: fitted,
                        truncated: previewKey(fitted) !== previewKey(trigger),
                    };
                    const redacted = redactDeep(result);
                    if (jsonByteLength(redacted) > config.maxResponseBytes) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    return redacted;
                }
                if (action === 'create') {
                    const parsed = parseCreateArgs(rawArgs);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const body = {
                        name: parsed.name,
                        target: parsed.target,
                        cron: parsed.cron,
                        ...(parsed.timezone !== undefined ? { timezone: parsed.timezone } : {}),
                        ...(parsed.messageTemplate !== undefined
                            ? { message_template: parsed.messageTemplate }
                            : {}),
                        enabled: parsed.enabled,
                    };
                    const idempotencyKey = resolveIdempotencyKey(parsed.idempotencyKey, () => service.nextIdempotencyKey());
                    const response = await omnaraSdk.createCronTrigger({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        body,
                        headers: { 'Idempotency-Key': idempotencyKey },
                        ...signal,
                    });
                    const result = {
                        action: 'create',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        trigger: mapCronTrigger(response.data),
                        idempotencyKey,
                    };
                    const redacted = redactDeep(result);
                    if (jsonByteLength(redacted) > config.maxResponseBytes) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    return redacted;
                }
                if (action === 'update') {
                    const parsed = parseUpdateArgs(rawArgs);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const path = {
                        orgID: orgId,
                        projectID: projectId,
                        cronTriggerID: parsed.cronTriggerId,
                    };
                    const currentResponse = await omnaraSdk.getCronTrigger({
                        client,
                        path,
                        ...signal,
                    });
                    const currentSource = currentResponse.data;
                    const currentTarget = mapTarget(isRecord(currentSource) ? currentSource.target : undefined);
                    if (parsed.declaredTarget !== undefined) {
                        const matchesAgent = parsed.declaredTarget.type === 'agent' &&
                            currentTarget.type === 'agent' &&
                            currentTarget.agentId === parsed.declaredTarget.agentId;
                        const matchesProfile = parsed.declaredTarget.type === 'profile' &&
                            currentTarget.type === 'profile' &&
                            currentTarget.agentProfileId === parsed.declaredTarget.agentProfileId;
                        const matchesIntegration = parsed.declaredTarget.type === 'integration' &&
                            currentTarget.type === 'integration' &&
                            currentTarget.integrationId === parsed.declaredTarget.integrationId;
                        if (!matchesAgent && !matchesProfile && !matchesIntegration) {
                            throw invalid('cron trigger target type and ID are immutable; update cannot change the target.');
                        }
                    }
                    if (parsed.deliveryMode !== undefined && currentTarget.type !== 'agent') {
                        throw invalid('deliveryMode is only supported for agent targets.');
                    }
                    if (parsed.messageTemplate !== undefined &&
                        (currentTarget.type === 'integration' || parsed.declaredTarget?.type === 'integration')) {
                        throw invalid('messageTemplate is not supported for integration target triggers.');
                    }
                    let updateTarget;
                    if (parsed.deliveryMode !== undefined && currentTarget.type === 'agent') {
                        updateTarget = {
                            type: 'agent',
                            agent_id: currentTarget.agentId,
                            delivery_mode: parsed.deliveryMode,
                        };
                    }
                    else if (parsed.declaredTarget?.type === 'agent') {
                        updateTarget = {
                            type: 'agent',
                            agent_id: parsed.declaredTarget.agentId,
                        };
                    }
                    else if (parsed.declaredTarget?.type === 'profile') {
                        updateTarget = {
                            type: 'profile',
                            agent_profile_id: parsed.declaredTarget.agentProfileId,
                        };
                    }
                    else if (parsed.declaredTarget?.type === 'integration') {
                        updateTarget = {
                            type: 'integration',
                            integration_id: parsed.declaredTarget.integrationId,
                            settings: parsed.declaredTarget.settings,
                        };
                    }
                    const body = {
                        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
                        ...(parsed.cron !== undefined ? { cron: parsed.cron } : {}),
                        ...(parsed.timezone !== undefined ? { timezone: parsed.timezone } : {}),
                        ...(parsed.messageTemplate !== undefined
                            ? { message_template: parsed.messageTemplate }
                            : {}),
                        ...(parsed.enabled !== undefined ? { enabled: parsed.enabled } : {}),
                        ...(updateTarget !== undefined ? { target: updateTarget } : {}),
                    };
                    const response = await omnaraSdk.updateCronTrigger({
                        client,
                        path,
                        body,
                        ...signal,
                    });
                    const result = {
                        action: 'update',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        trigger: mapCronTrigger(response.data),
                    };
                    const redacted = redactDeep(result);
                    if (jsonByteLength(redacted) > config.maxResponseBytes) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    return redacted;
                }
                if (action === 'delete') {
                    const cronTriggerId = requireCronTriggerId(args.cronTriggerId);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    await omnaraSdk.deleteCronTrigger({
                        client,
                        path: { orgID: orgId, projectID: projectId, cronTriggerID: cronTriggerId },
                        ...signal,
                    });
                    const result = {
                        action: 'delete',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        cronTriggerId: redactSecrets(cronTriggerId),
                        deleted: true,
                    };
                    const redacted = redactDeep(result);
                    if (jsonByteLength(redacted) > config.maxResponseBytes) {
                        throw invalid(MAX_RESPONSE_BYTES_ERROR);
                    }
                    return redacted;
                }
                const cronTriggerId = requireCronTriggerId(args.cronTriggerId);
                const callerIdempotencyKey = parseOptionalIdempotencyKey(args.idempotencyKey);
                const idempotencyKey = resolveIdempotencyKey(callerIdempotencyKey, () => service.nextIdempotencyKey());
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const response = await omnaraSdk.runCronTrigger({
                    client,
                    path: { orgID: orgId, projectID: projectId, cronTriggerID: cronTriggerId },
                    headers: { 'Idempotency-Key': idempotencyKey },
                    ...signal,
                });
                const rawData = response.data;
                const rawAgentId = isRecord(rawData) ? rawData.agent_id : undefined;
                let agentId = null;
                let agentIdKind = 'unknown';
                if (typeof rawAgentId === 'string' && rawAgentId.length > 0) {
                    agentId = metadataString(rawAgentId);
                    agentIdKind = 'agent';
                }
                else if (rawAgentId === null) {
                    agentIdKind = 'integration';
                }
                const result = {
                    action: 'run',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    cronTriggerId: redactSecrets(cronTriggerId),
                    agentId,
                    agentIdKind,
                    idempotencyKey,
                };
                const redacted = redactDeep(result);
                if (jsonByteLength(redacted) > config.maxResponseBytes) {
                    throw invalid(MAX_RESPONSE_BYTES_ERROR);
                }
                return redacted;
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(cronTriggersTool);
}
//# sourceMappingURL=cron-triggers.js.map