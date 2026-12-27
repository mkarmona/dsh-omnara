import type { Context } from '@deepseek-ai/cordis';
import { sdk as omnaraSdk } from '@omnara/sdk';
import type { OmnaraClient } from '@omnara/sdk';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { CONFIG_FALLBACKS, readLiveNumber } from '../config.js';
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
import { MAX_WAIT_TIMEOUT_MS, OmnaraStreamLimitError } from '../stream-hub.js';
import type { AgentStreamStatus, WaitResult } from '../stream-hub.js';
import {
  DEFAULT_NOTIFY_EVENTS,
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
  deliveredSavedSequences,
  invalidArgument,
  parseNonNegativeSequence,
  renderEventLine,
  renderSingleEvent,
  requireId,
  timelineEventSchema,
} from './timeline.js';
import { presentersFor } from '../presentation.js';

const WATCH_ACTIONS = ['start', 'status', 'stop', 'prune_retained'] as const;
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
type WatchOutputAction = Exclude<WatchAction, 'prune_retained'>;
type WatchStatus = (typeof WATCH_STATUSES)[number];
type WaitOutput = WaitResult & { wake: WakeStatus };

interface WatchOutput {
  action: WatchOutputAction;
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
  retainedForgotten?: boolean;
}

interface WatchPruneOutput {
  action: 'prune_retained';
  pruned: number;
  activeWatchesUnchanged: boolean;
  erroredWatchesUnchanged: boolean;
  serverHistoryUntouched: boolean;
}

type WatchToolOutput = WatchOutput | WatchPruneOutput;

const WATCH_OPTION_KEYS = new Set(['notify', 'notifyEvents', 'includeIntermediateToolUse']);

export type WatchSkipReason = 'max_active_streams' | 'no_agent_context' | 'watch_error';

export type WatchStartOutcome =
  | { kind: 'started'; baselineSequence: number }
  | { kind: 'already_active' }
  | { kind: 'skipped'; reason: WatchSkipReason };

export interface WatchOption {
  notify: NotifyMode;
  notifyEvents?: NotifyEventKind[];
  includeIntermediateToolUse?: boolean;
}

export interface WatchResultFields {
  watchStarted: boolean;
  watchNotify: NotifyMode;
  watchArmedNotify?: NotifyMode;
  watchAlreadyActive?: boolean;
  watchSkipped?: WatchSkipReason;
  watchBaselineSequence?: number;
  watchHint: string;
}

export function parseNotify(notify: unknown): NotifyMode {
  if (notify === undefined) return 'off';
  if (typeof notify === 'string' && (NOTIFY_MODES as readonly string[]).includes(notify)) {
    return notify as NotifyMode;
  }
  throw invalidArgument('notify must be one of off, inject, followup, or steer.');
}

export function parseNotifyEvents(notifyEvents: unknown): NotifyEventKind[] | undefined {
  if (notifyEvents === undefined) return undefined;
  const allowed = 'model_output, interaction, tool_result_failed, or stream_error';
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

export function parseIncludeIntermediateToolUse(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw invalidArgument('includeIntermediateToolUse must be a boolean.');
  }
  return value;
}

/**
 * Strict validation for the opt-in `watch` object on send/launch tools. The
 * notify mode is required and never defaults; invalid shapes fail closed
 * before any network mutation.
 */
export function parseWatchOption(value: unknown): WatchOption | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalidArgument('watch must be an object with a required notify mode.');
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!WATCH_OPTION_KEYS.has(key)) {
      throw invalidArgument(
        'watch supports only notify, notifyEvents, and includeIntermediateToolUse.',
      );
    }
  }
  if (
    typeof record.notify !== 'string' ||
    !(NOTIFY_MODES as readonly string[]).includes(record.notify)
  ) {
    throw invalidArgument('watch.notify is required and must be one of off, inject, followup, or steer.');
  }
  const notify = record.notify as NotifyMode;
  const notifyEvents = parseNotifyEvents(record.notifyEvents);
  const includeIntermediateToolUse = parseIncludeIntermediateToolUse(
    record.includeIntermediateToolUse,
  );
  if (notifyEvents !== undefined && notify === 'off') {
    throw invalidArgument('notifyEvents requires notify "inject", "followup", or "steer".');
  }
  if (includeIntermediateToolUse !== undefined && notify === 'off') {
    throw invalidArgument(
      'includeIntermediateToolUse requires notify "inject", "followup", or "steer".',
    );
  }
  return {
    notify,
    ...(notifyEvents !== undefined ? { notifyEvents } : {}),
    ...(includeIntermediateToolUse !== undefined ? { includeIntermediateToolUse } : {}),
  };
}

export async function resolveLatestSavedSequence(params: {
  client: OmnaraClient;
  orgId: string;
  projectId: string;
  agentId: string;
  signal?: AbortSignal;
}): Promise<number> {
  const response = await omnaraSdk.listEvents({
    client: params.client,
    path: { orgID: params.orgId, projectID: params.projectId, agentID: params.agentId },
    query: { before_sequence: 0, limit: 1 },
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
  const payload = response.data as { data?: unknown } | undefined;
  const raw = Array.isArray(payload?.data) ? payload.data : [];
  let latest = 0;
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const sequence = (item as { sequence?: unknown }).sequence;
    if (
      typeof sequence === 'number' &&
      Number.isSafeInteger(sequence) &&
      sequence >= 0 &&
      sequence > latest
    ) {
      latest = sequence;
    }
  }
  return latest;
}

export function requireWakeAgent(agent: unknown, mode: ActiveNotifyMode): WakeAgentTarget {
  if (!isWakeAgentTarget(agent)) {
    throw invalidArgument(
      `notify "${mode}" requires a dsh agent context (exec.agent) with wake methods to target; call omnara_watch_agent from an agent turn or use notify "off".`,
    );
  }
  return agent;
}

export interface StartHostWatchParams {
  service: OmnaraService;
  client: OmnaraClient;
  orgId: string;
  projectId: string;
  agentId: string;
  notify: NotifyMode;
  notifyEvents?: NotifyEventKind[];
  includeIntermediateToolUse?: boolean;
  wakeAgent?: WakeAgentTarget;
  signal?: AbortSignal;
}

/**
 * Start the host SSE watch + optional wake arm shared by `omnara_watch_agent`
 * and the opt-in send/launch `watch` option. Expected skips never throw and
 * leave no partial watch or wake arm behind.
 */
export async function startHostWatchForAgent(
  params: StartHostWatchParams,
): Promise<WatchStartOutcome> {
  const { service, agentId, notify } = params;
  if (notify !== 'off' && params.wakeAgent === undefined) {
    return { kind: 'skipped', reason: 'no_agent_context' };
  }
  const hub = service.streamHub;
  if (hub.status(agentId).active) {
    return { kind: 'already_active' };
  }
  try {
    hub.ensureCapacity(agentId);
  } catch (error) {
    return {
      kind: 'skipped',
      reason: error instanceof OmnaraStreamLimitError ? 'max_active_streams' : 'watch_error',
    };
  }
  let watchStarted = false;
  let armAttempted = false;
  try {
    const baseline = await resolveLatestSavedSequence({
      client: params.client,
      orgId: params.orgId,
      projectId: params.projectId,
      agentId,
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
    if (params.signal?.aborted === true) {
      throw new Error('Watch start aborted before opening the stream.');
    }
    const started = hub.startWatch({
      client: params.client,
      orgId: params.orgId,
      projectId: params.projectId,
      agentId,
      afterSequence: baseline,
      explicitAfterSequence: false,
    });
    if (started.alreadyActive) {
      return { kind: 'already_active' };
    }
    watchStarted = true;
    if (notify !== 'off' && params.wakeAgent !== undefined) {
      armAttempted = true;
      service.wakeBridge.arm({
        agentId,
        mode: notify,
        events: params.notifyEvents ?? [...DEFAULT_NOTIFY_EVENTS],
        includeIntermediateToolUse: params.includeIntermediateToolUse === true,
        baselineSequence: baseline,
        acknowledgedSequence: baseline,
        agent: params.wakeAgent,
      });
    }
    return { kind: 'started', baselineSequence: baseline };
  } catch (error) {
    if (watchStarted && hub.status(agentId).active) {
      try {
        hub.stopWatch(agentId);
      } catch {
        // Best-effort cleanup; the send/launch result must not be altered.
      }
      try {
        hub.forgetRetained(agentId);
      } catch {
        // Best-effort cleanup; the send/launch result must not be altered.
      }
    }
    if (armAttempted) {
      try {
        service.wakeBridge.disarm(agentId);
      } catch {
        // Best-effort cleanup; the send/launch result must not be altered.
      }
    }
    return {
      kind: 'skipped',
      reason: error instanceof OmnaraStreamLimitError ? 'max_active_streams' : 'watch_error',
    };
  }
}

export async function resolveWatchFieldsForTool(params: {
  option: WatchOption;
  service: OmnaraService;
  client: OmnaraClient;
  orgId: string;
  projectId: string;
  agentId: string;
  redactedAgentId: string;
  execAgent: unknown;
  signal?: AbortSignal;
  successNoun: 'message' | 'launch';
}): Promise<WatchResultFields> {
  const { option } = params;
  let wakeAgent: WakeAgentTarget | undefined;
  if (option.notify !== 'off') {
    try {
      wakeAgent = requireWakeAgent(params.execAgent, option.notify);
    } catch {
      wakeAgent = undefined;
    }
  }
  let outcome: WatchStartOutcome;
  try {
    outcome = await startHostWatchForAgent({
      service: params.service,
      client: params.client,
      orgId: params.orgId,
      projectId: params.projectId,
      agentId: params.agentId,
      notify: option.notify,
      ...(option.notifyEvents !== undefined ? { notifyEvents: option.notifyEvents } : {}),
      ...(option.includeIntermediateToolUse !== undefined
        ? { includeIntermediateToolUse: option.includeIntermediateToolUse }
        : {}),
      ...(wakeAgent !== undefined ? { wakeAgent } : {}),
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch {
    outcome = { kind: 'skipped', reason: 'watch_error' };
  }
  if (outcome.kind === 'started') {
    return {
      watchStarted: true,
      watchNotify: option.notify,
      watchBaselineSequence: outcome.baselineSequence,
      watchHint: `Call omnara_wait_for_update for agent ${params.redactedAgentId}.`,
    };
  }
  if (outcome.kind === 'already_active') {
    const armed = params.service.wakeBridge.status(params.agentId).mode;
    return {
      watchStarted: true,
      watchNotify: option.notify,
      watchArmedNotify: armed,
      watchAlreadyActive: true,
      watchHint: `A watch was already active with notify ${armed}; requested notify ${option.notify} was not applied (left unchanged).`,
    };
  }
  const hint =
    outcome.reason === 'max_active_streams'
      ? 'Watch not started: active-stream limit reached; stop an unused watch with omnara_watch_agent action "stop" and retry.'
      : outcome.reason === 'no_agent_context'
        ? 'Watch not started: notify wake needs an agent context.'
        : `Watch not started: baseline lookup or stream start failed; the ${params.successNoun} succeeded — retry with omnara_watch_agent action "start".`;
  return {
    watchStarted: false,
    watchNotify: option.notify,
    watchSkipped: outcome.reason,
    watchHint: hint,
  };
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
      includeIntermediateToolUse: { type: 'boolean' },
      baselineSequence: { type: 'integer' },
      acknowledgedSequence: { type: 'integer' },
      pending: { type: 'boolean', required: true },
      wakesSent: { type: 'integer', required: true },
    },
  } as const;
}

function wakeStatusOf(status: WakeStatus): WakeStatus {
  return {
    mode: status.mode,
    paused: status.paused,
    ...(status.pausedReason !== undefined ? { pausedReason: redactSecrets(status.pausedReason) } : {}),
    ...(status.events !== undefined ? { events: status.events } : {}),
    ...(status.includeIntermediateToolUse === true ? { includeIntermediateToolUse: true } : {}),
    ...(status.baselineSequence !== undefined
      ? { baselineSequence: status.baselineSequence }
      : {}),
    ...(status.acknowledgedSequence !== undefined
      ? { acknowledgedSequence: status.acknowledgedSequence }
      : {}),
    pending: status.pending,
    wakesSent: status.wakesSent,
  };
}

export type ActiveWakeReconcileAction = 'disarm' | 'rearm' | 'unchanged' | 'reject';

export interface ActiveWakeReconcileResult {
  action: ActiveWakeReconcileAction;
  events?: NotifyEventKind[];
  includeIntermediateToolUse?: boolean;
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
  includeIntermediateToolUse?: boolean;
  currentWake: WakeStatus;
}): ActiveWakeReconcileResult {
  if (params.notifyProvided && params.notify === 'off') return { action: 'disarm' };
  if (params.notify === 'off') return { action: 'unchanged' };
  if (params.currentWake.paused) {
    const preservedEvents =
      params.notifyEvents !== undefined
        ? [...params.notifyEvents]
        : params.currentWake.events !== undefined
          ? [...params.currentWake.events]
          : [...DEFAULT_NOTIFY_EVENTS];
    const preservedIntermediate =
      params.includeIntermediateToolUse !== undefined
        ? params.includeIntermediateToolUse === true
        : params.currentWake.includeIntermediateToolUse === true;
    return {
      action: 'rearm',
      events: preservedEvents,
      ...(preservedIntermediate ? { includeIntermediateToolUse: true } : {}),
    };
  }
  const requestedEvents =
    params.notifyEvents !== undefined ? [...params.notifyEvents] : [...DEFAULT_NOTIFY_EVENTS];
  const currentEvents = params.currentWake.events ?? [];
  const requestedIntermediate = params.includeIntermediateToolUse === true;
  const sameConfig =
    params.currentWake.mode === params.notify &&
    requestedEvents.length === currentEvents.length &&
    requestedEvents.every((event) => currentEvents.includes(event)) &&
    (params.currentWake.includeIntermediateToolUse === true) === requestedIntermediate;
  if (sameConfig) return { action: 'unchanged' };
  return {
    action: 'reject',
    reason: `A watch is already active for agent ${params.agentId}; call omnara_watch_agent action "stop" before changing notify settings.`,
  };
}

function parseWaitTimeout(
  timeoutMs: unknown,
  config: Pick<Config, 'defaultWaitTimeoutMs'>,
  cap = MAX_WAIT_TIMEOUT_MS,
): number {
  const hardMax = Math.min(
    readLiveNumber(config.defaultWaitTimeoutMs, CONFIG_FALLBACKS.defaultWaitTimeoutMs),
    cap,
  );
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
  throw invalidArgument('action must be one of start, status, stop, or prune_retained.');
}

function parseForget(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw invalidArgument('forget must be a boolean.');
  }
  return value;
}

function inactiveWatchSuffix(
  connectionState: AgentStreamStatus['connectionState'],
): string {
  if (connectionState === 'error') return ' (last stream errored)';
  if (connectionState === 'stopped') {
    return ' (stopped snapshot retained; no open stream or auto-wake)';
  }
  return '';
}

function renderPrune(value: WatchPruneOutput, maxChars: number): RenderBlock[] {
  const text =
    value.pruned === 0
      ? 'No retained snapshots to prune.'
      : `Pruned ${value.pruned} retained snapshot(s) (active and errored watches unchanged; server history untouched).`;
  return renderTextBlock(text, maxChars);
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
        : `No active watch for agent ${value.agentId}${inactiveWatchSuffix(value.connectionState)}.`,
    );
  } else {
    lines.push(
      value.status === 'stopped'
        ? `Watch stopped for agent ${value.agentId}.`
        : value.retainedForgotten === true
          ? `No active watch for agent ${value.agentId}.`
          : `No active watch for agent ${value.agentId}${inactiveWatchSuffix(value.connectionState)}.`,
    );
  }
  if (value.retainedForgotten === true) {
    lines.push('Local retained snapshot removed; server history untouched.');
  } else if (value.retainedForgotten === false) {
    lines.push('No local retained snapshot existed; server history untouched.');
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
      lines.push(
        `No active watch for agent ${value.agentId}${inactiveWatchSuffix(value.connectionState)}.`,
      );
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
    const events = wake.events?.join(', ') ?? DEFAULT_NOTIFY_EVENTS.join(', ');
    const acknowledged =
      wake.acknowledgedSequence !== undefined
        ? `; acknowledgedSequence ${wake.acknowledgedSequence}`
        : '';
    const intermediate = wake.includeIntermediateToolUse
      ? '; includeIntermediateToolUse'
      : '';
    lines.push(
      `Wake bridge: ${wake.mode} (events: ${events}; wakes sent: ${wake.wakesSent}${acknowledged}${intermediate}${wake.pending ? '; debounce pending' : ''}).`,
    );
  } else {
    lines.push(`Wake bridge: ${wake.mode} (wakes sent: ${wake.wakesSent}).`);
  }
}

function appendWaitWakeLines(lines: string[], wake: WakeStatus): void {
  pushWakeStatusLines(lines, wake);
}

function toWatchOutput(
  action: WatchOutputAction,
  agentId: string,
  status: AgentStreamStatus,
  watchStatus: WatchStatus,
  wake: WakeStatus,
  retainedForgotten?: boolean,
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
    ...(retainedForgotten !== undefined ? { retainedForgotten } : {}),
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
      "Start, inspect, or stop a host-side live watch for one agent (stop with forget: true also drops its local retained snapshot); prune_retained clears all local retained stopped snapshots. Updates go to omnara_wait_for_update and stay within active-stream/idle limits. Start can notify the calling dsh agent in-process: followup or steer wakes an idle agent, while inject only queues silent context for a running agent and never wakes an idle driver. By default notify wakes only on terminal model_output answers, interactions, and stream errors; intermediate tool_use steps and recovered tool failures do not wake unless opted in with includeIntermediateToolUse or notifyEvents: [\"tool_result_failed\"].",
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: WATCH_ACTIONS,
        description:
          "start opens a watch, status inspects, stop closes; prune_retained removes all local retained stopped snapshots.",
      },
      agentId: {
        type: 'string',
        description: "Agent ID (agt_...); required for start/status/stop; omit for prune_retained.",
      },
      forget: {
        type: 'boolean',
        description:
          "stop only: also drop the local retained cursor/buffer snapshot; server history untouched; starts from latest saved event.",
      },
      orgId: {
        type: 'string',
        description:
          "Org ID (org_...); start only. Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
      },
      projectId: {
        type: 'string',
        description:
          "Project ID (proj_...); start only. Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
      },
      afterSequence: {
        type: 'integer',
        description:
          "Saved-event cursor to resume from on start; omit to start at the current latest saved-event sequence (one bounded listEvents lookup, never replaying historical events), or pass an explicit value to override and deliberately replay. Start only.",
      },
      notify: {
        type: 'string',
        enum: NOTIFY_MODES,
        description:
          "Notify mode for the calling dsh agent: default off, or inject/followup/steer to call the matching wake method. followup or steer wakes an idle agent and authorizes background turn wake-ups that may spend model tokens; inject queues silent model-facing context claimed at the agent's next step and never wakes an idle driver. Start only; non-off needs an agent context.",
      },
      notifyEvents: {
        type: 'array',
        items: { type: 'string', enum: NOTIFY_EVENTS },
        description:
          "Wake kinds: model_output, interaction, tool_result_failed, or stream_error (former turn_error value was renamed to tool_result_failed); default model_output, interaction, and stream_error; tool_result_failed is opt-in for failed/denied/canceled events. Start only; requires non-off notify.",
      },
      includeIntermediateToolUse: {
        type: 'boolean',
        description:
          "Also wake on intermediate model_output stop_reason \"tool_use\" steps; default false. max_tokens, missing, and unknown stop reasons never wake. Start only; requires non-off notify.",
      },
    },
    timeoutMs: READ_TIMEOUT_MS,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', enum: ['start', 'status', 'stop'], required: true },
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
              retainedForgotten: { type: 'boolean' },
              wake: { ...wakeStatusSchema(), required: true },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', const: 'prune_retained', required: true },
              pruned: { type: 'integer', required: true },
              activeWatchesUnchanged: { type: 'boolean', required: true },
              erroredWatchesUnchanged: { type: 'boolean', required: true },
              serverHistoryUntouched: { type: 'boolean', required: true },
            },
          },
        ],
      },
      render(_args, value) {
        const output = value as WatchToolOutput;
        return output.action === 'prune_retained'
          ? renderPrune(output, config.maxRenderTextChars)
          : renderWatch(output, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const action = parseWatchAction(args.action);
        const forget = parseForget(args.forget);
        if (action === 'prune_retained') {
          if (args.agentId !== undefined) {
            throw invalidArgument('agentId is not supported with action "prune_retained".');
          }
          if (forget !== undefined) {
            throw invalidArgument('forget is only supported with action "stop".');
          }
          if (args.orgId !== undefined) {
            throw invalidArgument('orgId is only supported with action "start".');
          }
          if (args.projectId !== undefined) {
            throw invalidArgument('projectId is only supported with action "start".');
          }
          if (args.afterSequence !== undefined) {
            throw invalidArgument('afterSequence is only supported with action "start".');
          }
          if (args.notify !== undefined) {
            throw invalidArgument('notify is only supported with action "start".');
          }
          if (args.notifyEvents !== undefined) {
            throw invalidArgument('notifyEvents is only supported with action "start".');
          }
          if (args.includeIntermediateToolUse !== undefined) {
            throw invalidArgument(
              'includeIntermediateToolUse is only supported with action "start".',
            );
          }
          const pruned = service.pruneRetainedWatches();
          return redactDeep({
            action: 'prune_retained',
            pruned,
            activeWatchesUnchanged: true,
            erroredWatchesUnchanged: true,
            serverHistoryUntouched: true,
          });
        }
        validateScopeArgs(args);
        const agentId = requireId(args.agentId, 'agentId');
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
        if (action !== 'start' && args.includeIntermediateToolUse !== undefined) {
          throw invalidArgument(
            'includeIntermediateToolUse is only supported with action "start".',
          );
        }
        if (action !== 'stop' && forget !== undefined) {
          throw invalidArgument('forget is only supported with action "stop".');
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
          const retainedForgotten =
            forget === true ? service.forgetRetainedWatch(agentId) : undefined;
          const status = retainedForgotten === true ? hub.status(agentId) : stopped.status;
          return redactDeep(
            toWatchOutput(
              'stop',
              agentId,
              status,
              stopped.stopped ? 'stopped' : 'not_active',
              service.wakeBridge.status(agentId),
              retainedForgotten,
            ),
          );
        }
        const notify = parseNotify(args.notify);
        const notifyEvents = parseNotifyEvents(args.notifyEvents);
        const includeIntermediateToolUse = parseIncludeIntermediateToolUse(
          args.includeIntermediateToolUse,
        );
        if (notifyEvents !== undefined && notify === 'off') {
          throw invalidArgument('notifyEvents requires notify "inject", "followup", or "steer".');
        }
        if (includeIntermediateToolUse !== undefined && notify === 'off') {
          throw invalidArgument(
            'includeIntermediateToolUse requires notify "inject", "followup", or "steer".',
          );
        }
        const includeIntermediate = includeIntermediateToolUse === true;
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
            includeIntermediateToolUse,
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
              events: reconciled.events ?? [...DEFAULT_NOTIFY_EVENTS],
              includeIntermediateToolUse:
                reconciled.includeIntermediateToolUse === true,
              ...(currentWake.baselineSequence !== undefined
                ? { baselineSequence: currentWake.baselineSequence }
                : {}),
              ...(currentWake.acknowledgedSequence !== undefined
                ? { acknowledgedSequence: currentWake.acknowledgedSequence }
                : {}),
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
        let resumeSequence = afterSequence;
        if (resumeSequence === undefined) {
          try {
            resumeSequence = await resolveLatestSavedSequence({
              client,
              orgId,
              projectId,
              agentId,
              ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
            });
          } catch (error) {
            if (exec.signal?.aborted === true) assertNotAborted(exec.signal);
            if (error instanceof Error && error.name === 'AbortError') throw error;
            const detail = normalizeToolError(error);
            throw new Error(
              `Could not read the latest saved event sequence for agent ${agentId} before starting the watch; no watch was started and historical events will not be replayed. Pass afterSequence explicitly to start without this lookup, or retry. ${detail.message}`,
            );
          }
        }
        const started = hub.startWatch({
          client,
          orgId,
          projectId,
          agentId,
          afterSequence: resumeSequence,
          explicitAfterSequence: afterSequence !== undefined,
        });
        if (notify !== 'off' && wakeAgent !== undefined) {
          service.wakeBridge.arm({
            agentId,
            mode: notify,
            events: notifyEvents ?? [...DEFAULT_NOTIFY_EVENTS],
            includeIntermediateToolUse: includeIntermediate,
            baselineSequence: resumeSequence,
            acknowledgedSequence: resumeSequence,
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
  const waitHardMax = Math.min(
    readLiveNumber(config.defaultWaitTimeoutMs, CONFIG_FALLBACKS.defaultWaitTimeoutMs),
    MAX_WAIT_TIMEOUT_MS,
  );

  const waitForUpdateTool = defineTool({
    name: 'omnara_wait_for_update',
    ...presentersFor('omnara_wait_for_update', config.maxRenderTextChars),
    description:
      "Wait briefly for the next update on a watched agent: saved event, tool-call/interaction update, or reconnect needing authoritative refresh; settles on timeout/cancel without stopping the shared watch.",
    parameters: {
      agentId: {
        type: 'string',
        required: true,
        description: "Agent ID (agt_...) with the active watch.",
      },
      afterSequence: {
        type: 'integer',
        description:
          "Saved-event cursor from a previous nextSequence; only later sequences count as updates. Omit to accept any buffered event or wait for the next update.",
      },
      timeoutMs: {
        type: 'integer',
        description: `Max wait 1-${waitHardMax} ms; default ${waitHardMax} (host defaultWaitTimeoutMs).`,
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
        const timeoutMs = parseWaitTimeout(args.timeoutMs, config, waitHardMax);
        const result = await service.streamHub.waitForUpdate({
          agentId,
          ...(afterSequence !== undefined ? { afterSequence } : {}),
          timeoutMs,
          ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
        });
        if (result.events.length > 0) {
          const delivered = deliveredSavedSequences(result.events, agentId);
          if (delivered.length > 0) {
            service.wakeBridge.acknowledgeSavedEvents(agentId, delivered);
          }
        }
        return redactDeep({ ...result, wake: service.wakeBridge.status(agentId) });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  return ctx.tools.register(waitForUpdateTool);
}
