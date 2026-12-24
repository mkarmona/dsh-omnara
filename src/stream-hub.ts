import { openAgentEventStream } from '@omnara/sdk';
import type {
  AgentEventStreamConnectionState,
  AgentEventStreamFrame,
  OmnaraClient,
} from '@omnara/sdk';
import type { Config } from './config.js';
import { redactSecrets } from './redact.js';

export type EventKind = 'agent_input' | 'model_output' | 'tool_result' | 'context_checkpoint';
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'error';
export type StatusConnectionState = ConnectionState | 'not_started';

const EVENT_KINDS: readonly EventKind[] = [
  'agent_input',
  'model_output',
  'tool_result',
  'context_checkpoint',
];

export const MAX_WAIT_TIMEOUT_MS = 120_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Strict, bounded projection of one durable saved agent event. */
export interface TimelineEvent {
  id: string;
  sequence: number;
  eventKind: EventKind;
  agentId: string;
  turnId?: string;
  turnSequence?: number;
  createdAt: string;
  text: string;
  truncated: boolean;
  artifactId?: string;
  blockCount: number;
  toolCallId?: string;
  toolOutcome?: string;
  inputKind?: string;
}

/** Result of a bounded StreamHub wait. */
export interface WaitResult {
  agentId: string;
  status: 'update' | 'timeout';
  reason:
    | 'saved_event'
    | 'tool_call_update'
    | 'interaction_update'
    | 'reconnected'
    | 'timeout'
    | 'watch_stopped'
    | 'stream_error'
    | 'not_watching';
  events: TimelineEvent[];
  nextSequence: number;
  lastSavedSequence: number;
  truncated: boolean;
  watchActive: boolean;
  connectionState: StatusConnectionState;
  needsAuthoritativeRefresh: boolean;
  pendingInteraction: boolean;
  waitedMs: number;
}

export interface AgentStreamStatus {
  agentId: string;
  orgId?: string;
  projectId?: string;
  active: boolean;
  connectionState: StatusConnectionState;
  lastSavedSequence: number;
  bufferedEvents: number;
  deltaPreviewCount: number;
  needsAuthoritativeRefresh: boolean;
  pendingInteraction: boolean;
  lastActivityAt?: string;
  lastError?: string;
  activeStreams: number;
  maxActiveStreams: number;
  idleTtlMs: number;
}

export interface StartWatchResult {
  alreadyActive: boolean;
  status: AgentStreamStatus;
}

export interface StopWatchResult {
  stopped: boolean;
  status: AgentStreamStatus;
}

/** Typed refusal when maxActiveStreams would be exceeded. */
export class OmnaraStreamLimitError extends Error {
  readonly code = 'omnara_stream_limit';

  constructor(message: string) {
    super(redactSecrets(message));
    this.name = 'OmnaraStreamLimitError';
  }
}

export interface OpenEventStreamOptions {
  client: OmnaraClient;
  path: { orgID: string; projectID: string; agentID: string };
  query?: { after_sequence?: number; stream_deltas?: boolean };
  headers?: { 'Last-Event-ID'?: number };
  signal?: AbortSignal;
  onConnectionStateChange?: (state: AgentEventStreamConnectionState) => void;
}

export type OpenEventStreamFn = (
  options: OpenEventStreamOptions,
) => AsyncGenerator<AgentEventStreamFrame>;

export interface StreamHubTimers {
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface StreamHubDeps extends StreamHubTimers {
  openAgentEventStream?: OpenEventStreamFn;
  now?: () => number;
}

export type StreamHubConfig = Pick<
  Config,
  | 'maxEventsPerRead'
  | 'maxEventTextBytes'
  | 'maxResponseBytes'
  | 'maxActiveStreams'
  | 'streamIdleTtlMs'
  | 'defaultWaitTimeoutMs'
>;

interface DeltaPreview {
  seq: number;
  text: string;
}

interface Waiter {
  cursor: number;
  settled: boolean;
  wake: (reason: WaitResult['reason']) => void;
}

interface StreamState {
  agentId: string;
  orgId: string;
  projectId: string;
  lastSavedSequence: number;
  connectionState: ConnectionState;
  deltaPreviews: Map<string, DeltaPreview>;
  events: TimelineEvent[];
  droppedBeforeSequence: number;
  needsAuthoritativeRefresh: boolean;
  pendingInteractionFlag: boolean;
  openInteractionIds: Set<string>;
  lastActivityAt: number;
  lastError?: string;
  abortController?: AbortController;
  idleTimer?: ReturnType<typeof setTimeout>;
  subscribers: Set<Waiter>;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeForJson(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return null;
  if (Array.isArray(value)) return value.map((item) => normalizeForJson(item));
  const source = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    const item = source[key];
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue;
    output[key] = normalizeForJson(item);
  }
  return output;
}

/** Deterministic JSON serialization with sorted object keys. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeForJson(value)) ?? 'null';
}

/** UTF-8 byte length of a string without allocating a Node Buffer. */
export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length;
}

/** UTF-8 byte length of the canonical JSON encoding of a value. */
export function jsonByteLength(value: unknown): number {
  return utf8ByteLength(canonicalJson(value));
}

/** Truncate text to at most maxBytes UTF-8 bytes without splitting a code point. */
export function truncateToBytes(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const encoded = textEncoder.encode(text);
  if (encoded.length <= maxBytes) return { text, truncated: false };
  if (maxBytes <= 0) return { text: '', truncated: true };
  let end = Math.min(maxBytes, encoded.length);
  while (end > 0) {
    const byte = encoded[end] ?? 0;
    if (byte < 0x80 || byte >= 0xc0) break;
    end -= 1;
  }
  return { text: textDecoder.decode(encoded.subarray(0, end)), truncated: true };
}

function projectBlocks(
  blocks: unknown,
  maxEventTextBytes: number,
): { text: string; truncated: boolean; artifactId?: string; blockCount: number } {
  const list = Array.isArray(blocks) ? blocks : [];
  const parts: string[] = [];
  let artifactId: string | undefined;
  for (const item of list) {
    const block = asRecord(item);
    if (block === undefined) continue;
    const type = asString(block.type);
    if (type === 'text' || type === 'reasoning' || type === 'error') {
      const text = asString(block.text);
      if (text !== undefined) parts.push(redactSecrets(text));
      continue;
    }
    if (type === 'media_ref') {
      const id = asString(block.artifact_id);
      if (id !== undefined) {
        const safeId = redactSecrets(id);
        artifactId ??= safeId;
        parts.push(`[artifact ${safeId}]`);
      }
      continue;
    }
    if (type === 'tool_call') {
      const name = redactSecrets(asString(block.name) ?? 'tool');
      const id = asString(block.tool_call_id);
      let inputText = '';
      try {
        inputText = block.input === undefined ? '' : canonicalJson(block.input);
      } catch {
        inputText = '';
      }
      const call = `[tool call ${name}${id !== undefined ? ` (${redactSecrets(id)})` : ''}]`;
      const safeInput = redactSecrets(inputText);
      parts.push(safeInput.length > 0 ? `${call} ${safeInput}` : call);
      continue;
    }
    if (type === 'structured_data') {
      let valueText = '';
      try {
        valueText = canonicalJson(block.value);
      } catch {
        valueText = '[structured data]';
      }
      parts.push(redactSecrets(valueText));
      continue;
    }
    parts.push('[unsupported content block]');
  }
  const limited = truncateToBytes(parts.join('\n'), maxEventTextBytes);
  return {
    text: limited.text,
    truncated: limited.truncated,
    ...(artifactId !== undefined ? { artifactId } : {}),
    blockCount: list.length,
  };
}

/** Project one durable saved event into a bounded, redacted timeline entry. */
export function projectAgentEvent(raw: unknown, maxEventTextBytes: number): TimelineEvent {
  const event = asRecord(raw) ?? {};
  const rawKind = asString(event.event_kind) ?? 'context_checkpoint';
  const eventKind: EventKind = (EVENT_KINDS as readonly string[]).includes(rawKind)
    ? (rawKind as EventKind)
    : 'context_checkpoint';
  let blocks: unknown = event.content_blocks;
  if (eventKind === 'context_checkpoint') {
    const summary = asString(event.summary);
    blocks = summary !== undefined ? [{ type: 'text', text: summary }] : [];
  }
  const projected = projectBlocks(blocks, maxEventTextBytes);
  const sequence = asNumber(event.sequence) ?? 0;
  const rawId = asString(event.id);
  const rawTurnId = asString(event.turn_id);
  const turnSequence = asNumber(event.turn_sequence);
  const rawToolCallId = asString(event.tool_call_id);
  const rawOutcome = asString(event.outcome);
  const rawInputKind = asString(event.input_kind);
  return {
    id: redactSecrets(rawId ?? `seq_${sequence}`),
    sequence,
    eventKind,
    agentId: redactSecrets(asString(event.agent_id) ?? ''),
    createdAt: redactSecrets(asString(event.created_at) ?? ''),
    text: projected.text,
    truncated: projected.truncated,
    blockCount: projected.blockCount,
    ...(rawTurnId !== undefined ? { turnId: redactSecrets(rawTurnId) } : {}),
    ...(turnSequence !== undefined ? { turnSequence } : {}),
    ...(projected.artifactId !== undefined ? { artifactId: projected.artifactId } : {}),
    ...(eventKind === 'tool_result' && rawToolCallId !== undefined
      ? { toolCallId: redactSecrets(rawToolCallId) }
      : {}),
    ...(eventKind === 'tool_result' && rawOutcome !== undefined
      ? { toolOutcome: redactSecrets(rawOutcome) }
      : {}),
    ...(eventKind === 'agent_input' && rawInputKind !== undefined
      ? { inputKind: redactSecrets(rawInputKind) }
      : {}),
  };
}

/**
 * In-process per-agent SSE hub. Constructing it opens no streams and no
 * timers; a watch only starts on an explicit startWatch call and every timer,
 * listener, and AbortController is cleared on stop, eviction, or dispose.
 */
export class StreamHub {
  private readonly config: StreamHubConfig;
  private readonly states = new Map<string, StreamState>();
  private readonly openStream: OpenEventStreamFn;
  private readonly now: () => number;
  private readonly scheduleTimeout: NonNullable<StreamHubTimers['setTimeout']>;
  private readonly cancelTimeout: NonNullable<StreamHubTimers['clearTimeout']>;

  constructor(config: StreamHubConfig, deps: StreamHubDeps = {}) {
    this.config = config;
    this.openStream = deps.openAgentEventStream ?? openAgentEventStream;
    this.now = deps.now ?? Date.now;
    this.scheduleTimeout =
      deps.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
    this.cancelTimeout =
      deps.clearTimeout ?? ((handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
  }

  activeCount(): number {
    let count = 0;
    for (const state of this.states.values()) {
      if (this.isActive(state)) count += 1;
    }
    return count;
  }

  status(agentId: string): AgentStreamStatus {
    const state = this.states.get(agentId);
    if (state === undefined) {
      return {
        agentId: redactSecrets(agentId),
        active: false,
        connectionState: 'not_started',
        lastSavedSequence: 0,
        bufferedEvents: 0,
        deltaPreviewCount: 0,
        needsAuthoritativeRefresh: false,
        pendingInteraction: false,
        activeStreams: this.activeCount(),
        maxActiveStreams: this.config.maxActiveStreams,
        idleTtlMs: this.config.streamIdleTtlMs,
      };
    }
    return this.statusFromState(state);
  }

  ensureCapacity(agentId: string): void {
    const existing = this.states.get(agentId);
    if (existing !== undefined && this.isActive(existing)) return;
    if (this.activeCount() < this.config.maxActiveStreams) return;
    const activeIds = [...this.states.values()]
      .filter((state) => this.isActive(state))
      .map((state) => redactSecrets(state.agentId));
    const hintId = activeIds[0] ?? 'agt_...';
    throw new OmnaraStreamLimitError(
      `Maximum of ${this.config.maxActiveStreams} active streams reached. Stop an unused watch with omnara_watch_agent({ action: "stop", agentId: "${hintId}" }) before starting another watch. Active watches: ${activeIds.join(', ')}.`,
    );
  }

  startWatch(params: {
    client: OmnaraClient;
    orgId: string;
    projectId: string;
    agentId: string;
    afterSequence?: number;
  }): StartWatchResult {
    const existing = this.states.get(params.agentId);
    if (existing !== undefined && this.isActive(existing)) {
      return { alreadyActive: true, status: this.statusFromState(existing) };
    }
    this.ensureCapacity(params.agentId);
    if (existing !== undefined) {
      this.clearIdleTimer(existing);
      existing.abortController?.abort();
      existing.abortController = undefined;
      this.states.delete(params.agentId);
    }
    const state: StreamState = {
      agentId: params.agentId,
      orgId: params.orgId,
      projectId: params.projectId,
      lastSavedSequence: params.afterSequence ?? 0,
      connectionState: 'connecting',
      deltaPreviews: new Map(),
      events: [],
      droppedBeforeSequence: 0,
      needsAuthoritativeRefresh: false,
      pendingInteractionFlag: false,
      openInteractionIds: new Set(),
      lastActivityAt: this.now(),
      subscribers: new Set(),
    };
    const controller = new AbortController();
    state.abortController = controller;
    this.states.set(params.agentId, state);
    const query: { after_sequence?: number; stream_deltas: boolean } = {
      stream_deltas: true,
      ...(params.afterSequence !== undefined ? { after_sequence: params.afterSequence } : {}),
    };
    const generator = this.openStream({
      client: params.client,
      path: { orgID: params.orgId, projectID: params.projectId, agentID: params.agentId },
      query,
      ...(params.afterSequence !== undefined
        ? { headers: { 'Last-Event-ID': params.afterSequence } }
        : {}),
      signal: controller.signal,
      onConnectionStateChange: (next) => {
        this.handleConnectionState(state, next);
      },
    });
    this.armIdleTimer(state);
    void this.pump(state, generator, controller);
    return { alreadyActive: false, status: this.statusFromState(state) };
  }

  stopWatch(agentId: string): StopWatchResult {
    const state = this.states.get(agentId);
    if (state === undefined) {
      return { stopped: false, status: this.status(agentId) };
    }
    this.stopState(state);
    const snapshot = this.statusFromState(state);
    return {
      stopped: true,
      status: { ...snapshot, activeStreams: this.activeCount() },
    };
  }

  waitForUpdate(params: {
    agentId: string;
    afterSequence?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<WaitResult> {
    const started = this.now();
    const cursor = params.afterSequence ?? 0;
    const requested = params.timeoutMs ?? this.config.defaultWaitTimeoutMs;
    const timeoutMs =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), MAX_WAIT_TIMEOUT_MS)
        : this.config.defaultWaitTimeoutMs;
    if (params.signal?.aborted === true) {
      return Promise.reject(abortError());
    }
    const state = this.states.get(params.agentId);
    if (state === undefined) {
      return Promise.resolve(
        this.buildWaitResult({
          agentId: params.agentId,
          state: undefined,
          cursor,
          reason: 'not_watching',
          waitedMs: 0,
        }),
      );
    }
    const buffered = state.events.some((event) => event.sequence > cursor);
    if (buffered) {
      return Promise.resolve(
        this.buildWaitResult({
          agentId: params.agentId,
          state,
          cursor,
          reason: 'saved_event',
          waitedMs: Math.max(0, Math.round(this.now() - started)),
        }),
      );
    }
    if (!this.isActive(state)) {
      return Promise.resolve(
        this.buildWaitResult({
          agentId: params.agentId,
          state,
          cursor,
          reason: state.connectionState === 'error' ? 'stream_error' : 'not_watching',
          waitedMs: 0,
        }),
      );
    }
    return new Promise<WaitResult>((resolve, reject) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        waiter.settled = true;
        state.subscribers.delete(waiter);
        if (timer !== undefined) {
          this.cancelTimeout(timer);
          timer = undefined;
        }
        params.signal?.removeEventListener('abort', onAbort);
      };
      const settle = (reason: WaitResult['reason']) => {
        if (finished) return;
        finished = true;
        cleanup();
        resolve(
          this.buildWaitResult({
            agentId: params.agentId,
            state,
            cursor,
            reason,
            waitedMs: Math.max(0, Math.round(this.now() - started)),
          }),
        );
      };
      const onAbort = () => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(abortError());
      };
      const waiter: Waiter = { cursor, settled: false, wake: settle };
      state.subscribers.add(waiter);
      timer = this.scheduleTimeout(() => {
        settle('timeout');
      }, timeoutMs);
      params.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  dispose(): void {
    for (const state of [...this.states.values()]) {
      this.stopState(state);
    }
    this.states.clear();
  }

  private stopState(state: StreamState): void {
    const controller = state.abortController;
    state.abortController = undefined;
    this.clearIdleTimer(state);
    state.connectionState = 'stopped';
    this.notifyWaiters(state, 'watch_stopped');
    if (this.states.get(state.agentId) === state) {
      this.states.delete(state.agentId);
    }
    controller?.abort();
  }

  private statusFromState(state: StreamState): AgentStreamStatus {
    return {
      agentId: redactSecrets(state.agentId),
      orgId: redactSecrets(state.orgId),
      projectId: redactSecrets(state.projectId),
      active: this.isActive(state),
      connectionState: state.connectionState,
      lastSavedSequence: state.lastSavedSequence,
      bufferedEvents: state.events.length,
      deltaPreviewCount: state.deltaPreviews.size,
      needsAuthoritativeRefresh: state.needsAuthoritativeRefresh,
      pendingInteraction: state.pendingInteractionFlag,
      ...(state.lastActivityAt > 0
        ? { lastActivityAt: new Date(state.lastActivityAt).toISOString() }
        : {}),
      ...(state.lastError !== undefined ? { lastError: state.lastError } : {}),
      activeStreams: this.activeCount(),
      maxActiveStreams: this.config.maxActiveStreams,
      idleTtlMs: this.config.streamIdleTtlMs,
    };
  }

  private isActive(state: StreamState): boolean {
    return state.abortController !== undefined && !state.abortController.signal.aborted;
  }

  private async pump(
    state: StreamState,
    generator: AsyncGenerator<AgentEventStreamFrame>,
    controller: AbortController,
  ): Promise<void> {
    try {
      for await (const frame of generator) {
        if (controller.signal.aborted) break;
        this.applyFrame(state, frame);
      }
      if (!controller.signal.aborted) {
        this.failState(state, new Error('Agent event stream ended unexpectedly'));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.failState(state, error);
      }
    } finally {
      if (state.abortController === controller) {
        state.abortController = undefined;
      }
      this.clearIdleTimer(state);
      if (
        this.states.get(state.agentId) === state &&
        !controller.signal.aborted &&
        state.connectionState !== 'error'
      ) {
        state.connectionState = 'error';
      }
    }
  }

  private failState(state: StreamState, error: unknown): void {
    if (this.states.get(state.agentId) !== state) return;
    const rawMessage = error instanceof Error ? error.message : String(error);
    state.lastError = redactSecrets(rawMessage);
    state.connectionState = 'error';
    state.needsAuthoritativeRefresh = true;
    state.abortController = undefined;
    this.clearIdleTimer(state);
    this.notifyWaiters(state, 'stream_error');
  }

  private handleConnectionState(
    state: StreamState,
    next: AgentEventStreamConnectionState,
  ): void {
    if (this.states.get(state.agentId) !== state) return;
    if (state.abortController?.signal.aborted === true) return;
    if (next.state === 'connected') {
      state.connectionState = 'connected';
      if (next.reconnected) {
        state.deltaPreviews.clear();
        state.needsAuthoritativeRefresh = true;
        this.touch(state);
        this.notifyWaiters(state, 'reconnected');
        return;
      }
      this.touch(state);
      return;
    }
    state.connectionState = 'reconnecting';
    state.lastError = redactSecrets(next.error.message);
    this.touch(state);
  }

  private applyFrame(state: StreamState, frame: AgentEventStreamFrame): void {
    if (this.states.get(state.agentId) !== state) return;
    if (state.abortController?.signal.aborted === true) return;
    const record = asRecord(frame);
    if (record === undefined) return;
    if (typeof record.event_kind === 'string' && typeof record.sequence === 'number') {
      this.applySavedEvent(state, record);
      return;
    }
    if (typeof record.tool_call_id === 'string' && typeof record.state === 'string') {
      this.applyToolCallUpdate(state, record);
      return;
    }
    if (typeof record.seq === 'number' && asRecord(record.event) !== undefined) {
      this.applyDelta(state, record);
    }
  }

  private applySavedEvent(state: StreamState, record: Record<string, unknown>): void {
    const sequence = asNumber(record.sequence);
    if (sequence === undefined || sequence <= 0) return;
    if (sequence <= state.lastSavedSequence) return;
    const event = projectAgentEvent(record, this.config.maxEventTextBytes);
    state.events.push(event);
    while (state.events.length > this.config.maxEventsPerRead) {
      const dropped = state.events.shift();
      if (dropped !== undefined) {
        state.droppedBeforeSequence = Math.max(state.droppedBeforeSequence, dropped.sequence);
      }
    }
    state.lastSavedSequence = sequence;
    const turnId = asString(record.turn_id);
    const modelCallContextId = asString(record.model_call_context_id);
    if (
      record.event_kind === 'model_output' &&
      turnId !== undefined &&
      modelCallContextId !== undefined
    ) {
      state.deltaPreviews.delete(`${turnId}:${modelCallContextId}`);
    }
    this.touch(state);
    this.notifyWaiters(state, 'saved_event', sequence);
  }

  private applyToolCallUpdate(state: StreamState, record: Record<string, unknown>): void {
    state.needsAuthoritativeRefresh = true;
    let reason: WaitResult['reason'] = 'tool_call_update';
    const interaction = asRecord(record.interaction_update);
    if (interaction !== undefined) {
      reason = 'interaction_update';
      const id = asString(interaction.id);
      const interactionState = asString(interaction.state);
      if (id !== undefined && id.length > 0) {
        if (interactionState === 'open') state.openInteractionIds.add(id);
        else state.openInteractionIds.delete(id);
      }
      state.pendingInteractionFlag = state.openInteractionIds.size > 0;
    } else if (
      record.state === 'awaiting_authorization' ||
      record.state === 'awaiting_permission'
    ) {
      state.pendingInteractionFlag = true;
    }
    this.touch(state);
    this.notifyWaiters(state, reason);
  }

  private applyDelta(state: StreamState, record: Record<string, unknown>): void {
    const deltaEvent = asRecord(record.event);
    if (deltaEvent === undefined) return;
    const kind = asString(deltaEvent.kind);
    if (
      kind !== 'text_delta' &&
      kind !== 'thinking_delta' &&
      kind !== 'tool_arguments_delta' &&
      kind !== 'block_start'
    ) {
      return;
    }
    const turnId = asString(record.turn_id) ?? '';
    const modelCallContextId = asString(record.model_call_context_id) ?? '';
    const key = `${turnId}:${modelCallContextId}`;
    const delta = asString(deltaEvent.delta) ?? '';
    const existing = state.deltaPreviews.get(key);
    if (existing === undefined && delta.length === 0) return;
    const combined = redactSecrets(`${existing?.text ?? ''}${delta}`);
    const limited = truncateToBytes(combined, this.config.maxEventTextBytes);
    state.deltaPreviews.set(key, {
      seq: asNumber(record.seq) ?? 0,
      text: limited.text,
    });
    while (state.deltaPreviews.size > this.config.maxEventsPerRead) {
      const oldest = state.deltaPreviews.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      state.deltaPreviews.delete(oldest);
    }
    this.touch(state);
  }

  private touch(state: StreamState): void {
    state.lastActivityAt = this.now();
    if (this.isActive(state) && this.states.get(state.agentId) === state) {
      this.armIdleTimer(state);
    }
  }

  private armIdleTimer(state: StreamState): void {
    this.clearIdleTimer(state);
    if (!this.isActive(state) || this.states.get(state.agentId) !== state) return;
    const ttl = Math.max(1, Math.floor(this.config.streamIdleTtlMs));
    const remaining = Math.max(1, ttl - (this.now() - state.lastActivityAt));
    state.idleTimer = this.scheduleTimeout(() => {
      state.idleTimer = undefined;
      if (this.states.get(state.agentId) !== state || !this.isActive(state)) return;
      if (this.now() - state.lastActivityAt < ttl) {
        this.armIdleTimer(state);
        return;
      }
      this.stopState(state);
    }, remaining);
  }

  private clearIdleTimer(state: StreamState): void {
    if (state.idleTimer === undefined) return;
    this.cancelTimeout(state.idleTimer);
    state.idleTimer = undefined;
  }

  private notifyWaiters(
    state: StreamState,
    reason: WaitResult['reason'],
    savedSequence?: number,
  ): void {
    for (const waiter of [...state.subscribers]) {
      if (waiter.settled) continue;
      if (
        reason === 'saved_event' &&
        savedSequence !== undefined &&
        waiter.cursor >= savedSequence
      ) {
        continue;
      }
      waiter.wake(reason);
    }
  }

  private buildWaitResult(args: {
    agentId: string;
    state?: StreamState;
    cursor: number;
    reason: WaitResult['reason'];
    waitedMs: number;
  }): WaitResult {
    const { agentId, state, cursor, reason, waitedMs } = args;
    const eligible =
      state === undefined ? [] : state.events.filter((event) => event.sequence > cursor);
    const hasEvents = eligible.length > 0;
    const status: WaitResult['status'] =
      hasEvents ||
      reason === 'tool_call_update' ||
      reason === 'interaction_update' ||
      reason === 'reconnected'
        ? 'update'
        : 'timeout';
    const effectiveReason: WaitResult['reason'] = hasEvents ? 'saved_event' : reason;
    const kept = eligible.slice(0, this.config.maxEventsPerRead);
    const moreBuffered = eligible.length > kept.length;
    const gap = state !== undefined && state.droppedBeforeSequence > cursor;
    const eventTextTruncated = kept.some((event) => event.truncated);
    const truncated = moreBuffered || gap || eventTextTruncated;
    const nextSequence =
      kept.length > 0 ? (kept[kept.length - 1]?.sequence ?? cursor) : cursor;
    const base: WaitResult = {
      agentId: redactSecrets(agentId),
      status,
      reason: effectiveReason,
      events: kept,
      nextSequence,
      lastSavedSequence: state?.lastSavedSequence ?? 0,
      truncated,
      watchActive: state !== undefined && this.isActive(state),
      connectionState: state?.connectionState ?? 'not_started',
      needsAuthoritativeRefresh: state?.needsAuthoritativeRefresh ?? false,
      pendingInteraction: state?.pendingInteractionFlag ?? false,
      waitedMs,
    };
    return this.capWaitResult(base, cursor);
  }

  private capWaitResult(result: WaitResult, cursor: number): WaitResult {
    const maxBytes = this.config.maxResponseBytes;
    if (jsonByteLength(result) <= maxBytes) return result;
    let events = [...result.events];
    const lastKept = (): number => events[events.length - 1]?.sequence ?? cursor;
    let nextSequence = events.length > 0 ? lastKept() : cursor;
    while (
      events.length > 0 &&
      jsonByteLength({ ...result, events, truncated: true, nextSequence }) > maxBytes
    ) {
      events.pop();
      nextSequence = lastKept();
    }
    let capped: WaitResult = {
      ...result,
      events,
      truncated: true,
      nextSequence,
    };
    while (jsonByteLength(capped) > maxBytes) {
      const last = capped.events[capped.events.length - 1];
      if (last === undefined) break;
      if (last.text.length === 0) {
        events = capped.events.slice(0, -1);
        nextSequence = events[events.length - 1]?.sequence ?? cursor;
        capped = { ...capped, events, truncated: true, nextSequence };
        continue;
      }
      const overflow = jsonByteLength(capped) - maxBytes;
      const currentBytes = utf8ByteLength(last.text);
      const target = Math.max(0, currentBytes - Math.max(overflow, 1));
      const shortened = truncateToBytes(last.text, target).text;
      const replaced: TimelineEvent = { ...last, text: shortened, truncated: true };
      events = [...capped.events.slice(0, -1), replaced];
      nextSequence = replaced.sequence;
      capped = { ...capped, events, truncated: true, nextSequence };
    }
    return capped;
  }
}

function abortError(): Error {
  const error = new Error('Operation aborted');
  error.name = 'AbortError';
  return error;
}
