import { OmnaraInvalidArgumentError } from '../tool-helpers.js';
import { redactSecrets } from '../redact.js';
import { jsonByteLength, truncateToBytes, utf8ByteLength } from '../event-projection.js';
export const MAX_CONFIG_SOURCE_BYTES = 1_048_576;
export const MAX_INITIAL_INPUT_BYTES = 1_048_576;
export const MAX_LAUNCH_TOOLS_BYTES = 1_048_576;
export const MAX_LAUNCH_TOOL_DESCRIPTION_CHARS = 4_096;
export const MAX_CONFIG_GET_SOURCE_BYTES = 8_192;
export const MAX_CONFIG_TOOL_NAMES = 50;
export const MAX_LAUNCH_BUDGETS = 4;
export const MAX_BUDGET_AMOUNT_CHARS = 32;
export const MAX_PROVIDER_OPTIONS_BYTES = 65_536;
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
/** Reject fields outside the explicit allow-list (defense in depth beyond the tool schema). */
export function rejectUnknownKeys(value, allowed, label) {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
            throw invalid(`${label} does not accept unknown field "${redactSecrets(key).slice(0, 64)}".`);
        }
    }
}
/**
 * Validate a config source accepted by createAgent (`config_source`) and
 * updateAgentConfig. JSON objects are accepted only with sourceFormat "json";
 * YAML requires non-empty text. Bounded to 1 MiB (UTF-8 / canonical JSON).
 */
export function parseConfigSource(value, label = 'configSource') {
    if (value === undefined)
        return undefined;
    if (!isPlainObject(value)) {
        throw invalid(`${label} must be an object with source and sourceFormat.`);
    }
    rejectUnknownKeys(value, ['source', 'sourceFormat'], label);
    const sourceFormat = value.sourceFormat;
    if (sourceFormat !== 'yaml' && sourceFormat !== 'json') {
        throw invalid(`${label}.sourceFormat must be "yaml" or "json".`);
    }
    const source = value.source;
    let sourceBytes;
    if (typeof source === 'string') {
        sourceBytes = utf8ByteLength(source);
        if (source.trim().length === 0) {
            throw invalid(`${label}.source must not be empty.`);
        }
    }
    else if (sourceFormat === 'json' && isPlainObject(source)) {
        try {
            sourceBytes = jsonByteLength(source);
        }
        catch {
            throw invalid(`${label}.source must be valid JSON data.`);
        }
    }
    else {
        throw invalid(sourceFormat === 'json'
            ? `${label}.source must be non-empty YAML/JSON text or a JSON object when sourceFormat is "json".`
            : `${label}.source must be non-empty YAML text when sourceFormat is "yaml".`);
    }
    if (sourceBytes < 1 || sourceBytes > MAX_CONFIG_SOURCE_BYTES) {
        throw invalid(`${label}.source must be 1 to ${MAX_CONFIG_SOURCE_BYTES} UTF-8 bytes (got ${sourceBytes}).`);
    }
    return {
        sdk: {
            source: source,
            source_format: sourceFormat,
        },
        sourceFormat,
        sourceBytes,
    };
}
/**
 * Validate launch-only `tools` entries: only integration tool names
 * (`int__<integration>__<operation>`), `list_interaction_handlers`, or
 * `set_interaction_handler`, each a plain object with known tool definition
 * fields. Bounded and mapped to the SDK map shape.
 */
export function parseLaunchTools(value) {
    if (value === undefined)
        return undefined;
    if (!isPlainObject(value)) {
        throw invalid('tools must be an object mapping tool names to tool definitions.');
    }
    const entries = Object.entries(value);
    if (entries.length === 0) {
        throw invalid('tools must include at least one integration tool entry.');
    }
    const allowedDefinitionKeys = [
        'code_mode',
        'deferred',
        'description',
        'enabled',
        'input_schema',
        'permission',
        'timeout_seconds',
        'type',
    ];
    const output = {};
    const toolNames = [];
    for (const [name, raw] of entries) {
        if (!/^[A-Za-z0-9_.-]{1,128}$/u.test(name)) {
            throw invalid('tools keys must be 1-128 safe characters without whitespace.');
        }
        const special = name === 'list_interaction_handlers' || name === 'set_interaction_handler';
        if (!special && !/^int__[A-Za-z0-9][A-Za-z0-9_.-]*__[A-Za-z0-9_.-]+$/u.test(name)) {
            throw invalid('tools keys must be integration tool names (int__<integration>__<operation>) or list_interaction_handlers/set_interaction_handler.');
        }
        if (!isPlainObject(raw)) {
            throw invalid(`tools["${redactSecrets(name)}"] must be a tool definition object.`);
        }
        rejectUnknownKeys(raw, allowedDefinitionKeys, `tools["${redactSecrets(name)}"]`);
        const definition = {};
        if (raw.code_mode !== undefined) {
            if (raw.code_mode !== null && typeof raw.code_mode !== 'boolean') {
                throw invalid(`tools["${redactSecrets(name)}"].code_mode must be a boolean or null.`);
            }
            definition.code_mode = raw.code_mode;
        }
        if (raw.deferred !== undefined) {
            if (typeof raw.deferred !== 'boolean') {
                throw invalid(`tools["${redactSecrets(name)}"].deferred must be a boolean.`);
            }
            definition.deferred = raw.deferred;
        }
        if (raw.description !== undefined) {
            if (typeof raw.description !== 'string' ||
                raw.description.length > MAX_LAUNCH_TOOL_DESCRIPTION_CHARS) {
                throw invalid(`tools["${redactSecrets(name)}"].description must be a string of at most ${MAX_LAUNCH_TOOL_DESCRIPTION_CHARS} characters.`);
            }
            definition.description = raw.description;
        }
        if (raw.enabled !== undefined) {
            if (raw.enabled !== null && typeof raw.enabled !== 'boolean') {
                throw invalid(`tools["${redactSecrets(name)}"].enabled must be a boolean or null.`);
            }
            definition.enabled = raw.enabled;
        }
        if (raw.timeout_seconds !== undefined) {
            if (typeof raw.timeout_seconds !== 'number' ||
                !Number.isInteger(raw.timeout_seconds) ||
                raw.timeout_seconds < 0) {
                throw invalid(`tools["${redactSecrets(name)}"].timeout_seconds must be a non-negative integer.`);
            }
            definition.timeout_seconds = raw.timeout_seconds;
        }
        if (raw.type !== undefined) {
            if (raw.type !== 'built_in' && raw.type !== 'custom') {
                throw invalid(`tools["${redactSecrets(name)}"].type must be "built_in" or "custom".`);
            }
            definition.type = raw.type;
        }
        if (raw.permission !== undefined) {
            if (!isPlainObject(raw.permission)) {
                throw invalid(`tools["${redactSecrets(name)}"].permission must be an object.`);
            }
            rejectUnknownKeys(raw.permission, ['mode', 'parameters'], `tools["${redactSecrets(name)}"].permission`);
            if (typeof raw.permission.mode !== 'string' || raw.permission.mode.trim().length === 0) {
                throw invalid(`tools["${redactSecrets(name)}"].permission.mode must be a non-empty string.`);
            }
            if (raw.permission.parameters !== undefined && !isPlainObject(raw.permission.parameters)) {
                throw invalid(`tools["${redactSecrets(name)}"].permission.parameters must be an object.`);
            }
            definition.permission = {
                mode: raw.permission.mode,
                ...(raw.permission.parameters !== undefined
                    ? { parameters: raw.permission.parameters }
                    : {}),
            };
        }
        if (raw.input_schema !== undefined) {
            if (!isPlainObject(raw.input_schema)) {
                throw invalid(`tools["${redactSecrets(name)}"].input_schema must be an object.`);
            }
            if (raw.input_schema.type !== 'object') {
                throw invalid(`tools["${redactSecrets(name)}"].input_schema.type must be "object".`);
            }
            if (raw.input_schema.properties !== undefined &&
                !isPlainObject(raw.input_schema.properties)) {
                throw invalid(`tools["${redactSecrets(name)}"].input_schema.properties must be an object.`);
            }
            if (raw.input_schema.required !== undefined &&
                (!Array.isArray(raw.input_schema.required) ||
                    raw.input_schema.required.some((item) => typeof item !== 'string'))) {
                throw invalid(`tools["${redactSecrets(name)}"].input_schema.required must be an array of strings.`);
            }
            definition.input_schema = raw.input_schema;
        }
        output[name] = definition;
        toolNames.push(name);
    }
    let bytes;
    try {
        bytes = jsonByteLength(output);
    }
    catch {
        throw invalid('tools must be JSON-serializable.');
    }
    if (bytes > MAX_LAUNCH_TOOLS_BYTES) {
        throw invalid(`tools must be at most ${MAX_LAUNCH_TOOLS_BYTES} serialized JSON bytes.`);
    }
    toolNames.sort();
    return {
        sdk: output,
        toolNames,
        toolCount: toolNames.length,
        bytes,
    };
}
const BUDGET_INTERVALS = ['day', 'week', 'month', 'lifetime'];
const POSITIVE_DECIMAL = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/u;
/** Validate launch `budgets`: one entry per interval, positive decimal USD amount. */
export function parseLaunchBudgets(value) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value)) {
        throw invalid('budgets must be an array of { interval, amountUsd } entries.');
    }
    if (value.length < 1 || value.length > MAX_LAUNCH_BUDGETS) {
        throw invalid(`budgets must include 1 to ${MAX_LAUNCH_BUDGETS} entries (one per interval).`);
    }
    const seen = new Set();
    const sdk = [];
    for (const raw of value) {
        if (!isPlainObject(raw)) {
            throw invalid('Each budget must be an object with interval and amountUsd.');
        }
        rejectUnknownKeys(raw, ['interval', 'amountUsd'], 'budget');
        const interval = raw.interval;
        if (typeof interval !== 'string' ||
            !BUDGET_INTERVALS.includes(interval)) {
            throw invalid('budget.interval must be one of day, week, month, or lifetime.');
        }
        if (seen.has(interval)) {
            throw invalid('budgets accepts one entry per interval; duplicate interval rejected.');
        }
        seen.add(interval);
        const amountUsd = raw.amountUsd;
        if (typeof amountUsd !== 'string' ||
            amountUsd.length > MAX_BUDGET_AMOUNT_CHARS ||
            !POSITIVE_DECIMAL.test(amountUsd)) {
            throw invalid('budget.amountUsd must be a positive decimal string in USD (for example "25.00").');
        }
        const numeric = Number(amountUsd);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            throw invalid('budget.amountUsd must be a positive decimal string in USD.');
        }
        sdk.push({ interval: interval, amount_usd: amountUsd });
    }
    return {
        sdk,
        intervals: [...seen].sort(),
        count: sdk.length,
    };
}
/**
 * Launch initial input supports text only (`AgentLaunchInitialInput` accepts
 * `content_blocks: TextContentBlock[]` in SDK 0.1.67; media/artifact refs are out
 * of scope). Rejects unknown fields and caps combined text at 1 MiB.
 */
export function parseLaunchInitialInput(value) {
    if (value === undefined)
        return undefined;
    if (!isPlainObject(value)) {
        throw invalid('initialInput must be an object with a text field.');
    }
    rejectUnknownKeys(value, ['text'], 'initialInput');
    const text = value.text;
    if (typeof text !== 'string') {
        throw invalid('initialInput.text must be a string.');
    }
    const bytes = utf8ByteLength(text);
    if (bytes < 1 || bytes > MAX_INITIAL_INPUT_BYTES) {
        throw invalid(`initialInput.text must be 1 to ${MAX_INITIAL_INPUT_BYTES} UTF-8 bytes (got ${bytes}).`);
    }
    return {
        sdk: { content_blocks: [{ type: 'text', text }] },
        bytes,
    };
}
/** Validate an optional plain JSON object (provider config / provider options) with a byte cap. */
export function parseOptionalJsonObject(value, label, maxBytes) {
    if (value === undefined)
        return undefined;
    if (!isPlainObject(value)) {
        throw invalid(`${label} must be a JSON object.`);
    }
    let bytes;
    try {
        bytes = jsonByteLength(value);
    }
    catch {
        throw invalid(`${label} must be valid JSON data.`);
    }
    if (bytes > maxBytes) {
        throw invalid(`${label} must be at most ${maxBytes} serialized JSON bytes.`);
    }
    return value;
}
/** Map one SDK `AgentConfig` into a bounded, redacted summary. */
export function mapAgentConfigSummary(config, options = {}) {
    const model = config.model;
    let toolCount;
    let toolNames;
    let omittedTools;
    const rawTools = config.compiled_definition?.tools;
    if (isPlainObject(rawTools)) {
        const names = Object.keys(rawTools).map((name) => redactSecrets(name)).sort();
        toolCount = names.length;
        toolNames = names.slice(0, MAX_CONFIG_TOOL_NAMES);
        if (names.length > MAX_CONFIG_TOOL_NAMES) {
            omittedTools = names.length - MAX_CONFIG_TOOL_NAMES;
        }
    }
    const sourceFormat = config.source_format === 'yaml' || config.source_format === 'json'
        ? config.source_format
        : undefined;
    const summary = {
        agentConfigId: redactSecrets(typeof config.id === 'string' ? config.id : ''),
        orgId: redactSecrets(typeof config.org_id === 'string' ? config.org_id : ''),
        projectId: redactSecrets(typeof config.project_id === 'string' ? config.project_id : ''),
        ...(sourceFormat !== undefined ? { sourceFormat } : {}),
        effectiveDefinitionHash: redactSecrets(typeof config.effective_definition_hash === 'string' ? config.effective_definition_hash : ''),
        ...(typeof config.instruction_hash === 'string'
            ? { instructionHash: redactSecrets(config.instruction_hash) }
            : {}),
        ...(typeof model?.provider_config === 'string'
            ? { modelProvider: redactSecrets(model.provider_config) }
            : {}),
        ...(typeof model?.name === 'string' ? { modelName: redactSecrets(model.name) } : {}),
        ...(typeof model?.provider_model_slug === 'string'
            ? { providerModelSlug: redactSecrets(model.provider_model_slug) }
            : {}),
        ...(typeof model?.context_window_tokens === 'number' &&
            Number.isFinite(model.context_window_tokens)
            ? { contextWindowTokens: model.context_window_tokens }
            : {}),
        ...(typeof model?.supports_tools === 'boolean'
            ? { supportsTools: model.supports_tools }
            : {}),
        ...(typeof model?.supports_reasoning === 'boolean'
            ? { supportsReasoning: model.supports_reasoning }
            : {}),
        ...(toolCount !== undefined ? { toolCount } : {}),
        ...(toolNames !== undefined ? { toolNames } : {}),
        ...(omittedTools !== undefined ? { omittedTools } : {}),
        createdAt: redactSecrets(typeof config.created_at === 'string' ? config.created_at : ''),
    };
    if (options.includeSource === true && typeof config.source === 'string') {
        const rawBytes = utf8ByteLength(config.source);
        const redacted = redactSecrets(config.source);
        const bounded = truncateToBytes(redacted, MAX_CONFIG_GET_SOURCE_BYTES);
        summary.source = bounded.text;
        summary.sourceBytes = rawBytes;
        summary.sourceTruncated = bounded.truncated;
    }
    return summary;
}
export function configSummarySchema(includeSource) {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            action: { type: 'string', const: 'get', required: true },
            orgId: { type: 'string', required: true },
            projectId: { type: 'string', required: true },
            agentConfigId: { type: 'string', required: true },
            sourceFormat: { type: 'string', enum: ['yaml', 'json'] },
            effectiveDefinitionHash: { type: 'string', required: true },
            instructionHash: { type: 'string' },
            modelProvider: { type: 'string' },
            modelName: { type: 'string' },
            providerModelSlug: { type: 'string' },
            contextWindowTokens: { type: 'integer' },
            supportsTools: { type: 'boolean' },
            supportsReasoning: { type: 'boolean' },
            toolCount: { type: 'integer' },
            toolNames: { type: 'array', items: { type: 'string' } },
            omittedTools: { type: 'integer' },
            createdAt: { type: 'string', required: true },
            ...(includeSource
                ? {
                    source: { type: 'string' },
                    sourceBytes: { type: 'integer' },
                    sourceTruncated: { type: 'boolean' },
                }
                : {}),
        },
    };
}
//# sourceMappingURL=config-mappers.js.map