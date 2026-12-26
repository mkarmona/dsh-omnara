import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { jsonByteLength, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { fitSerializedString } from '../response-budget.js';
import { presentersFor } from '../presentation.js';
import { MUTATION_TIMEOUT_MS, OmnaraInvalidArgumentError, READ_TIMEOUT_MS, assertNotAborted, explicitId, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
const INTERACTION_ACTIONS = ['list', 'resolve'];
const INTERACTION_STATES = ['open', 'resolved', 'canceled'];
const INTERACTION_KINDS = ['permission', 'question'];
const MAX_FORM_CONTEXT_ITEMS = 20;
const MAX_FORM_QUESTIONS = 20;
const MAX_FORM_OPTIONS = 20;
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function asString(value) {
    return typeof value === 'string' ? value : undefined;
}
function boundText(value, maxBytes) {
    return truncateToBytes(redactSecrets(value), maxBytes).text;
}
function mapState(value) {
    if (value === 'resolved' || value === 'canceled' || value === 'open')
        return value;
    return 'open';
}
function mapKind(value) {
    return value === 'question' ? 'question' : 'permission';
}
function mapAnswer(raw, maxBytes) {
    if (!isRecord(raw) || !Array.isArray(raw.option_indices))
        return undefined;
    const optionIndices = raw.option_indices.filter((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && Number.isSafeInteger(entry));
    const text = asString(raw.text);
    return {
        optionIndices,
        ...(text !== undefined ? { text: boundText(text, maxBytes) } : {}),
    };
}
function mapForm(raw, maxBytes) {
    const form = isRecord(raw) ? raw : {};
    const rawContext = Array.isArray(form.context) ? form.context : [];
    const omittedContext = rawContext.length > MAX_FORM_CONTEXT_ITEMS
        ? rawContext.length - MAX_FORM_CONTEXT_ITEMS
        : undefined;
    const context = rawContext
        .slice(0, MAX_FORM_CONTEXT_ITEMS)
        .flatMap((item) => {
        if (!isRecord(item))
            return [];
        const label = asString(item.label);
        const value = asString(item.value);
        if (label === undefined || value === undefined)
            return [];
        return [{ label: boundText(label, maxBytes), value: boundText(value, maxBytes) }];
    });
    const rawQuestions = Array.isArray(form.questions) ? form.questions : [];
    const omittedQuestions = rawQuestions.length > MAX_FORM_QUESTIONS
        ? rawQuestions.length - MAX_FORM_QUESTIONS
        : undefined;
    const questions = rawQuestions
        .slice(0, MAX_FORM_QUESTIONS)
        .flatMap((item) => {
        if (!isRecord(item))
            return [];
        const rawOptions = Array.isArray(item.options) ? item.options : [];
        const omittedOptions = rawOptions.length > MAX_FORM_OPTIONS
            ? rawOptions.length - MAX_FORM_OPTIONS
            : undefined;
        const options = rawOptions.slice(0, MAX_FORM_OPTIONS).flatMap((option) => {
            if (!isRecord(option))
                return [];
            const label = asString(option.label);
            if (label === undefined)
                return [];
            return [
                {
                    label: boundText(label, maxBytes),
                    ...(typeof option.allows_text === 'boolean' ? { allowsText: option.allows_text } : {}),
                },
            ];
        });
        return [
            {
                prompt: boundText(asString(item.prompt) ?? '', maxBytes),
                ...(typeof item.multiple === 'boolean' ? { multiple: item.multiple } : {}),
                options,
                ...(omittedOptions !== undefined ? { omittedOptions } : {}),
            },
        ];
    });
    return {
        title: boundText(asString(form.title) ?? '', maxBytes),
        ...(context.length > 0 ? { context } : {}),
        ...(omittedContext !== undefined ? { omittedContext } : {}),
        questions,
        ...(omittedQuestions !== undefined ? { omittedQuestions } : {}),
    };
}
function mapResolution(raw, maxBytes) {
    if (!isRecord(raw) || !Array.isArray(raw.answers))
        return undefined;
    const omittedAnswers = raw.answers.length > MAX_FORM_QUESTIONS
        ? raw.answers.length - MAX_FORM_QUESTIONS
        : undefined;
    return {
        answers: raw.answers
            .slice(0, MAX_FORM_QUESTIONS)
            .map((item) => mapAnswer(item, maxBytes))
            .filter((item) => item !== undefined),
        ...(omittedAnswers !== undefined ? { omittedAnswers } : {}),
    };
}
function interactionWasCapped(raw) {
    if (!isRecord(raw))
        return false;
    const request = isRecord(raw.request) ? raw.request : {};
    const context = Array.isArray(request.context) ? request.context.length : 0;
    if (context > MAX_FORM_CONTEXT_ITEMS)
        return true;
    const questions = Array.isArray(request.questions) ? request.questions : [];
    if (questions.length > MAX_FORM_QUESTIONS)
        return true;
    for (const question of questions) {
        if (isRecord(question) &&
            Array.isArray(question.options) &&
            question.options.length > MAX_FORM_OPTIONS) {
            return true;
        }
    }
    const resolution = isRecord(raw.resolution) ? raw.resolution : {};
    const answers = Array.isArray(resolution.answers) ? resolution.answers.length : 0;
    return answers > MAX_FORM_QUESTIONS;
}
export function mapInteraction(raw, maxBytes) {
    const source = isRecord(raw) ? raw : {};
    const toolName = asString(source.tool_name);
    const agentName = asString(source.agent_name);
    const subagentKey = asString(source.subagent_key);
    const resolvedByInputId = asString(source.resolved_by_input_id);
    const resolvedByActorId = asString(source.resolved_by_actor_id);
    const resolvedAt = asString(source.resolved_at);
    const resolution = mapResolution(source.resolution, maxBytes);
    return {
        id: boundText(asString(source.id) ?? '', maxBytes),
        orgId: boundText(asString(source.org_id) ?? '', maxBytes),
        projectId: boundText(asString(source.project_id) ?? '', maxBytes),
        agentId: boundText(asString(source.agent_id) ?? '', maxBytes),
        toolCallId: boundText(asString(source.tool_call_id) ?? '', maxBytes),
        ...(toolName !== undefined ? { toolName: boundText(toolName, maxBytes) } : {}),
        ...(agentName !== undefined ? { agentName: boundText(agentName, maxBytes) } : {}),
        ...(subagentKey !== undefined ? { subagentKey: boundText(subagentKey, maxBytes) } : {}),
        interactionKind: mapKind(source.interaction_kind),
        state: mapState(source.state),
        request: mapForm(source.request, maxBytes),
        ...(resolution !== undefined ? { resolution } : {}),
        ...(resolvedByInputId !== undefined
            ? { resolvedByInputId: boundText(resolvedByInputId, maxBytes) }
            : {}),
        ...(resolvedByActorId !== undefined
            ? { resolvedByActorId: boundText(resolvedByActorId, maxBytes) }
            : {}),
        createdAt: boundText(asString(source.created_at) ?? '', maxBytes),
        ...(resolvedAt !== undefined ? { resolvedAt: boundText(resolvedAt, maxBytes) } : {}),
    };
}
function capListResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let kept = [...result.interactions];
    const build = (items) => ({
        ...result,
        interactions: items,
        nextCursor: null,
        truncated: true,
    });
    while (kept.length > 0 && jsonByteLength(build(kept)) > maxBytes) {
        kept = kept.slice(0, -1);
    }
    return build(kept);
}
function capResolveResult(result, maxBytes) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    let interaction = result.interaction;
    const build = (candidate) => ({
        ...result,
        interaction: candidate,
        truncated: true,
    });
    const fitsInteraction = (candidate) => jsonByteLength(build(candidate)) <= maxBytes;
    const fits = () => fitsInteraction(interaction);
    let omittedAnswers = interaction.resolution?.omittedAnswers ?? 0;
    const withResolution = (resolution) => ({
        answers: resolution.answers,
        ...(omittedAnswers > 0 ? { omittedAnswers } : {}),
    });
    while (!fits() && interaction.resolution !== undefined && interaction.resolution.answers.length > 0) {
        omittedAnswers += 1;
        interaction = {
            ...interaction,
            resolution: withResolution({
                answers: interaction.resolution.answers.slice(0, -1),
            }),
        };
    }
    if (!fits() && interaction.resolution !== undefined && omittedAnswers === 0) {
        const { resolution: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.request.context !== undefined) {
        const omittedContext = (interaction.request.omittedContext ?? 0) + interaction.request.context.length;
        const { context: _dropped, ...restRequest } = interaction.request;
        interaction = {
            ...interaction,
            request: { ...restRequest, ...(omittedContext > 0 ? { omittedContext } : {}) },
        };
    }
    if (!fits() && interaction.resolvedAt !== undefined) {
        const { resolvedAt: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.resolvedByActorId !== undefined) {
        const { resolvedByActorId: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.resolvedByInputId !== undefined) {
        const { resolvedByInputId: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.subagentKey !== undefined) {
        const { subagentKey: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.agentName !== undefined) {
        const { agentName: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    if (!fits() && interaction.toolName !== undefined) {
        const { toolName: _dropped, ...rest } = interaction;
        interaction = rest;
    }
    while (!fits() && interaction.request.questions.length > 0) {
        const questions = interaction.request.questions;
        const dropped = questions[questions.length - 1];
        const omittedQuestions = (interaction.request.omittedQuestions ?? 0) + 1;
        const hiddenOptions = dropped
            ? dropped.options.length + (dropped.omittedOptions ?? 0)
            : 0;
        const omittedOptions = hiddenOptions > 0
            ? (interaction.request.omittedOptions ?? 0) + hiddenOptions
            : interaction.request.omittedOptions;
        interaction = {
            ...interaction,
            request: {
                ...interaction.request,
                questions: questions.slice(0, -1),
                ...(omittedQuestions > 0 ? { omittedQuestions } : {}),
                ...(omittedOptions !== undefined ? { omittedOptions } : {}),
            },
        };
    }
    while (!fits() && interaction.request.title.length > 0) {
        const fitted = fitSerializedString(interaction.request.title, (title) => fitsInteraction({
            ...interaction,
            request: { ...interaction.request, title },
        }));
        if (fitted === undefined) {
            interaction = {
                ...interaction,
                request: {
                    ...interaction.request,
                    title: interaction.request.title.slice(0, -1),
                },
            };
        }
        else if (fitted === interaction.request.title) {
            break;
        }
        else {
            interaction = {
                ...interaction,
                request: { ...interaction.request, title: fitted },
            };
        }
    }
    return build(interaction);
}
function answerSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            optionIndices: { type: 'array', items: { type: 'integer' }, required: true },
            text: { type: 'string' },
        },
    };
}
function interactionSummarySchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            id: { type: 'string', required: true },
            orgId: { type: 'string', required: true },
            projectId: { type: 'string', required: true },
            agentId: { type: 'string', required: true },
            toolCallId: { type: 'string', required: true },
            toolName: { type: 'string' },
            agentName: { type: 'string' },
            subagentKey: { type: 'string' },
            interactionKind: { type: 'string', enum: [...INTERACTION_KINDS], required: true },
            state: { type: 'string', enum: [...INTERACTION_STATES], required: true },
            request: {
                type: 'object',
                additionalProperties: false,
                required: true,
                properties: {
                    title: { type: 'string', required: true },
                    context: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                label: { type: 'string', required: true },
                                value: { type: 'string', required: true },
                            },
                        },
                    },
                    omittedContext: { type: 'integer' },
                    omittedQuestions: { type: 'integer' },
                    omittedOptions: { type: 'integer' },
                    questions: {
                        type: 'array',
                        required: true,
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                prompt: { type: 'string', required: true },
                                multiple: { type: 'boolean' },
                                options: {
                                    type: 'array',
                                    required: true,
                                    items: {
                                        type: 'object',
                                        additionalProperties: false,
                                        properties: {
                                            label: { type: 'string', required: true },
                                            allowsText: { type: 'boolean' },
                                        },
                                    },
                                },
                                omittedOptions: { type: 'integer' },
                            },
                        },
                    },
                },
            },
            resolution: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    answers: { type: 'array', required: true, items: answerSchema() },
                    omittedAnswers: { type: 'integer' },
                },
            },
            resolvedByInputId: { type: 'string' },
            resolvedByActorId: { type: 'string' },
            createdAt: { type: 'string', required: true },
            resolvedAt: { type: 'string' },
        },
    };
}
function contextHidden(request) {
    return (request.omittedContext ?? 0) + (request.context?.length ?? 0);
}
function questionsHidden(request, renderedQuestions) {
    return (request.omittedQuestions ?? 0) + Math.max(0, request.questions.length - renderedQuestions);
}
function optionsOmitted(request) {
    return ((request.omittedOptions ?? 0) +
        request.questions.reduce((total, question) => total + (question.omittedOptions ?? 0), 0));
}
function renderList(value, maxChars) {
    const lines = [
        `Omnara ${value.source} interactions in project ${value.projectId}${value.agentId ? ` for agent ${value.agentId}${value.includeSubagents === false ? ' (excluding subagents)' : value.includeSubagents ? ' (including subagents)' : ''}` : ''} (${value.interactions.length}):`,
    ];
    if (value.interactions.length === 0)
        lines.push('No interactions found.');
    for (const interaction of value.interactions) {
        const request = interaction.request;
        const title = request.title.length > 0
            ? ` — ${request.title}`
            : '';
        lines.push(`- [${interaction.state}] ${interaction.interactionKind} ${interaction.id} for ${interaction.agentId}${title}`);
        const hiddenContext = contextHidden(request);
        if (hiddenContext > 0) {
            lines.push(`  (${hiddenContext} more context items omitted)`);
        }
        const openQuestion = interaction.state === 'open' ? request.questions[0] : undefined;
        if (openQuestion !== undefined) {
            const options = openQuestion.options
                .map((option, optionIndex) => `${optionIndex}=${option.label}`)
                .join(' | ');
            lines.push(`  Q: ${openQuestion.prompt} [${options}]`);
            if ((openQuestion.omittedOptions ?? 0) > 0) {
                lines.push(`  (${openQuestion.omittedOptions} more options omitted)`);
            }
        }
        else {
            const hiddenOptions = optionsOmitted(request);
            if (hiddenOptions > 0) {
                lines.push(`  (${hiddenOptions} more options omitted)`);
            }
        }
        const hiddenQuestions = questionsHidden(request, openQuestion !== undefined ? 1 : 0);
        if (hiddenQuestions > 0) {
            lines.push(`  (${hiddenQuestions} more questions omitted)`);
        }
        if (interaction.resolution !== undefined) {
            const hiddenAnswers = (interaction.resolution.omittedAnswers ?? 0) +
                interaction.resolution.answers.length;
            if (hiddenAnswers > 0) {
                lines.push(`  (${hiddenAnswers} more answers omitted)`);
            }
        }
    }
    if (value.truncated) {
        lines.push('Output truncated by maxResponseBytes; narrow the request with limit or filters.');
    }
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_interactions', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function renderResolve(value, maxChars) {
    const interaction = value.interaction;
    const request = interaction.request;
    const lines = [
        `Resolved Omnara interaction ${value.interactionId} (${interaction.state}) for agent ${value.agentId}.`,
        `Form: ${request.title || interaction.interactionKind}`,
    ];
    const hiddenContext = contextHidden(request);
    if (hiddenContext > 0) {
        lines.push(`(${hiddenContext} more context items omitted)`);
    }
    const hiddenQuestions = questionsHidden(request, 0);
    if (hiddenQuestions > 0) {
        lines.push(`(${hiddenQuestions} more questions omitted)`);
    }
    const hiddenOptions = optionsOmitted(request);
    if (hiddenOptions > 0) {
        lines.push(`(${hiddenOptions} more options omitted)`);
    }
    if (interaction.resolution !== undefined) {
        if ((interaction.resolution.omittedAnswers ?? 0) > 0) {
            lines.push(`(${interaction.resolution.omittedAnswers} more answers omitted)`);
        }
        interaction.resolution.answers.forEach((answer, answerIndex) => {
            const question = request.questions[answerIndex] ??
                (request.questions.length === 1
                    ? request.questions[0]
                    : undefined);
            const choice = (() => {
                if (answer.optionIndices.length === 0)
                    return '(no options selected)';
                const labels = [];
                const missing = [];
                for (const optionIndex of answer.optionIndices) {
                    const label = question?.options[optionIndex]?.label;
                    if (label !== undefined && label.length > 0) {
                        if (!labels.includes(label))
                            labels.push(label);
                    }
                    else if (!missing.includes(optionIndex)) {
                        missing.push(optionIndex);
                    }
                }
                if (labels.length === 0) {
                    return `option ${missing.join(', ')} (label unavailable)`;
                }
                if (missing.length > 0) {
                    return `${labels.join(', ')}, option ${missing.join(', ')}`;
                }
                return labels.join(', ');
            })();
            const textPart = answer.text !== undefined && answer.text.length > 0 ? ` — "${answer.text}"` : '';
            lines.push(`Answer ${answerIndex + 1}: ${choice}${textPart}`);
        });
    }
    if (value.truncated)
        lines.push('Output truncated by maxResponseBytes.');
    return renderTextBlock(lines.join('\n'), maxChars);
}
function parseAction(args) {
    if (args.action === 'list' || args.action === 'resolve')
        return args.action;
    throw invalid('action must be "list" or "resolve".');
}
function parseStateFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'string' && INTERACTION_STATES.includes(value)) {
        return value;
    }
    throw invalid('state must be open, resolved, or canceled.');
}
function parseKindFilter(value) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'string' && INTERACTION_KINDS.includes(value)) {
        return value;
    }
    throw invalid('interactionKind must be permission or question.');
}
function parseAnswers(value) {
    if (!Array.isArray(value)) {
        throw invalid('answers must be an array of answer objects for resolve.');
    }
    return value.map((item, index) => {
        if (!isRecord(item)) {
            throw invalid(`answers[${index}] must be an object with optionIndices.`);
        }
        const indices = item.optionIndices;
        if (!Array.isArray(indices)) {
            throw invalid(`answers[${index}].optionIndices must be an array of non-negative integers.`);
        }
        const optionIndices = indices.map((entry, optionIndex) => {
            if (typeof entry !== 'number' ||
                !Number.isInteger(entry) ||
                entry < 0 ||
                !Number.isSafeInteger(entry)) {
                throw invalid(`answers[${index}].optionIndices[${optionIndex}] must be a non-negative integer.`);
            }
            return entry;
        });
        const text = item.text;
        if (text !== undefined) {
            if (typeof text !== 'string' || text.length === 0) {
                throw invalid(`answers[${index}].text must be a non-empty string when provided.`);
            }
        }
        return {
            option_indices: optionIndices,
            ...(typeof text === 'string' ? { text } : {}),
        };
    });
}
function parseIncludeSubagents(value) {
    if (value === undefined)
        return true;
    if (typeof value !== 'boolean') {
        throw invalid('includeSubagents must be a boolean.');
    }
    return value;
}
/** Register the Batch 4 interactions tool and return its disposer. */
export function registerInteractionTools(ctx, config, service) {
    const interactionsTool = defineTool({
        name: 'omnara_interactions',
        description: "List project or agent interactions (subagents included by default; set includeSubagents: false to exclude), or resolve an open interaction. Resolve is a gated mutation.",
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: INTERACTION_ACTIONS,
                description: "list reads one agent (with subagents) or the project; resolve requires agentId and interactionId and form-matched answers.",
            },
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            agentId: {
                type: 'string',
                description: "Agent ID (agt_...). list restricts to this agent/subagents; resolve uses the owning agent (subagent id for subagent interactions).",
            },
            interactionId: {
                type: 'string',
                description: 'Interaction ID (int_...) to resolve. resolve only.',
            },
            state: {
                type: 'string',
                enum: INTERACTION_STATES,
                description: 'Filter by state (open, resolved, or canceled). Agent lists only.',
            },
            interactionKind: {
                type: 'string',
                enum: INTERACTION_KINDS,
                description: 'Filter by kind (permission or question). Project-wide lists only.',
            },
            agentProfileId: {
                type: 'string',
                description: "Only interactions from agents launched from this agent profile; project-wide lists only.",
            },
            includeSubagents: {
                type: 'boolean',
                description: "Agent lists only: include subagents under agentId; defaults to true, false excludes.",
            },
            answers: {
                type: 'array',
                description: "Resolve answers, one per form question in order; each selects zero-based optionIndices and optional text when allowed.",
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        optionIndices: { type: 'array', items: { type: 'integer' }, required: true },
                        text: { type: 'string' },
                    },
                },
            },
            cursor: {
                type: 'string',
                description: "Cursor from nextCursor.",
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
        },
        timeoutMs: MUTATION_TIMEOUT_MS,
        isConcurrencySafe: (args) => isRecord(args) && args.action === 'list',
        ...presentersFor('omnara_interactions', config.maxRenderTextChars),
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'list', required: true },
                            source: { type: 'string', enum: ['agent', 'project'], required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string' },
                            includeSubagents: { type: 'boolean' },
                            interactions: {
                                type: 'array',
                                required: true,
                                items: interactionSummarySchema(),
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            action: { type: 'string', const: 'resolve', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            interactionId: { type: 'string', required: true },
                            interaction: interactionSummarySchema(),
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                const result = value;
                return result.action === 'resolve'
                    ? renderResolve(result, config.maxRenderTextChars)
                    : renderList(result, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                const action = parseAction(args);
                validateScopeArgs({ orgId: args.orgId, projectId: args.projectId });
                const agentId = explicitId(args.agentId, 'agentId');
                const interactionId = explicitId(args.interactionId, 'interactionId');
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'resolve') {
                    if (agentId === undefined)
                        throw invalid('agentId is required for resolve.');
                    if (interactionId === undefined)
                        throw invalid('interactionId is required for resolve.');
                    if (args.state !== undefined)
                        throw invalid('state is only supported for list.');
                    if (args.interactionKind !== undefined) {
                        throw invalid('interactionKind is only supported for list.');
                    }
                    if (args.agentProfileId !== undefined) {
                        throw invalid('agentProfileId is only supported for project-wide lists.');
                    }
                    if (args.includeSubagents !== undefined) {
                        throw invalid('includeSubagents is only supported for list.');
                    }
                    if (cursor !== undefined)
                        throw invalid('cursor is only supported for list.');
                    if (limit !== undefined)
                        throw invalid('limit is only supported for list.');
                    const answers = parseAnswers(args.answers);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.resolveAgentInteraction({
                        client,
                        path: {
                            orgID: orgId,
                            projectID: projectId,
                            agentID: agentId,
                            interactionID: interactionId,
                        },
                        body: { answers },
                        ...signalOption,
                    });
                    const result = {
                        action: 'resolve',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        interactionId: redactSecrets(interactionId),
                        interaction: mapInteraction(response.data, config.maxEventTextBytes),
                        truncated: interactionWasCapped(response.data),
                    };
                    const rawToolCallId = isRecord(response.data)
                        ? asString(response.data.tool_call_id)
                        : undefined;
                    service.streamHub.noteInteractionResolved(agentId, interactionId, rawToolCallId);
                    return redactDeep(capResolveResult(result, config.maxResponseBytes));
                }
                if (args.answers !== undefined)
                    throw invalid('answers is only supported for resolve.');
                const state = parseStateFilter(args.state);
                const interactionKind = parseKindFilter(args.interactionKind);
                const agentProfileId = explicitId(args.agentProfileId, 'agentProfileId');
                const includeSubagents = parseIncludeSubagents(args.includeSubagents);
                if (agentId !== undefined) {
                    if (interactionKind !== undefined) {
                        throw invalid('interactionKind is only supported for project-wide interaction lists.');
                    }
                    if (agentProfileId !== undefined) {
                        throw invalid('agentProfileId is only supported for project-wide interaction lists.');
                    }
                    if (interactionId !== undefined)
                        throw invalid('interactionId is only supported for resolve.');
                    // Capture the pending-interaction revision before any await so a
                    // newer open/awaiting frame received while the list request is in
                    // flight makes this snapshot stale and skippable.
                    const observedRevision = service.streamHub.pendingRevision(agentId);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listAgentInteractions({
                        client,
                        path: { orgID: orgId, projectID: projectId, agentID: agentId },
                        query: {
                            include_subagents: includeSubagents,
                            ...(state !== undefined ? { state } : {}),
                            ...paginationQuery(cursor, limit),
                        },
                        ...signalOption,
                    });
                    const rawItems = response.data.data ?? [];
                    const nextCursor = nextCursorOf(response.data.next_cursor);
                    const result = {
                        action: 'list',
                        source: 'agent',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        includeSubagents,
                        interactions: rawItems.map((item) => mapInteraction(item, config.maxEventTextBytes)),
                        nextCursor,
                        truncated: rawItems.some((item) => interactionWasCapped(item)),
                    };
                    // Only a complete, cursor-free, subagent-inclusive open listing is
                    // authoritative for the live watch's pending-interaction flag: the
                    // stream's tool_call_update frames cover the agent and every subagent
                    // beneath it, so a root-only or paginated listing must not hide a
                    // genuinely open subagent interaction. Zero open interactions clear a
                    // stale latch; reported open ids keep it set.
                    if (cursor === undefined &&
                        nextCursor === null &&
                        includeSubagents === true &&
                        (state === undefined || state === 'open')) {
                        const openInteractions = rawItems.flatMap((item) => {
                            if (!isRecord(item) || item.state !== 'open')
                                return [];
                            const id = asString(item.id);
                            if (id === undefined || id.length === 0)
                                return [];
                            const toolCallId = asString(item.tool_call_id);
                            return [
                                toolCallId !== undefined && toolCallId.length > 0
                                    ? { id, toolCallId }
                                    : { id },
                            ];
                        });
                        service.streamHub.noteAuthoritativeInteractions(agentId, openInteractions, observedRevision ?? null);
                    }
                    return redactDeep(capListResult(result, config.maxResponseBytes));
                }
                if (state !== undefined) {
                    throw invalid('state is only supported when listing interactions for one agent.');
                }
                if (interactionId !== undefined)
                    throw invalid('interactionId is only supported for resolve.');
                if (args.includeSubagents !== undefined) {
                    throw invalid('includeSubagents is only supported when listing interactions for one agent.');
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const response = await omnaraSdk.listProjectInteractions({
                    client,
                    path: { orgID: orgId, projectID: projectId },
                    query: {
                        ...(interactionKind !== undefined ? { interaction_kind: interactionKind } : {}),
                        ...(agentProfileId !== undefined ? { agent_profile_id: agentProfileId } : {}),
                        ...paginationQuery(cursor, limit),
                    },
                    ...signalOption,
                });
                const rawItems = response.data.data ?? [];
                const result = {
                    action: 'list',
                    source: 'project',
                    orgId: redactSecrets(orgId),
                    projectId: redactSecrets(projectId),
                    interactions: rawItems.map((item) => mapInteraction(item, config.maxEventTextBytes)),
                    nextCursor: nextCursorOf(response.data.next_cursor),
                    truncated: rawItems.some((item) => interactionWasCapped(item)),
                };
                return redactDeep(capListResult(result, config.maxResponseBytes));
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                if (isRecord(args) && args.action === 'resolve') {
                    throw normalizeToolError(error, 'The interaction may already be resolved or canceled; refresh it with omnara_interactions (action: "list") before retrying.');
                }
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(interactionsTool);
}
//# sourceMappingURL=interactions.js.map