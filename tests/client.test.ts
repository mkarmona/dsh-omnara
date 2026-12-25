import { describe, expect, it } from 'vitest';
import { registerEphemeralSecret } from '../src/redact.js';
import {
  MAX_ERROR_TEXT_CHARS,
  boundErrorText,
  normalizeOmnaraError,
  OmnaraApiError,
} from '../src/client.js';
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
      'The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with /omnara login → /omnara poll (or omnara_login_start / omnara_login_poll).',
    );
    expect(normalized.message).toContain('If interactive tool approvals are disabled (ask auto-denied)');
    expect(normalized.message).toContain('/omnara login → approve in browser → /omnara poll');
    expect(normalized.message).toContain('Secondary fallback: set OMNARA_TOKEN in dsh credentials');
    expect(normalized.message).not.toContain('permissionMode: allow-all');
    expect(normalized.message).toContain('A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).');
    expect(normalized.message).not.toContain(PAT);
    expect(normalized.message).toContain('[REDACTED]');

    const safe = normalizeToolError(
      new OmnaraApiError(401, 'denied', 'unauthorized', 55),
    ) as OmnaraApiError;
    expect(safe.status).toBe(401);
    expect(safe.code).toBe('unauthorized');
    expect(safe.retryAfterMs).toBe(55);
    expect(safe.message).toBe(
      'denied The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with /omnara login → /omnara poll (or omnara_login_start / omnara_login_poll). If interactive tool approvals are disabled (ask auto-denied), use /omnara login → approve in browser → /omnara poll (the default ask-destructive mode allows login tools). Secondary fallback: set OMNARA_TOKEN in dsh credentials. A standalone omnara CLI login is not read by dsh-omnara (it reads only ctx.credentials).',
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
  it('bounds and redacts huge upstream error text with redaction before truncation', () => {
    const secret = 'devcode_error_boundary_secret_123';
    const unregister = registerEphemeralSecret(secret);
    try {
      const boundary = `${'a'.repeat(MAX_ERROR_TEXT_CHARS - 40)}${secret} ${'b'.repeat(100_000)}`;
      const bounded = boundErrorText(boundary);
      expect(bounded.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
      expect(bounded).toContain('...[truncated]');
      expect(bounded).toContain('[REDACTED]');
      expect(bounded).not.toContain('devcode_');
      expect(bounded).not.toContain(secret);
      expect(boundErrorText('short text')).toBe('short text');
    } finally {
      unregister();
    }
  });

  it('bounds a 100,000-character 422 API error while preserving status, safe code, and retryAfterMs', () => {
    const huge = `upstream 422 Bearer ${PAT} ${'x'.repeat(100_000)}`;
    const api = new OmnaraApiError(422, huge, 'unprocessable_entity', 4321);
    const normalized = normalizeOmnaraError(api) as OmnaraApiError;
    expect(normalized.status).toBe(422);
    expect(normalized.code).toBe('unprocessable_entity');
    expect(normalized.retryAfterMs).toBe(4321);
    expect(normalized.message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(normalized.message).toContain('...[truncated]');
    expect(normalized.message).toContain('[REDACTED]');
    expect(normalized.message).not.toContain(PAT);
  });

  it('bounds huge messages while preserving 401/409 hints and status/code/retryAfterMs', () => {
    const huge = `denied Bearer ${PAT} ${'z'.repeat(100_000)}`;
    const unauthorized = normalizeToolError(
      new OmnaraApiError(401, huge, 'unauthorized', 4321),
    ) as OmnaraApiError;
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.code).toBe('unauthorized');
    expect(unauthorized.retryAfterMs).toBe(4321);
    expect(unauthorized.message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(unauthorized.message).toContain('...[truncated]');
    expect(unauthorized.message).toContain('[REDACTED]');
    expect(unauthorized.message).not.toContain(PAT);
    expect(unauthorized.message).toContain(
      'The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with /omnara login → /omnara poll (or omnara_login_start / omnara_login_poll).',
    );
    expect(unauthorized.message).toContain('ask auto-denied');
    expect(unauthorized.message).toContain('A standalone omnara CLI login is not read by dsh-omnara');

    const conflict = normalizeToolError(
      new OmnaraApiError(409, `conflict Bearer ${PAT} ${'q'.repeat(100_000)}`, 'state_transition_conflict'),
    ) as OmnaraApiError;
    expect(conflict.status).toBe(409);
    expect(conflict.code).toBe('state_transition_conflict');
    expect(conflict.message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(conflict.message).toContain('...[truncated]');
    expect(conflict.message).toContain('[REDACTED]');
    expect(conflict.message).not.toContain(PAT);
    expect(conflict.message).toContain('omnara_get_agent');
  });
});

describe('v0.7.0 ApiError structured field preservation and redaction', () => {
  it('preserves redacted, bounded issues, currentDigest, and retryAfterMs from ApiError.fromBody', async () => {
    const api = await import('@omnara/sdk');
    const issues = [
      {
        path: `/model/name Bearer ${PAT}`,
        message: `invalid model with token ${PAT} ${'x'.repeat(2000)}`,
        line: 2,
        column: 7,
      },
      {
        path: `/long/${'p'.repeat(600)}`,
        message: `long path issue Bearer ${PAT}`,
        line: 4,
        column: 9,
      },
      ...Array.from({ length: 30 }, (_, index) => ({
        path: `/extra/${index}`,
        message: `issue ${index} Bearer ${PAT}`,
        line: index + 1,
        column: 2,
      })),
    ];
    const raw = api.ApiError.fromBody(
      422,
      {
        error: 'agent config invalid',
        code: 'validation_failed',
        issues,
        current_digest: `sha256:${'a'.repeat(64)}`,
      },
      1500,
    );
    expect(raw.issues.length).toBeGreaterThan(0);
    expect(raw.currentDigest).toContain('sha256:');
    expect(raw.retryAfterMs).toBe(1500);

    const normalized = normalizeToolError(raw) as OmnaraApiError;
    expect(normalized).toBeInstanceOf(OmnaraApiError);
    expect(normalized.status).toBe(422);
    expect(normalized.code).toBe('validation_failed');
    expect(normalized.retryAfterMs).toBe(1500);
    expect(normalized.currentDigest).toBe(`sha256:${'a'.repeat(64)}`);
    expect(normalized.issues.length).toBeLessThanOrEqual(20);
    const longPathIssue = normalized.issues.find((issue) => issue.path.startsWith('/long/'));
    expect(longPathIssue).toBeDefined();
    expect(longPathIssue?.path.length ?? 0).toBeLessThanOrEqual(256);
    expect(longPathIssue?.path).toContain('...[truncated]');
    expect(normalized.message).toContain('Field issues:');
    expect(normalized.message).toContain('Current digest:');
    expect(normalized.message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(normalized.issues[0]).toMatchObject({ line: 2, column: 7 });
    expect(normalized.issues[0]?.path).toContain('[REDACTED]');
    expect(normalized.issues[0]?.path).not.toContain(PAT);
    expect(normalized.issues[0]?.message).not.toContain(PAT);
    expect(normalized.issues[0]?.message.length).toBeLessThanOrEqual(512);
    expect(normalized.issues[0]?.path.length).toBeLessThanOrEqual(256);
    for (const issue of normalized.issues) {
      expect(issue.path).not.toContain(PAT);
      expect(issue.message).not.toContain(PAT);
      expect(issue.path.length).toBeLessThanOrEqual(256);
      expect(issue.message.length).toBeLessThanOrEqual(512);
    }
    expect(normalized.message).not.toContain(PAT);
  });

  it('preserves Redact-After and current_digest/issue secrets from ApiError.fromResponse', async () => {
    const api = await import('@omnara/sdk');
    const response = new Response(
      JSON.stringify({
        error: `bad path Bearer ${PAT}`,
        code: 'file_content_conflict',
        current_digest: `sha256:${'b'.repeat(64)}`,
        issues: [{ path: '/x', message: `leak ${PAT}`, line: 1, column: 2 }],
      }),
      {
        status: 409,
        headers: { 'content-type': 'application/json', 'retry-after': '2' },
      },
    );
    const raw = await api.ApiError.fromResponse(response);
    expect(raw.retryAfterMs).toBe(2000);
    const normalized = normalizeOmnaraError(raw) as OmnaraApiError;
    expect(normalized.status).toBe(409);
    expect(normalized.retryAfterMs).toBe(2000);
    expect(normalized.currentDigest).toBe(`sha256:${'b'.repeat(64)}`);
    expect(normalized.issues).toEqual([
      { path: '/x', message: 'leak [REDACTED]', line: 1, column: 2 },
    ]);
    expect(normalized.message).not.toContain(PAT);
  });

  it('keeps 429 retryAfterMs/status/code and preserves fields through tool 401/409 re-wrapping', async () => {
    const normalized = normalizeToolError(
      new OmnaraApiError(
        409,
        'conflict',
        'state_transition_conflict',
        1200,
        [{ path: '/field', message: 'bad Bearer ' + PAT, line: 3, column: 4 }],
        `sha256:${'c'.repeat(64)} Bearer ${PAT}`,
      ),
    ) as OmnaraApiError;
    expect(normalized.status).toBe(409);
    expect(normalized.code).toBe('state_transition_conflict');
    expect(normalized.retryAfterMs).toBe(1200);
    expect(normalized.issues).toEqual([{ path: '/field', message: 'bad Bearer [REDACTED]', line: 3, column: 4 }]);
    expect(normalized.currentDigest).not.toContain(PAT);
    expect(normalized.currentDigest).toContain('[REDACTED]');

    const rate = normalizeToolError(
      new OmnaraApiError(429, 'slow down Bearer ' + PAT, 'rate_limited', 3000),
    ) as OmnaraApiError;
    expect(rate.status).toBe(429);
    expect(rate.code).toBe('rate_limited');
    expect(rate.retryAfterMs).toBe(3000);
    expect(rate.message).not.toContain(PAT);
  });

  it('sanitizes retryAfterMs on the generic non-ApiError branch', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -900]) {
      const raw = Object.assign(new Error('slow down'), {
        status: 429,
        code: 'rate_limited',
        retryAfterMs: bad,
      });
      const normalized = normalizeOmnaraError(raw) as Error & {
        status?: number;
        code?: string;
        retryAfterMs?: number;
      };
      expect(normalized.status).toBe(429);
      expect(normalized.code).toBe('rate_limited');
      expect(normalized.retryAfterMs).toBeUndefined();
    }
    const good = Object.assign(new Error('slow down'), {
      status: 429,
      code: 'rate_limited',
      retryAfterMs: 1200,
    });
    expect(
      (normalizeOmnaraError(good) as Error & { retryAfterMs?: number }).retryAfterMs,
    ).toBe(1200);
  });

  it('leaves non-ApiError normalization unchanged', () => {
    const plain = normalizeOmnaraError(new Error('plain boom')) as OmnaraApiError;
    expect(plain).not.toBeInstanceOf(OmnaraApiError);
    expect(plain.name).toBe('Error');
    expect(plain.message).toBe('plain boom');
    expect((plain as unknown as { issues?: unknown }).issues).toBeUndefined();
  });
});
