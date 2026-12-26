import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
declare const USAGE_TARGETS: readonly ["project", "org", "agent_profile", "agent"];
declare const USAGE_INTERVALS: readonly ["hour", "day", "week", "month"];
declare const USAGE_METRICS: readonly ["sum_tokens", "sum_input_tokens", "sum_output_tokens", "sum_cost", "count_model_calls"];
declare const USAGE_GROUP_BY: readonly ["model", "profile"];
declare const USAGE_SERIES_KINDS: readonly ["all", "model", "profile", "no_profile", "other"];
type UsageTarget = (typeof USAGE_TARGETS)[number];
type UsageInterval = (typeof USAGE_INTERVALS)[number];
type UsageMetric = (typeof USAGE_METRICS)[number];
type UsageGroupBy = (typeof USAGE_GROUP_BY)[number];
type UsageSeriesKind = (typeof USAGE_SERIES_KINDS)[number];
export interface UsageTotalsSummary {
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheWriteInputTokens: number;
    reasoningOutputTokens: number;
    providerReportedUsd: string;
    effectiveUsd: string;
}
export interface UsageModelSummary {
    name: string;
    providerConfigName: string;
    providerModelSlug?: string;
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    effectiveUsd: string;
}
export interface UsageReportResult {
    target: Exclude<UsageTarget, 'org'> | 'org';
    view: 'report';
    orgId: string;
    projectId?: string;
    agentProfileId?: string;
    agentId?: string;
    since?: string;
    until?: string;
    includeSubagents?: boolean;
    totals: UsageTotalsSummary;
    byModel: UsageModelSummary[];
    omittedModels?: number;
    truncated: boolean;
}
export interface UsageSeriesSummary {
    kind: UsageSeriesKind;
    id?: string;
    name?: string;
    total: number;
    values: number[];
}
export interface UsageTimeseriesResult {
    target: 'org';
    view: 'timeseries';
    orgId: string;
    since?: string;
    until?: string;
    timezone: string;
    interval: UsageInterval;
    metric: UsageMetric;
    groupBy?: UsageGroupBy;
    groupLimit?: number;
    projectIds?: string[];
    agentProfileIds?: string[];
    includeSubagents?: boolean;
    bucketStarts: string[];
    windowUntil: string;
    activeAgents: number;
    totals: UsageTotalsSummary;
    series: UsageSeriesSummary[];
    omittedSeries?: number;
    omittedBuckets?: number;
    truncated: boolean;
}
export declare function mapUsageTotals(raw: unknown): UsageTotalsSummary;
/** Register the compact read-only omnara_usage tool and return its disposer. */
export declare function registerUsageTool(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=usage.d.ts.map