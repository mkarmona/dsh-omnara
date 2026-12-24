import { describe, expect, it } from 'vitest';
import { normalizeOmnaraError, OmnaraApiError } from '../src/client.js';
import { normalizeToolError } from '../src/tool-helpers.js';

const PAT = 'omnara_pat_v1_AbCdEf1234567890_-~+=';
const SAFE_CODES = ['forbidden', 'rate_limited', 'idempotency_key_conflict'] as const;

describe('error code sanitization call sites', () => {
  it('sanitizes an unsafe code on a generic (non-ApiError) failure and preserves safe codes', () => {
    const raw = Object.assign(new Error('boom'), { code: `secret-${PAT}` });
    const normalized = normalizeOmnaraError(raw) as Error & { code?: string };
    expect(normalized.code).toBe('[REDACTED]');
    expect(normalized.message).toBe('boom');

    for (const code of SAFE_CODES) {
      const preserved = normalizeOmnaraError(
        Object.assign(new Error('boom'), { code }),
      ) as Error & { code?: string };
      expect(preserved.code, code).toBe(code);
    }
  });

  it('sanitizes an unsafe code when re-wrapping a 409 OmnaraApiError and preserves safe codes', () => {
    const normalized = normalizeToolError(
      new OmnaraApiError(409, 'conflict', `secret-${PAT}`),
    ) as OmnaraApiError;
    expect(normalized.status).toBe(409);
    expect(normalized.code).toBe('[REDACTED]');
    expect(normalized.message).not.toContain(PAT);

    for (const code of SAFE_CODES) {
      const preserved = normalizeToolError(
        new OmnaraApiError(409, 'conflict', code),
      ) as OmnaraApiError;
      expect(preserved.status).toBe(409);
      expect(preserved.code, code).toBe(code);
    }
  });
});
