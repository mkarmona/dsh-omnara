import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../config.js';
import type { OmnaraService } from '../service.js';
declare const TOKEN_ACTIONS: readonly ["list", "revoke"];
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
export type TokenResult = {
    action: 'list';
    tokens: SafePersonalAccessToken[];
    nextCursor: string | null;
    truncated: boolean;
} | {
    action: 'revoke';
    token: SafePersonalAccessToken;
};
/**
 * Project one SDK personal access token into non-secret metadata only.
 * Only explicitly whitelisted fields are read; any token/secret/hash/value
 * content the server might return is never copied into results or renders.
 */
export declare function mapSafeToken(raw: unknown): SafePersonalAccessToken | undefined;
/** Register the omnara_tokens tool and return its disposer. */
export declare function registerTokenTool(ctx: Context, config: Config, service: OmnaraService): () => void;
export {};
//# sourceMappingURL=tokens.d.ts.map