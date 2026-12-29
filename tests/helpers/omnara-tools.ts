import { expect, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials';
import type { Config as ConfigType, LiveConfig } from '../../src/config.js';
import { plainUrlConfig, testConfig } from './config.js';
import { OmnaraService } from '../../src/service.js';

export const PAT = 'omnara_pat_v1_AbCdEf1234567890_-~+=';
export const PAT2 = 'omnara_pat_v1_SecondTokenValue987654321';
export const ORG_A = 'org_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ORG_B = 'org_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const ORG_DEFAULT = 'org_dddddddddddddddddddddddddd';
export const PROJ_A = 'proj_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PROJ_B = 'proj_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const PROJ_DEFAULT = 'proj_pppppppppppppppppppppppppp';
export const APRF_A = 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PROFILE_A = APRF_A;
export const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AGT_SUB = 'agt_ssssssssssssssssssssssssss';
export const AIN_A = 'ain_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const EVT_A = 'evt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const PRC_A = 'prc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const AGT_X = 'agt_xxxxxxxxxxxxxxxxxxxxxxxxxx';
export const AGT_B = 'agt_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const AGT_Y = 'agt_yyyyyyyyyyyyyyyyyyyyyyyyyy';
export const MCH_1 = 'mch_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MCH_2 = 'mch_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const POOL_A = 'mpo_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MACHINE_A = 'mch_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const ACFG_A = 'acfg_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MDL_A = 'mdl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const MREV_A = 'mrev_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const CREATED = '2026-01-01T00:00:00.000Z';
export const UPDATED = '2026-01-02T00:00:00.000Z';
export const ARCHIVED = '2026-01-03T00:00:00.000Z';

export type FetchInput = Parameters<typeof fetch>[0];
export type FetchInit = Parameters<typeof fetch>[1];

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function createFakeCredentials(
  options: { stored?: { value: string; source: string } } = {},
) {
  let stored = options.stored;
  const describe = vi.fn(async (_ref: CredentialRef): Promise<CredentialInfo> => ({
    configured: stored !== undefined,
    ...(stored ? { source: stored.source } : {}),
    writable: true,
    masked: 'omnara_pat_v1_masked_preview_sentinel',
  }));
  const resolve = vi.fn(
    async (_ref: CredentialRef): Promise<ResolvedCredential | undefined> =>
      stored ? { ...stored } : undefined,
  );
  const set = vi.fn(async (_ref: CredentialRef, value: string): Promise<void> => {
    stored = { value, source: 'file' };
  });
  const unset = vi.fn(async (_ref: CredentialRef): Promise<void> => {
    stored = undefined;
  });
  return {
    ctx: { credentials: { resolve, describe, set, unset } },
    spies: { resolve, describe, set, unset },
    setStored: (next: { value: string; source: string } | undefined) => {
      stored = next;
    },
  };
}

export function createRecordingFetch(handler: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const spy = vi.fn(async (input: FetchInput, init?: FetchInit) => {
    const request = input instanceof Request ? input.clone() : new Request(input, init);
    requests.push(request);
    return handler(request);
  });
  return { fetchImpl: spy as unknown as typeof fetch, spy, requests };
}

export type RegisterToolsFn = (
  ctx: never,
  config: ConfigType,
  service: OmnaraService,
) => () => void;

export interface HarnessOptions {
  config?: LiveConfig;
  stored?: { value: string; source: string };
  deps?: NonNullable<ConstructorParameters<typeof OmnaraService>[1]>;
}

export function createHarness(registerFn: RegisterToolsFn, options: HarnessOptions = {}) {
  const config = options.config ? plainUrlConfig(options.config) : testConfig();
  const fake = createFakeCredentials({ stored: options.stored });
  const tools: ToolDefinition[] = [];
  const disposers: Array<ReturnType<typeof vi.fn>> = [];
  const register = vi.fn((tool: ToolDefinition) => {
    const dispose = vi.fn();
    tools.push(tool);
    disposers.push(dispose);
    return dispose;
  });
  const ctx = { credentials: fake.ctx.credentials, tools: { register } };
  const service = new OmnaraService(config, options.deps);
  const dispose = registerFn(ctx as never, config, service);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return { config, fake, tools, byName, register, disposers, ctx, service, dispose };
}

export function execFor(signal = new AbortController().signal): never {
  return { signal } as never;
}

export function validateOutput(tool: ToolDefinition, value: unknown): void {
  expect(validateJsonSchemaValue(tool.output.schema, value)).toEqual([]);
}

export function renderText(
  tool: ToolDefinition,
  args: unknown,
  value: unknown,
  maxChars: number,
): string {
  const blocks = tool.output.render(args, value as never);
  expect(Array.isArray(blocks)).toBe(true);
  expect(blocks.length).toBeGreaterThan(0);
  let text = '';
  for (const block of blocks) {
    expect(block.type).toBe('text');
    if (block.type === 'text') {
      expect(block.text.length).toBeLessThanOrEqual(maxChars);
      text += block.text;
    }
  }
  return text;
}

export async function expectAborted(promise: Promise<unknown>, label: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: timed out without abort rejection`)), 250);
  });
  let caught: unknown;
  try {
    try {
      await Promise.race([promise, timeout]);
    } catch (error) {
      caught = error;
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  expect(caught, label).toBeInstanceOf(Error);
  expect((caught as Error).name, label).toBe('AbortError');
}

export function pathAndQuery(request: Request): { pathname: string; query: URLSearchParams } {
  const url = new URL(request.url);
  return { pathname: url.pathname, query: url.searchParams };
}
