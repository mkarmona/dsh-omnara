import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { READ_TIMEOUT_MS, OmnaraInvalidArgumentError, assertNotAborted, explicitId, normalizeToolError, redactDeep, renderTextBlock, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { EVENT_KINDS, jsonByteLength, projectAgentEvent, utf8ByteLength } from '../event-projection.js';
import { shortenEventText, trimToBudget } from '../response-budget.js';
import { presentersFor } from '../presentation.js';
const TIMELINE_VIEWS = ['events', 'turns', 'turn_events'];
const MAX_EVENTS_HARD_MAX = 200;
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
    throw invalidArgument('view must be one of events, turns, or turn_events.');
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
    return `${single.slice(0, maxChars)}...`;
}
/** Render one timeline event as a bounded bullet line shared by timeline and wait views. */
export function renderEventLine(event) {
    const parts = [`#${event.sequence}`, `[${event.eventKind}]`, previewLine(event.text)];
    if (event.truncated)
        parts.push('[truncated]');
    if (event.artifactId !== undefined)
        parts.push(`artifact ${event.artifactId}`);
    return `- ${parts.join(' ')}`;
}
export function renderTimeline(value, maxChars) {
    const lines = [];
    if (value.view === 'turns') {
        const turns = value.turns ?? [];
        lines.push(`Turns for agent ${value.agentId} in project ${value.projectId} (${turns.length} turn(s)):`);
        if (turns.length === 0)
            lines.push('No turns found.');
        for (const turn of turns) {
            const preview = turn.latestEvent?.text ?? turn.latestSemanticEvent?.text;
            const suffix = preview !== undefined && preview.trim().length > 0 ? `: ${previewLine(preview)}` : '';
            lines.push(`- Turn ${turn.id} (#${turn.turnSequence}, ${turn.eventCount} event(s))${suffix}`);
        }
        if (value.truncated) {
            lines.push('Output truncated; request a smaller limit or use beforeTurnSequence.');
        }
        if (turns.some((turn) => turn.latestEvent?.truncated === true || turn.latestSemanticEvent?.truncated === true)) {
            lines.push('Event text truncated to the per-event byte limit.');
        }
        if (value.nextBeforeTurnSequence !== undefined && value.nextBeforeTurnSequence !== null) {
            lines.push(`More turns: call omnara_read_timeline with view "turns" and beforeTurnSequence ${value.nextBeforeTurnSequence} (nextBeforeTurnSequence).`);
        }
        return renderTextBlock(lines.join('\n'), maxChars);
    }
    lines.push(`Timeline for agent ${value.agentId} in project ${value.projectId} [${value.view}] (${value.events.length} event(s)):`);
    if (value.events.length === 0)
        lines.push('No saved events found.');
    for (const event of value.events) {
        lines.push(renderEventLine(event));
    }
    if (value.truncated) {
        lines.push('Output truncated; narrow the read with limit or a sequence cursor.');
    }
    if (value.events.some((event) => event.truncated)) {
        lines.push('Event text truncated to the per-event byte limit.');
    }
    if (value.nextAfterSequence !== undefined && value.hasMore) {
        lines.push(`More results: call omnara_read_timeline with afterSequence ${value.nextAfterSequence} (nextAfterSequence).`);
    }
    if (value.nextBeforeSequence !== undefined && value.nextBeforeSequence !== null) {
        lines.push(`Older events: call omnara_read_timeline with beforeSequence ${value.nextBeforeSequence} (nextBeforeSequence).`);
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
function capTurnsResult(result, maxBytes) {
    let turns = result.turns ? [...result.turns] : [];
    const build = (candidate) => ({
        ...result,
        turns: candidate,
        hasMore: true,
        truncated: true,
        nextBeforeTurnSequence: candidate.length > 0 ? (candidate[candidate.length - 1]?.turnSequence ?? null) : null,
    });
    while (turns.length > 1 && jsonByteLength(build(turns)) > maxBytes) {
        turns = turns.slice(0, -1);
    }
    let capped = build(turns);
    while (turns.length > 0 && jsonByteLength(capped) > maxBytes) {
        const last = turns[turns.length - 1];
        if (last === undefined)
            break;
        const overflow = jsonByteLength(capped) - maxBytes;
        let updated = last;
        let shortened = false;
        for (const field of ['latestSemanticEvent', 'latestEvent']) {
            const candidate = updated[field];
            if (candidate === undefined || candidate.text.length === 0)
                continue;
            const currentBytes = utf8ByteLength(candidate.text);
            const targetBytes = Math.max(0, currentBytes - Math.max(overflow, 1));
            updated = { ...updated, [field]: shortenEventText(candidate, targetBytes) };
            shortened = true;
            break;
        }
        if (!shortened) {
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
    if (result.view === 'turns')
        return capTurnsResult(result, maxBytes);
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
            textOf: (event) => event.text,
            shortenLast: (event, targetBytes) => shortenEventText(event, targetBytes),
        });
        return {
            ...result,
            events: kept,
            hasMore: true,
            truncated: true,
            nextAfterSequence: kept.at(-1)?.sequence ?? context.afterSequence ?? 0,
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
        textOf: (event) => event.text,
        shortenLast: (event, targetBytes) => shortenEventText(event, targetBytes),
    });
    return {
        ...result,
        events: kept,
        hasMore: true,
        truncated: true,
        nextBeforeSequence: kept[0]?.sequence ?? context.beforeSequence ?? null,
    };
}
/** Register the Batch 3 timeline read tool and return its disposer. */
export function registerTimelineTool(ctx, config, service) {
    const limitMax = Math.max(1, Math.min(config.maxEventsPerRead, MAX_EVENTS_HARD_MAX));
    const readTimelineTool = defineTool({
        name: 'omnara_read_timeline',
        ...presentersFor('omnara_read_timeline', config.maxRenderTextChars),
        description: 'Read the saved Omnara timeline for one agent: durable events, turn summaries, or events inside one turn, with sequence-based pagination and bounded text. Use this for durable recovery after a disconnect or an aborted wait.',
        parameters: {
            orgId: {
                type: 'string',
                description: 'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
            },
            projectId: {
                type: 'string',
                description: 'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
            },
            agentId: {
                type: 'string',
                required: true,
                description: 'Agent ID (agt_...) whose saved timeline to read.',
            },
            view: {
                type: 'string',
                enum: TIMELINE_VIEWS,
                description: 'Timeline view: events (default), turns for turn summaries, or turn_events for one turn (requires turnId).',
            },
            afterSequence: {
                type: 'integer',
                description: 'Exclusive saved-event sequence cursor: returns events after this sequence. Events view only; cannot be combined with beforeSequence.',
            },
            beforeSequence: {
                type: 'integer',
                description: 'Exclusive sequence boundary: returns older events before this sequence. Supported for events and turn_events views.',
            },
            beforeTurnSequence: {
                type: 'integer',
                description: 'Exclusive turn-sequence boundary: returns older turns before this sequence. Turns view only.',
            },
            turnId: {
                type: 'string',
                description: 'Turn ID (trn_...) to read events for. Required for the turn_events view; rejected for other views.',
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
                type: 'object',
                additionalProperties: false,
                properties: {
                    view: { type: 'string', enum: TIMELINE_VIEWS, required: true },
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
                const turnId = view === 'turn_events'
                    ? requireId(args.turnId, 'turnId')
                    : explicitId(args.turnId, 'turnId');
                const limit = parseTimelineLimit(args.limit, config.maxEventsPerRead);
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
                    throw invalidArgument('turnId is only supported with the turn_events view.');
                }
                if (afterSequence !== undefined && beforeSequence !== undefined) {
                    throw invalidArgument('afterSequence and beforeSequence cannot be combined.');
                }
                const client = await service.resolveClient(ctx);
                const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
                const path = { orgID: orgId, projectID: projectId, agentID: agentId };
                let result;
                if (view === 'events') {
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
                        .slice(0, config.maxEventsPerRead)
                        .map((event) => projectAgentEvent(event, config.maxEventTextBytes));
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
                        .slice(0, config.maxEventsPerRead)
                        .map((turn) => {
                        const latestEvent = turn.latest_event !== undefined
                            ? projectAgentEvent(turn.latest_event, config.maxEventTextBytes)
                            : undefined;
                        const latestSemanticEvent = turn.latest_semantic_event !== undefined
                            ? projectAgentEvent(turn.latest_semantic_event, config.maxEventTextBytes)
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
                        .slice(0, config.maxEventsPerRead)
                        .map((event) => projectAgentEvent(event, config.maxEventTextBytes));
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
                const capped = capTimelineResult(result, config.maxResponseBytes, {
                    ...(afterSequence !== undefined ? { afterSequence } : {}),
                    ...(beforeSequence !== undefined ? { beforeSequence } : {}),
                });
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