import { describe, expect, it } from 'vitest';
import {
  appendDeltaPreview,
  canonicalJson,
  jsonByteLength,
  projectAgentEvent,
  projectBlocks,
  trimSnippetToBoundary,
} from '../src/event-projection.js';
import { AGT_A, CREATED } from './helpers/omnara-tools.js';

describe('projectAgentEvent', () => {
  it('projects saved events with an unknown event_kind as context_checkpoint', () => {
    const event = projectAgentEvent(
      {
        id: 'evt_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        sequence: 3,
        event_kind: 'mystery_kind',
        agent_id: AGT_A,
        created_at: CREATED,
        summary: 'opaque checkpoint summary',
        content_blocks: [{ type: 'text', text: 'must not be used as agent input' }],
      },
      1_024,
    );
    expect(event.eventKind).toBe('context_checkpoint');
    expect(event.text).toContain('opaque checkpoint summary');
    expect(event.text).not.toContain('must not be used as agent input');
  });
});

describe('canonicalJson own-property safety', () => {
  it('keeps own __proto__ keys so jsonByteLength matches the outbound JSON body', () => {
    const value = JSON.parse('{"__proto__":{"blob":"xxxx"},"channel":"C1"}') as Record<
      string,
      unknown
    >;
    const canonical = canonicalJson(value);
    expect(canonical).toContain('"__proto__"');
    expect(canonical).toContain('"blob"');
    expect(jsonByteLength(value)).toBe(Buffer.byteLength(canonical, 'utf8'));
  });
});

describe('appendDeltaPreview', () => {
  it('appends incrementally within the byte cap and stops mutating the preview once capped', () => {
    let preview = appendDeltaPreview(undefined, 'a'.repeat(40), 64);
    expect(preview).toMatchObject({ bytes: 40, truncated: false });
    expect(preview.text).toBe('a'.repeat(40));

    preview = appendDeltaPreview(preview, 'b'.repeat(40), 64);
    expect(preview.bytes).toBe(64);
    expect(preview.truncated).toBe(true);
    expect(Buffer.byteLength(preview.text, 'utf8')).toBeLessThanOrEqual(64);
    expect(preview.text).toBe(`${'a'.repeat(40)}${'b'.repeat(24)}`);

    const frozen = appendDeltaPreview(preview, 'c'.repeat(20), 64);
    expect(frozen).toEqual(preview);
    expect(frozen.text).toBe(preview.text);
  });

  it('does not split a multi-byte code point at the preview cap', () => {
    const preview = appendDeltaPreview(undefined, 'é'.repeat(100), 31);
    expect(Buffer.byteLength(preview.text, 'utf8')).toBeLessThanOrEqual(31);
    expect(preview.text).toBe('é'.repeat(15));
    expect(preview.truncated).toBe(true);
  });

  it('ignores empty preview deltas until a non-empty delta arrives', () => {
    expect(appendDeltaPreview(undefined, '', 64)).toEqual({
      text: '',
      bytes: 0,
      truncated: false,
    });
  });
});


describe('projectBlocks reasoning separation and ordering', () => {
  it('omits reasoning by default, preserves newlines, and orders answer text/error before other blocks', () => {
    const projected = projectBlocks(
      [
        { type: 'reasoning', text: 'internal scratchpad must stay hidden' },
        { type: 'tool_call', name: 'bash', tool_call_id: 'tcl_1', input: { cmd: 'ls' } },
        { type: 'text', text: 'Final answer line 1\nFinal answer line 2' },
        { type: 'media_ref', artifact_id: 'art_1' },
        { type: 'error', text: 'visible error note' },
        { type: 'structured_data', value: { b: 1, a: 2 } },
      ],
      10_000,
    );
    expect(projected.text.startsWith('Final answer line 1\nFinal answer line 2')).toBe(true);
    expect(projected.text.indexOf('Final answer line 1')).toBeLessThan(
      projected.text.indexOf('visible error note'),
    );
    expect(projected.text.indexOf('visible error note')).toBeLessThan(
      projected.text.indexOf('[tool call bash'),
    );
    expect(projected.text.indexOf('[tool call bash')).toBeLessThan(
      projected.text.indexOf('[artifact art_1]'),
    );
    expect(projected.text).toContain('{"a":2,"b":1}');
    expect(projected.text).not.toContain('internal scratchpad');
    expect(projected.reasoning).toBeUndefined();
    expect(projected.artifactId).toBe('art_1');
    expect(projected.blockCount).toBe(6);
    expect(projected.truncated).toBe(false);
  });

  it('returns labeled/separate redacted reasoning only with includeReasoning and keeps text answer-only', () => {
    const projected = projectBlocks(
      [
        { type: 'reasoning', text: 'scratch Bearer secret-token-value tail' },
        { type: 'text', text: 'answer with\nnewlines' },
      ],
      10_000,
      { includeReasoning: true },
    );
    expect(projected.text).toBe('answer with\nnewlines');
    expect(projected.reasoning).toContain('scratch Bearer [REDACTED] tail');
    expect(projected.reasoning).not.toContain('secret-token-value');
    expect(projected.truncated).toBe(false);
  });

  it('keeps reasoning-only events empty by default and bounded/redacted with includeReasoning', () => {
    const event = projectAgentEvent(
      {
        id: 'evt_reasoning_only',
        sequence: 9,
        event_kind: 'model_output',
        agent_id: AGT_A,
        created_at: CREATED,
        content_blocks: [{ type: 'reasoning', text: 'only scratchpad here' }],
      },
      1_024,
    );
    expect(event.text).toBe('');
    expect(event.reasoning).toBeUndefined();
    expect(event.blockCount).toBe(1);
    expect(event.truncated).toBe(false);

    const withReasoning = projectAgentEvent(
      {
        id: 'evt_reasoning_only',
        sequence: 9,
        event_kind: 'model_output',
        agent_id: AGT_A,
        created_at: CREATED,
        content_blocks: [{ type: 'reasoning', text: 'r'.repeat(100) }],
      },
      32,
      { includeReasoning: true },
    );
    expect(withReasoning.text).toBe('');
    expect(withReasoning.reasoning).toBe('r'.repeat(32));
    expect(withReasoning.truncated).toBe(true);
  });
});

describe('v0.9.1 trimSnippetToBoundary', () => {
  it('keeps short text verbatim and never adds an ellipsis within the cap', () => {
    expect(trimSnippetToBoundary('short text', 20)).toBe('short text');
    expect(trimSnippetToBoundary('exact cap', 9)).toBe('exact cap');
    expect(trimSnippetToBoundary('', 20)).toBe('');
    expect(trimSnippetToBoundary('anything', 0)).toBe('');
    expect(trimSnippetToBoundary('anything', -5)).toBe('');
    expect(trimSnippetToBoundary('ab', 1)).toBe('…');
  });

  it('trims on a word boundary with an explicit ellipsis and never exceeds the cap', () => {
    const text = 'The quick brown fox jumps over the lazy dog and keeps running far away';
    const bounded = trimSnippetToBoundary(text, 20);
    expect(bounded.length).toBeLessThanOrEqual(20);
    expect(bounded.endsWith('…')).toBe(true);
    const kept = bounded.slice(0, -1);
    expect(kept.length).toBeGreaterThan(0);
    expect(text.startsWith(kept)).toBe(true);
    expect(/\s/u.test(text[kept.length] ?? '')).toBe(true);
    expect(bounded).toBe('The quick brown fox…');
  });

  it('prefers a sentence boundary when one is available inside the prefix', () => {
    const text = 'First sentence is here. Second sentence continues much longer than the cap allows';
    const bounded = trimSnippetToBoundary(text, 41);
    expect(bounded.length).toBeLessThanOrEqual(41);
    expect(bounded).toBe('First sentence is here. Second sentence…');
  });

  it('does not split decimals, versions, or abbreviations as sentence boundaries', () => {
    const text = 'Release v0.9.1 keeps the 1,000 item limit unchanged for every caller in this sentence';
    const bounded = trimSnippetToBoundary(text, 30);
    expect(bounded.length).toBeLessThanOrEqual(30);
    expect(bounded).toBe('Release v0.9.1 keeps the…');
    expect(bounded).not.toBe('Release v0.');
    expect(bounded).not.toContain('1,');
  });

  it('cuts on a CJK sentence punctuation boundary when no whitespace exists', () => {
    const text = '这是一个很长的中文句子，用来测试边界裁剪。第二句话继续补充更多内容。第三句也一样。';
    const bounded = trimSnippetToBoundary(text, 30);
    expect(bounded.length).toBeLessThanOrEqual(30);
    expect(bounded.endsWith('…')).toBe(true);
    expect(bounded).toContain('。');
    expect(text.startsWith(bounded.slice(0, -1))).toBe(true);
  });

  it('hard-cuts without a boundary and never splits a surrogate pair or exceeds the cap', () => {
    const ascii = 'z'.repeat(10_000);
    const boundedAscii = trimSnippetToBoundary(ascii, 200);
    expect(boundedAscii).toBe(`${'z'.repeat(199)}…`);
    expect(boundedAscii.length).toBe(200);

    const emoji = '😀'.repeat(300);
    const boundedEmoji = trimSnippetToBoundary(emoji, 200);
    expect(boundedEmoji.length).toBeLessThanOrEqual(200);
    expect(boundedEmoji.endsWith('…')).toBe(true);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(boundedEmoji)).toBe(false);

    const tiny = trimSnippetToBoundary('😀😀😀', 2);
    expect(tiny.length).toBeLessThanOrEqual(2);
  });

  it('collapses trailing whitespace before the ellipsis and handles newlines as boundaries', () => {
    const text = 'line one content\nline two is much longer than the cap';
    const bounded = trimSnippetToBoundary(text, 18);
    expect(bounded.length).toBeLessThanOrEqual(18);
    expect(bounded.endsWith('…')).toBe(true);
    expect(bounded).toBe('line one content…');
    expect(bounded).not.toContain(' …');
  });
});
