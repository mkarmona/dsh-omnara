import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { CONFIG_FALLBACKS, readLiveNumber } from '../config.js';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, OmnaraInvalidArgumentError, OmnaraNotFoundError, assertNotAborted, explicitId, normalizeToolError, redactDeep, renderFullTextBlock, renderTextBlock, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { EVENT_KINDS, jsonByteLength, projectAgentEvent, sliceCharsSafe, truncateToBytes, utf8ByteLength } from '../event-projection.js';
import { fitSerializedString, trimToBudget } from '../response-budget.js';
import { presentersFor } from '../presentation.js';
const TIMELINE_VIEWS = ['events', 'turns', 'turn_events', 'event', 'trace'];
const TRACE_VARIANTS = ['otel', 'langfuse', 'braintrust', 'langsmith'];
const MAX_EVENTS_HARD_MAX = 500;
const RENDER_EVENT_PREVIEW_CHARS = 400;
export function invalidArgument(message) {
    return new OmnaraInvalidArgumentError(message);
}
export function requireId(value, label) {
    if (value === undefined)
        throw invalidArgument(`${label} is required.`);
    const id = explicitId(value, label);
    if (id === undefined)
        throw invalidArgument(`${label} is required.`);
    return id;
}
export function parseNonNegativeSequence(value, label) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        !Number.isSafeInteger(value)) {
        throw invalidArgument(`${label} must be a non-negative integer sequence.`);
    }
    return value;
}
function parseTimelineLimit(limit, maxEventsPerRead) {
    const max = Math.max(1, Math.min(maxEventsPerRead, MAX_EVENTS_HARD_MAX));
    if (limit === undefined)
        return max;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > max) {
        throw invalidArgument(`limit must be an integer from 1 to ${max}.`);
    }
    return limit;
}
function parseView(view) {
    if (view === undefined)
        return 'events';
    if (typeof view === 'string' && TIMELINE_VIEWS.includes(view)) {
        return view;
    }
    throw invalidArgument('view must be one of events, turns, turn_events, event, or trace.');
}
function parseIncludeReasoning(value) {
    if (value === undefined)
        return false;
    if (typeof value !== 'boolean') {
        throw invalidArgument('includeReasoning must be a boolean.');
    }
    return value;
}
function parseTraceVariant(value) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'string' && TRACE_VARIANTS.includes(value)) {
        return value;
    }
    throw invalidArgument('traceVariant must be one of otel, langfuse, braintrust, or langsmith.');
}
function nullableIntegerSchema() {
    return { oneOf: [{ type: 'integer' }, { type: 'null' }] };
}
export function timelineEventSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            id: { type: 'string', required: true },
            sequence: { type: 'integer', required: true },
            eventKind: { type: 'string', enum: [...EVENT_KINDS], required: true },
            agentId: { type: 'string', required: true },
            turnId: { type: 'string' },
            turnSequence: { type: 'integer' },
            createdAt: { type: 'string', required: true },
            text: { type: 'string', required: true },
            reasoning: { type: 'string' },
            truncated: { type: 'boolean', required: true },
            artifactId: { type: 'string' },
            blockCount: { type: 'integer', required: true },
            toolCallId: { type: 'string' },
            toolOutcome: { type: 'string' },
            inputKind: { type: 'string' },
        },
    };
}
function timelineTurnSchema() {
    return {
        type: 'object',
        additionalProperties: false,
        properties: {
            id: { type: 'string', required: true },
            turnSequence: { type: 'integer', required: true },
            eventCount: { type: 'integer', required: true },
            startedAt: { type: 'string', required: true },
            updatedAt: { type: 'string', required: true },
            openingEventCount: { type: 'integer', required: true },
            latestEvent: timelineEventSchema(),
            latestSemanticEvent: timelineEventSchema(),
        },
    };
}
export function previewLine(text, maxChars = RENDER_EVENT_PREVIEW_CHARS) {
    const single = text.replace(/\s+/gu, ' ').trim();
    if (single.length <= maxChars)
        return single;
    return `${sliceCharsSafe(single, maxChars)}...`;
}
/** Crisp pointer from a compact multi-event row/overview to the full-event view. */
export function fullEventHint(sequence) {
    return `Read full event with omnara_read_timeline(view: "event", sequence: ${sequence})`;
}
export function compactPreviewShortened(text) {
    const normalized = text.replace(/\s+/gu, ' ').trim();
    return normalized.length > RENDER_EVENT_PREVIEW_CHARS || previewLine(text).length < normalized.length;
}
/** Render one compact timeline event bullet for multi-event lists and wait summaries. */
export function renderEventLine(event) {
    const parts = [`#${event.sequence}`, `[${event.eventKind}]`];
    if (event.text.length > 0)
        parts.push(previewLine(event.text));
    if (event.truncated)
        parts.push('[truncated]');
    if (event.artifactId !== undefined)
        parts.push(`artifact ${event.artifactId}`);
    let line = `- ${parts.join(' ')}`;
    if (event.truncated || compactPreviewShortened(event.text)) {
        line += ` ${fullEventHint(event.sequence)}`;
    }
    if (event.reasoning !== undefined) {
        line += `\n  Reasoning (internal scratchpad): ${previewLine(event.reasoning)}`;
    }
    return line;
}
/**
 * Render one full event preserving real newlines/Markdown. Used for the event
 * view and single-event reads (limit 1 / single settled wait); bounded only by
 * the projected maxEventTextBytes safety ceiling, never by the compact 400-char
 * preview or the multi-item maxRenderTextChars list budget.
 */
export function renderSingleEvent(event) {
    const title = [`#${event.sequence}`, `[${event.eventKind}]`];
    if (event.artifactId !== undefined)
        title.push(`artifact ${event.artifactId}`);
    const lines = [`- ${title.join(' ')}`];
    const answer = redactSecrets(event.text);
    lines.push(answer.length > 0 ? answer : '(no answer text)');
    if (event.reasoning !== undefined && event.reasoning.length > 0) {
        lines.push('Reasoning (internal scratchpad):', redactSecrets(event.reasoning));
    }
    if (event.truncated) {
        lines.push('[truncated] Event content truncated to fit the per-event or response byte limit.');
    }
    return lines.join('\n');
}
/** Durable saved-event sequences actually delivered for the requested agent. */
export function deliveredSavedSequences(events, agentId) {
    const safeAgentId = redactSecrets(agentId);
    const sequences = [];
    for (const event of events) {
        if (event.agentId !== agentId && event.agentId !== safeAgentId)
            continue;
        if (!Number.isSafeInteger(event.sequence) || event.sequence < 0)
            continue;
        sequences.push(event.sequence);
    }
    return sequences;
}
export function renderTimeline(value, maxChars) {
    const lines = [];
    if (value.view === 'trace') {
        const variant = value.variant !== undefined ? `, variant ${value.variant}` : '';
        lines.push(`Turn trace for agent ${value.agentId} in project ${value.projectId} (turn ${value.turnId}${variant}): ${value.resourceSpanCount} resource span(s), ${value.spanCount} span(s).`);
        if (value.trace.length > 0) {
            lines.push(`Trace JSON (redacted, bounded${value.truncated ? ', truncated' : ''}):`);
            lines.push(value.trace);
        }
        else {
            lines.push(value.truncated
                ? 'Trace JSON was omitted because it does not fit within maxResponseBytes; raise maxResponseBytes to read it.'
                : 'Trace JSON is empty.');
        }
        return renderTextBlock(lines.join('\n'), maxChars);
    }
    if (value.view === 'turns') {
        const turns = value.turns ?? [];
        lines.push(`Turns for agent ${value.agentId} in project ${value.projectId} (${turns.length} turn(s)):`);
        if (turns.length === 0) {
            lines.push(value.truncated || value.hasMore
                ? 'No turns fit within maxResponseBytes; raise maxResponseBytes or retry with beforeTurnSequence.'
                : 'No turns found.');
        }
        for (const turn of turns) {
            const preview = turn.latestEvent?.text ?? turn.latestSemanticEvent?.text;
            let suffix = '';
            if (preview !== undefined && preview.trim().length > 0) {
                suffix = `: ${previewLine(preview)}`;
                if (compactPreviewShortened(preview)) {
                    const sequence = turn.latestEvent?.sequence ?? turn.latestSemanticEvent?.sequence;
                    if (sequence !== undefined)
                        suffix += ` ${fullEventHint(sequence)}`;
                }
            }
            lines.push(`- Turn ${turn.id} (#${turn.turnSequence}, ${turn.eventCount} event(s))${suffix}`);
        }
        if (value.truncated) {
            lines.push('Output truncated; request a smaller limit or use beforeTurnSequence.');
        }
        if (turns.some((turn) => turn.latestEvent?.truncated === true || turn.latestSemanticEvent?.truncated === true)) {
            lines.push('Event content truncated to fit the per-event or response byte limit.');
        }
        if (value.nextBeforeTurnSequence !== undefined && value.nextBeforeTurnSequence !== null) {
            lines.push(`More turns: call omnara_read_timeline with view "turns" and beforeTurnSequence ${value.nextBeforeTurnSequence} (nextBeforeTurnSequence).`);
        }
        return renderTextBlock(lines.join('\n'), maxChars);
    }
    lines.push(`Timeline for agent ${value.agentId} in project ${value.projectId} [${value.view}] (${value.events.length} event(s)):`);
    const noFit = value.events.length === 0 && (value.truncated || value.hasMore);
    if (value.events.length === 0) {
        lines.push(noFit
            ? 'No events fit within maxResponseBytes; raise maxResponseBytes to read them.'
            : 'No saved events found.');
    }
    const singleFull = value.view === 'event' || value.events.length === 1;
    if (singleFull) {
        for (const event of value.events)
            lines.push(renderSingleEvent(event));
    }
    else {
        for (const event of value.events) {
            lines.push(renderEventLine(event));
        }
    }
    if (value.truncated && !noFit) {
        lines.push(value.view === 'event'
            ? 'Output truncated by maxResponseBytes.'
            : 'Output truncated; narrow the read with limit or a sequence cursor.');
    }
    if (value.events.some((event) => event.truncated)) {
        lines.push('Event content truncated to fit the per-event or response byte limit.');
    }
    if (!noFit) {
        if (value.nextAfterSequence !== undefined && value.hasMore) {
            lines.push(`More results: call omnara_read_timeline with afterSequence ${value.nextAfterSequence} (nextAfterSequence).`);
        }
        if (value.nextBeforeSequence !== undefined && value.nextBeforeSequence !== null) {
            lines.push(`Older events: call omnara_read_timeline with beforeSequence ${value.nextBeforeSequence} (nextBeforeSequence).`);
        }
    }
    return singleFull
        ? renderFullTextBlock(lines.join('\n'))
        : renderTextBlock(lines.join('\n'), maxChars);
}
function dropEventReasoning(event) {
    if (event.reasoning === undefined)
        return undefined;
    const { reasoning: _dropped, ...rest } = event;
    return { ...rest, truncated: true };
}
function shrinkTimelineEventToFit(event, fits) {
    if (fits(event))
        return event;
    const withoutReasoning = event.reasoning !== undefined
        ? (() => {
            const { reasoning: _dropped, ...rest } = event;
            return { ...rest, truncated: true };
        })()
        : { ...event, truncated: true };
    if (fits(withoutReasoning))
        return withoutReasoning;
    const fitted = fitSerializedString(event.text, (text) => fits({ ...withoutReasoning, text }));
    if (fitted === undefined)
        return undefined;
    const result = { ...withoutReasoning, text: fitted, truncated: true };
    return fits(result) ? result : undefined;
}
function capTurnsResult(result, maxBytes) {
    let turns = result.turns ? [...result.turns] : [];
    const build = (candidate) => ({
        ...result,
        turns: candidate,
        hasMore: true,
        truncated: true,
        nextBeforeTurnSequence: candidate.length > 0
            ? (candidate[candidate.length - 1]?.turnSequence ?? null)
            : (result.nextBeforeTurnSequence ?? null),
    });
    while (turns.length > 1 && jsonByteLength(build(turns)) > maxBytes) {
        turns = turns.slice(0, -1);
    }
    let capped = build(turns);
    while (turns.length > 0 && jsonByteLength(capped) > maxBytes) {
        const last = turns[turns.length - 1];
        if (last === undefined)
            break;
        let updated = last;
        let changed = false;
        for (const field of ['latestSemanticEvent', 'latestEvent']) {
            const candidate = updated[field];
            if (candidate === undefined)
                continue;
            const shrunk = shrinkTimelineEventToFit(candidate, (nextEvent) => {
                const nextUpdated = { ...updated, [field]: nextEvent };
                return (jsonByteLength(build([...turns.slice(0, -1), nextUpdated])) <= maxBytes);
            });
            if (shrunk !== undefined && shrunk !== candidate) {
                updated = { ...updated, [field]: shrunk };
                changed = true;
                break;
            }
            if (shrunk === undefined) {
                const { [field]: _dropped, ...rest } = updated;
                updated = rest;
                changed = true;
                break;
            }
        }
        if (!changed) {
            turns = turns.slice(0, -1);
        }
        else {
            turns = [...turns.slice(0, -1), updated];
        }
        capped = build(turns);
    }
    return capped;
}
export function capTimelineResult(result, maxBytes, context) {
    if (jsonByteLength(result) <= maxBytes)
        return result;
    if (result.view === 'event') {
        let events = [...result.events];
        while (events.length > 0) {
            if (jsonByteLength({ ...result, events, truncated: true }) <= maxBytes)
                break;
            const event = events[0];
            if (event === undefined)
                break;
            const shrunk = shrinkTimelineEventToFit(event, (candidate) => jsonByteLength({ ...result, events: [candidate], truncated: true }) <= maxBytes);
            if (shrunk === undefined) {
                events = [];
                break;
            }
            events = [shrunk];
        }
        return { ...result, events, truncated: true };
    }
    if (result.view === 'turns')
        return capTurnsResult(result, maxBytes);
    const shrinkLastToFit = (event, fits) => shrinkTimelineEventToFit(event, fits);
    const shrinkBeforeDrop = (event) => dropEventReasoning(event);
    if (result.view === 'events') {
        const kept = trimToBudget(result.events, {
            maxBytes,
            popBack: true,
            cursorOf: (items) => items.at(-1)?.sequence ?? context.afterSequence ?? 0,
            serialize: (items, nextAfterSequence) => ({
                ...result,
                events: items,
                hasMore: true,
                truncated: true,
                nextAfterSequence: nextAfterSequence ?? context.afterSequence ?? 0,
            }),
            shrinkLastToFit,
            shrinkBeforeDrop,
        });
        const lastKept = kept.at(-1)?.sequence;
        const nextAfterSequence = lastKept ??
            (result.events.length > 0
                ? Math.max(0, (result.events[0]?.sequence ?? 1) - 1)
                : (context.afterSequence ?? 0));
        return {
            ...result,
            events: kept,
            hasMore: true,
            truncated: true,
            nextAfterSequence,
        };
    }
    const kept = trimToBudget(result.events, {
        maxBytes,
        popFront: true,
        cursorOf: (items) => items[0]?.sequence ?? context.beforeSequence,
        serialize: (items, nextBeforeSequence) => ({
            ...result,
            events: items,
            hasMore: true,
            truncated: true,
            nextBeforeSequence: nextBeforeSequence ?? context.beforeSequence ?? null,
        }),
        shrinkLastToFit,
        shrinkBeforeDrop,
    });
    const firstKept = kept[0]?.sequence;
    const retryBefore = context.beforeSequence !== undefined
        ? context.beforeSequence
        : result.events.length > 0
            ? Math.max(0, (result.events[result.events.length - 1]?.sequence ?? 0) + 1)
            : null;
    const nextBeforeSequence = firstKept ?? retryBefore;
    return {
        ...result,
        events: kept,
        hasMore: true,
        truncated: true,
        nextBeforeSequence,
    };
}
/** Register the Batch 3 timeline read tool and return its disposer. */
export function registerTimelineTool(ctx, config, service) {
    const limitMax = Math.max(1, Math.min(readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead), MAX_EVENTS_HARD_MAX));
    const readTimelineTool = defineTool({
        name: 'omnara_read_timeline',
        ...presentersFor('omnara_read_timeline', config.maxRenderTextChars),
        description: "Read one agent's saved Omnara timeline: durable events, turn summaries, one turn's events, or one turn's OTel trace, with sequence pagination and bounded text; use for durable recovery after disconnect or aborted wait.",
        parameters: {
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
                required: true,
                description: 'Agent ID (agt_...) whose saved timeline to read.',
            },
            view: {
                type: 'string',
                enum: TIMELINE_VIEWS,
                description: "events (default), turns (summaries), turn_events (needs turnId), event (full durable event; needs sequence), or trace (one turn's OTel trace; needs turnId).",
            },
            sequence: {
                type: 'integer',
                description: "Saved-event sequence to read in full for view \"event\"; rejected for other views.",
            },
            includeReasoning: {
                type: 'boolean',
                description: "Include internal reasoning in a separate labeled field/block; default false omits scratchpad so it never replaces answer text.",
            },
            afterSequence: {
                type: 'integer',
                description: "Exclusive sequence cursor: events after this sequence; events view only, not with beforeSequence.",
            },
            beforeSequence: {
                type: 'integer',
                description: "Exclusive boundary: older events before this sequence; events and turn_events views only.",
            },
            beforeTurnSequence: {
                type: 'integer',
                description: "Exclusive turn-sequence boundary: older turns before this sequence; turns view only.",
            },
            turnId: {
                type: 'string',
                description: "Turn ID (trn_...) for turn_events or trace; rejected for other views.",
            },
            traceVariant: {
                type: 'string',
                enum: TRACE_VARIANTS,
                description: "Trace backend variant for view trace (default otel); rejected for other views.",
            },
            limit: {
                type: 'integer',
                description: `1-${limitMax}, default ${limitMax}.`,
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            view: { type: 'string', enum: ['event'], required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            events: {
                                type: 'array',
                                required: true,
                                items: timelineEventSchema(),
                            },
                            hasMore: { type: 'boolean', required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            view: {
                                type: 'string',
                                enum: ['events', 'turns', 'turn_events'],
                                required: true,
                            },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            events: {
                                type: 'array',
                                required: true,
                                items: timelineEventSchema(),
                            },
                            turns: {
                                type: 'array',
                                items: timelineTurnSchema(),
                            },
                            nextAfterSequence: { type: 'integer' },
                            nextBeforeSequence: nullableIntegerSchema(),
                            nextBeforeTurnSequence: nullableIntegerSchema(),
                            hasMore: { type: 'boolean', required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            view: { type: 'string', const: 'trace', required: true },
                            orgId: { type: 'string', required: true },
                            projectId: { type: 'string', required: true },
                            agentId: { type: 'string', required: true },
                            turnId: { type: 'string', required: true },
                            variant: { type: 'string', enum: TRACE_VARIANTS },
                            resourceSpanCount: { type: 'integer', required: true },
                            spanCount: { type: 'integer', required: true },
                            trace: { type: 'string', required: true },
                            truncated: { type: 'boolean', required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderTimeline(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const agentId = requireId(args.agentId, 'agentId');
                const view = parseView(args.view);
                const afterSequence = parseNonNegativeSequence(args.afterSequence, 'afterSequence');
                const beforeSequence = parseNonNegativeSequence(args.beforeSequence, 'beforeSequence');
                const beforeTurnSequence = parseNonNegativeSequence(args.beforeTurnSequence, 'beforeTurnSequence');
                const sequence = parseNonNegativeSequence(args.sequence, 'sequence');
                const includeReasoning = parseIncludeReasoning(args.includeReasoning);
                const traceVariant = parseTraceVariant(args.traceVariant);
                const turnId = view === 'turn_events' || view === 'trace'
                    ? requireId(args.turnId, 'turnId')
                    : explicitId(args.turnId, 'turnId');
                const limit = parseTimelineLimit(args.limit, readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead));
                if (view !== 'trace' && traceVariant !== undefined) {
                    throw invalidArgument('traceVariant is only supported with the trace view.');
                }
                if (view === 'event') {
                    if (sequence === undefined) {
                        throw invalidArgument('sequence is required for the event view.');
                    }
                    if (args.afterSequence !== undefined) {
                        throw invalidArgument('afterSequence is not supported with the event view.');
                    }
                    if (args.beforeSequence !== undefined) {
                        throw invalidArgument('beforeSequence is not supported with the event view.');
                    }
                    if (args.beforeTurnSequence !== undefined) {
                        throw invalidArgument('beforeTurnSequence is not supported with the event view.');
                    }
                    if (args.turnId !== undefined) {
                        throw invalidArgument('turnId is not supported with the event view.');
                    }
                    if (args.limit !== undefined) {
                        throw invalidArgument('limit is not supported with the event view.');
                    }
                }
                else if (sequence !== undefined) {
                    throw invalidArgument('sequence is only supported with the event view.');
                }
                if (view === 'trace') {
                    if (args.afterSequence !== undefined) {
                        throw invalidArgument('afterSequence is not supported with the trace view.');
                    }
                    if (args.beforeSequence !== undefined) {
                        throw invalidArgument('beforeSequence is not supported with the trace view.');
                    }
                    if (args.beforeTurnSequence !== undefined) {
                        throw invalidArgument('beforeTurnSequence is not supported with the trace view.');
                    }
                    if (args.limit !== undefined) {
                        throw invalidArgument('limit is not supported with the trace view.');
                    }
                    if (args.includeReasoning !== undefined) {
                        throw invalidArgument('includeReasoning is not supported with the trace view.');
                    }
                }
                if (view !== 'event' && view !== 'trace') {
                    if (view !== 'events' && afterSequence !== undefined) {
                        throw invalidArgument('afterSequence is only supported with the events view.');
                    }
                    if (view === 'turns' && beforeSequence !== undefined) {
                        throw invalidArgument('beforeSequence is only supported with the events and turn_events views.');
                    }
                    if (view !== 'turns' && beforeTurnSequence !== undefined) {
                        throw invalidArgument('beforeTurnSequence is only supported with the turns view.');
                    }
                    if (view !== 'turn_events' && turnId !== undefined) {
                        throw invalidArgument('turnId is only supported with the turn_events and trace views.');
                    }
                    if (afterSequence !== undefined && beforeSequence !== undefined) {
                        throw invalidArgument('afterSequence and beforeSequence cannot be combined.');
                    }
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                const path = { orgID: orgId, projectID: projectId, agentID: agentId };
                let result;
                if (view === 'trace') {
                    if (turnId === undefined) {
                        throw invalidArgument('turnId is required for the trace view.');
                    }
                    const response = await omnaraSdk.getTurnTrace({
                        client,
                        path: { ...path, turnID: turnId },
                        query: traceVariant !== undefined ? { variant: traceVariant } : {},
                        ...signalOption,
                    });
                    const payload = response.data;
                    const resourceSpans = Array.isArray(payload.resourceSpans)
                        ? payload.resourceSpans
                        : [];
                    let spanCount = 0;
                    for (const resourceSpan of resourceSpans) {
                        if (resourceSpan === null || typeof resourceSpan !== 'object')
                            continue;
                        const scopeSpans = resourceSpan.scopeSpans;
                        if (!Array.isArray(scopeSpans))
                            continue;
                        for (const scopeSpan of scopeSpans) {
                            if (scopeSpan === null || typeof scopeSpan !== 'object')
                                continue;
                            const spans = scopeSpan.spans;
                            if (Array.isArray(spans))
                                spanCount += spans.length;
                        }
                    }
                    let serialized;
                    try {
                        serialized = JSON.stringify(response.data);
                    }
                    catch {
                        serialized = '';
                    }
                    const redacted = redactSecrets(serialized);
                    const bounded = truncateToBytes(redacted, config.maxEventTextBytes);
                    const traceResult = {
                        view: 'trace',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        turnId: redactSecrets(turnId),
                        ...(traceVariant !== undefined ? { variant: traceVariant } : {}),
                        resourceSpanCount: resourceSpans.length,
                        spanCount,
                        trace: bounded.text,
                        truncated: bounded.truncated,
                    };
                    if (jsonByteLength(traceResult) > config.maxResponseBytes) {
                        const fitted = fitSerializedString(bounded.text, (candidate) => jsonByteLength({ ...traceResult, trace: candidate, truncated: true }) <=
                            config.maxResponseBytes);
                        traceResult.trace = fitted ?? '';
                        traceResult.truncated = true;
                    }
                    result = traceResult;
                }
                else if (view === 'event') {
                    const targetSequence = sequence;
                    const response = await omnaraSdk.listEvents({
                        client,
                        path,
                        query: targetSequence === 0
                            ? { before_sequence: 1, limit: 1 }
                            : { after_sequence: targetSequence - 1, limit: 1 },
                        ...signalOption,
                    });
                    const rawEvents = response.data.data ?? [];
                    const match = rawEvents.find((event) => event.sequence === targetSequence);
                    if (match === undefined) {
                        throw new OmnaraNotFoundError(`Event #${targetSequence} was not found in the saved timeline for agent ${agentId}; call omnara_read_timeline with view "events" to list available sequences.`);
                    }
                    const event = projectAgentEvent(match, config.maxEventTextBytes, {
                        includeReasoning,
                    });
                    result = {
                        view,
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        events: [event],
                        hasMore: false,
                        truncated: event.truncated,
                    };
                }
                else if (view === 'events') {
                    const response = await omnaraSdk.listEvents({
                        client,
                        path,
                        query: {
                            ...(afterSequence !== undefined ? { after_sequence: afterSequence } : {}),
                            ...(beforeSequence !== undefined ? { before_sequence: beforeSequence } : {}),
                            limit,
                        },
                        ...signalOption,
                    });
                    const rawEvents = response.data.data ?? [];
                    const events = rawEvents
                        .slice(0, readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead))
                        .map((event) => projectAgentEvent(event, config.maxEventTextBytes, { includeReasoning }));
                    const limited = rawEvents.length > events.length;
                    const nextBefore = response.data.next_before_sequence;
                    result = {
                        view,
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        events,
                        nextAfterSequence: response.data.next_after_sequence,
                        nextBeforeSequence: nextBefore === undefined ? null : nextBefore,
                        hasMore: response.data.has_more === true || limited,
                        truncated: limited,
                    };
                }
                else if (view === 'turns') {
                    const response = await omnaraSdk.listTurns({
                        client,
                        path,
                        query: {
                            ...(beforeTurnSequence !== undefined
                                ? { before_turn_sequence: beforeTurnSequence }
                                : {}),
                            limit,
                        },
                        ...signalOption,
                    });
                    const rawTurns = response.data.data ?? [];
                    const turns = rawTurns
                        .slice(0, readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead))
                        .map((turn) => {
                        const latestEvent = turn.latest_event !== undefined
                            ? projectAgentEvent(turn.latest_event, config.maxEventTextBytes, {
                                includeReasoning,
                            })
                            : undefined;
                        const latestSemanticEvent = turn.latest_semantic_event !== undefined
                            ? projectAgentEvent(turn.latest_semantic_event, config.maxEventTextBytes, {
                                includeReasoning,
                            })
                            : undefined;
                        return {
                            id: redactSecrets(turn.id),
                            turnSequence: turn.turn_sequence,
                            eventCount: turn.event_count,
                            startedAt: redactSecrets(turn.started_at),
                            updatedAt: redactSecrets(turn.updated_at),
                            openingEventCount: Array.isArray(turn.opening_events)
                                ? turn.opening_events.length
                                : 0,
                            ...(latestEvent !== undefined ? { latestEvent } : {}),
                            ...(latestSemanticEvent !== undefined ? { latestSemanticEvent } : {}),
                        };
                    });
                    const limited = rawTurns.length > turns.length;
                    const nextBeforeTurn = response.data.next_before_turn_sequence ?? null;
                    result = {
                        view,
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        events: [],
                        turns,
                        nextBeforeTurnSequence: nextBeforeTurn,
                        hasMore: nextBeforeTurn !== null || limited,
                        truncated: limited,
                    };
                }
                else {
                    if (turnId === undefined) {
                        throw invalidArgument('turnId is required for the turn_events view.');
                    }
                    const response = await omnaraSdk.listTurnEvents({
                        client,
                        path: { ...path, turnID: turnId },
                        query: {
                            ...(beforeSequence !== undefined ? { before_sequence: beforeSequence } : {}),
                            limit,
                        },
                        ...signalOption,
                    });
                    const rawEvents = response.data.data ?? [];
                    const events = rawEvents
                        .slice(0, readLiveNumber(config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead))
                        .map((event) => projectAgentEvent(event, config.maxEventTextBytes, { includeReasoning }));
                    const limited = rawEvents.length > events.length;
                    const nextBefore = response.data.next_before_sequence ?? null;
                    result = {
                        view,
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        agentId: redactSecrets(agentId),
                        events,
                        nextBeforeSequence: nextBefore,
                        hasMore: nextBefore !== null || limited,
                        truncated: limited,
                    };
                }
                if (result.view === 'trace') {
                    return redactDeep(result);
                }
                const capped = capTimelineResult(result, config.maxResponseBytes, {
                    ...(afterSequence !== undefined ? { afterSequence } : {}),
                    ...(beforeSequence !== undefined ? { beforeSequence } : {}),
                });
                if (view === 'event' &&
                    (capped.events.length !== 1 || capped.events[0]?.sequence !== sequence)) {
                    throw invalidArgument(`maxResponseBytes is too small to fit event #${sequence}; raise maxResponseBytes.`);
                }
                const delivered = deliveredSavedSequences(capped.events, agentId);
                if (delivered.length > 0) {
                    service.wakeBridge.acknowledgeSavedEvents(agentId, delivered);
                }
                return redactDeep(capped);
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(readTimelineTool);
}
//# sourceMappingURL=timeline.js.map