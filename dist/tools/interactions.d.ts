import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
declare const INTERACTION_STATES: readonly ["open", "resolved", "canceled"];
declare const INTERACTION_KINDS: readonly ["permission", "question"];
type InteractionState = (typeof INTERACTION_STATES)[number];
type InteractionKind = (typeof INTERACTION_KINDS)[number];
interface InteractionAnswerSummary {
    optionIndices: number[];
    text?: string;
}
interface InteractionQuestionSummary {
    prompt: string;
    multiple?: boolean;
    options: Array<{
        label: string;
        allowsText?: boolean;
    }>;
    omittedOptions?: number;
}
interface InteractionFormSummary {
    title: string;
    context?: Array<{
        label: string;
        value: string;
    }>;
    omittedContext?: number;
    questions: InteractionQuestionSummary[];
    omittedQuestions?: number;
    omittedOptions?: number;
}
interface InteractionResolutionSummary {
    answers: InteractionAnswerSummary[];
    omittedAnswers?: number;
}
interface InteractionSummary {
    id: string;
    orgId: string;
    projectId: string;
    agentId: string;
    toolCallId: string;
    toolName?: string;
    agentName?: string;
    subagentKey?: string;
    interactionKind: InteractionKind;
    state: InteractionState;
    request: InteractionFormSummary;
    resolution?: InteractionResolutionSummary;
    resolvedByInputId?: string;
    resolvedByActorId?: string;
    createdAt: string;
    resolvedAt?: string;
}
export declare function mapInteraction(raw: unknown, maxBytes: number): InteractionSummary;
/** Register the Batch 4 interactions tool and return its disposer. */
export declare function registerInteractionTools(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=interactions.d.ts.map