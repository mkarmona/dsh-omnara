import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  READ_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  explicitId,
  normalizeToolError,
  redactDeep,
  renderTextBlock,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import {
  MAX_WAIT_TIMEOUT_MS,
  projectAgentEvent,
  jsonByteLength,
  truncateToBytes,
  utf8ByteLength,
} from '../stream-hub.js';
import type {
  AgentStreamStatus,
  TimelineEvent,
  WaitResult,
} from '../stream-hub.js';

const TIMELINE_VIEWS = ['events', 'turns', 'turn_events'] as const;
const WATCH_ACTIONS = ['start', 'status', 'stop'] as const;
const WATCH_STATUSES = [
  'started',
  'already_active',
  'stopped',
  'not_active',
  'watching',
  'not_watched',
] as const;
const CONNECTION_STATES = [
  'not_started',
  'connecting',
  'connected',
  'reconnecting',
  'stopped',
  'error',
] as const;
const EVENT_KINDS = [
  'agent_input',
  'model_output',
  'tool_result',
  'context_checkpoint',
] as const;
const WAIT_REASONS = [
  'saved_event',
  'tool_call_update',
  'interaction_update',
  'reconnected',
  'timeout',
  'watch_stopped',
  'stream_error',
  'not_watching',
] as const;
const MAX_EVENTS_HARD_MAX = 200;
const WAIT_TIMEOUT_OVERHEAD_MS = 5_000;
const RENDER_EVENT_PREVIEW_CHARS = 400;

type TimelineView = (typeof TIMELINE_VIEWS)[number];
type WatchAction = (typeof WATCH_ACTIONS)[number];
type WatchStatus = (typeof WATCH_STATUSES)[number];

interface TimelineTurnSummary {
  id: string;
  turnSequence: number;
  eventCount: number;
  startedAt: string;
  updatedAt: string;
  openingEventCount: number;
  latestEvent?: TimelineEvent;
  latestSemanticEvent?: TimelineEvent;
}

interface TimelineReadResult {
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

interface WatchOutput {
  action: WatchAction;
  agentId: string;
  status: WatchStatus;
  active: boolean;
  connectionState: AgentStreamStatus['connectionState'];
  lastSavedSequence: number;
  bufferedEvents: number;
  deltaPreviewCount: number;
  needsAuthoritativeRefresh: boolean;
  pendingInteraction: boolean;
  activeStreams: number;
  maxActiveStreams: number;
  idleTtlMs: number;
  lastActivityAt?: string;
  lastError?: string;
}

function invalidArgument(message: string): OmnaraInvalidArgumentError {
  return new OmnaraInvalidArgumentError(message);
}

function requireId(value: string | undefined, label: string): string {
  if (value === undefined) throw invalidArgument(`${label} is required.`);
  const id = explicitId(value, label);
  if (id === undefined) throw invalidArgument(`${label} is required.`);
  return id;
}

function parseNonNegativeSequence(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    !Number.isSafeInteger(value)
  ) {
    throw invalidArgument(`${label} must be a non-negative integer sequence.`);
  }
  return value;
}

function parseTimelineLimit(limit: unknown, maxEventsPerRead: number): number {
  const max = Math.max(1, Math.min(maxEventsPerRead, MAX_EVENTS_HARD_MAX));
  if (limit === undefined) return max;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > max) {
    throw invalidArgument(`limit must be an integer from 1 to ${max}.`);
  }
  return limit;
}

function parseWaitTimeout(timeoutMs: unknown, config: Pick<Config, 'defaultWaitTimeoutMs'>): number {
  const hardMax = Math.min(config.defaultWaitTimeoutMs, MAX_WAIT_TIMEOUT_MS);
  if (timeoutMs === undefined) return hardMax;
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > hardMax
  ) {
    throw invalidArgument(`timeoutMs must be an integer from 1 to ${hardMax} milliseconds.`);
  }
  return timeoutMs;
}

function parseView(view: unknown): TimelineView {
  if (view === undefined) return 'events';
  if (typeof view === 'string' && (TIMELINE_VIEWS as readonly string[]).includes(view)) {
    return view as TimelineView;
  }
  throw invalidArgument('view must be one of events, turns, or turn_events.');
}

function parseWatchAction(action: unknown): WatchAction {
  if (typeof action === 'string' && (WATCH_ACTIONS as readonly string[]).includes(action)) {
    return action as WatchAction;
  }
  throw invalidArgument('action must be one of start, status, or stop.');
}

function nullableIntegerSchema() {
  return { oneOf: [{ type: 'integer' }, { type: 'null' }] } as const;
}

function timelineEventSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string', required: true },
      sequence: { type: 'integer', required: true },
      eventKind: { type: 'string', enum: EVENT_KINDS, required: true },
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
  } as const;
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
  } as const;
}

function previewLine(text: string, maxChars = RENDER_EVENT_PREVIEW_CHARS): string {
  const single = text.replace(/\s+/gu, ' ').trim();
  if (single.length <= maxChars) return single;
  return `${single.slice(0, maxChars)}...`;
}

function renderWatch(value: WatchOutput, maxChars: number): RenderBlock[] {
  const lines: string[] = [];
  if (value.action === 'start') {
    lines.push(
      value.status === 'already_active'
        ? `Watch already active for agent ${value.agentId} (${value.connectionState}).`
        : `Watch started for agent ${value.agentId} (${value.connectionState}).`,
    );
  } else if (value.action === 'status') {
    lines.push(
      value.status === 'watching'
        ? `Watching agent ${value.agentId} (${value.connectionState}).`
        : `No active watch for agent ${value.agentId}${value.connectionState === 'error' ? ' (last stream errored)' : ''}.`,
    );
  } else {
    lines.push(
      value.status === 'stopped'
        ? `Watch stopped for agent ${value.agentId}.`
        : `No active watch for agent ${value.agentId}.`,
    );
  }
  lines.push(
    `Saved sequence: ${value.lastSavedSequence}; buffered events: ${value.bufferedEvents}; delta previews: ${value.deltaPreviewCount}.`,
  );
  lines.push(`Active streams: ${value.activeStreams}/${value.maxActiveStreams}.`);
  if (value.needsAuthoritativeRefresh) {
    lines.push('Authoritative refresh needed: read saved events with omnara_read_timeline.');
  }
  if (value.pendingInteraction) {
    lines.push('Open interaction pending: check interactions or agent state before assuming idle.');
  }
  if (value.lastActivityAt !== undefined) lines.push(`Last activity: ${value.lastActivityAt}.`);
  if (value.lastError !== undefined) lines.push(`Last stream error: ${value.lastError}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderTimeline(value: TimelineReadResult, maxChars: number): RenderBlock[] {
  const lines: string[] = [];
  if (value.view === 'turns') {
    const turns = value.turns ?? [];
    lines.push(
      `Turns for agent ${value.agentId} in project ${value.projectId} (${turns.length} turn(s)):`,
    );
    if (turns.length === 0) lines.push('No turns found.');
    for (const turn of turns) {
      const preview = turn.latestEvent?.text ?? turn.latestSemanticEvent?.text;
      const suffix =
        preview !== undefined && preview.trim().length > 0 ? `: ${previewLine(preview)}` : '';
      lines.push(
        `- Turn ${turn.id} (#${turn.turnSequence}, ${turn.eventCount} event(s))${suffix}`,
      );
    }
    if (value.truncated) {
      lines.push('Output truncated; request a smaller limit or use beforeTurnSequence.');
    }
    if (value.nextBeforeTurnSequence !== undefined && value.nextBeforeTurnSequence !== null) {
      lines.push(
        `More turns: call omnara_read_timeline with view "turns" and beforeTurnSequence ${value.nextBeforeTurnSequence} (nextBeforeTurnSequence).`,
      );
    }
    return renderTextBlock(lines.join('\n'), maxChars);
  }
  lines.push(
    `Timeline for agent ${value.agentId} in project ${value.projectId} [${value.view}] (${value.events.length} event(s)):`,
  );
  if (value.events.length === 0) lines.push('No saved events found.');
  for (const event of value.events) {
    const parts = [`#${event.sequence}`, `[${event.eventKind}]`, previewLine(event.text)];
    if (event.truncated) parts.push('[truncated]');
    if (event.artifactId !== undefined) parts.push(`artifact ${event.artifactId}`);
    lines.push(`- ${parts.join(' ')}`);
  }
  if (value.truncated) {
    lines.push('Output truncated; narrow the read with limit or a sequence cursor.');
  }
  if (value.nextAfterSequence !== undefined && value.hasMore) {
    lines.push(
      `More results: call omnara_read_timeline with afterSequence ${value.nextAfterSequence} (nextAfterSequence).`,
    );
  }
  if (value.nextBeforeSequence !== undefined && value.nextBeforeSequence !== null) {
    lines.push(
      `Older events: call omnara_read_timeline with beforeSequence ${value.nextBeforeSequence} (nextBeforeSequence).`,
    );
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderWait(value: WaitResult, maxChars: number): RenderBlock[] {
  const lines: string[] = [];
  if (value.status === 'timeout') {
    if (value.reason === 'not_watching') {
      lines.push(`No active watch for agent ${value.agentId}.`);
    } else if (value.reason === 'watch_stopped') {
      lines.push(`Watch for agent ${value.agentId} stopped while waiting.`);
    } else if (value.reason === 'stream_error') {
      lines.push(`Stream for agent ${value.agentId} ended with an error.`);
    } else {
      lines.push(`No update for agent ${value.agentId} within ${value.waitedMs} ms.`);
    }
    if (value.needsAuthoritativeRefresh) {
      lines.push(
        'Authoritative refresh needed: read saved events with omnara_read_timeline.',
      );
    }
    if (
      value.reason === 'not_watching' ||
      value.reason === 'watch_stopped' ||
      value.reason === 'stream_error'
    ) {
      lines.push(
        'Start a watch with omnara_watch_agent action "start", or read saved events with omnara_read_timeline.',
      );
    }
    if (value.pendingInteraction) lines.push('Open interaction pending.');
    return renderTextBlock(lines.join('\n'), maxChars);
  }
  if (value.events.length > 0) {
    lines.push(
      `Update for agent ${value.agentId}: ${value.events.length} saved event(s) (${value.reason}).`,
    );
    for (const event of value.events) {
      const parts = [`#${event.sequence}`, `[${event.eventKind}]`, previewLine(event.text)];
      if (event.truncated) parts.push('[truncated]');
      if (event.artifactId !== undefined) parts.push(`artifact ${event.artifactId}`);
      lines.push(`- ${parts.join(' ')}`);
    }
  } else {
    lines.push(
      `Update for agent ${value.agentId}: ${value.reason} (last saved sequence ${value.lastSavedSequence}).`,
    );
  }
  if (value.pendingInteraction) {
    lines.push('Open interaction pending: verify interactions or refresh with omnara_read_timeline.');
  }
  if (value.needsAuthoritativeRefresh) {
    lines.push('Authoritative refresh needed: read saved events with omnara_read_timeline.');
  }
  if (value.truncated) {
    lines.push('Output truncated; narrow the read or use omnara_read_timeline.');
  }
  lines.push(
    `Next cursor: call omnara_wait_for_update with afterSequence ${value.nextSequence} (nextSequence).`,
  );
  if (!value.watchActive) {
    lines.push(
      'No active watch remains; start one with omnara_watch_agent action "start" or read saved events with omnara_read_timeline.',
    );
  }
  return renderTextBlock(lines.join('\n'), maxChars);
}

function toWatchOutput(
  action: WatchAction,
  agentId: string,
  status: AgentStreamStatus,
  watchStatus: WatchStatus,
): WatchOutput {
  return {
    action,
    agentId: status.agentId.length > 0 ? status.agentId : redactSecrets(agentId),
    status: watchStatus,
    active: status.active,
    connectionState: status.connectionState,
    lastSavedSequence: status.lastSavedSequence,
    bufferedEvents: status.bufferedEvents,
    deltaPreviewCount: status.deltaPreviewCount,
    needsAuthoritativeRefresh: status.needsAuthoritativeRefresh,
    pendingInteraction: status.pendingInteraction,
    activeStreams: status.activeStreams,
    maxActiveStreams: status.maxActiveStreams,
    idleTtlMs: status.idleTtlMs,
    ...(status.lastActivityAt !== undefined ? { lastActivityAt: status.lastActivityAt } : {}),
    ...(status.lastError !== undefined ? { lastError: redactSecrets(status.lastError) } : {}),
  };
}

function capTimelineResult(
  result: TimelineReadResult,
  maxBytes: number,
  context: { afterSequence?: number; beforeSequence?: number },
): TimelineReadResult {
  if (jsonByteLength(result) <= maxBytes) return result;
  let capped: TimelineReadResult = { ...result, truncated: true };
  if (capped.view === 'turns') {
    let turns = capped.turns ? [...capped.turns] : [];
    while (
      turns.length > 0 &&
      jsonByteLength({ ...capped, turns, hasMore: true, truncated: true }) > maxBytes
    ) {
      turns.pop();
    }
    capped = {
      ...capped,
      turns,
      hasMore: true,
      truncated: true,
      nextBeforeTurnSequence:
        turns.length > 0 ? (turns[turns.length - 1]?.turnSequence ?? null) : null,
    };
    while (jsonByteLength(capped) > maxBytes) {
      const last = capped.turns?.[capped.turns.length - 1];
      if (last === undefined) break;
      const candidate = last.latestSemanticEvent ?? last.latestEvent;
      if (candidate === undefined || candidate.text.length === 0) {
        const turnsWithout = capped.turns?.slice(0, -1) ?? [];
        capped = {
          ...capped,
          turns: turnsWithout,
          nextBeforeTurnSequence:
            turnsWithout.length > 0
              ? (turnsWithout[turnsWithout.length - 1]?.turnSequence ?? null)
              : null,
        };
        continue;
      }
      const overflow = jsonByteLength(capped) - maxBytes;
      const target = Math.max(0, utf8ByteLength(candidate.text) - Math.max(overflow, 1));
      const shortened = { ...candidate, text: truncateToBytes(candidate.text, target).text, truncated: true };
      const updatedTurn: TimelineTurnSummary = {
        ...last,
        ...(last.latestEvent !== undefined && last.latestEvent === candidate
          ? { latestEvent: shortened }
          : { latestEvent: last.latestEvent }),
        ...(last.latestSemanticEvent !== undefined && last.latestSemanticEvent === candidate
          ? { latestSemanticEvent: shortened }
          : { latestSemanticEvent: last.latestSemanticEvent }),
      };
      const turns = [...(capped.turns ?? []).slice(0, -1), updatedTurn];
      capped = { ...capped, turns, truncated: true };
    }
    return capped;
  }
  let events = [...capped.events];
  const fallbackNext = (): number => {
    if (capped.view === 'events') {
      if (events.length > 0) return events[events.length - 1]?.sequence ?? 0;
      return context.afterSequence ?? 0;
    }
    return events[events.length - 1]?.sequence ?? context.beforeSequence ?? 0;
  };
  while (
    events.length > 0 &&
    jsonByteLength({
      ...capped,
      events,
      ...(capped.view === 'events'
        ? { nextAfterSequence: events[events.length - 1]?.sequence ?? context.afterSequence ?? 0 }
        : { nextBeforeSequence: events[0]?.sequence ?? context.beforeSequence ?? null }),
      hasMore: true,
      truncated: true,
    }) > maxBytes
  ) {
    events.pop();
  }
  const adjusted: TimelineReadResult = {
    ...capped,
    events,
    hasMore: true,
    truncated: true,
    ...(capped.view === 'events'
      ? { nextAfterSequence: fallbackNext() }
      : { nextBeforeSequence: events[0]?.sequence ?? context.beforeSequence ?? null }),
  };
  capped = adjusted;
  while (jsonByteLength(capped) > maxBytes) {
    const last = capped.events[capped.events.length - 1];
    if (last === undefined) break;
    if (last.text.length === 0) {
      events = capped.events.slice(0, -1);
      capped = {
        ...capped,
        events,
        ...(capped.view === 'events'
          ? { nextAfterSequence: fallbackNext() }
          : { nextBeforeSequence: events[0]?.sequence ?? context.beforeSequence ?? null }),
      };
      continue;
    }
    const overflow = jsonByteLength(capped) - maxBytes;
    const target = Math.max(0, utf8ByteLength(last.text) - Math.max(overflow, 1));
    const replaced: TimelineEvent = {
      ...last,
      text: truncateToBytes(last.text, target).text,
      truncated: true,
    };
    events = [...capped.events.slice(0, -1), replaced];
    capped = {
      ...capped,
      events,
      ...(capped.view === 'events'
        ? { nextAfterSequence: replaced.sequence }
        : { nextBeforeSequence: events[0]?.sequence ?? context.beforeSequence ?? null }),
    };
  }
  return capped;
}

/** Register the Batch 3 timeline, watch, and wait tools and return their disposer. */
export function registerEventTools(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const limitMax = Math.max(1, Math.min(config.maxEventsPerRead, MAX_EVENTS_HARD_MAX));
  const waitHardMax = Math.min(config.defaultWaitTimeoutMs, MAX_WAIT_TIMEOUT_MS);

  const readTimelineTool = defineTool({
    name: 'omnara_read_timeline',
    description:
      'Read the saved Omnara timeline for one agent: durable events, turn summaries, or events inside one turn, with sequence-based pagination and bounded text. Use this for durable recovery after a disconnect or an aborted wait.',
    parameters: {
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...). Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...). Overrides defaultProjectId; when omitted, defaultProjectId is used. Use omnara_list_projects to find one.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) whose saved timeline to read.',
      },
      view: {
        type: 'string',
        enum: TIMELINE_VIEWS,
        description:
          'Timeline view: events (default), turns for turn summaries, or turn_events for one turn (requires turnId).',
      },
      afterSequence: {
        type: 'integer',
        description:
          'Exclusive saved-event sequence cursor: returns events after this sequence. Events view only; cannot be combined with beforeSequence.',
      },
      beforeSequence: {
        type: 'integer',
        description:
          'Exclusive sequence boundary: returns older events before this sequence. Supported for events and turn_events views.',
      },
      beforeTurnSequence: {
        type: 'integer',
        description:
          'Exclusive turn-sequence boundary: returns older turns before this sequence. Turns view only.',
      },
      turnId: {
        type: 'string',
        description:
          'Turn ID (trn_...) to read events for. Required for the turn_events view; rejected for other views.',
      },
      limit: {
        type: 'integer',
        description: `Page size from 1 to ${limitMax} (default ${limitMax}).`,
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
        return renderTimeline(value as TimelineReadResult, config.maxRenderTextChars);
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
        const beforeTurnSequence = parseNonNegativeSequence(
          args.beforeTurnSequence,
          'beforeTurnSequence',
        );
        const turnId =
          view === 'turn_events'
            ? requireId(args.turnId, 'turnId')
            : explicitId(args.turnId, 'turnId');
        const limit = parseTimelineLimit(args.limit, config.maxEventsPerRead);
        if (view !== 'events' && afterSequence !== undefined) {
          throw invalidArgument('afterSequence is only supported with the events view.');
        }
        if (view === 'turns' && beforeSequence !== undefined) {
          throw invalidArgument(
            'beforeSequence is only supported with the events and turn_events views.',
          );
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
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
        const signalOption = exec.signal !== undefined ? { signal: exec.signal } : {};
        const path = { orgID: orgId, projectID: projectId, agentID: agentId };
        let result: TimelineReadResult;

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
            truncated: limited || events.some((event) => event.truncated),
          };
        } else if (view === 'turns') {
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
          const turns: TimelineTurnSummary[] = rawTurns
            .slice(0, config.maxEventsPerRead)
            .map((turn) => {
              const latestEvent =
                turn.latest_event !== undefined
                  ? projectAgentEvent(turn.latest_event, config.maxEventTextBytes)
                  : undefined;
              const latestSemanticEvent =
                turn.latest_semantic_event !== undefined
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
          const truncatedEvents = turns.some(
            (turn) =>
              turn.latestEvent?.truncated === true ||
              turn.latestSemanticEvent?.truncated === true,
          );
          result = {
            view,
            orgId: redactSecrets(orgId),
            projectId: redactSecrets(projectId),
            agentId: redactSecrets(agentId),
            events: [],
            turns,
            nextBeforeTurnSequence: nextBeforeTurn,
            hasMore: nextBeforeTurn !== null || limited,
            truncated: limited || truncatedEvents,
          };
        } else {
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
            truncated: limited || events.some((event) => event.truncated),
          };
        }

        const capped = capTimelineResult(result, config.maxResponseBytes, {
          ...(afterSequence !== undefined ? { afterSequence } : {}),
          ...(beforeSequence !== undefined ? { beforeSequence } : {}),
        });
        return redactDeep(capped);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  const watchAgentTool = defineTool({
    name: 'omnara_watch_agent',
    description:
      'Start, inspect, or stop a host-side live event watch for one agent. A watch delivers saved events and tool-call or interaction updates to omnara_wait_for_update and is bounded by the configured active-stream and idle limits.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: WATCH_ACTIONS,
        description: 'Watch action: start opens a live watch, status inspects it, stop closes it.',
      },
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) whose live watch to start, inspect, or stop.',
      },
      orgId: {
        type: 'string',
        description:
          'Organization ID (org_...) used when starting a watch. Overrides defaultOrgId; when omitted, the configured defaultOrgId is used, or the only organization visible to the credential.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...) used when starting a watch. Overrides defaultProjectId; when omitted, defaultProjectId is used.',
      },
      afterSequence: {
        type: 'integer',
        description:
          'Optional saved-event sequence cursor to resume from when starting a watch; omit to stream only future events. Start action only.',
      },
    },
    timeoutMs: READ_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: WATCH_ACTIONS, required: true },
          agentId: { type: 'string', required: true },
          status: { type: 'string', enum: WATCH_STATUSES, required: true },
          active: { type: 'boolean', required: true },
          connectionState: {
            type: 'string',
            enum: CONNECTION_STATES,
            required: true,
          },
          lastSavedSequence: { type: 'integer', required: true },
          bufferedEvents: { type: 'integer', required: true },
          deltaPreviewCount: { type: 'integer', required: true },
          needsAuthoritativeRefresh: { type: 'boolean', required: true },
          pendingInteraction: { type: 'boolean', required: true },
          activeStreams: { type: 'integer', required: true },
          maxActiveStreams: { type: 'integer', required: true },
          idleTtlMs: { type: 'integer', required: true },
          lastActivityAt: { type: 'string' },
          lastError: { type: 'string' },
        },
      },
      render(_args, value) {
        return renderWatch(value as WatchOutput, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        validateScopeArgs(args);
        const agentId = requireId(args.agentId, 'agentId');
        const action = parseWatchAction(args.action);
        const afterSequence = parseNonNegativeSequence(args.afterSequence, 'afterSequence');
        if (action !== 'start' && afterSequence !== undefined) {
          throw invalidArgument('afterSequence is only supported with action "start".');
        }
        const hub = service.streamHub;
        if (action === 'status') {
          const status = hub.status(agentId);
          return redactDeep(
            toWatchOutput('status', agentId, status, status.active ? 'watching' : 'not_watched'),
          );
        }
        if (action === 'stop') {
          const stopped = hub.stopWatch(agentId);
          return redactDeep(
            toWatchOutput(
              'stop',
              agentId,
              stopped.status,
              stopped.stopped ? 'stopped' : 'not_active',
            ),
          );
        }
        const current = hub.status(agentId);
        if (current.active) {
          return redactDeep(toWatchOutput('start', agentId, current, 'already_active'));
        }
        hub.ensureCapacity(agentId);
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal);
        const started = hub.startWatch({
          client,
          orgId,
          projectId,
          agentId,
          ...(afterSequence !== undefined ? { afterSequence } : {}),
        });
        return redactDeep(
          toWatchOutput(
            'start',
            agentId,
            started.status,
            started.alreadyActive ? 'already_active' : 'started',
          ),
        );
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  const waitForUpdateTool = defineTool({
    name: 'omnara_wait_for_update',
    description:
      'Wait briefly for the next update on a watched agent: a new saved event, a tool-call or interaction update, or a reconnect that needs an authoritative refresh. Settles on timeout or cancellation and never stops the shared watch.',
    parameters: {
      agentId: {
        type: 'string',
        required: true,
        description: 'Agent ID (agt_...) whose active watch to wait on.',
      },
      afterSequence: {
        type: 'integer',
        description:
          'Saved-event sequence cursor from a previous nextSequence: only events with a later sequence count as updates. Omit to accept any buffered event or wait for the next update.',
      },
      timeoutMs: {
        type: 'integer',
        description: `Maximum wait in milliseconds from 1 to ${waitHardMax} (hard cap 120000); defaults to ${waitHardMax}.`,
      },
    },
    timeoutMs: waitHardMax + WAIT_TIMEOUT_OVERHEAD_MS,
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          agentId: { type: 'string', required: true },
          status: { type: 'string', enum: ['update', 'timeout'], required: true },
          reason: { type: 'string', enum: WAIT_REASONS, required: true },
          events: {
            type: 'array',
            required: true,
            items: timelineEventSchema(),
          },
          nextSequence: { type: 'integer', required: true },
          lastSavedSequence: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          watchActive: { type: 'boolean', required: true },
          connectionState: {
            type: 'string',
            enum: CONNECTION_STATES,
            required: true,
          },
          needsAuthoritativeRefresh: { type: 'boolean', required: true },
          pendingInteraction: { type: 'boolean', required: true },
          waitedMs: { type: 'integer', required: true },
        },
      },
      render(_args, value) {
        return renderWait(value as WaitResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const agentId = requireId(args.agentId, 'agentId');
        const afterSequence = parseNonNegativeSequence(args.afterSequence, 'afterSequence');
        const timeoutMs = parseWaitTimeout(args.timeoutMs, config);
        const result = await service.streamHub.waitForUpdate({
          agentId,
          ...(afterSequence !== undefined ? { afterSequence } : {}),
          timeoutMs,
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        return redactDeep(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  const disposers = [
    ctx.tools.register(readTimelineTool),
    ctx.tools.register(watchAgentTool),
    ctx.tools.register(waitForUpdateTool),
  ];
  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
