import { openAgentEventStream } from '@omnara/sdk';
import { CONFIG_FALLBACKS, readLiveBoolean, readLiveNumber } from './config.js';
import { MAX_DELTA_PREVIEW_BYTES, appendDeltaPreview, canonicalJson, jsonByteLength, projectAgentEvent, projectBlocks, trimSnippetToBoundary, truncateToBytes, utf8ByteLength, } from './event-projection.js';
import { boundErrorText } from './client.js';
import { redactSecrets } from './redact.js';
import { shortenEventText, trimToBudget } from './response-budget.js';
import { MAX_WAKE_SNIPPET_CHARS } from './wake-bridge.js';
export { EVENT_KINDS, MAX_DELTA_PREVIEW_BYTES, appendDeltaPreview, canonicalJson, jsonByteLength, projectAgentEvent, projectBlocks, sliceCharsSafe, truncateToBytes, utf8ByteLength, } from './event-projection.js';
export const MAX_WAIT_TIMEOUT_MS = 120_000;
/** Retained durable-event/delta ring cap independent of the maxEventsPerRead page size (up to 500). */
export const RETAINED_EVENT_CAP = 200;
/** Bounded per-watch pending-interaction id tracking (oldest ids evicted first). */
export const MAX_TRACKED_PENDING_INTERACTIONS = 256;
/** Typed refusal when maxActiveStreams would be exceeded. */
export class OmnaraStreamLimitError extends Error {
    code = 'omnara_stream_limit';
    constructor(message) {
        super(redactSecrets(message));
        this.name = 'OmnaraStreamLimitError';
    }
}
function asRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return undefined;
    return value;
}
function asString(value) {
    return typeof value === 'string' ? value : undefined;
}
function asNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
/** Derived pending-interaction state: explicit open interactions or an awaiting tool call. */
function pendingInteractionOf(state) {
    return state.openInteractions.size > 0 || state.awaitingToolCalls.size > 0;
}
/**
 * Strict tracked-pending fingerprint (sorted interaction/awaiting entries with
 * owners). Revision bumps only when this changes, so no-op progress does not
 * invalidate an in-flight authoritative snapshot while real adds/removes or a
 * same-size id/owner swap still do.
 */
function pendingFingerprint(state) {
    const open = [...state.openInteractions.entries()]
        .map(([id, owner]) => `${id}:${owner ?? ''}`)
        .sort()
        .join('\u0000');
    const awaiting = [...state.awaitingToolCalls.entries()]
        .map(([id, owner]) => `${id}:${owner ?? ''}`)
        .sort()
        .join('\u0000');
    return `${open}\u0001${awaiting}`;
}
/**
 * Track one pending id in bounded insertion order. Evicting the oldest entry
 * keeps per-watch memory bounded; a later authoritative interactions list or
 * resolve re-establishes the true open set.
 */
function trackPendingId(map, id, value) {
    map.delete(id);
    map.set(id, value);
    while (map.size > MAX_TRACKED_PENDING_INTERACTIONS) {
        const oldest = map.keys().next().value;
        if (oldest === undefined)
            break;
        map.delete(oldest);
    }
}
/** Awaiting tool calls are tracked by owning agent so model_output clears only its own scope. */
function trackAwaitingToolCall(map, toolCallId, owner) {
    trackPendingId(map, toolCallId, owner);
}
/**
 * In-process per-agent SSE hub. Constructing it opens no streams and no
 * timers; a watch only starts on an explicit startWatch call and every timer,
 * listener, and AbortController is cleared on stop, eviction, or dispose.
 */
export class StreamHub {
    config;
    states = new Map();
    /** Durable cursor/ring/refresh snapshots retained after a watch stops so an implicit-baseline restart never gaps; explicit afterSequence starts clean. */
    retained = new Map();
    openStream;
    now;
    onWakeSignal;
    onWatchStopped;
    scheduleTimeout;
    cancelTimeout;
    constructor(config, deps = {}) {
        this.config = config;
        this.openStream = deps.openAgentEventStream ?? openAgentEventStream;
        this.now = deps.now ?? Date.now;
        this.onWakeSignal = deps.onWakeSignal;
        this.onWatchStopped = deps.onWatchStopped;
        this.scheduleTimeout =
            deps.setTimeout ?? ((callback, ms) => setTimeout(callback, ms));
        this.cancelTimeout =
            deps.clearTimeout ?? ((handle) => clearTimeout(handle));
    }
    activeCount() {
        let count = 0;
        for (const state of this.states.values()) {
            if (this.isActive(state))
                count += 1;
        }
        return count;
    }
    /**
     * Raw agent IDs currently held in live or retained state. Callers that
     * display them must redact and bound the result.
     */
    listAgentIds() {
        return [...new Set([...this.states.keys(), ...this.retained.keys()])];
    }
    status(agentId) {
        const state = this.states.get(agentId);
        if (state === undefined) {
            const snapshot = this.retained.get(agentId);
            return {
                agentId: redactSecrets(agentId),
                active: false,
                // Retained snapshots come only from teardown (explicit stop, idle
                // eviction, or a failed restart restoring its prior snapshot) and hold
                // no open stream. Errored watches stay in `states` (connectionState
                // 'error'); evicted/disposed/never-watched agents have no snapshot and
                // stay 'not_started'. No state-schema widening needed: 'stopped' is
                // already part of StatusConnectionState.
                connectionState: snapshot === undefined ? 'not_started' : 'stopped',
                lastSavedSequence: snapshot?.lastSavedSequence ?? 0,
                bufferedEvents: snapshot?.events.length ?? 0,
                deltaPreviewCount: 0,
                needsAuthoritativeRefresh: snapshot?.needsAuthoritativeRefresh ?? false,
                pendingInteraction: false,
                activeStreams: this.activeCount(),
                maxActiveStreams: this.config.maxActiveStreams,
                idleTtlMs: this.config.streamIdleTtlMs,
            };
        }
        return this.statusFromState(state);
    }
    ensureCapacity(agentId) {
        const existing = this.states.get(agentId);
        if (existing !== undefined && this.isActive(existing))
            return;
        if (this.activeCount() < this.config.maxActiveStreams) {
            this.enforceInactiveStateBound(agentId);
            return;
        }
        const activeIds = [...this.states.values()]
            .filter((state) => this.isActive(state))
            .map((state) => redactSecrets(state.agentId));
        const hintId = activeIds[0] ?? 'agt_...';
        throw new OmnaraStreamLimitError(`Maximum of ${this.config.maxActiveStreams} active streams reached. Stop an unused watch with omnara_watch_agent({ action: "stop", agentId: "${hintId}" }) before starting another watch. Active watches: ${activeIds.join(', ')}.`);
    }
    /** Durable ring/delta retention cap: min(maxEventsPerRead, RETAINED_EVENT_CAP). */
    retainedEventCap() {
        return Math.max(1, Math.min(readLiveNumber(this.config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead), RETAINED_EVENT_CAP));
    }
    /** Total live/errored state cap; errored watches are retained only within this bound. */
    maxStateEntries() {
        return Math.max(1, 2 * this.config.maxActiveStreams);
    }
    /**
     * Evict the oldest inactive (errored) watch states until a new state slot is
     * available. Eviction disarms the corresponding wake arm and drops its ring
     * buffer and delta previews.
     */
    enforceInactiveStateBound(reserveAgentId) {
        const limit = this.maxStateEntries();
        const replacingExisting = reserveAgentId !== undefined && this.states.has(reserveAgentId);
        while (this.states.size > limit ||
            (reserveAgentId !== undefined &&
                !replacingExisting &&
                this.states.size >= limit)) {
            const inactive = [...this.states.values()].filter((state) => !this.isActive(state));
            const victim = inactive.find((state) => state.agentId !== reserveAgentId) ?? inactive[0];
            if (victim === undefined)
                break;
            this.evictInactiveState(victim);
        }
    }
    evictInactiveState(state) {
        this.notifyWatchStopped(state.agentId);
        this.clearIdleTimer(state);
        state.abortController?.abort();
        state.abortController = undefined;
        state.deltaPreviews?.clear();
        this.notifyWaiters(state, 'watch_stopped');
        if (this.states.get(state.agentId) === state) {
            this.states.delete(state.agentId);
        }
    }
    startWatch(params) {
        const existing = this.states.get(params.agentId);
        if (existing !== undefined && this.isActive(existing)) {
            return { alreadyActive: true, status: this.statusFromState(existing) };
        }
        this.ensureCapacity(params.agentId);
        const existingSnapshot = existing === undefined
            ? undefined
            : {
                lastSavedSequence: existing.lastSavedSequence,
                events: [...existing.events],
                droppedBeforeSequence: existing.droppedBeforeSequence,
                needsAuthoritativeRefresh: existing.needsAuthoritativeRefresh,
            };
        const prior = existingSnapshot ?? this.retained.get(params.agentId);
        if (existing !== undefined) {
            this.notifyWatchStopped(existing.agentId);
            this.clearIdleTimer(existing);
            existing.abortController?.abort();
            existing.abortController = undefined;
            this.states.delete(params.agentId);
        }
        const resumeFrom = params.afterSequence ?? prior?.lastSavedSequence;
        const carryRefresh = prior?.needsAuthoritativeRefresh ?? false;
        const carrying = prior !== undefined && params.explicitAfterSequence !== true;
        const carriedEvents = carrying ? [...(prior?.events ?? [])] : [];
        const streamDeltas = readLiveBoolean(this.config.streamDeltas, CONFIG_FALLBACKS.streamDeltas);
        const state = {
            agentId: params.agentId,
            orgId: params.orgId,
            projectId: params.projectId,
            // Retained buffered events may exceed a lower internally-resolved
            // baseline; clamp the durable cursor so server replay cannot duplicate
            // ring or wait entries.
            lastSavedSequence: Math.max(resumeFrom ?? 0, carrying ? (prior?.lastSavedSequence ?? 0) : 0),
            connectionState: 'connecting',
            deltaPreviews: streamDeltas ? new Map() : undefined,
            events: carriedEvents,
            droppedBeforeSequence: prior?.droppedBeforeSequence ?? 0,
            needsAuthoritativeRefresh: carryRefresh,
            openInteractions: new Map(),
            awaitingToolCalls: new Map(),
            startAfterSequence: Math.max(0, resumeFrom ?? 0),
            pendingRevision: 0,
            reconnectEpoch: 0,
            lastActivityAt: this.now(),
            subscribers: new Set(),
        };
        const controller = new AbortController();
        state.abortController = controller;
        this.states.set(params.agentId, state);
        const query = {
            stream_deltas: streamDeltas,
            ...(resumeFrom !== undefined ? { after_sequence: resumeFrom } : {}),
        };
        let generator;
        try {
            generator = this.openStream({
                client: params.client,
                path: { orgID: params.orgId, projectID: params.projectId, agentID: params.agentId },
                query,
                ...(resumeFrom !== undefined ? { headers: { 'Last-Event-ID': resumeFrom } } : {}),
                signal: controller.signal,
                onConnectionStateChange: (next) => {
                    this.handleConnectionState(state, next);
                },
            });
        }
        catch (error) {
            state.abortController = undefined;
            this.clearIdleTimer(state);
            if (this.states.get(params.agentId) === state)
                this.states.delete(params.agentId);
            if (prior !== undefined)
                this.storeRetained(params.agentId, prior);
            controller.abort();
            throw error;
        }
        this.retained.delete(params.agentId);
        this.armIdleTimer(state);
        void this.pump(state, generator, controller);
        return { alreadyActive: false, status: this.statusFromState(state) };
    }
    stopWatch(agentId) {
        const state = this.states.get(agentId);
        if (state === undefined) {
            return { stopped: false, status: this.status(agentId) };
        }
        this.stopState(state);
        const snapshot = this.statusFromState(state);
        // A stopped watch no longer observes interactions: drop any last-known
        // pending flag, matching status() after stop (retained snapshot ->
        // connectionState 'stopped').
        return {
            stopped: true,
            status: { ...snapshot, pendingInteraction: false, activeStreams: this.activeCount() },
        };
    }
    /**
     * Delete only the local retained snapshot for an agent. Active watches and
     * live errored states in `states` are never touched; returns true iff a
     * retained entry existed and was removed. No network access.
     */
    forgetRetained(agentId) {
        return this.retained.delete(agentId);
    }
    /**
     * Remove every local retained snapshot. Active watches and live errored
     * states in `states` are untouched; returns the number of snapshots removed.
     */
    pruneRetained() {
        const removed = this.retained.size;
        this.retained.clear();
        return removed;
    }
    /** Current pending-interaction mutation revision for an agent's live watch (undefined when absent). */
    pendingRevision(agentId) {
        return this.states.get(agentId)?.pendingRevision;
    }
    /**
     * Reconcile explicit open interactions with an authoritative complete
     * `omnara_interactions` agent-scope open list (cursor-free, no next page):
     * entries carry `{ id, toolCallId? }` so an owning `tool_result` can clear
     * them later. Id-less awaiting latches are NOT touched (the open list does
     * not speak to them). When `expectedRevision` is a number the snapshot is
     * skipped if any newer pending mutation landed while the request was in
     * flight; `null` means no watch existed at request start, so reconciliation
     * applies only to a watch that has had no pending mutation yet. In-process
     * only: no wake, waiter notification, network, or schema change; unknown or
     * inactive agents no-op.
     */
    noteAuthoritativeInteractions(agentId, openInteractions, expectedRevision) {
        const state = this.states.get(agentId);
        if (state === undefined)
            return;
        if (expectedRevision === null) {
            // No live watch existed when the list request started. A watch may have
            // been created while the request was in flight; only apply to a watch
            // that has had no pending mutation yet.
            if (state.pendingRevision !== 0)
                return;
        }
        else if (expectedRevision !== undefined && state.pendingRevision !== expectedRevision) {
            return;
        }
        const before = pendingFingerprint(state);
        state.openInteractions.clear();
        for (const entry of openInteractions) {
            if (typeof entry.id === 'string' && entry.id.length > 0) {
                const owner = typeof entry.toolCallId === 'string' && entry.toolCallId.length > 0
                    ? entry.toolCallId
                    : undefined;
                trackPendingId(state.openInteractions, entry.id, owner);
            }
        }
        if (pendingFingerprint(state) !== before)
            state.pendingRevision += 1;
    }
    /**
     * Record a successful authoritative resolve for one interaction id (and its
     * tool call when known). Interaction and tool-call ids are globally unique,
     * so the resolved ids are cleared across every live watch state (for example
     * resolving a subagent interaction clears the parent watch tracking it),
     * without hiding any other open interaction.
     */
    noteInteractionResolved(agentId, interactionId, toolCallId) {
        void agentId;
        for (const state of this.states.values()) {
            let changed = false;
            if (interactionId.length > 0 && state.openInteractions.delete(interactionId))
                changed = true;
            if (toolCallId !== undefined &&
                toolCallId.length > 0 &&
                state.awaitingToolCalls.delete(toolCallId)) {
                changed = true;
            }
            if (changed)
                state.pendingRevision += 1;
        }
    }
    waitForUpdate(params) {
        const started = this.now();
        const cursor = params.afterSequence ?? 0;
        const defaultWaitTimeoutMs = readLiveNumber(this.config.defaultWaitTimeoutMs, CONFIG_FALLBACKS.defaultWaitTimeoutMs);
        const requested = params.timeoutMs ?? defaultWaitTimeoutMs;
        const timeoutMs = Number.isFinite(requested) && requested > 0
            ? Math.min(Math.floor(requested), MAX_WAIT_TIMEOUT_MS)
            : defaultWaitTimeoutMs;
        if (params.signal?.aborted === true) {
            return Promise.reject(abortError());
        }
        const state = this.states.get(params.agentId);
        if (state === undefined) {
            return Promise.resolve(this.buildWaitResult({
                agentId: params.agentId,
                state: undefined,
                retained: this.retained.get(params.agentId),
                cursor,
                reason: 'not_watching',
                waitedMs: 0,
            }));
        }
        const buffered = state.events.some((event) => event.sequence > cursor);
        if (buffered) {
            return Promise.resolve(this.buildWaitResult({
                agentId: params.agentId,
                state,
                cursor,
                reason: 'saved_event',
                waitedMs: Math.max(0, Math.round(this.now() - started)),
            }));
        }
        if (!this.isActive(state)) {
            return Promise.resolve(this.buildWaitResult({
                agentId: params.agentId,
                state,
                cursor,
                reason: state.connectionState === 'error' ? 'stream_error' : 'not_watching',
                waitedMs: 0,
            }));
        }
        return new Promise((resolve, reject) => {
            let finished = false;
            let timer;
            let wakeScheduled = false;
            let pendingReason;
            const cleanup = () => {
                waiter.settled = true;
                state.subscribers.delete(waiter);
                if (timer !== undefined) {
                    this.cancelTimeout(timer);
                    timer = undefined;
                }
                params.signal?.removeEventListener('abort', onAbort);
            };
            const settle = (reason) => {
                if (finished)
                    return;
                finished = true;
                cleanup();
                resolve(this.buildWaitResult({
                    agentId: params.agentId,
                    state,
                    cursor,
                    reason,
                    waitedMs: Math.max(0, Math.round(this.now() - started)),
                }));
            };
            const onAbort = () => {
                if (finished)
                    return;
                finished = true;
                cleanup();
                reject(abortError());
            };
            const waiter = {
                cursor,
                settled: false,
                wake: (reason) => {
                    if (finished)
                        return;
                    if (reason === 'saved_event' ||
                        reason === 'watch_stopped' ||
                        reason === 'stream_error') {
                        settle(reason);
                        return;
                    }
                    pendingReason = reason;
                    if (wakeScheduled)
                        return;
                    wakeScheduled = true;
                    setImmediate(() => {
                        wakeScheduled = false;
                        if (finished)
                            return;
                        settle(pendingReason ?? reason);
                    });
                },
            };
            state.subscribers.add(waiter);
            timer = this.scheduleTimeout(() => {
                settle('timeout');
            }, timeoutMs);
            params.signal?.addEventListener('abort', onAbort, { once: true });
        });
    }
    dispose() {
        for (const state of [...this.states.values()]) {
            this.stopState(state);
        }
        this.states.clear();
        this.retained.clear();
    }
    storeRetained(agentId, snapshot) {
        this.retained.set(agentId, snapshot);
        const limit = 2 * this.config.maxActiveStreams;
        while (this.retained.size > limit) {
            const oldest = this.retained.keys().next().value;
            if (oldest === undefined)
                break;
            this.retained.delete(oldest);
        }
    }
    stopState(state) {
        this.notifyWatchStopped(state.agentId);
        const controller = state.abortController;
        state.abortController = undefined;
        this.clearIdleTimer(state);
        state.connectionState = 'stopped';
        this.storeRetained(state.agentId, {
            lastSavedSequence: state.lastSavedSequence,
            events: [...state.events],
            droppedBeforeSequence: state.droppedBeforeSequence,
            needsAuthoritativeRefresh: state.needsAuthoritativeRefresh,
        });
        this.notifyWaiters(state, 'watch_stopped');
        if (this.states.get(state.agentId) === state) {
            this.states.delete(state.agentId);
        }
        controller?.abort();
    }
    statusFromState(state) {
        return {
            agentId: redactSecrets(state.agentId),
            orgId: redactSecrets(state.orgId),
            projectId: redactSecrets(state.projectId),
            active: this.isActive(state),
            connectionState: state.connectionState,
            lastSavedSequence: state.lastSavedSequence,
            bufferedEvents: state.events.length,
            deltaPreviewCount: state.deltaPreviews?.size ?? 0,
            needsAuthoritativeRefresh: state.needsAuthoritativeRefresh,
            pendingInteraction: pendingInteractionOf(state),
            ...(state.lastActivityAt > 0
                ? { lastActivityAt: new Date(state.lastActivityAt).toISOString() }
                : {}),
            ...(state.lastError !== undefined ? { lastError: state.lastError } : {}),
            activeStreams: this.activeCount(),
            maxActiveStreams: this.config.maxActiveStreams,
            idleTtlMs: this.config.streamIdleTtlMs,
        };
    }
    isActive(state) {
        return state.abortController !== undefined && !state.abortController.signal.aborted;
    }
    async pump(state, generator, controller) {
        try {
            for await (const frame of generator) {
                if (controller.signal.aborted)
                    break;
                this.applyFrame(state, frame);
            }
            if (!controller.signal.aborted) {
                this.failState(state, new Error('Agent event stream ended unexpectedly'));
            }
        }
        catch (error) {
            if (!controller.signal.aborted) {
                this.failState(state, error);
            }
        }
        finally {
            if (state.abortController === controller) {
                state.abortController = undefined;
            }
            this.clearIdleTimer(state);
            if (this.states.get(state.agentId) === state &&
                !controller.signal.aborted &&
                state.connectionState !== 'error') {
                state.connectionState = 'error';
            }
        }
    }
    /** Exclusive cursor that retrieves the retained buffered tail via omnara_read_timeline. */
    catchUpCursor(state) {
        const first = state.events[0];
        const earliestRetained = first !== undefined ? Math.max(0, first.sequence - 1) : state.lastSavedSequence;
        // Ring eviction can drop events saved after this watch started (still on
        // the server timeline). The earliest retained event no longer bounds the
        // undelivered tail, so fall back to the watch baseline and never skip them.
        if (state.droppedBeforeSequence > state.startAfterSequence) {
            return Math.max(0, state.startAfterSequence);
        }
        return earliestRetained;
    }
    failState(state, error) {
        if (this.states.get(state.agentId) !== state)
            return;
        const rawMessage = error instanceof Error ? error.message : String(error);
        state.lastError = boundErrorText(rawMessage);
        state.connectionState = 'error';
        state.needsAuthoritativeRefresh = true;
        state.abortController = undefined;
        state.deltaPreviews?.clear();
        this.clearIdleTimer(state);
        this.notifyWaiters(state, 'stream_error');
        this.emitWake({
            agentId: state.agentId,
            kind: 'stream_error',
            afterSequence: this.catchUpCursor(state),
            bufferedEvents: state.events.length,
            ...(state.lastError !== undefined
                ? { summary: trimSnippetToBoundary(state.lastError, MAX_WAKE_SNIPPET_CHARS) }
                : {}),
        });
    }
    handleConnectionState(state, next) {
        if (this.states.get(state.agentId) !== state)
            return;
        if (state.abortController?.signal.aborted === true)
            return;
        if (next.state === 'connected') {
            state.connectionState = 'connected';
            // A healthy connection clears the stale last-error banner; the
            // authoritative-refresh flag stays set until the caller re-reads.
            delete state.lastError;
            if (next.reconnected) {
                state.deltaPreviews?.clear();
                state.needsAuthoritativeRefresh = true;
                this.touch(state);
                this.notifyWaiters(state, 'reconnected');
                return;
            }
            this.touch(state);
            return;
        }
        const wasReconnecting = state.connectionState === 'reconnecting';
        state.connectionState = 'reconnecting';
        state.lastError = boundErrorText(next.error.message);
        state.needsAuthoritativeRefresh = true;
        this.touch(state);
        if (!wasReconnecting) {
            state.reconnectEpoch += 1;
            // SDK retryable failures (including the 35 s stall timeout) are retried
            // inside the SDK and never reach failState; surface one recoverable
            // stream_error wake per outage with the buffered-tail catch-up cursor.
            // `reconnectEpoch` distinguishes independent outages across a healthy
            // reconnect while retries inside one outage keep the same epoch.
            this.emitWake({
                agentId: state.agentId,
                kind: 'stream_error',
                recoverable: true,
                reconnectEpoch: state.reconnectEpoch,
                afterSequence: this.catchUpCursor(state),
                bufferedEvents: state.events.length,
                ...(state.lastError !== undefined
                    ? { summary: trimSnippetToBoundary(state.lastError, MAX_WAKE_SNIPPET_CHARS) }
                    : {}),
            });
        }
    }
    applyFrame(state, frame) {
        if (this.states.get(state.agentId) !== state)
            return;
        if (state.abortController?.signal.aborted === true)
            return;
        const record = asRecord(frame);
        if (record === undefined)
            return;
        if (typeof record.event_kind === 'string' && typeof record.sequence === 'number') {
            this.applySavedEvent(state, record);
            return;
        }
        if (typeof record.tool_call_id === 'string' && typeof record.state === 'string') {
            this.applyToolCallUpdate(state, record);
            return;
        }
        if (typeof record.seq === 'number' && asRecord(record.event) !== undefined) {
            if (!readLiveBoolean(this.config.streamDeltas, CONFIG_FALLBACKS.streamDeltas) ||
                state.deltaPreviews === undefined) {
                return;
            }
            this.applyDelta(state, record);
        }
    }
    applySavedEvent(state, record) {
        const sequence = asNumber(record.sequence);
        if (sequence === undefined)
            return;
        if (sequence <= state.lastSavedSequence)
            return;
        const event = projectAgentEvent(record, this.config.maxEventTextBytes);
        state.events.push(event);
        while (state.events.length > this.retainedEventCap()) {
            const dropped = state.events.shift();
            if (dropped !== undefined) {
                state.droppedBeforeSequence = Math.max(state.droppedBeforeSequence, dropped.sequence);
            }
        }
        state.lastSavedSequence = sequence;
        const turnId = asString(record.turn_id);
        const modelCallContextId = asString(record.model_call_context_id);
        if (record.event_kind === 'model_output' &&
            turnId !== undefined &&
            modelCallContextId !== undefined) {
            state.deltaPreviews?.delete(`${turnId}:${modelCallContextId}`);
        }
        this.clearStalePendingOnProgress(state, record);
        this.touch(state);
        this.notifyWaiters(state, 'saved_event', sequence);
        this.emitSavedEventWake(state, record, event, sequence);
    }
    /**
     * A durable model_output proves its owning agent is producing output again,
     * so awaiting tool-call latches owned by that agent are stale (the
     * permission was resolved out-of-band without an interaction_update frame).
     * Latches owned by other agents (for example a concurrent subagent beneath
     * this stream) and explicitly id-tracked open interactions are NOT cleared
     * here, so genuinely open interactions stay flagged. A durable tool_result
     * clears the awaiting latch of its own tool call plus any open interaction
     * owned by that same tool call (never a parallel tool call). Queued
     * agent_input/context_checkpoint events never clear a pending latch.
     */
    clearStalePendingOnProgress(state, record) {
        const eventKind = asString(record.event_kind);
        if (eventKind === 'model_output') {
            const before = pendingFingerprint(state);
            const ownerScope = asString(record.agent_id) ?? state.agentId;
            for (const [toolCallId, owner] of [...state.awaitingToolCalls]) {
                if (owner === ownerScope)
                    state.awaitingToolCalls.delete(toolCallId);
            }
            if (pendingFingerprint(state) !== before)
                state.pendingRevision += 1;
            return;
        }
        if (eventKind === 'tool_result') {
            const toolCallId = asString(record.tool_call_id);
            if (toolCallId === undefined)
                return;
            const before = pendingFingerprint(state);
            state.awaitingToolCalls.delete(toolCallId);
            for (const [interactionId, owner] of [...state.openInteractions]) {
                if (owner === toolCallId)
                    state.openInteractions.delete(interactionId);
            }
            if (pendingFingerprint(state) !== before)
                state.pendingRevision += 1;
        }
    }
    emitSavedEventWake(state, record, event, sequence) {
        const eventKind = asString(record.event_kind);
        const afterSequence = Math.max(0, sequence - 1);
        if (eventKind === 'model_output') {
            const stopReason = asString(record.stop_reason);
            this.emitWake({
                agentId: state.agentId,
                kind: 'model_output',
                sequence,
                afterSequence,
                summary: trimSnippetToBoundary(event.text, MAX_WAKE_SNIPPET_CHARS),
                ...(stopReason !== undefined ? { stopReason } : {}),
            });
            return;
        }
        if (eventKind === 'tool_result') {
            const outcome = asString(record.outcome);
            if (outcome !== 'failed' && outcome !== 'denied' && outcome !== 'canceled')
                return;
            const toolCallId = asString(record.tool_call_id);
            this.emitWake({
                agentId: state.agentId,
                kind: 'tool_result_failed',
                sequence,
                afterSequence,
                outcome,
                ...(toolCallId !== undefined ? { toolCallId } : {}),
            });
        }
    }
    applyToolCallUpdate(state, record) {
        state.needsAuthoritativeRefresh = true;
        const before = pendingFingerprint(state);
        let reason = 'tool_call_update';
        const toolCallId = asString(record.tool_call_id);
        const interaction = asRecord(record.interaction_update);
        if (interaction !== undefined) {
            reason = 'interaction_update';
            const id = asString(interaction.id);
            const interactionState = asString(interaction.state);
            if (id !== undefined && id.length > 0) {
                if (interactionState === 'open') {
                    trackPendingId(state.openInteractions, id, toolCallId);
                    if (toolCallId !== undefined)
                        state.awaitingToolCalls.delete(toolCallId);
                }
                else {
                    state.openInteractions.delete(id);
                    if ((interactionState === 'resolved' || interactionState === 'canceled') &&
                        toolCallId !== undefined) {
                        state.awaitingToolCalls.delete(toolCallId);
                    }
                }
                if (interactionState === 'open' ||
                    interactionState === 'resolved' ||
                    interactionState === 'canceled') {
                    this.emitWake({
                        agentId: state.agentId,
                        kind: 'interaction',
                        afterSequence: state.lastSavedSequence,
                        interactionId: id,
                        interactionState,
                    });
                }
            }
        }
        else if (record.state === 'awaiting_authorization' ||
            record.state === 'awaiting_permission') {
            if (toolCallId !== undefined) {
                trackAwaitingToolCall(state.awaitingToolCalls, toolCallId, asString(record.agent_id) ?? state.agentId);
            }
        }
        else if (toolCallId !== undefined) {
            // The tool call left an awaiting state without an interaction_update
            // frame (for example an out-of-band approval), so its latch is stale.
            state.awaitingToolCalls.delete(toolCallId);
        }
        if (pendingFingerprint(state) !== before)
            state.pendingRevision += 1;
        this.touch(state);
        this.notifyWaiters(state, reason);
    }
    applyDelta(state, record) {
        const deltaPreviews = state.deltaPreviews;
        if (deltaPreviews === undefined)
            return;
        const deltaEvent = asRecord(record.event);
        if (deltaEvent === undefined)
            return;
        const kind = asString(deltaEvent.kind);
        if (kind !== 'text_delta' &&
            kind !== 'thinking_delta' &&
            kind !== 'tool_arguments_delta' &&
            kind !== 'block_start') {
            return;
        }
        const turnId = asString(record.turn_id) ?? '';
        const modelCallContextId = asString(record.model_call_context_id) ?? '';
        const key = `${turnId}:${modelCallContextId}`;
        const delta = asString(deltaEvent.delta) ?? '';
        const existing = deltaPreviews.get(key);
        if (existing === undefined && delta.length === 0)
            return;
        const maxPreviewBytes = Math.min(this.config.maxEventTextBytes, MAX_DELTA_PREVIEW_BYTES);
        const preview = appendDeltaPreview(existing, delta, maxPreviewBytes);
        deltaPreviews.set(key, {
            seq: asNumber(record.seq) ?? 0,
            ...preview,
        });
        while (deltaPreviews.size > this.retainedEventCap()) {
            const oldest = deltaPreviews.keys().next().value;
            if (oldest === undefined)
                break;
            deltaPreviews.delete(oldest);
        }
        this.touch(state);
    }
    touch(state) {
        state.lastActivityAt = this.now();
    }
    armIdleTimer(state) {
        this.clearIdleTimer(state);
        if (!this.isActive(state) || this.states.get(state.agentId) !== state)
            return;
        const ttl = Math.max(1, Math.floor(this.config.streamIdleTtlMs));
        const remaining = Math.max(1, ttl - (this.now() - state.lastActivityAt));
        state.idleTimer = this.scheduleTimeout(() => {
            state.idleTimer = undefined;
            if (this.states.get(state.agentId) !== state || !this.isActive(state))
                return;
            if (this.now() - state.lastActivityAt < ttl) {
                this.armIdleTimer(state);
                return;
            }
            this.stopState(state);
        }, remaining);
    }
    clearIdleTimer(state) {
        if (state.idleTimer === undefined)
            return;
        this.cancelTimeout(state.idleTimer);
        state.idleTimer = undefined;
    }
    emitWake(signal) {
        const callback = this.onWakeSignal;
        if (callback === undefined)
            return;
        try {
            callback(signal);
        }
        catch {
            // Wake delivery must never break the live stream.
        }
    }
    notifyWatchStopped(agentId) {
        const callback = this.onWatchStopped;
        if (callback === undefined)
            return;
        try {
            callback(agentId);
        }
        catch {
            // Wake disarm must never break watch teardown.
        }
    }
    notifyWaiters(state, reason, savedSequence) {
        for (const waiter of [...state.subscribers]) {
            if (waiter.settled)
                continue;
            if (reason === 'saved_event' &&
                savedSequence !== undefined &&
                waiter.cursor >= savedSequence) {
                continue;
            }
            waiter.wake(reason);
        }
    }
    buildWaitResult(args) {
        const { agentId, state, retained, cursor, reason, waitedMs } = args;
        const eligible = state === undefined ? [] : state.events.filter((event) => event.sequence > cursor);
        const hasEvents = eligible.length > 0;
        const status = hasEvents ||
            reason === 'tool_call_update' ||
            reason === 'interaction_update' ||
            reason === 'reconnected'
            ? 'update'
            : 'timeout';
        const effectiveReason = hasEvents ? 'saved_event' : reason;
        const kept = eligible.slice(0, readLiveNumber(this.config.maxEventsPerRead, CONFIG_FALLBACKS.maxEventsPerRead));
        const moreBuffered = eligible.length > kept.length;
        const gap = state !== undefined && state.droppedBeforeSequence > cursor;
        const truncated = moreBuffered || gap;
        const nextSequence = kept.length > 0 ? (kept[kept.length - 1]?.sequence ?? cursor) : cursor;
        const base = {
            agentId: redactSecrets(agentId),
            status,
            reason: effectiveReason,
            events: kept,
            nextSequence,
            lastSavedSequence: state?.lastSavedSequence ?? retained?.lastSavedSequence ?? 0,
            truncated,
            watchActive: state !== undefined && this.isActive(state),
            connectionState: state?.connectionState ?? (retained === undefined ? 'not_started' : 'stopped'),
            needsAuthoritativeRefresh: state?.needsAuthoritativeRefresh ?? retained?.needsAuthoritativeRefresh ?? false,
            pendingInteraction: state === undefined ? false : pendingInteractionOf(state),
            waitedMs,
        };
        const capped = this.capWaitResult(base, cursor);
        if (eligible.length > 0 && capped.events.length === 0) {
            return {
                ...capped,
                status: 'timeout',
                reason: 'budget_too_small',
                events: [],
                nextSequence: cursor,
                truncated: true,
            };
        }
        return capped;
    }
    capWaitResult(result, cursor) {
        const maxBytes = this.config.maxResponseBytes;
        if (jsonByteLength(result) <= maxBytes)
            return result;
        const events = trimToBudget(result.events, {
            maxBytes,
            popBack: true,
            cursorOf: (items) => items.at(-1)?.sequence ?? cursor,
            serialize: (items, nextSequence) => ({
                ...result,
                events: items,
                truncated: true,
                nextSequence: nextSequence ?? cursor,
            }),
            textOf: (event) => event.text,
            shortenLast: (event, targetBytes) => shortenEventText(event, targetBytes),
        });
        return {
            ...result,
            events,
            truncated: true,
            nextSequence: events.at(-1)?.sequence ?? cursor,
        };
    }
}
function abortError() {
    const error = new Error('Operation aborted');
    error.name = 'AbortError';
    return error;
}
//# sourceMappingURL=stream-hub.js.map