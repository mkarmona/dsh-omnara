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
  renderFullTextBlock,
  renderTextBlock,
  resolveScope,
  validateScopeArgs,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import { MAX_WAIT_TIMEOUT_MS } from '../stream-hub.js';
import type { AgentStreamStatus, WaitResult } from '../stream-hub.js';
import {
  NOTIFY_EVENTS,
  NOTIFY_MODES,
  isWakeAgentTarget,
} from '../wake-bridge.js';
import type {
  ActiveNotifyMode,
  NotifyEventKind,
  NotifyMode,
  WakeAgentTarget,
  WakeStatus,
} from '../wake-bridge.js';
import {
  invalidArgument,
  parseNonNegativeSequence,
  renderEventLine,
  renderSingleEvent,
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
  'budget_too_small',
] as const;
const WAIT_TIMEOUT_OVERHEAD_MS = 5_000;

type WatchAction = (typeof WATCH_ACTIONS)[number];
type WatchStatus = (typeof WATCH_STATUSES)[number];
type WaitOutput = WaitResult & { wake: WakeStatus };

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
  wake: WakeStatus;
}

function wakeStatusSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      mode: { type: 'string', enum: [...NOTIFY_MODES], required: true },
      paused: { type: 'boolean', required: true },
      pausedReason: { type: 'string' },
      events: { type: 'array', items: { type: 'string', enum: [...NOTIFY_EVENTS] } },
      pending: { type: 'boolean', required: true },
      wakesSent: { type: 'integer', required: true },
    },
  } as const;
}

function parseNotify(notify: unknown): NotifyMode {
  if (notify === undefined) return 'off';
  if (typeof notify === 'string' && (NOTIFY_MODES as readonly string[]).includes(notify)) {
    return notify as NotifyMode;
  }
  throw invalidArgument('notify must be one of off, inject, followup, or steer.');
}

function parseNotifyEvents(notifyEvents: unknown): NotifyEventKind[] | undefined {
  if (notifyEvents === undefined) return undefined;
  const allowed = 'model_output, interaction, turn_error, or stream_error';
  if (!Array.isArray(notifyEvents)) {
    throw invalidArgument(`notifyEvents must be an array of event kinds: ${allowed}.`);
  }
  if (notifyEvents.length === 0) {
    throw invalidArgument(`notifyEvents must contain at least one of ${allowed}.`);
  }
  if (notifyEvents.length > NOTIFY_EVENTS.length) {
    throw invalidArgument(`notifyEvents may contain at most ${NOTIFY_EVENTS.length} entries.`);
  }
  const selected = new Set<NotifyEventKind>();
  for (const entry of notifyEvents) {
    if (
      typeof entry !== 'string' ||
      !(NOTIFY_EVENTS as readonly string[]).includes(entry)
    ) {
      throw invalidArgument(`notifyEvents values must be one of ${allowed}.`);
    }
    const kind = entry as NotifyEventKind;
    if (selected.has(kind)) {
      throw invalidArgument('notifyEvents must not contain duplicate event kinds.');
    }
    selected.add(kind);
  }
  return NOTIFY_EVENTS.filter((event) => selected.has(event));
}

function requireWakeAgent(agent: unknown, mode: ActiveNotifyMode): WakeAgentTarget {
  if (!isWakeAgentTarget(agent)) {
    throw invalidArgument(
      `notify "${mode}" requires a dsh agent context (exec.agent) with wake methods to target; call omnara_watch_agent from an agent turn or use notify "off".`,
    );
  }
  return agent;
}

function wakeStatusOf(status: WakeStatus): WakeStatus {
  return {
    mode: status.mode,
    paused: status.paused,
    ...(status.pausedReason !== undefined ? { pausedReason: redactSecrets(status.pausedReason) } : {}),
    ...(status.events !== undefined ? { events: status.events } : {}),
    pending: status.pending,
    wakesSent: status.wakesSent,
  };
}

export type ActiveWakeReconcileAction = 'disarm' | 'rearm' | 'unchanged' | 'reject';

export interface ActiveWakeReconcileResult {
  action: ActiveWakeReconcileAction;
  events?: NotifyEventKind[];
  reason?: string;
}

/**
 * Decide how `start` should reconcile an already-active watch's wake arm.
 * Pure so the active-watch rules stay explicit and directly testable.
 */
export function reconcileActiveWakeArm(params: {
  agentId: string;
  notify: NotifyMode;
  notifyProvided: boolean;
  notifyEvents: readonly NotifyEventKind[] | undefined;
  currentWake: WakeStatus;
}): ActiveWakeReconcileResult {
  if (params.notifyProvided && params.notify === 'off') return { action: 'disarm' };
  if (params.notify === 'off') return { action: 'unchanged' };
  const requestedEvents =
    params.notifyEvents !== undefined ? [...params.notifyEvents] : [...NOTIFY_EVENTS];
  const currentEvents = params.currentWake.events ?? [];
  const sameConfig =
    params.currentWake.mode === params.notify &&
    requestedEvents.length === currentEvents.length &&
    requestedEvents.every((event) => currentEvents.includes(event));
  if (params.currentWake.paused) return { action: 'rearm', events: requestedEvents };
  if (sameConfig) return { action: 'unchanged' };
  return {
    action: 'reject',
    reason: `A watch is already active for agent ${params.agentId}; call omnara_watch_agent action "stop" before changing notify settings.`,
  };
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
  pushWakeStatusLines(lines, value.wake, true);
  if (value.lastActivityAt !== undefined) lines.push(`Last activity: ${value.lastActivityAt}.`);
  if (value.lastError !== undefined) lines.push(`Last stream error: ${value.lastError}`);
  return renderTextBlock(lines.join('\n'), maxChars);
}

function renderWait(value: WaitOutput, maxChars: number): RenderBlock[] {
  const lines: string[] = [];
  if (value.status === 'timeout') {
    if (value.reason === 'not_watching') {
      lines.push(`No active watch for agent ${value.agentId}.`);
    } else if (value.reason === 'watch_stopped') {
      lines.push(`Watch for agent ${value.agentId} stopped while waiting.`);
    } else if (value.reason === 'stream_error') {
      lines.push(`Stream for agent ${value.agentId} ended with an error.`);
    } else if (value.reason === 'budget_too_small') {
      lines.push(
        `Response budget too small to return buffered events for agent ${value.agentId}; raise maxResponseBytes or read saved events with omnara_read_timeline.`,
      );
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
      value.reason === 'stream_error' ||
      value.reason === 'budget_too_small'
    ) {
      lines.push(
        'Start a watch with omnara_watch_agent action "start", or read saved events with omnara_read_timeline.',
      );
    }
    if (value.pendingInteraction) lines.push('Open interaction pending.');
    appendWaitWakeLines(lines, value.wake);
    return renderTextBlock(lines.join('\n'), maxChars);
  }
  const singleEvent = value.events.length === 1;
  if (value.events.length > 0) {
    lines.push(
      `Update for agent ${value.agentId}: ${value.events.length} saved event(s) (${value.reason}).`,
    );
    if (singleEvent) {
      for (const event of value.events) lines.push(renderSingleEvent(event));
    } else {
      for (const event of value.events) {
        lines.push(renderEventLine(event));
      }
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
    lines.push('Event content truncated to fit the per-event or response byte limit.');
  }
  lines.push(
    `Next cursor: call omnara_wait_for_update with afterSequence ${value.nextSequence} (nextSequence).`,
  );
  if (!value.watchActive) {
    lines.push(
      'No active watch remains; start one with omnara_watch_agent action "start" or read saved events with omnara_read_timeline.',
    );
  }
  appendWaitWakeLines(lines, value.wake);
  return singleEvent
    ? renderFullTextBlock(lines.join('\n'))
    : renderTextBlock(lines.join('\n'), maxChars);
}

function pushWakeStatusLines(lines: string[], wake: WakeStatus, detailed = false): void {
  if (wake.paused) {
    lines.push(`Wake bridge auto-paused: ${wake.pausedReason ?? 'rate limit reached'}`);
    lines.push(
      'No further wakes until you re-arm with a new start or stop and start the watch.',
    );
    return;
  }
  if (wake.mode === 'off') return;
  if (detailed) {
    const events = wake.events?.join(', ') ?? NOTIFY_EVENTS.join(', ');
    lines.push(
      `Wake bridge: ${wake.mode} (events: ${events}; wakes sent: ${wake.wakesSent}${wake.pending ? '; debounce pending' : ''}).`,
    );
  } else {
    lines.push(`Wake bridge: ${wake.mode} (wakes sent: ${wake.wakesSent}).`);
  }
}

function appendWaitWakeLines(lines: string[], wake: WakeStatus): void {
  pushWakeStatusLines(lines, wake);
}

function toWatchOutput(
  action: WatchAction,
  agentId: string,
  status: AgentStreamStatus,
  watchStatus: WatchStatus,
  wake: WakeStatus,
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
    wake: wakeStatusOf(wake),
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
      'Start, inspect, or stop a host-side live event watch for one agent. A watch delivers saved events and tool-call or interaction updates to omnara_wait_for_update and is bounded by the configured active-stream and idle limits. Start can opt in to delivering meaningful Omnara events to the calling dsh agent in-process: followup or steer wakes an idle agent, while inject only queues silent context for a running agent and never wakes an idle driver.',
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
          'Organization ID (org_...); start action only. Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
      },
      projectId: {
        type: 'string',
        description:
          'Project ID (proj_...); start action only. Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
      },
      afterSequence: {
        type: 'integer',
        description:
          'Saved-event sequence cursor to resume from when starting a watch; omit to resume from the retained cursor/ring when present (else stream only future events), pass an explicit value to override. Start action only.',
      },
      notify: {
        type: 'string',
        enum: NOTIFY_MODES,
        description:
          'Notify mode for the calling dsh agent: default off, or inject, followup, or steer to call the matching wake method on that agent. followup or steer wakes an idle agent and authorizes background turn wake-ups that may spend model tokens; inject queues silent model-facing context that a running agent claims at its next step and never wakes an idle driver. Start action only; a mode other than off requires an agent context.',
      },
      notifyEvents: {
        type: 'array',
        items: { type: 'string', enum: NOTIFY_EVENTS },
        description:
          'Wake event kinds to deliver: model_output, interaction, turn_error, or stream_error; default all four. Start action only; requires notify other than off.',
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
          wake: { ...wakeStatusSchema(), required: true },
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
        if (action !== 'start' && args.notify !== undefined) {
          throw invalidArgument('notify is only supported with action "start".');
        }
        if (action !== 'start' && args.notifyEvents !== undefined) {
          throw invalidArgument('notifyEvents is only supported with action "start".');
        }
        const hub = service.streamHub;
        if (action === 'status') {
          const status = hub.status(agentId);
          return redactDeep(
            toWatchOutput(
              'status',
              agentId,
              status,
              status.active ? 'watching' : 'not_watched',
              service.wakeBridge.status(agentId),
            ),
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
              service.wakeBridge.status(agentId),
            ),
          );
        }
        const notify = parseNotify(args.notify);
        const notifyEvents = parseNotifyEvents(args.notifyEvents);
        if (notifyEvents !== undefined && notify === 'off') {
          throw invalidArgument('notifyEvents requires notify "inject", "followup", or "steer".');
        }
        const wakeAgent =
          notify === 'off' ? undefined : requireWakeAgent(exec.agent, notify);
        const current = hub.status(agentId);
        if (current.active) {
          const currentWake = service.wakeBridge.status(agentId);
          const reconciled = reconcileActiveWakeArm({
            agentId,
            notify,
            notifyProvided: args.notify !== undefined,
            notifyEvents,
            currentWake,
          });
          if (reconciled.action === 'disarm') {
            service.wakeBridge.disarm(agentId);
          } else if (
            reconciled.action === 'rearm' &&
            wakeAgent !== undefined &&
            notify !== 'off'
          ) {
            service.wakeBridge.arm({
              agentId,
              mode: notify,
              events: reconciled.events ?? [...NOTIFY_EVENTS],
              agent: wakeAgent,
            });
          } else if (reconciled.action === 'reject') {
            throw invalidArgument(
              reconciled.reason ??
                `A watch is already active for agent ${agentId}; call omnara_watch_agent action "stop" before changing notify settings.`,
            );
          }
          return redactDeep(
            toWatchOutput(
              'start',
              agentId,
              current,
              'already_active',
              service.wakeBridge.status(agentId),
            ),
          );
        }
        hub.ensureCapacity(agentId);
        const client = await service.resolveClient(ctx);
        const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
        const started = hub.startWatch({
          client,
          orgId,
          projectId,
          agentId,
          ...(afterSequence !== undefined ? { afterSequence } : {}),
        });
        if (notify !== 'off' && wakeAgent !== undefined) {
          service.wakeBridge.arm({
            agentId,
            mode: notify,
            events: notifyEvents ?? [...NOTIFY_EVENTS],
            agent: wakeAgent,
          });
        }
        return redactDeep(
          toWatchOutput(
            'start',
            agentId,
            started.status,
            started.alreadyActive ? 'already_active' : 'started',
            service.wakeBridge.status(agentId),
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
          wake: { ...wakeStatusSchema(), required: true },
        },
      },
      render(_args, value) {
        return renderWait(value as WaitOutput, config.maxRenderTextChars);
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
        return redactDeep({ ...result, wake: service.wakeBridge.status(agentId) });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  return ctx.tools.register(waitForUpdateTool);
}
