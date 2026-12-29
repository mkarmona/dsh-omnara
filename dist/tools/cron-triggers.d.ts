import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
export declare const MAX_CRON_PREVIEW_BYTES = 512;
export declare const MAX_CRON_FAILURE_TEXT_BYTES = 512;
/**
 * Outbound cap on canonical-JSON UTF-8 bytes for integration target `settings`
 * (64 KiB, matching the repo's other 64 KiB text/template bounds). Server-side
 * schema validation still owns per-integration field semantics.
 */
export declare const MAX_INTEGRATION_SETTINGS_BYTES = 65536;
export type CronTriggerTargetSummary = {
    type: 'agent';
    agentId: string;
    deliveryMode?: 'queued' | 'steering';
} | {
    type: 'profile';
    agentProfileId: string;
} | {
    type: 'integration';
    integrationId: string;
    settingsPreview: string;
    settingsTruncated: boolean;
} | {
    type: 'unknown';
};
export interface CronFailureReportSummary {
    message: string;
    willRetry: boolean;
    failedAt: string;
    code?: string;
}
export interface CronLastRunSummary {
    state: 'queued' | 'processing' | 'completed' | 'failed';
    createdAt: string;
    updatedAt: string;
    failureMessage: string | null;
}
export interface CronTriggerRow {
    id: string;
    name: string;
    target: CronTriggerTargetSummary;
    cron: string;
    timezone: string;
    enabled: boolean;
    messageTemplatePreview?: string;
    messageTemplateTruncated: boolean;
    lastFiredAt: string | null;
    nextFireAt: string | null;
    failureReport: CronFailureReportSummary | null;
    lastRun: CronLastRunSummary | null;
    createdAt: string;
    updatedAt: string;
}
export type CronTriggersResult = {
    action: 'list';
    orgId: string;
    projectId: string;
    items: CronTriggerRow[];
    nextCursor: string | null;
    truncated: boolean;
    rowsDropped: boolean;
} | {
    action: 'get';
    orgId: string;
    projectId: string;
    trigger: CronTriggerRow;
    truncated: boolean;
} | {
    action: 'create';
    orgId: string;
    projectId: string;
    trigger: CronTriggerRow;
    idempotencyKey: string;
} | {
    action: 'update';
    orgId: string;
    projectId: string;
    trigger: CronTriggerRow;
} | {
    action: 'delete';
    orgId: string;
    projectId: string;
    cronTriggerId: string;
    deleted: true;
} | {
    action: 'run';
    orgId: string;
    projectId: string;
    cronTriggerId: string;
    agentId: string | null;
    agentIdKind: 'agent' | 'integration' | 'unknown';
    idempotencyKey: string;
};
/** Map one SDK CronTrigger into a bounded, schema-stable row (redaction is applied to the final result). */
export declare function mapCronTrigger(raw: unknown): CronTriggerRow;
/** Register the omnara_cron_triggers tool (list, get, create, update, delete, run). */
export declare function registerCronTriggerTools(ctx: Context, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=cron-triggers.d.ts.map