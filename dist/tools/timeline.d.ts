import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { OmnaraInvalidArgumentError } from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import type { TimelineEvent } from '../event-projection.js';
declare const TIMELINE_VIEWS: readonly ["events", "turns", "turn_events"];
type TimelineView = (typeof TIMELINE_VIEWS)[number];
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
    view: TimelineView;
    orgId: string;
    projectId: string;
    agentId: string;
    events: TimelineEvent[];
    turns?: TimelineTurnSummary[];
    nextAfterSequence?: number;
    nextBeforeSequence?: number | null;
    nextBeforeTurnSequence?: number | null;
    hasMore: boolean;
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
/** Render one timeline event as a bounded bullet line shared by timeline and wait views. */
export declare function renderEventLine(event: TimelineEvent): string;
export declare function renderTimeline(value: TimelineReadResult, maxChars: number): RenderBlock[];
export declare function capTimelineResult(result: TimelineReadResult, maxBytes: number, context: {
    afterSequence?: number;
    beforeSequence?: number;
}): TimelineReadResult;
/** Register the Batch 3 timeline read tool and return its disposer. */
export declare function registerTimelineTool(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=timeline.d.ts.map