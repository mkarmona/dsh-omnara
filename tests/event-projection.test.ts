import { describe, expect, it } from 'vitest';
import { appendDeltaPreview, projectAgentEvent, projectBlocks } from '../src/event-projection.js';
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
