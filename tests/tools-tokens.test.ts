import { describe, expect, it } from 'vitest';
import { Config } from '../src/config.js';
import { TOKEN_REVOCATION_NOTE } from '../src/auth.js';
import { registerTokenTool } from '../src/tools/tokens.js';
import {
  CREATED,
  ORG_A,
  PAT,
  PAT2,
  PROJ_A,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  jsonResponse,
  pathAndQuery,
  renderText,
  validateOutput,
} from './helpers/omnara-tools.js';

const TOKEN_ID = 'pat_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN_DISPLAY_ID = 'tok_display_123456';
const SECRET_TOKEN_VALUE = 'omnara_pat_v1_SuperSecretTokenValue_do_not_leak';
const SECRET_HASH = 'hash_secret_value_never_exposed';

async function expectRejected(tool: { execute: (args: never, exec: never) => Promise<unknown> }, args: Record<string, unknown>): Promise<Error> {
  let caught: unknown;
  try {
    await tool.execute(args as never, execFor());
  } catch (error) {
    caught = error;
  }
  expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
  const failure = caught as Error;
  expect(failure.name, JSON.stringify(args)).toMatch(/OmnaraInvalidArgumentError|ToolArgsError/);
  return failure;
}

function tokenFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: TOKEN_ID,
    user_id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    name: 'dsh-omnara (laptop)',
    token_id: TOKEN_DISPLAY_ID,
    created_at: CREATED,
    last_used_at: UPDATED,
    revoked_at: null,
    ...overrides,
  };
}

function tokenHarness(
  handler: Parameters<typeof createRecordingFetch>[0],
  config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
) {
  const { fetchImpl, spy, requests } = createRecordingFetch(handler);
  const harness = createHarness(registerTokenTool, {
    config,
    stored: { value: PAT, source: 'file' },
    deps: { fetch: fetchImpl },
  });
  return { harness, spy, requests, tool: harness.byName.get('omnara_tokens')! };
}

describe('omnara_tokens tool', () => {
  it('registers one metadata/secret-safe tool with read-only list concurrency', () => {
    const { harness, tool } = tokenHarness(() => jsonResponse({ data: [], next_cursor: null }));
    expect(harness.tools).toHaveLength(1);
    expect(harness.register).toHaveBeenCalledTimes(1);
    expect(tool.timeoutMs).toBeGreaterThan(0);
    expect(tool.isConcurrencySafe?.({ action: 'list' })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'revoke', tokenId: TOKEN_ID })).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
    for (const word of ['listPersonalAccessTokens', 'revokePersonalAccessToken', 'ctx.', 'sdk.']) {
      expect(tool.description).not.toContain(word);
    }
    const props = (tool.parameters as { properties?: Record<string, { description?: string }> })
      .properties ?? {};
    for (const [name, schema] of Object.entries(props)) {
      expect(typeof schema.description, `${name} description`).toBe('string');
      expect(schema.description?.length ?? 0).toBeGreaterThan(10);
    }
    harness.dispose();
  });

  it('lists safe token metadata only, never token values/secrets/hashes, and paginates', async () => {
    const { tool, requests, harness } = tokenHarness(() =>
      jsonResponse({
        data: [
          tokenFixture({
            name: `token Bearer ${PAT}`,
            token: SECRET_TOKEN_VALUE,
            secret: SECRET_TOKEN_VALUE,
            token_hash: SECRET_HASH,
            value: SECRET_HASH,
          }),
          tokenFixture({
            id: 'pat_bbbbbbbbbbbbbbbbbbbbbbbbbb',
            name: 'ci',
            token_id: 'tok_display_456',
            last_used_at: null,
            revoked_at: UPDATED,
            token: PAT2,
          }),
        ],
        next_cursor: 'cursor_next',
      }),
    );
    const result = (await tool.execute({ action: 'list', limit: 2 }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const { pathname, query } = pathAndQuery(requests[0]!);
    expect(pathname).toBe('/v1/personal-access-tokens');
    expect(query.get('limit')).toBe('2');
    expect(result).toMatchObject({ action: 'list', nextCursor: 'cursor_next', truncated: true });
    const tokens = result.tokens as Array<Record<string, unknown>>;
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toEqual({
      id: TOKEN_ID,
      tokenId: TOKEN_DISPLAY_ID,
      name: 'token Bearer [REDACTED]',
      createdAt: CREATED,
      lastUsedAt: UPDATED,
    });
    expect(tokens[1]).toEqual({
      id: 'pat_bbbbbbbbbbbbbbbbbbbbbbbbbb',
      tokenId: 'tok_display_456',
      name: 'ci',
      createdAt: CREATED,
      revokedAt: UPDATED,
    });
    const serialized = JSON.stringify(result);
    for (const secret of [SECRET_TOKEN_VALUE, SECRET_HASH, PAT, PAT2]) {
      expect(serialized).not.toContain(secret);
    }
    for (const key of ['token', 'secret', 'token_hash', 'value', 'tokenHash']) {
      expect(serialized).not.toContain(`"${key}"`);
    }
    const text = renderText(tool, { action: 'list' }, result, harness.config.maxRenderTextChars);
    expect(text).toContain(TOKEN_ID);
    expect(text).toContain(TOKEN_DISPLAY_ID);
    expect(text).toContain('More results: call omnara_tokens with cursor cursor_next (nextCursor).');
    for (const secret of [SECRET_TOKEN_VALUE, SECRET_HASH, PAT, PAT2]) {
      expect(text).not.toContain(secret);
    }
    harness.dispose();
  });

  it('caps the token list by maxResponseBytes and marks truncated', async () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      tokenFixture({
        id: `pat_${'a'.repeat(25)}${String.fromCharCode(97 + (index % 10))}`,
        name: `token ${index} ${'n'.repeat(40)}`,
      }),
    );
    const { tool, harness } = tokenHarness(
      () => jsonResponse({ data: many, next_cursor: null }),
      Config({ maxResponseBytes: 700 }),
    );
    const result = (await tool.execute({ action: 'list' }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result.truncated).toBe(true);
    expect((result.tokens as unknown[]).length).toBeLessThan(30);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(700);
    harness.dispose();
  });

  it('revokes a token by ID, returns only safe metadata, and validates arguments before any request', async () => {
    const { tool, requests, spy, harness } = tokenHarness(() =>
      jsonResponse(
        tokenFixture({
          revoked_at: UPDATED,
          token: SECRET_TOKEN_VALUE,
          token_hash: SECRET_HASH,
          secret: SECRET_TOKEN_VALUE,
        }),
      ),
    );
    const result = (await tool.execute(
      { action: 'revoke', tokenId: TOKEN_ID },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/personal-access-tokens/${TOKEN_ID}/revoke`,
    );
    expect(result).toEqual({
      action: 'revoke',
      token: {
        id: TOKEN_ID,
        tokenId: TOKEN_DISPLAY_ID,
        name: 'dsh-omnara (laptop)',
        createdAt: CREATED,
        lastUsedAt: UPDATED,
        revokedAt: UPDATED,
      },
    });
    const serialized = JSON.stringify(result);
    for (const secret of [SECRET_TOKEN_VALUE, SECRET_HASH]) {
      expect(serialized).not.toContain(secret);
    }
    const text = renderText(tool, { action: 'revoke', tokenId: TOKEN_ID }, result, harness.config.maxRenderTextChars);
    expect(text).toMatch(/revoked/i);
    expect(text).toContain(TOKEN_ID);
    expect(text).not.toContain(SECRET_TOKEN_VALUE);

    for (const bad of [
      { action: 'revoke' },
      { action: 'revoke', tokenId: '   ' },
      { action: 'revoke', tokenId: TOKEN_ID, limit: 5 },
      { action: 'revoke', tokenId: TOKEN_ID, cursor: 'c' },
      { action: 'list', tokenId: TOKEN_ID },
      { action: 'list', limit: 0 },
      { action: 'list', limit: 101 },
      { action: 'list', cursor: '' },
      { action: 'bogus' },
      { action: 42 },
      {},
    ]) {
      await expectRejected(tool, bad);
    }
    expect(spy).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    harness.dispose();
  });

  it('normalizes revoke API errors with redaction and keeps the logout revocation note accurate', async () => {
    const { tool, harness } = tokenHarness(() =>
      jsonResponse({ error: `forbidden Bearer ${PAT}`, code: 'forbidden' }, 403),
    );
    let caught: unknown;
    try {
      await tool.execute({ action: 'revoke', tokenId: TOKEN_ID }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 403 });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
    harness.dispose();

    expect(TOKEN_REVOCATION_NOTE).toContain('dashboard');
    expect(TOKEN_REVOCATION_NOTE).toContain('omnara_tokens(action: "revoke")');
    expect(TOKEN_REVOCATION_NOTE).not.toContain('revokePersonalAccessToken');
  });
});
