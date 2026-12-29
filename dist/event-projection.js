import { redactSecrets, setOwn } from './redact.js';
export const EVENT_KINDS = [
    'agent_input',
    'model_output',
    'tool_result',
    'context_checkpoint',
];
/** Previews are internal-only and never durable; keep per-delta work bounded. */
export const MAX_DELTA_PREVIEW_BYTES = 4_096;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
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
function normalizeForJson(value) {
    if (value === null)
        return null;
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : String(value);
    if (typeof value === 'bigint')
        return value.toString();
    if (typeof value === 'string' || typeof value === 'boolean')
        return value;
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol')
        return null;
    if (Array.isArray(value))
        return value.map((item) => normalizeForJson(item));
    const source = value;
    const output = {};
    for (const key of Object.keys(source).sort()) {
        const item = source[key];
        if (item === undefined || typeof item === 'function' || typeof item === 'symbol')
            continue;
        setOwn(output, key, normalizeForJson(item));
    }
    return output;
}
/** Deterministic JSON serialization with sorted object keys. */
export function canonicalJson(value) {
    return JSON.stringify(normalizeForJson(value)) ?? 'null';
}
/** UTF-8 byte length of a string without allocating a Node Buffer. */
export function utf8ByteLength(text) {
    return textEncoder.encode(text).length;
}
/** UTF-8 byte length of the canonical JSON encoding of a value. */
export function jsonByteLength(value) {
    return utf8ByteLength(canonicalJson(value));
}
/**
 * Slice at most maxChars UTF-16 code units without splitting a surrogate pair
 * (returns a shorter prefix when the boundary lands inside an astral code point).
 */
export function sliceCharsSafe(text, maxChars) {
    if (maxChars <= 0)
        return '';
    if (text.length <= maxChars)
        return text;
    let end = maxChars;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) {
        const next = text.charCodeAt(end);
        if (next >= 0xdc00 && next <= 0xdfff)
            end -= 1;
    }
    return text.slice(0, end);
}
/** Explicit ellipsis appended when a bounded preview snippet trims trailing text. */
export const SNIPPET_ELLIPSIS = '…';
const ASCII_SENTENCE_END = new Set(['.', '!', '?']);
const CJK_SENTENCE_END = new Set(['。', '！', '？']);
const ASCII_CLAUSE_END = new Set([',', ';', ':']);
const CJK_CLAUSE_END = new Set(['，', '、', '；', '：']);
function isAsciiBoundary(full, index) {
    const next = full[index + 1];
    if (next === undefined)
        return true;
    return (/\s/u.test(next) ||
        next === '"' ||
        next === "'" ||
        next === ')' ||
        next === ']' ||
        next === '}');
}
function boundaryCutOf(head, full) {
    if (/^\s*$/u.test(head))
        return undefined;
    let wordCut;
    const nextAfterHead = full[head.length];
    if (nextAfterHead !== undefined && /\s/u.test(nextAfterHead)) {
        wordCut = head.length;
    }
    else {
        for (let index = head.length - 1; index > 0; index -= 1) {
            if (/\s/u.test(head[index] ?? '')) {
                let end = index;
                while (end > 0 && /\s/u.test(head[end - 1] ?? ''))
                    end -= 1;
                if (end > 0) {
                    wordCut = end;
                    break;
                }
            }
        }
    }
    let sentenceCut;
    let clauseCut;
    for (let index = head.length - 1; index >= 0; index -= 1) {
        const char = head[index] ?? '';
        const sentence = CJK_SENTENCE_END.has(char) ||
            (ASCII_SENTENCE_END.has(char) && isAsciiBoundary(full, index));
        const clause = CJK_CLAUSE_END.has(char) || (ASCII_CLAUSE_END.has(char) && isAsciiBoundary(full, index));
        if (sentence) {
            sentenceCut = index + 1;
            break;
        }
        if (clause && clauseCut === undefined)
            clauseCut = index + 1;
    }
    const candidates = [wordCut, sentenceCut, clauseCut].filter((value) => value !== undefined && value > 0 && value <= head.length);
    if (candidates.length === 0)
        return undefined;
    return Math.max(...candidates);
}
/**
 * Bound one preview snippet to maxChars UTF-16 code units, trimming on the
 * latest word or sentence/clause boundary inside the kept prefix and appending
 * an explicit ellipsis (`…`) whenever text is removed. Short text is returned
 * verbatim; text without any boundary is hard-cut on a safe code-point
 * boundary. The result never exceeds maxChars code units and never contains a
 * lone surrogate.
 */
export function trimSnippetToBoundary(text, maxChars) {
    if (maxChars <= 0)
        return '';
    if (text.length <= maxChars)
        return text;
    const budget = maxChars - 1;
    if (budget <= 0)
        return SNIPPET_ELLIPSIS.slice(0, maxChars);
    const head = sliceCharsSafe(text, budget);
    const cut = boundaryCutOf(head, text);
    const kept = (cut === undefined ? head : head.slice(0, cut)).replace(/\s+$/u, '');
    return `${kept}${SNIPPET_ELLIPSIS}`;
}
/** Truncate text to at most maxBytes UTF-8 bytes without splitting a code point. */
export function truncateToBytes(text, maxBytes) {
    const encoded = textEncoder.encode(text);
    if (encoded.length <= maxBytes)
        return { text, truncated: false };
    if (maxBytes <= 0)
        return { text: '', truncated: true };
    let end = Math.min(maxBytes, encoded.length);
    while (end > 0) {
        const byte = encoded[end] ?? 0;
        if (byte < 0x80 || byte >= 0xc0)
            break;
        end -= 1;
    }
    return { text: textDecoder.decode(encoded.subarray(0, end)), truncated: true };
}
/**
 * Incrementally append one ephemeral delta to a bounded preview buffer. Work
 * is proportional to the incoming delta (never to the accumulated preview),
 * and redaction/projection is deferred to any future surfacing path because
 * previews are never emitted or persisted.
 */
export function appendDeltaPreview(existing, delta, maxBytes) {
    const base = existing ?? { text: '', bytes: 0, truncated: false };
    if (delta.length === 0 || base.truncated)
        return base;
    const remaining = Math.max(0, Math.floor(maxBytes) - base.bytes);
    if (remaining <= 0)
        return { ...base, truncated: true };
    const limited = truncateToBytes(delta, remaining);
    if (limited.text.length === 0)
        return { ...base, truncated: true };
    return {
        text: base.text + limited.text,
        bytes: base.bytes + utf8ByteLength(limited.text),
        truncated: limited.truncated,
    };
}
/**
 * Project raw content blocks into bounded, redacted event text. Answer text
 * (and `error` blocks) come first with real newlines preserved; `reasoning`
 * scratchpad content blocks are omitted by default and only returned in the
 * separate `reasoning` field when `includeReasoning` is true, so internal
 * reasoning can never crowd out or masquerade as the answer.
 */
export function projectBlocks(blocks, maxEventTextBytes, options = {}) {
    const list = Array.isArray(blocks) ? blocks : [];
    const answerParts = [];
    const otherParts = [];
    const reasoningParts = [];
    let artifactId;
    for (const item of list) {
        const block = asRecord(item);
        if (block === undefined)
            continue;
        const type = asString(block.type);
        if (type === 'text' || type === 'error') {
            const text = asString(block.text);
            if (text !== undefined)
                answerParts.push(redactSecrets(text));
            continue;
        }
        if (type === 'reasoning') {
            const text = asString(block.text);
            if (text !== undefined)
                reasoningParts.push(redactSecrets(text));
            continue;
        }
        if (type === 'media_ref') {
            const id = asString(block.artifact_id);
            if (id !== undefined) {
                const safeId = redactSecrets(id);
                artifactId ??= safeId;
                otherParts.push(`[artifact ${safeId}]`);
            }
            continue;
        }
        if (type === 'tool_call') {
            const name = redactSecrets(asString(block.name) ?? 'tool');
            const id = asString(block.tool_call_id);
            let inputText = '';
            try {
                inputText = block.input === undefined ? '' : canonicalJson(block.input);
            }
            catch {
                inputText = '';
            }
            const call = `[tool call ${name}${id !== undefined ? ` (${redactSecrets(id)})` : ''}]`;
            const safeInput = redactSecrets(inputText);
            otherParts.push(safeInput.length > 0 ? `${call} ${safeInput}` : call);
            continue;
        }
        if (type === 'structured_data') {
            let valueText = '';
            try {
                valueText = canonicalJson(block.value);
            }
            catch {
                valueText = '[structured data]';
            }
            otherParts.push(redactSecrets(valueText));
            continue;
        }
        otherParts.push('[unsupported content block]');
    }
    const mainParts = [...answerParts, ...otherParts];
    const limited = truncateToBytes(mainParts.join('\n'), maxEventTextBytes);
    let reasoning;
    let reasoningTruncated = false;
    if (options.includeReasoning === true && reasoningParts.length > 0) {
        const reasoningLimited = truncateToBytes(reasoningParts.join('\n'), maxEventTextBytes);
        if (reasoningLimited.text.length > 0)
            reasoning = reasoningLimited.text;
        reasoningTruncated = reasoningLimited.truncated;
    }
    return {
        text: limited.text,
        ...(reasoning !== undefined ? { reasoning } : {}),
        truncated: limited.truncated || reasoningTruncated,
        ...(artifactId !== undefined ? { artifactId } : {}),
        blockCount: list.length,
    };
}
/** Project one durable saved event into a bounded, redacted timeline entry. */
export function projectAgentEvent(raw, maxEventTextBytes, options = {}) {
    const event = asRecord(raw) ?? {};
    const rawKind = asString(event.event_kind) ?? 'context_checkpoint';
    const eventKind = EVENT_KINDS.includes(rawKind)
        ? rawKind
        : 'context_checkpoint';
    let blocks = event.content_blocks;
    if (eventKind === 'context_checkpoint') {
        const summary = asString(event.summary);
        blocks = summary !== undefined ? [{ type: 'text', text: summary }] : [];
    }
    const projected = projectBlocks(blocks, maxEventTextBytes, options);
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
        ...(projected.reasoning !== undefined ? { reasoning: projected.reasoning } : {}),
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
 * Collect every media_ref artifact reference from one raw durable event in
 * block order. Values are redacted and bounded to the same projection rules as
 * timeline events; malformed or non-string artifact IDs are skipped.
 */
export function artifactReferencesOfEvent(raw) {
    const event = asRecord(raw) ?? {};
    const rawKind = asString(event.event_kind) ?? 'context_checkpoint';
    const eventKind = EVENT_KINDS.includes(rawKind)
        ? rawKind
        : 'context_checkpoint';
    const blocks = Array.isArray(event.content_blocks) ? event.content_blocks : [];
    const sequence = asNumber(event.sequence) ?? 0;
    const eventId = redactSecrets(asString(event.id) ?? `seq_${sequence}`);
    const createdAt = redactSecrets(asString(event.created_at) ?? '');
    const references = [];
    for (const [blockIndex, item] of blocks.entries()) {
        const block = asRecord(item);
        if (block === undefined || asString(block.type) !== 'media_ref')
            continue;
        const artifactId = asString(block.artifact_id);
        if (artifactId === undefined || artifactId.trim().length === 0)
            continue;
        references.push({
            artifactId: redactSecrets(artifactId),
            sequence,
            eventId,
            eventKind,
            blockIndex,
            createdAt,
            ...(typeof block.exclude_from_model_context === 'boolean'
                ? { excludeFromModelContext: block.exclude_from_model_context }
                : {}),
        });
    }
    return references;
}
//# sourceMappingURL=event-projection.js.map