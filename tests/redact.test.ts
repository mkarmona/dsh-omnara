import { afterEach, describe, expect, it } from 'vitest';
import {
  clearEphemeralSecrets,
  redactSecrets,
  registerEphemeralSecret,
  unregisterEphemeralSecret,
} from '../src/redact.js';
import { redactDeep } from '../src/tool-helpers.js';

const PAT = 'omnara_pat_v1_AbCdEf1234567890_-~+=';

afterEach(() => {
  clearEphemeralSecrets();
});

describe('redactDeep own-property safety', () => {
  it('keeps own __proto__ keys while redacting nested values', () => {
    const input = JSON.parse(
      `{"__proto__":{"token":"Bearer ${PAT}"},"safe":"ok"}`,
    ) as Record<string, unknown>;
    const output = redactDeep(input) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(output, '__proto__')).toBe(true);
    expect(JSON.stringify(output)).toContain('"__proto__"');
    expect(JSON.stringify(output)).toContain('Bearer [REDACTED]');
    expect(JSON.stringify(output)).not.toContain(PAT);
  });
});

describe('redactSecrets', () => {
  it('masks personal access tokens', () => {
    expect(redactSecrets(`token=${PAT}`)).toBe('token=[REDACTED]');
    expect(redactSecrets(`token=${PAT}`)).not.toContain('omnara_pat_v1_');
  });

  it('masks org API keys', () => {
    const orgKey = 'omnara_org_v1_ZyXwVu9876543210';
    expect(redactSecrets(`key: ${orgKey}`)).toBe('key: [REDACTED]');
    expect(redactSecrets(`key: ${orgKey}`)).not.toContain('omnara_org_v1_');
  });

  it('masks uppercase token prefixes and URL-encoded token values', () => {
    expect(redactSecrets('token=OMNARA_PAT_V1_SecretValue123')).toBe('token=[REDACTED]');
    expect(redactSecrets('key=OMNARA_ORG_V1_OrgSecret123')).toBe('key=[REDACTED]');
    expect(redactSecrets('https://x.test/?t=omnara_pat_v1_ab%2Fcd%2Bef')).toBe(
      'https://x.test/?t=[REDACTED]',
    );
  });

  it('masks Bearer credentials while preserving the scheme', () => {
    expect(redactSecrets('Authorization: Bearer opaque-secret-value')).toBe(
      'Authorization: Bearer [REDACTED]',
    );
    expect(redactSecrets(`Authorization: Bearer ${PAT}`)).toBe(
      'Authorization: Bearer [REDACTED]',
    );
  });

  it('masks quoted Bearer credentials', () => {
    expect(redactSecrets('Authorization: Bearer "abc123"')).toBe(
      'Authorization: Bearer [REDACTED]',
    );
    expect(redactSecrets("Authorization: Bearer 'abc123'")).toBe(
      'Authorization: Bearer [REDACTED]',
    );
    expect(redactSecrets(`Authorization: Bearer "${PAT}"`)).toBe(
      'Authorization: Bearer [REDACTED]',
    );
    expect(redactSecrets("Authorization: Bearer 'opaque-secret-value'")).toBe(
      'Authorization: Bearer [REDACTED]',
    );
  });

  it('keeps JSON payloads parseable after masking a bearer header', () => {
    const payload = JSON.stringify({ headers: { Authorization: 'Bearer abc123' } });
    expect(redactSecrets(payload)).toBe(
      JSON.stringify({ headers: { Authorization: 'Bearer [REDACTED]' } }),
    );
    expect(JSON.parse(redactSecrets(payload))).toEqual({
      headers: { Authorization: 'Bearer [REDACTED]' },
    });
  });

  it('masks quoted bearer values containing spaces', () => {
    expect(redactSecrets('Bearer "multi word token"')).toBe('Bearer [REDACTED]');
    expect(redactSecrets("Bearer 'multi word token'")).toBe('Bearer [REDACTED]');
  });

  it('keeps escaped-quote JSON parseable and masks token portions', () => {
    const payload = JSON.stringify({ h: 'Bearer "omnara_pat_v1_abc"' });
    const redacted = redactSecrets(payload);
    expect(redacted).not.toContain('omnara_pat_v1_abc');
    expect(JSON.parse(redacted)).toEqual({ h: 'Bearer "[REDACTED]"' });
  });

  it('masks registered ephemeral device codes until unregistered', () => {
    const deviceCode = 'devcode_9f8e7d6c5b4a';
    registerEphemeralSecret(deviceCode);

    expect(redactSecrets(`device_code=${deviceCode}`)).toBe('device_code=[REDACTED]');
    expect(redactSecrets(JSON.stringify({ device_code: deviceCode }))).toBe(
      JSON.stringify({ device_code: '[REDACTED]' }),
    );

    unregisterEphemeralSecret(deviceCode);
    expect(redactSecrets(`device_code=${deviceCode}`)).toBe(`device_code=${deviceCode}`);
  });

  it('unregisters ephemeral device codes through the returned disposer', () => {
    const deviceCode = 'devcode_with_disposer';
    const dispose = registerEphemeralSecret(deviceCode);

    expect(redactSecrets(`code=${deviceCode}`)).toBe('code=[REDACTED]');
    dispose();
    expect(redactSecrets(`code=${deviceCode}`)).toBe(`code=${deviceCode}`);
  });

  it('ignores empty ephemeral secret registrations', () => {
    registerEphemeralSecret('');
    registerEphemeralSecret('   ');
    expect(redactSecrets('plain text stays intact')).toBe('plain text stays intact');
  });

  it('handles non-string input without throwing', () => {
    expect(redactSecrets(undefined)).toBe('');
    expect(redactSecrets(null)).toBe('');
    expect(redactSecrets(42)).toBe('42');
  });

  it('leaves non-secret text intact', () => {
    const text = [
      'Omnara API: https://api.omnara.com/v1',
      'Device login: https://app.omnara.com/oauth/device?user_code=ABCD-EFGH',
      'omnara_pat_v2_is_not_a_v1_token',
      'Authorization header missing',
    ].join('\n');

    expect(redactSecrets(text)).toBe(text);
  });

  it('is idempotent', () => {
    registerEphemeralSecret('devcode_idem');
    const once = redactSecrets(
      `Authorization: Bearer ${PAT} and device_code=devcode_idem and key=omnara_org_v1_abc123`,
    );
    expect(once).toBe(
      'Authorization: Bearer [REDACTED] and device_code=[REDACTED] and key=[REDACTED]',
    );
    expect(redactSecrets(once)).toBe(once);
    expect(redactSecrets(redactSecrets('Authorization: Bearer "abc123"'))).toBe(
      'Authorization: Bearer [REDACTED]',
    );
  });
});
