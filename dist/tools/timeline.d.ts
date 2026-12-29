import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { OmnaraInvalidArgumentError } from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import type { TimelineEvent } from '../event-projection.js';
import type { TimelineScanDirection, TimelineScanStopReason } from './timeline-filter.js';
declare const TIMELINE_VIEWS: readonly ["events", "messages", "turns", "turn_events", "event", "trace"];
declare const TRACE_VARIANTS: readonly ["otel", "langfuse", "braintrust", "langsmith"];
type TimelineView = (typeof TIMELINE_VIEWS)[number];
export type TimelineTraceVariant = (typeof TRACE_VARIANTS)[number];
export interface TimelineTurnSummary {
    id: string;
    turnSequence: number;
    eventCount: number;
    startedAt: string;
    updatedAt: string;
    openingEventCount: number;
    latestEvent?: TimelineEvent;
    latestSemanticEvent?: TimelineEvent;
}
export interface TimelineReadResult {
    view: Exclude<TimelineView, 'trace'>;
    orgId: string;
    projectId: string;
    agentId: string;
    events: TimelineEvent[];
    turns?: TimelineTurnSummary[];
    nextAfterSequence?: number | null;
    nextBeforeSequence?: number | null;
    nextBeforeTurnSequence?: number | null;
    hasMore: boolean;
    truncated: boolean;
    /** Scan metadata, present only on filtered reads (`messages` / `eventKinds` / `contains`). */
    latestOverallSequence?: number | null;
    scannedEvents?: number;
    scannedPages?: number;
    partial?: boolean;
    stopReason?: TimelineScanStopReason;
}
/** Bounded, redacted projection of one SDK `OtelTrace` for a turn. */
export interface TimelineTraceResult {
    view: 'trace';
    orgId: string;
    projectId: string;
    agentId: string;
    turnId: string;
    variant?: TimelineTraceVariant;
    resourceSpanCount: number;
    spanCount: number;
    trace: string;
    truncated: boolean;
}
export declare function invalidArgument(message: string): OmnaraInvalidArgumentError;
export declare function requireId(value: string | undefined, label: string): string;
export declare function parseNonNegativeSequence(value: unknown, label: string): number | undefined;
export declare function timelineEventSchema(): {
    readonly type: "object";
    readonly additionalProperties: false;
    readonly properties: {
        readonly id: {
            readonly type: "string";
            readonly required: true;
        };
        readonly sequence: {
            readonly type: "integer";
            readonly required: true;
        };
        readonly eventKind: {
            readonly type: "string";
            readonly enum: readonly ["agent_input", "model_output", "tool_result", "context_checkpoint"];
            readonly required: true;
        };
        readonly agentId: {
            readonly type: "string";
            readonly required: true;
        };
        readonly turnId: {
            readonly type: "string";
        };
        readonly turnSequence: {
            readonly type: "integer";
        };
        readonly createdAt: {
            readonly type: "string";
            readonly required: true;
        };
        readonly text: {
            readonly type: "string";
            readonly required: true;
        };
        readonly reasoning: {
            readonly type: "string";
        };
        readonly truncated: {
            readonly type: "boolean";
            readonly required: true;
        };
        readonly artifactId: {
            readonly type: "string";
        };
        readonly blockCount: {
            readonly type: "integer";
            readonly required: true;
        };
        readonly toolCallId: {
            readonly type: "string";
        };
        readonly toolOutcome: {
            readonly type: "string";
        };
        readonly inputKind: {
            readonly type: "string";
        };
    };
};
export declare function previewLine(text: string, maxChars?: number): string;
/** Crisp pointer from a compact multi-event row/overview to the full-event view. */
export declare function fullEventHint(sequence: number): string;
export declare function compactPreviewShortened(text: string): boolean;
/** Render one compact timeline event bullet for multi-event lists and wait summaries. */
export declare function renderEventLine(event: TimelineEvent): string;
/**
 * Render one full event preserving real newlines/Markdown. Used for the event
 * view and single-event reads (limit 1 / single settled wait); bounded only by
 * the projected maxEventTextBytes safety ceiling, never by the compact 400-char
 * preview or the multi-item maxRenderTextChars list budget.
 */
export declare function renderSingleEvent(event: TimelineEvent): string;
/** Durable saved-event sequences actually delivered for the requested agent. */
export declare function deliveredSavedSequences(events: readonly TimelineEvent[], agentId: string): number[];
export declare function renderTimeline(value: TimelineReadResult | TimelineTraceResult, maxChars: number, filterSummary?: string): RenderBlock[];
export declare function capTimelineResult(result: TimelineReadResult, maxBytes: number, context: {
    afterSequence?: number;
    beforeSequence?: number;
}): TimelineReadResult;
/** Trim a filtered result to maxResponseBytes while preserving scan metadata and a gap-free cursor. */
export declare function capFilteredResult(result: TimelineReadResult, maxBytes: number, direction: TimelineScanDirection, startCursor: number): TimelineReadResult;
/** Register the Batch 3 timeline read tool and return its disposer. */
export declare function registerTimelineTool(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=timeline.d.ts.map