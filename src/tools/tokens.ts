import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
import { redactSecrets } from '../redact.js';
import {
  MUTATION_TIMEOUT_MS,
  OmnaraInvalidArgumentError,
  assertNotAborted,
  nextCursorOf,
  normalizeToolError,
  nullableStringSchema,
  paginationQuery,
  parseCursor,
  parsePageLimit,
  redactDeep,
  renderTextBlock,
} from '../tool-helpers.js';
import type { RenderBlock } from '../tool-helpers.js';
import { jsonByteLength } from '../event-projection.js';
import { presentersFor } from '../presentation.js';

const TOKEN_ACTIONS = ['list', 'revoke'] as const;

export type TokenAction = (typeof TOKEN_ACTIONS)[number];

/** Whitelisted, non-secret personal access token metadata. */
export interface SafePersonalAccessToken {
  id: string;
  tokenId?: string;
  name: string;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export type TokenResult =
  | {
      action: 'list';
      tokens: SafePersonalAccessToken[];
      nextCursor: string | null;
      truncated: boolean;
    }
  | {
      action: 'revoke';
      token: SafePersonalAccessToken;
    };

function invalid(message: string): OmnaraInvalidArgumentError {
  return new OmnaraInvalidArgumentError(message);
}

function parseAction(action: unknown): TokenAction {
  if (typeof action === 'string' && (TOKEN_ACTIONS as readonly string[]).includes(action)) {
    return action as TokenAction;
  }
  throw invalid('action must be one of list or revoke.');
}

function requireTokenId(value: unknown): string {
  if (typeof value !== 'string') throw invalid('tokenId must be a non-empty string.');
  if (value.trim().length === 0) throw invalid('tokenId must not be empty or whitespace.');
  return value;
}

function rejectDefined(args: unknown, fields: readonly string[], action: string): void {
  if (typeof args !== 'object' || args === null) return;
  for (const field of fields) {
    if ((args as Record<string, unknown>)[field] !== undefined) {
      throw invalid(`${field} is only supported with action "${action}".`);
    }
  }
}

/**
 * Project one SDK personal access token into non-secret metadata only.
 * Only explicitly whitelisted fields are read; any token/secret/hash/value
 * content the server might return is never copied into results or renders.
 */
export function mapSafeToken(raw: unknown): SafePersonalAccessToken | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.trim().length === 0) return undefined;
  if (typeof record.name !== 'string') return undefined;
  const token: SafePersonalAccessToken = {
    id: redactSecrets(record.id),
    name: redactSecrets(record.name),
    createdAt: typeof record.created_at === 'string' ? redactSecrets(record.created_at) : '',
  };
  if (typeof record.token_id === 'string' && record.token_id.length > 0) {
    token.tokenId = redactSecrets(record.token_id);
  }
  if (typeof record.last_used_at === 'string') {
    token.lastUsedAt = redactSecrets(record.last_used_at);
  }
  if (typeof record.revoked_at === 'string') {
    token.revokedAt = redactSecrets(record.revoked_at);
  }
  return token;
}

function capTokenList(
  result: Extract<TokenResult, { action: 'list' }>,
  maxBytes: number,
): Extract<TokenResult, { action: 'list' }> {
  if (jsonByteLength(result) <= maxBytes) return result;
  const tokens = [...result.tokens];
  let truncated = true;
  while (tokens.length > 0 && jsonByteLength({ ...result, tokens, truncated }) > maxBytes) {
    tokens.pop();
  }
  const capped = { ...result, tokens, truncated };
  return jsonByteLength(capped) <= maxBytes ? capped : { ...capped, tokens: [] };
}

function renderTokens(value: TokenResult, maxChars: number): RenderBlock[] {
  if (value.action === 'list') {
    const lines = [`Personal access tokens (${value.tokens.length}):`];
    if (value.tokens.length === 0) lines.push('No personal access tokens found.');
    for (const token of value.tokens) {
      const display = token.tokenId !== undefined ? `, token ${token.tokenId}` : '';
      const lastUsed = token.lastUsedAt !== undefined ? `, last used ${token.lastUsedAt}` : '';
      const revoked = token.revokedAt !== undefined ? `, revoked ${token.revokedAt}` : '';
      const status = token.revokedAt !== undefined ? 'revoked' : 'active';
      lines.push(
        `- ${token.name} (${token.id}${display}) — ${status}, created ${token.createdAt}${lastUsed}${revoked}`,
      );
    }
    if (value.truncated) lines.push('Output truncated by response bounds or additional pages.');
    if (value.nextCursor !== null) {
      lines.push(`More results: call omnara_tokens with cursor ${value.nextCursor} (nextCursor).`);
    }
    return renderTextBlock(lines.join('\n'), maxChars);
  }
  const token = value.token;
  return renderTextBlock(
    `Revoked personal access token ${token.name} (${token.id})${token.revokedAt !== undefined ? ` — revoked at ${token.revokedAt}` : ''}.`,
    maxChars,
  );
}

function safeTokenSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string', required: true },
      tokenId: { type: 'string' },
      name: { type: 'string', required: true },
      createdAt: { type: 'string', required: true },
      lastUsedAt: { type: 'string' },
      revokedAt: { type: 'string' },
    },
  } as const;
}

/** Register the omnara_tokens tool and return its disposer. */
export function registerTokenTool(
  ctx: Context,
  config: Config,
  service: OmnaraService,
): () => void {
  const tokensTool = defineTool({
    name: 'omnara_tokens',
    ...presentersFor('omnara_tokens', config.maxRenderTextChars),
    description:
      'List your Omnara personal access tokens as non-secret metadata only (never token values) or permanently revoke one personal access token by ID. Revocation is destructive and irreversible and asks for approval in the default ask-destructive mode.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...TOKEN_ACTIONS],
        description:
          'list lists your personal access tokens as safe metadata; revoke permanently revokes one token (requires tokenId, irreversible).',
      },
      tokenId: {
        type: 'string',
        description:
          'Personal access token ID (pat_...) to revoke; list tokens first with action "list".',
      },
      cursor: {
        type: 'string',
        description: 'Opaque cursor from a previous nextCursor.',
      },
      limit: {
        type: 'integer',
        description: '1-100, default 50.',
      },
    },
    timeoutMs: MUTATION_TIMEOUT_MS,
    isConcurrencySafe: (args) =>
      typeof args === 'object' &&
      args !== null &&
      (args as { action?: unknown }).action === 'list',
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', const: 'list', required: true },
              tokens: { type: 'array', items: safeTokenSchema(), required: true },
              nextCursor: { ...nullableStringSchema(), required: true },
              truncated: { type: 'boolean', required: true },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', const: 'revoke', required: true },
              token: { ...safeTokenSchema(), required: true },
            },
          },
        ],
      },
      render(_args, value) {
        return renderTokens(value as TokenResult, config.maxRenderTextChars);
      },
    },
    async execute(args, exec) {
      try {
        assertNotAborted(exec.signal);
        const action = parseAction(args.action);
        const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
        if (action === 'list') {
          rejectDefined(args, ['tokenId'], 'revoke');
          const cursor = parseCursor(args.cursor);
          const limit = parsePageLimit(args.limit);
          const client = await service.resolveClient(ctx);
          const response = await omnaraSdk.listPersonalAccessTokens({
            client,
            query: paginationQuery(cursor, limit),
            ...signal,
          });
          const tokens = (Array.isArray(response.data.data) ? response.data.data : [])
            .map((item) => mapSafeToken(item))
            .filter((item): item is SafePersonalAccessToken => item !== undefined);
          const nextCursor = nextCursorOf(response.data.next_cursor);
          const result: Extract<TokenResult, { action: 'list' }> = {
            action: 'list',
            tokens,
            nextCursor,
            truncated: nextCursor !== null,
          };
          return redactDeep(capTokenList(result, config.maxResponseBytes));
        }
        rejectDefined(args, ['cursor', 'limit'], 'list');
        const tokenId = requireTokenId(args.tokenId);
        const client = await service.resolveClient(ctx);
        const response = await omnaraSdk.revokePersonalAccessToken({
          client,
          path: { tokenID: tokenId },
          ...signal,
        });
        const token = mapSafeToken(response.data);
        if (token === undefined) {
          throw invalid('The Omnara server returned malformed personal access token metadata.');
        }
        const result: TokenResult = { action: 'revoke', token };
        return redactDeep(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw normalizeToolError(error);
      }
    },
  });

  return ctx.tools.register(tokensTool);
}
