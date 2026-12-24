import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  READ_TIMEOUT_MS,
  assertNotAborted,
  normalizeToolError,
  redactDeep,
  renderTextBlock,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import { MAX_WAIT_TIMEOUT_MS } from '../stream-hub.js';
import type { AgentStreamStatus, WaitResult } from '../stream-hub.js';
import {
  invalidArgument,
  parseNonNegativeSequence,
  renderEventLine,
  requireId,
  timelineEventSchema,
} from './timeline.js';
import { presentersFor } from '../presentation.js';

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
const WAIT_TIMEOUT_OVERHEAD_MS = 5_000;

type WatchAction = (typeof WATCH_ACTIONS)[number];
type WatchStatus = (typeof WATCH_STATUSES)[number];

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

function parseWatchAction(action: unknown): WatchAction {
  if (typeof action === 'string' && (WATCH_ACTIONS as readonly string[]).includes(action)) {
    return action as WatchAction;
  }
  throw invalidArgument('action must be one of start, status, or stop.');
}

function renderWatch(value: WatchOutput, maxChars: number): RenderBlock[] {
  const lines: string[] = [];
  if (value.action === 'start') {
    lines.push(
      value.status === 'already_active'
        ? `Watch already active for agent ${value.agentId} (${value.connectionState}).`
        : `Watch started for agent ${value.agentId} (${value.connectionState}).`,
    );
    lines.push(
      `Next: call omnara_wait_for_update for agent ${value.agentId} to receive the next update.`,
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
      lines.push(renderEventLine(event));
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
  if (value.events.some((event) => event.truncated)) {
    lines.push('Event text truncated to the per-event byte limit.');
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

/** Register the Batch 3 watch tool and return its disposer. */
export function registerWatchAgentTool(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const watchAgentTool = defineTool({
    name: 'omnara_watch_agent',
    ...presentersFor('omnara_watch_agent', config.maxRenderTextChars),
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
          'Organization ID (org_...); start action only. Overrides defaultOrgId; else the configured default or the only visible organization.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...); start action only. Overrides defaultProjectId; find one with omnara_list_projects.',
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

  return ctx.tools.register(watchAgentTool);
}

/** Register the Batch 3 wait tool and return its disposer. */
export function registerWaitForUpdateTool(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const waitHardMax = Math.min(config.defaultWaitTimeoutMs, MAX_WAIT_TIMEOUT_MS);

  const waitForUpdateTool = defineTool({
    name: 'omnara_wait_for_update',
    ...presentersFor('omnara_wait_for_update', config.maxRenderTextChars),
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
        description: `Maximum wait in milliseconds from 1 to ${waitHardMax}; defaults to ${waitHardMax}. The limit is the host's defaultWaitTimeoutMs.`,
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

  return ctx.tools.register(waitForUpdateTool);
}
