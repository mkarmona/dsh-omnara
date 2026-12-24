import { describe, expect, it } from 'vitest';
import { appendDeltaPreview, projectAgentEvent } from '../src/event-projection.js';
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
