import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { OmnaraInvalidArgumentError, READ_TIMEOUT_MS, assertNotAborted, explicitId, normalizeToolError, parseUsageWindow, redactDeep, renderTextBlock, resolveOrgId, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { jsonByteLength } from '../event-projection.js';
import { presentersFor } from '../presentation.js';
const USAGE_TARGETS = ['project', 'org', 'agent_profile', 'agent'];
const USAGE_VIEWS = ['report', 'timeseries'];
const USAGE_INTERVALS = ['hour', 'day', 'week', 'month'];
const USAGE_METRICS = [
    'sum_tokens',
    'sum_input_tokens',
    'sum_output_tokens',
    'sum_cost',
    'count_model_calls',
];
const USAGE_GROUP_BY = ['model', 'profile'];
const USAGE_SERIES_KINDS = ['all', 'model', 'profile', 'no_profile', 'other'];
const MAX_USAGE_MODELS = 50;
const MAX_USAGE_SERIES = 50;
const MAX_USAGE_FILTER_IDS = 100;
const MAX_USAGE_GROUP_LIMIT = 100;
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function asNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
function asString(value) {
    return typeof value === 'string' ? value : '';
}
function parseEnum(value, allowed, label) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'string' && allowed.includes(value)) {
        return value;
    }
    throw invalid(`${label} must be one of ${allowed.join(', ')}.`);
}
function parseBoolean(value, label) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'boolean')
        throw invalid(`${label} must be a boolean.`);
    return value;
}
function parseIdArray(value, label) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value))
        throw invalid(`${label} must be an array of IDs.`);
    if (value.length < 1 || value.length > MAX_USAGE_FILTER_IDS) {
        throw invalid(`${label} must include 1 to ${MAX_USAGE_FILTER_IDS} IDs.`);
    }
    return value.map((entry, index) => {
        if (typeof entry !== 'string')
            throw invalid(`${label}[${index}] must be a string.`);
        const id = explicitId(entry, `${label}[${index}]`);
        if (id === undefined)
            throw invalid(`${label}[${index}] must not be empty.`);
        return id;
    });
}
function validateTimezone(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > 64) {
        throw invalid('timezone must be a non-empty IANA time zone name (at most 64 characters).');
    }
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value });
    }
    catch {
        throw invalid('timezone must be a valid IANA time zone name.');
    }
    return value;
}
export function mapUsageTotals(raw) {
    const totals = isPlainObject(raw) ? raw : {};
    const tokens = isPlainObject(totals.tokens) ? totals.tokens : {};
    const cost = isPlainObject(totals.cost) ? totals.cost : {};
    return {
        modelCalls: asNumber(totals.model_calls),
        inputTokens: asNumber(tokens.input_tokens_total),
        outputTokens: asNumber(tokens.output_tokens_total),
        cacheReadInputTokens: asNumber(tokens.cache_read_input_tokens),
        cacheWriteInputTokens: asNumber(tokens.cache_write_input_tokens),
        reasoningOutputTokens: asNumber(tokens.reasoning_output_tokens),
        providerReportedUsd: redactSecrets(asString(cost.provider_reported_usd) || '0'),
        effectiveUsd: redactSecrets(asString(cost.effective_usd) || '0'),
    };
}
function mapUsageModel(raw) {
    const row = isPlainObject(raw) ? raw : {};
    const model = isPlainObject(row.model) ? row.model : {};
    const tokens = isPlainObject(row.tokens) ? row.tokens : {};
    const cost = isPlainObject(row.cost) ? row.cost : {};
    return {
        name: redactSecrets(asString(model.name)),
        providerConfigName: redactSecrets(asString(model.model_provider_config_name) || asString(model.provider_config_name)),
        ...(typeof model.provider_model_slug === 'string'
            ? { providerModelSlug: redactSecrets(model.provider_model_slug) }
            : {}),
        modelCalls: asNumber(row.model_calls),
        inputTokens: asNumber(tokens.input_tokens_total),
        outputTokens: asNumber(tokens.output_tokens_total),
        effectiveUsd: redactSecrets(asString(cost.effective_usd) || '0'),
    };
}
function capReportResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    const models = [...result.byModel];
    let omitted = result.omittedModels ?? 0;
    while (models.length > 0 && jsonByteLength({ ...result, byModel: models, omittedModels: omitted || undefined, truncated: true }) > maxBytes) {
        models.pop();
        omitted += 1;
    }
    return {
        ...result,
        byModel: models,
        ...(omitted > 0 ? { omittedModels: omitted } : {}),
        truncated: true,
    };
}
function capTimeseriesResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let series = [...result.series];
    let omittedSeries = result.omittedSeries ?? 0;
    let changed = true;
    while (changed) {
        changed = false;
        while (series.length > 1 &&
            jsonByteLength({ ...result, series, omittedSeries: omittedSeries || undefined, truncated: true }) > maxBytes) {
            series.pop();
            omittedSeries += 1;
            changed = true;
        }
        if (jsonByteLength({ ...result, series, omittedSeries: omittedSeries || undefined, truncated: true }) <=
            maxBytes) {
            break;
        }
        const totalBuckets = result.bucketStarts.length;
        if (totalBuckets === 0)
            break;
        const build = (bucketCount) => ({
            ...result,
            bucketStarts: result.bucketStarts.slice(0, bucketCount),
            series: series.map((entry) => ({
                ...entry,
                values: entry.values.slice(0, bucketCount),
            })),
            ...(omittedSeries > 0 ? { omittedSeries } : {}),
            ...(bucketCount < totalBuckets ? { omittedBuckets: totalBuckets - bucketCount } : {}),
            truncated: true,
        });
        let lo = 0;
        let hi = totalBuckets;
        let best = 0;
        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (jsonByteLength(build(mid)) <= maxBytes) {
                best = mid;
                lo = mid + 1;
            }
            else {
                hi = mid - 1;
            }
        }
        return build(best);
    }
    return {
        ...result,
        series,
        ...(omittedSeries > 0 ? { omittedSeries } : {}),
        truncated: true,
    };
}
function renderUsageReport(value, maxChars) {
    const subject = [
        value.projectId !== undefined ? `project ${value.projectId}` : undefined,
        value.agentProfileId !== undefined ? `profile ${value.agentProfileId}` : undefined,
        value.agentId !== undefined ? `agent ${value.agentId}` : undefined,
    ].filter((part) => part !== undefined);
    const window = [
        value.since !== undefined ? `since ${value.since}` : undefined,
        value.until !== undefined ? `until ${value.until}` : undefined,
        value.includeSubagents !== undefined
            ? `subagents ${value.includeSubagents ? 'included' : 'excluded'}`
            : undefined,
    ].filter((part) => part !== undefined);
    const lines = [
        `Omnara usage (${value.target}) in org ${value.orgId}${subject.length > 0 ? ` — ${subject.join(', ')}` : ''}${window.length > 0 ? ` [${window.join(', ')}]` : ''}:`,
        `Totals: ${value.totals.modelCalls} model call(s); ${value.totals.inputTokens} input tokens, ${value.totals.outputTokens} output tokens (cache read ${value.totals.cacheReadInputTokens}, cache write ${value.totals.cacheWriteInputTokens}; reasoning ${value.totals.reasoningOutputTokens}); $${value.totals.effectiveUsd} effective, $${value.totals.providerReportedUsd} provider-reported.`,
    ];
    if (value.byModel.length === 0) {
        lines.push('Models: none.');
    }
    else {
        lines.push(`Models (${value.byModel.length}${value.omittedModels !== undefined ? ` of ${value.byModel.length + value.omittedModels}` : ''}):`);
        for (const model of value.byModel) {
            const provider = model.providerConfigName.length > 0 ? ` in ${model.providerConfigName}` : '';
            lines.push(`- ${model.name || '(unnamed model)'}${provider}: ${model.modelCalls} call(s), ${model.inputTokens} input, ${model.outputTokens} output, $${model.effectiveUsd}`);
        }
    }
    if (value.omittedModels !== undefined) {
        lines.push(`(${value.omittedModels} more model row(s) omitted)`);
    }
    if (value.truncated)
        lines.push('Usage output truncated to fit maxResponseBytes.');
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderUsageTimeseries(value, maxChars) {
    const filters = [
        value.projectIds !== undefined ? `projects ${value.projectIds.length}` : undefined,
        value.agentProfileIds !== undefined ? `profiles ${value.agentProfileIds.length}` : undefined,
        value.includeSubagents !== undefined
            ? `subagents ${value.includeSubagents ? 'included' : 'excluded'}`
            : undefined,
        value.groupBy !== undefined
            ? `group by ${value.groupBy}${value.groupLimit !== undefined ? ` (limit ${value.groupLimit})` : ''}`
            : undefined,
    ].filter((part) => part !== undefined);
    const lines = [
        `Omnara usage timeseries in org ${value.orgId}: ${value.metric}, ${value.interval} buckets (${value.timezone})${filters.length > 0 ? ` [${filters.join(', ')}]` : ''}.`,
        `Window: ${value.bucketStarts.length} bucket(s)${value.bucketStarts[0] !== undefined ? ` from ${value.bucketStarts[0]}` : ''}; until ${value.windowUntil}; active agents ${value.activeAgents}.`,
        `Totals: ${value.totals.modelCalls} model call(s); ${value.totals.inputTokens} input tokens, ${value.totals.outputTokens} output tokens; $${value.totals.effectiveUsd} effective.`,
    ];
    if (value.series.length === 0) {
        lines.push('Series: none.');
    }
    else {
        lines.push(`Series (${value.series.length}${value.omittedSeries !== undefined ? ` of ${value.series.length + value.omittedSeries}` : ''}):`);
        for (const series of value.series) {
            const label = series.name ?? series.id ?? series.kind;
            const id = series.id !== undefined && series.name !== undefined ? ` (${series.id})` : '';
            lines.push(`- [${series.kind}] ${label}${id}: ${series.total}`);
        }
    }
    if (value.omittedSeries !== undefined) {
        lines.push(`(${value.omittedSeries} more series omitted)`);
    }
    if (value.omittedBuckets !== undefined) {
        lines.push(`(${value.omittedBuckets} trailing bucket(s) omitted)`);
    }
    if (value.truncated)
        lines.push('Usage output truncated to fit maxResponseBytes.');
    return renderTextBlock(lines.join('\n'), maxChars);
}
function usageTotalsSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            modelCalls: { type: 'number', required: true },
            inputTokens: { type: 'number', required: true },
            outputTokens: { type: 'number', required: true },
            cacheReadInputTokens: { type: 'number', required: true },
            cacheWriteInputTokens: { type: 'number', required: true },
            reasoningOutputTokens: { type: 'number', required: true },
            providerReportedUsd: { type: 'string', required: true },
            effectiveUsd: { type: 'string', required: true },
        },
    };
}
function usageReportSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            target: { type: 'string', enum: USAGE_TARGETS, required: true },
            view: { type: 'string', const: 'report', required: true },
            orgId: { type: 'string', required: true },
            projectId: { type: 'string' },
            agentProfileId: { type: 'string' },
            agentId: { type: 'string' },
            since: { type: 'string' },
            until: { type: 'string' },
            includeSubagents: { type: 'boolean' },
            totals: { ...usageTotalsSchema(), required: true },
            byModel: {
                type: 'array',
                required: true,
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string', required: true },
                        providerConfigName: { type: 'string', required: true },
                        providerModelSlug: { type: 'string' },
                        modelCalls: { type: 'number', required: true },
                        inputTokens: { type: 'number', required: true },
                        outputTokens: { type: 'number', required: true },
                        effectiveUsd: { type: 'string', required: true },
                    },
                },
            },
            omittedModels: { type: 'integer' },
            truncated: { type: 'boolean', required: true },
        },
    };
}
function usageTimeseriesSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            target: { type: 'string', const: 'org', required: true },
            view: { type: 'string', const: 'timeseries', required: true },
            orgId: { type: 'string', required: true },
            since: { type: 'string' },
            until: { type: 'string' },
            timezone: { type: 'string', required: true },
            interval: { type: 'string', enum: USAGE_INTERVALS, required: true },
            metric: { type: 'string', enum: USAGE_METRICS, required: true },
            groupBy: { type: 'string', enum: USAGE_GROUP_BY },
            groupLimit: { type: 'integer' },
            projectIds: { type: 'array', items: { type: 'string' } },
            agentProfileIds: { type: 'array', items: { type: 'string' } },
            includeSubagents: { type: 'boolean' },
            bucketStarts: { type: 'array', items: { type: 'string' }, required: true },
            windowUntil: { type: 'string', required: true },
            activeAgents: { type: 'integer', required: true },
            totals: { ...usageTotalsSchema(), required: true },
            series: {
                type: 'array',
                required: true,
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        kind: { type: 'string', enum: USAGE_SERIES_KINDS, required: true },
                        id: { type: 'string' },
                        name: { type: 'string' },
                        total: { type: 'number', required: true },
                        values: { type: 'array', items: { type: 'number' }, required: true },
                    },
                },
            },
            omittedSeries: { type: 'integer' },
            omittedBuckets: { type: 'integer' },
            truncated: { type: 'boolean', required: true },
        },
    };
}
/** Register the compact read-only omnara_usage tool and return its disposer. */
export function registerUsageTool(ctx, config, service) {
    const usageTool = defineTool({
        name: 'omnara_usage',
        ...presentersFor('omnara_usage', config.maxRenderTextChars),
        description: 'Read bounded Omnara model usage totals for a project, organization, agent profile, or agent (optional whole-UTC-hour since/until window), or an organization usage timeseries (`view: "timeseries"`) by hour/day/week/month with metric, timezone, and optional model/profile grouping.',
        parameters: {
            target: {
                type: 'string',
                enum: USAGE_TARGETS,
                required: true,
                description: 'Usage scope: project, org, agent_profile (needs agentProfileId), or agent (needs agentId).',
            },
            view: {
                type: 'string',
                enum: USAGE_VIEWS,
                description: 'report (default) returns totals and per-model rows; timeseries (target org only) returns bucketed series via getOrgUsageTimeseries.',
            },
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            agentProfileId: {
                type: 'string',
                description: 'Agent profile ID (aprf_...) for target agent_profile; rejected for other targets.',
            },
            agentId: {
                type: 'string',
                description: 'Agent ID (agt_...) for target agent; rejected for other targets.',
            },
            since: {
                type: 'string',
                description: 'Only tally model calls at or after this whole-UTC-hour ISO 8601 timestamp (e.g. 2026-01-01T00:00:00Z).',
            },
            until: {
                type: 'string',
                description: 'Only tally model calls before this whole-UTC-hour ISO 8601 timestamp; must be later than since.',
            },
            includeSubagents: {
                type: 'boolean',
                description: 'Also include subagents: report target agent_profile/agent, or timeseries with agentProfileIds.',
            },
            timezone: {
                type: 'string',
                description: 'Timeseries only: IANA time zone deciding bucket boundaries (whole-hour UTC offsets at bucket starts).',
            },
            interval: {
                type: 'string',
                enum: USAGE_INTERVALS,
                description: 'Timeseries bucket width: hour, day, week, or month (server chooses from window when omitted).',
            },
            metric: {
                type: 'string',
                enum: USAGE_METRICS,
                description: 'Timeseries metric: sum_tokens (default), sum_input_tokens, sum_output_tokens, sum_cost, or count_model_calls.',
            },
            groupBy: {
                type: 'string',
                enum: USAGE_GROUP_BY,
                description: 'Timeseries grouping: model or profile.',
            },
            groupLimit: {
                type: 'integer',
                description: 'Timeseries with groupBy: 1-100 groups kept as series; the rest fold into an other series.',
            },
            projectIds: {
                type: 'array',
                items: { type: 'string' },
                description: 'Org report only: limit to these project IDs (include_project_ids). Timeseries: project_ids filter.',
            },
            agentProfileIds: {
                type: 'array',
                items: { type: 'string' },
                description: 'Timeseries only: count top-level agents launched from these profile IDs; include their subagents when includeSubagents is true.',
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: { oneOf: [usageReportSchema(), usageTimeseriesSchema()] },
            render(_args, value) {
                const result = value;
                return result.view === 'timeseries'
                    ? renderUsageTimeseries(result, config.maxRenderTextChars)
                    : renderUsageReport(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const target = parseEnum(args.target, USAGE_TARGETS, 'target');
                if (target === undefined)
                    throw invalid('target is required.');
                const view = parseEnum(args.view, USAGE_VIEWS, 'view') ?? 'report';
                const agentProfileId = explicitId(args.agentProfileId, 'agentProfileId');
                const agentId = explicitId(args.agentId, 'agentId');
                const window = parseUsageWindow(args.since, args.until);
                const includeSubagents = parseBoolean(args.includeSubagents, 'includeSubagents');
                const interval = parseEnum(args.interval, USAGE_INTERVALS, 'interval');
                const metric = parseEnum(args.metric, USAGE_METRICS, 'metric');
                const groupBy = parseEnum(args.groupBy, USAGE_GROUP_BY, 'groupBy');
                const timezone = validateTimezone(args.timezone);
                const projectIds = parseIdArray(args.projectIds, 'projectIds');
                const agentProfileIds = parseIdArray(args.agentProfileIds, 'agentProfileIds');
                let groupLimit;
                if (args.groupLimit !== undefined) {
                    if (typeof args.groupLimit !== 'number' ||
                        !Number.isInteger(args.groupLimit) ||
                        args.groupLimit < 1 ||
                        args.groupLimit > MAX_USAGE_GROUP_LIMIT) {
                        throw invalid(`groupLimit must be an integer from 1 to ${MAX_USAGE_GROUP_LIMIT}.`);
                    }
                    groupLimit = args.groupLimit;
                }
                const timeseriesOnlyProvided = interval !== undefined ||
                    metric !== undefined ||
                    groupBy !== undefined ||
                    groupLimit !== undefined ||
                    timezone !== undefined ||
                    agentProfileIds !== undefined;
                if (view === 'report') {
                    if (timeseriesOnlyProvided) {
                        throw invalid('interval, metric, groupBy, groupLimit, timezone, and agentProfileIds are only supported with view "timeseries".');
                    }
                    if (groupLimit !== undefined && groupBy === undefined) {
                        throw invalid('groupLimit requires groupBy.');
                    }
                }
                else {
                    if (target !== 'org') {
                        throw invalid('view "timeseries" is only supported with target "org".');
                    }
                    if (groupLimit !== undefined && groupBy === undefined) {
                        throw invalid('groupLimit requires groupBy.');
                    }
                    if (args.projectId !== undefined) {
                        throw invalid('projectId is not supported with view "timeseries".');
                    }
                    if (agentProfileId !== undefined) {
                        throw invalid('agentProfileId is only supported with target "agent_profile".');
                    }
                    if (agentId !== undefined) {
                        throw invalid('agentId is only supported with target "agent".');
                    }
                    if (includeSubagents !== undefined && agentProfileIds === undefined) {
                        throw invalid('includeSubagents with view "timeseries" requires agentProfileIds.');
                    }
                }
                if (target === 'project') {
                    if (agentProfileId !== undefined)
                        throw invalid('agentProfileId is only supported with target "agent_profile".');
                    if (agentId !== undefined)
                        throw invalid('agentId is only supported with target "agent".');
                    if (includeSubagents !== undefined) {
                        throw invalid('includeSubagents is only supported for target "agent_profile" or "agent".');
                    }
                    if (projectIds !== undefined)
                        throw invalid('projectIds is only supported for target "org".');
                    if (agentProfileIds !== undefined) {
                        throw invalid('agentProfileIds is only supported with view "timeseries".');
                    }
                }
                else if (target === 'agent_profile') {
                    if (agentProfileId === undefined)
                        throw invalid('agentProfileId is required for target "agent_profile".');
                    if (agentId !== undefined)
                        throw invalid('agentId is only supported with target "agent".');
                    if (projectIds !== undefined)
                        throw invalid('projectIds is only supported for target "org".');
                    if (agentProfileIds !== undefined)
                        throw invalid('agentProfileIds is only supported with view "timeseries".');
                }
                else if (target === 'agent') {
                    if (agentId === undefined)
                        throw invalid('agentId is required for target "agent".');
                    if (agentProfileId !== undefined)
                        throw invalid('agentProfileId is only supported with target "agent_profile".');
                    if (projectIds !== undefined)
                        throw invalid('projectIds is only supported for target "org".');
                    if (agentProfileIds !== undefined)
                        throw invalid('agentProfileIds is only supported with view "timeseries".');
                }
                else if (target === 'org') {
                    if (args.projectId !== undefined)
                        throw invalid('projectId is only supported for project/agent_profile/agent targets.');
                    if (agentProfileId !== undefined)
                        throw invalid('agentProfileId is only supported with target "agent_profile".');
                    if (agentId !== undefined)
                        throw invalid('agentId is only supported with target "agent".');
                    if (view === 'report') {
                        if (includeSubagents !== undefined) {
                            throw invalid('includeSubagents is only supported for target "agent_profile" or "agent".');
                        }
                        if (agentProfileIds !== undefined) {
                            throw invalid('agentProfileIds is only supported with view "timeseries".');
                        }
                    }
                }
                const client = await service.resolveClient(ctx);
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                let orgId;
                let projectId;
                if (target === 'org') {
                    orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                }
                else {
                    const scope = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    orgId = scope.orgId;
                    projectId = scope.projectId;
                }
                if (view === 'timeseries') {
                    const response = await omnaraSdk.getOrgUsageTimeseries({
                        client,
                        path: { orgID: orgId },
                        query: {
                            ...(window.since !== undefined ? { since: window.since } : {}),
                            ...(window.until !== undefined ? { until: window.until } : {}),
                            ...(timezone !== undefined ? { timezone } : {}),
                            ...(interval !== undefined ? { interval } : {}),
                            ...(metric !== undefined ? { metric } : {}),
                            ...(groupBy !== undefined ? { group_by: groupBy } : {}),
                            ...(groupLimit !== undefined ? { group_limit: groupLimit } : {}),
                            ...(projectIds !== undefined ? { project_ids: projectIds } : {}),
                            ...(agentProfileIds !== undefined ? { agent_profile_ids: agentProfileIds } : {}),
                            ...(includeSubagents !== undefined ? { include_subagents: includeSubagents } : {}),
                        },
                        ...signalOption,
                    });
                    const data = response.data;
                    const rawBuckets = Array.isArray(data.bucket_starts) ? data.bucket_starts : [];
                    const bucketStarts = rawBuckets.map((entry) => redactSecrets(asString(entry)));
                    const rawSeries = Array.isArray(data.series) ? data.series : [];
                    const mappedSeries = rawSeries
                        .slice(0, MAX_USAGE_SERIES)
                        .map((entry) => {
                        const row = isPlainObject(entry) ? entry : {};
                        const kind = USAGE_SERIES_KINDS.includes(asString(row.kind))
                            ? asString(row.kind)
                            : 'other';
                        const rawValues = Array.isArray(row.values) ? row.values : [];
                        const values = bucketStarts.map((_bucket, index) => asNumber(rawValues[index]));
                        return {
                            kind,
                            ...(typeof row.id === 'string' ? { id: redactSecrets(row.id) } : {}),
                            ...(typeof row.name === 'string' ? { name: redactSecrets(row.name) } : {}),
                            total: asNumber(row.total),
                            values,
                        };
                    });
                    const omittedSeriesRaw = rawSeries.length > MAX_USAGE_SERIES ? rawSeries.length - MAX_USAGE_SERIES : 0;
                    const responseMetric = asString(data.metric);
                    const responseInterval = asString(data.interval);
                    const responseGroupBy = asString(data.group_by);
                    const result = {
                        target: 'org',
                        view: 'timeseries',
                        orgId: redactSecrets(orgId),
                        ...(window.since !== undefined ? { since: window.since } : {}),
                        ...(window.until !== undefined ? { until: window.until } : {}),
                        timezone: redactSecrets(asString(data.timezone) || timezone || 'UTC'),
                        interval: USAGE_INTERVALS.includes(responseInterval)
                            ? responseInterval
                            : (interval ?? 'day'),
                        metric: USAGE_METRICS.includes(responseMetric)
                            ? responseMetric
                            : (metric ?? 'sum_tokens'),
                        ...(USAGE_GROUP_BY.includes(responseGroupBy)
                            ? { groupBy: responseGroupBy }
                            : groupBy !== undefined
                                ? { groupBy }
                                : {}),
                        ...(groupLimit !== undefined ? { groupLimit } : {}),
                        ...(projectIds !== undefined ? { projectIds } : {}),
                        ...(agentProfileIds !== undefined ? { agentProfileIds } : {}),
                        ...(includeSubagents !== undefined ? { includeSubagents } : {}),
                        bucketStarts,
                        windowUntil: redactSecrets(asString(data.until)),
                        activeAgents: asNumber(data.active_agents),
                        totals: mapUsageTotals(data.totals),
                        series: mappedSeries,
                        ...(omittedSeriesRaw > 0 ? { omittedSeries: omittedSeriesRaw } : {}),
                        truncated: omittedSeriesRaw > 0,
                    };
                    return redactDeep(capTimeseriesResult(result, config.maxResponseBytes));
                }
                const baseQuery = {
                    ...(window.since !== undefined ? { since: window.since } : {}),
                    ...(window.until !== undefined ? { until: window.until } : {}),
                };
                let rawReport;
                let resultBase;
                if (target === 'project') {
                    const response = await omnaraSdk.getProjectUsage({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: baseQuery,
                        ...signalOption,
                    });
                    rawReport = response.data;
                    resultBase = {
                        target: 'project',
                        view: 'report',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        ...(window.since !== undefined ? { since: window.since } : {}),
                        ...(window.until !== undefined ? { until: window.until } : {}),
                    };
                }
                else if (target === 'org') {
                    const response = await omnaraSdk.getOrgUsage({
                        client,
                        path: { orgID: orgId },
                        query: {
                            ...baseQuery,
                            ...(projectIds !== undefined ? { include_project_ids: projectIds } : {}),
                        },
                        ...signalOption,
                    });
                    rawReport = response.data;
                    resultBase = {
                        target: 'org',
                        view: 'report',
                        orgId: redactSecrets(orgId),
                        ...(window.since !== undefined ? { since: window.since } : {}),
                        ...(window.until !== undefined ? { until: window.until } : {}),
                    };
                }
                else if (target === 'agent_profile') {
                    const response = await omnaraSdk.getAgentProfileUsage({
                        client,
                        path: {
                            orgID: orgId,
                            projectID: projectId,
                            agentProfileID: agentProfileId,
                        },
                        query: {
                            ...baseQuery,
                            ...(includeSubagents !== undefined
                                ? { include_subagents: includeSubagents }
                                : {}),
                        },
                        ...signalOption,
                    });
                    rawReport = response.data;
                    resultBase = {
                        target: 'agent_profile',
                        view: 'report',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentProfileId: redactSecrets(agentProfileId),
                        ...(window.since !== undefined ? { since: window.since } : {}),
                        ...(window.until !== undefined ? { until: window.until } : {}),
                        ...(includeSubagents !== undefined ? { includeSubagents } : {}),
                    };
                }
                else {
                    const response = await omnaraSdk.getAgentUsage({
                        client,
                        path: {
                            orgID: orgId,
                            projectID: projectId,
                            agentID: agentId,
                        },
                        query: {
                            ...baseQuery,
                            ...(includeSubagents !== undefined
                                ? { include_subagents: includeSubagents }
                                : {}),
                        },
                        ...signalOption,
                    });
                    rawReport = response.data;
                    resultBase = {
                        target: 'agent',
                        view: 'report',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        ...(window.since !== undefined ? { since: window.since } : {}),
                        ...(window.until !== undefined ? { until: window.until } : {}),
                        ...(includeSubagents !== undefined ? { includeSubagents } : {}),
                    };
                }
                const report = isPlainObject(rawReport) ? rawReport : {};
                const rawModels = Array.isArray(report.by_model) ? report.by_model : [];
                const byModel = rawModels.slice(0, MAX_USAGE_MODELS).map(mapUsageModel);
                const omittedModels = rawModels.length > MAX_USAGE_MODELS ? rawModels.length - MAX_USAGE_MODELS : 0;
                const result = {
                    ...resultBase,
                    totals: mapUsageTotals(report.totals),
                    byModel,
                    ...(omittedModels > 0 ? { omittedModels } : {}),
                    truncated: omittedModels > 0,
                };
                return redactDeep(capReportResult(result, config.maxResponseBytes));
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(usageTool);
}
//# sourceMappingURL=usage.js.map