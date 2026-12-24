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

  it('adds the re-login hint to 401 OmnaraApiErrors while preserving status, safe code, and retryAfterMs', () => {
    const normalized = normalizeToolError(
      new OmnaraApiError(401, `denied Bearer ${PAT}`, `secret-${PAT}`, 1234),
    ) as OmnaraApiError;
    expect(normalized.status).toBe(401);
    expect(normalized.code).toBe('[REDACTED]');
    expect(normalized.retryAfterMs).toBe(1234);
    expect(normalized.message).toContain(
      'The stored Omnara credential was rejected; call omnara_auth_status, then omnara_login_start to sign in again.',
    );
    expect(normalized.message).not.toContain(PAT);
    expect(normalized.message).toContain('[REDACTED]');

    const safe = normalizeToolError(
      new OmnaraApiError(401, 'denied', 'unauthorized', 55),
    ) as OmnaraApiError;
    expect(safe.status).toBe(401);
    expect(safe.code).toBe('unauthorized');
    expect(safe.retryAfterMs).toBe(55);
    expect(safe.message).toBe(
      'denied The stored Omnara credential was rejected; call omnara_auth_status, then omnara_login_start to sign in again.',
    );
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
