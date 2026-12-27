import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { MAX_ERROR_TEXT_CHARS } from '../src/client.js';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { registerAgentProfileTools } from '../src/tools/agent-profiles.js';
import { registerProjectTools } from '../src/tools/projects.js';
import {
  ACFG_A,
  APRF_A,
  CREATED,
  MDL_A,
  MREV_A,
  ORG_A,
  PAT,
  PAT2,
  PROJ_A,
  UPDATED,
  createHarness,
  createRecordingFetch,
  execFor,
  expectAborted,
  jsonResponse,
  pathAndQuery,
  renderText,
  validateOutput,
} from './helpers/omnara-tools.js';
import type { FetchInit, FetchInput } from './helpers/omnara-tools.js';

const ACFG_B = 'acfg_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const PROFILE_NAME = 'Reviewer';

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function createProfileHarness(options: Parameters<typeof createHarness>[1] = {}) {
  return createHarness(registerAgentProfileTools, {
    config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
    ...options,
  });
}

const CONFIG_MODEL = {
  provider_config: 'anthropic',
  name: 'claude-sonnet',
  provider_model_slug: 'claude-sonnet-4',
  configured_model_id: MDL_A,
  current_revision_id: MREV_A,
  api_format: 'anthropic-messages',
  api_variant: 'default',
  context_window_tokens: 200000,
  max_output_tokens: 8192,
  default_cache_retention: 'short',
  supports_tools: true,
  supports_reasoning: true,
  default_reasoning_effort: 'medium',
  supported_reasoning_efforts: ['low', 'medium', 'high'],
  input_modalities: ['text'],
  output_modalities: ['text'],
};

function configBody(overrides: Record<string, unknown> = {}) {
  return {
    id: ACFG_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    source: 'instruction: Do the work\nmodel: {}\n',
    source_format: 'yaml',
    effective_definition_hash: DIGEST_A,
    instruction_hash: 'sha256:bbb',
    model: CONFIG_MODEL,
    created_at: CREATED,
    compiled_definition: {
      instruction: 'Do the work',
      model: { configured_model_id: MDL_A },
      tools: {
        web_search: { enabled: true, permission: { mode: 'always_allow', parameters: {} } },
        web_fetch: { enabled: true, permission: { mode: 'always_allow', parameters: {} } },
      },
    },
    ...overrides,
  };
}

function profileDetailBody(overrides: Record<string, unknown> = {}) {
  return {
    id: APRF_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    name: PROFILE_NAME,
    current_config_id: ACFG_A,
    current_generation: 2,
    created_at: CREATED,
    updated_at: UPDATED,
    current_config: configBody(),
    ...overrides,
  };
}

const USAGE_TOTALS = {
  model_calls: 1,
  tokens: {
    input_tokens_total: 10,
    uncached_input_tokens: 8,
    cache_read_input_tokens: 1,
    cache_write_input_tokens: 1,
    output_tokens_total: 5,
    reasoning_output_tokens: 1,
  },
  cost: {
    provider_reported_usd: '0',
    model_calls_with_reported_cost: 0,
    effective_usd: '0',
    model_calls_with_effective_cost: 0,
  },
};

function profileListBody(overrides: Record<string, unknown> = {}) {
  return {
    data: [
      {
        id: APRF_A,
        org_id: ORG_A,
        project_id: PROJ_A,
        name: PROFILE_NAME,
        current_config_id: ACFG_A,
        current_generation: 2,
        created_at: CREATED,
        updated_at: UPDATED,
        current_config: configBody(),
        stats: { agent_count: 3, usage: USAGE_TOTALS },
      },
    ],
    next_cursor: 'cursor_next',
    ...overrides,
  };
}

const JSON_PROFILE = { instruction: 'Do the work', model: {} };

afterEach(() => {
  clearEphemeralSecrets();
});

describe('omnara_agent_profiles tool', () => {
  it('registers one strict tool with concurrency-safe list/get and mutation timeout', () => {
    const harness = createProfileHarness();
    expect(harness.register).toHaveBeenCalledTimes(1);
    const tool = harness.byName.get('omnara_agent_profiles')!;
    expect(tool.name).toBe('omnara_agent_profiles');
    expect(tool.timeoutMs).toBe(30_000);
    expect(tool.isConcurrencySafe?.({ action: 'list' })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'get', agentProfileId: APRF_A })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'create' })).toBe(false);
    expect(tool.isConcurrencySafe?.({ action: 'update' })).toBe(false);
    expect(tool.isConcurrencySafe?.({ action: 'rename' })).toBe(false);
    expect(tool.isConcurrencySafe?.({ action: 'delete' })).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
  });

  it('lists profiles with exact query mapping, agentCount only with stats, and strict redacted output', async () => {
    const secretName = `Reviewer ${PAT}`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
      expect(query.get('name')).toBe('rev*');
      expect(query.get('include_stats')).toBe('true');
      expect(query.get('stats_since')).toBe('2026-01-01T00:00:00Z');
      expect(query.get('sort')).toBe('-updated_at');
      expect(query.get('limit')).toBe('25');
      expect(query.get('cursor')).toBe('cursor_prev');
      return jsonResponse(
        profileListBody({
          data: [
            profileListBody().data[0],
            {
              ...profileListBody().data[0],
              id: 'aprf_bbbbbbbbbbbbbbbbbbbbbbbbbb',
              name: secretName,
              current_config_id: ACFG_B,
              current_generation: 1,
              updated_at: CREATED,
            },
          ],
        }),
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      {
        action: 'list',
        name: 'rev*',
        includeStats: true,
        statsSince: '2026-01-01T00:00:00Z',
        sort: '-updated_at',
        limit: 25,
        cursor: 'cursor_prev',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          id: APRF_A,
          name: PROFILE_NAME,
          currentConfigId: ACFG_A,
          currentGeneration: 2,
          updatedAt: UPDATED,
          agentCount: 3,
        },
        {
          id: 'aprf_bbbbbbbbbbbbbbbbbbbbbbbbbb',
          name: 'Reviewer [REDACTED]',
          currentConfigId: ACFG_B,
          currentGeneration: 1,
          updatedAt: CREATED,
          agentCount: 3,
        },
      ],
      nextCursor: 'cursor_next',
    });
    expect(JSON.stringify(result)).not.toContain(PAT);
    const rendered = renderText(tool, { action: 'list' }, result, 4_096);
    expect(rendered).toContain(`Agent profiles in project ${PROJ_A} (2):`);
    expect(rendered).toContain(`- ${PROFILE_NAME} (${APRF_A})`);
    expect(rendered).toContain('3 agent(s)');
    expect(rendered).toContain('More results: call omnara_agent_profiles with cursor cursor_next');
    expect(rendered).not.toContain(PAT);
  });

  it('lists without stats and maps agentCount only when stats are present', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
      expect(query.get('include_stats')).toBeNull();
      expect(query.get('stats_since')).toBeNull();
      expect(query.get('name')).toBeNull();
      expect(query.get('sort')).toBeNull();
      expect(query.get('limit')).toBeNull();
      expect(query.get('cursor')).toBeNull();
      return jsonResponse(
        profileListBody({
          data: [
            {
              ...profileListBody().data[0],
              stats: undefined,
            },
            profileListBody().data[0],
          ],
          next_cursor: null,
        }),
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute({ action: 'list' }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const value = result as {
      items: Array<Record<string, unknown>>;
      nextCursor: string | null;
    };
    expect(value.items).toHaveLength(2);
    expect('agentCount' in value.items[0]!).toBe(false);
    expect(value.items[1]!.agentCount).toBe(3);
    expect(value.nextCursor).toBeNull();
  });

  it('gets one profile with bounded redacted currentConfig summary and strict output', async () => {
    const secretSource = `instruction: use Bearer ${PAT}\nmodel: {}\n${'x'.repeat(9_000)}`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${APRF_A}`,
      );
      return jsonResponse(
        profileDetailBody({ current_config: configBody({ source: secretSource }) }),
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      { action: 'get', agentProfileId: APRF_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const profile = (result as { profile: Record<string, unknown> }).profile;
    expect(result).toMatchObject({
      action: 'get',
      orgId: ORG_A,
      projectId: PROJ_A,
    });
    expect(profile).toMatchObject({
      agentProfileId: APRF_A,
      name: PROFILE_NAME,
      currentConfigId: ACFG_A,
      currentGeneration: 2,
      createdAt: CREATED,
      updatedAt: UPDATED,
    });
    expect(profile.currentConfig).toMatchObject({
      agentConfigId: ACFG_A,
      orgId: ORG_A,
      projectId: PROJ_A,
      sourceFormat: 'yaml',
      effectiveDefinitionHash: DIGEST_A,
      instructionHash: 'sha256:bbb',
      modelProvider: 'anthropic',
      modelName: 'claude-sonnet',
      providerModelSlug: 'claude-sonnet-4',
      contextWindowTokens: 200000,
      supportsTools: true,
      supportsReasoning: true,
      toolCount: 2,
      toolNames: ['web_fetch', 'web_search'],
      createdAt: CREATED,
    });
    expect('source' in (profile.currentConfig as Record<string, unknown>)).toBe(false);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain('sourceTruncated');
    const rendered = renderText(tool, { action: 'get' }, result, 4_096);
    expect(rendered).toContain(`Agent profile ${PROFILE_NAME} (${APRF_A})`);
    expect(rendered).toContain(`Config: ${ACFG_A} (generation 2)`);
    expect(rendered).not.toContain(PAT);
  });

  it('creates a profile from an existing configId with caller idempotency key and no budgets', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(profileDetailBody(), 201),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl, generateIdempotencyKey: () => 'generated-create-key' },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      {
        action: 'create',
        name: `  ${PROFILE_NAME}  `,
        configId: ACFG_A,
        idempotencyKey: 'caller-create-key',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`,
    );
    expect(requests[0]?.headers.get('Idempotency-Key')).toBe('caller-create-key');
    const body = (await requests[0]!.json()) as Record<string, unknown>;
    expect(body).toEqual({ name: PROFILE_NAME, config: ACFG_A });
    expect('budgets' in body).toBe(false);
    expect(result).toMatchObject({
      action: 'create',
      orgId: ORG_A,
      projectId: PROJ_A,
      replayed: false,
      idempotencyKey: 'caller-create-key',
      profile: {
        agentProfileId: APRF_A,
        name: PROFILE_NAME,
        currentConfigId: ACFG_A,
        currentGeneration: 2,
      },
    });
    expect('configCreated' in (result as object)).toBe(false);
    expect('createdConfigId' in (result as object)).toBe(false);
    const rendered = renderText(tool, { action: 'create' }, result, 4_096);
    expect(rendered).toContain(`Created agent profile ${PROFILE_NAME} (${APRF_A})`);
    expect(rendered).toContain('Retry key: caller-create-key');
  });

  it('creates a profile from configSource: compiles first, passes agents through verbatim, and never widens messaging', async () => {
    const sourceWithAgents = {
      instruction: 'Do the work',
      model: {},
      agents: { all_project_agents: true, agent_profile_ids: [APRF_A] },
    };
    const sourceWithoutAgents = { instruction: 'Do the work', model: {} };
    for (const source of [sourceWithAgents, sourceWithoutAgents]) {
      const order: string[] = [];
      let configBodySeen: Record<string, unknown> | undefined;
      const { fetchImpl, requests } = createRecordingFetch(async (request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/agent-configs')) {
          order.push('config');
          expect(request.method).toBe('POST');
          expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-configs`);
          expect(request.headers.get('Idempotency-Key')).toBeNull();
          configBodySeen = (await request.json()) as Record<string, unknown>;
          return jsonResponse(configBody({ id: ACFG_B }), 201);
        }
        if (pathname.endsWith('/agent-profiles')) {
          order.push('profile');
          expect(request.method).toBe('POST');
          expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
          expect(request.headers.get('Idempotency-Key')).toBe('generated-create-key');
          const body = (await request.json()) as Record<string, unknown>;
          expect(body).toEqual({ name: PROFILE_NAME, config: ACFG_B });
          expect('budgets' in body).toBe(false);
          return jsonResponse(profileDetailBody({ current_config_id: ACFG_B }), 201);
        }
        throw new Error(`unexpected path ${pathname}`);
      });
      const harness = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl, generateIdempotencyKey: () => 'generated-create-key' },
      });
      const tool = harness.byName.get('omnara_agent_profiles')!;
      const result = await tool.execute(
        {
          action: 'create',
          name: PROFILE_NAME,
          configSource: { source, sourceFormat: 'json' },
        },
        execFor(),
      );
      validateOutput(tool, result);
      expect(order).toEqual(['config', 'profile']);
      expect(requests).toHaveLength(2);
      expect(configBodySeen).toEqual({ source, source_format: 'json' });
      const serialized = JSON.stringify(configBodySeen);
      if (source === sourceWithoutAgents) {
        expect(serialized).not.toContain('all_project_agents');
        expect(serialized).not.toContain('"agents"');
      } else {
        expect(configBodySeen?.source).toEqual(sourceWithAgents);
      }
      expect(result).toMatchObject({
        action: 'create',
        orgId: ORG_A,
        projectId: PROJ_A,
        replayed: false,
        idempotencyKey: 'generated-create-key',
        configCreated: true,
        createdConfigId: ACFG_B,
        profile: { agentProfileId: APRF_A, currentConfigId: ACFG_B },
      });
      const rendered = renderText(tool, { action: 'create' }, result, 4_096);
      expect(rendered).toContain(`Compiled config: ${ACFG_B}`);
    }
  });

  it('reports replayed true when create returns the existing profile (200)', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(profileDetailBody(), 200),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      { action: 'create', name: PROFILE_NAME, configId: ACFG_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({ replayed: true });
    const rendered = renderText(tool, { action: 'create' }, result, 4_096);
    expect(rendered).toContain(`Replayed agent profile ${PROFILE_NAME} (${APRF_A})`);
  });

  it('reports the created config id honestly when profile create fails after compiling', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      return jsonResponse(
        { error: `server boom Bearer ${PAT}`, code: 'validation_failed' },
        422,
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'create',
          name: PROFILE_NAME,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(2);
    expect(caught).toBeInstanceOf(Error);
    expect(caught).toMatchObject({ status: 422 });
    const message = (caught as Error).message;
    expect(message).toContain(`A config was created first (${ACFG_B})`);
    expect(message).toContain(`reuse configId "${ACFG_B}" with action "create"`);
    expect(message).toContain('server boom Bearer [REDACTED]');
    expect(message).not.toContain(PAT);
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(occurrences(message, 'A config was created first')).toBe(1);
  });

  it('bounds a huge 422 API error while preserving created-config note and fields on create', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      return jsonResponse(
        {
          error: `server boom Bearer ${PAT} ${'x'.repeat(6000)}`,
          code: 'validation_failed',
          current_digest: DIGEST_A,
          issues: [{ path: '/model', message: 'bad model', line: 2, column: 1 }],
        },
        422,
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'create',
          name: PROFILE_NAME,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(2);
    expect(caught).toMatchObject({
      name: 'OmnaraApiError',
      status: 422,
      code: 'validation_failed',
      currentDigest: DIGEST_A,
    });
    expect((caught as { issues?: unknown[] }).issues).toHaveLength(1);
    const message = (caught as Error).message;
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(message).toContain(`A config was created first (${ACFG_B})`);
    expect(message).toContain(`reuse configId "${ACFG_B}" with action "create"`);
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
    expect(occurrences(message, 'A config was created first')).toBe(1);
  });

  it('bounds a huge transport rejection while preserving created-config note on create', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      return Promise.reject(
        new Error(`connect ECONNRESET Bearer ${PAT} ${'y'.repeat(6000)}`),
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'create',
          name: PROFILE_NAME,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(2);
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(message).toContain(`A config was created first (${ACFG_B})`);
    expect(message).toContain(`reuse configId "${ACFG_B}" with action "create"`);
    expect(message).not.toContain(PAT);
    expect(occurrences(message, 'A config was created first')).toBe(1);
  });

  it('leaves nothing behind when config compile fails on create', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        {
          error: 'validation failed',
          code: 'validation_failed',
          issues: [{ path: '/model', message: 'missing model', line: 2, column: 1 }],
        },
        422,
      ),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'create',
          name: PROFILE_NAME,
          configSource: { source: 'model: {}\n', sourceFormat: 'yaml' },
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(1);
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 422 });
    expect((caught as Error).message).toContain('Field issues: /model (line 2, column 1): missing model');
    expect((caught as Error).message).not.toContain('A config was created first');
  });

  it('updates a profile from configId with expectedCurrentConfigId and no tool idempotency key', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(profileDetailBody({ current_config_id: ACFG_B, current_generation: 3 })),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl, generateIdempotencyKey: () => 'must-not-be-used-on-update' },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      {
        action: 'update',
        agentProfileId: APRF_A,
        configId: ACFG_B,
        expectedCurrentConfigId: ACFG_A,
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${APRF_A}/config`,
    );
    expect(requests[0]?.headers.get('Idempotency-Key')).not.toBe('must-not-be-used-on-update');
    expect(await requests[0]!.json()).toEqual({
      config: ACFG_B,
      expected_current_config_id: ACFG_A,
    });
    expect(result).toMatchObject({
      action: 'update',
      orgId: ORG_A,
      projectId: PROJ_A,
      profile: {
        agentProfileId: APRF_A,
        currentConfigId: ACFG_B,
        currentGeneration: 3,
      },
    });
    const rendered = renderText(tool, { action: 'update' }, result, 4_096);
    expect(rendered).toContain(`Updated agent profile ${PROFILE_NAME} (${APRF_A}) to config ${ACFG_B}`);
  });

  it('updates a profile from configSource compiling first and reporting partial failure honestly', async () => {
    {
      const order: string[] = [];
      const { fetchImpl } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/agent-configs')) {
          order.push('config');
          return jsonResponse(configBody({ id: ACFG_B }), 201);
        }
        order.push('update');
        expect(pathname).toBe(
          `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${APRF_A}/config`,
        );
        return jsonResponse(profileDetailBody({ current_config_id: ACFG_B, current_generation: 3 }));
      });
      const harness = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_agent_profiles')!;
      const result = await tool.execute(
        {
          action: 'update',
          agentProfileId: APRF_A,
          configSource: { source: 'instruction: Do the work\n', sourceFormat: 'yaml' },
          expectedCurrentConfigId: ACFG_A,
        },
        execFor(),
      );
      validateOutput(tool, result);
      expect(order).toEqual(['config', 'update']);
      expect(await (async () => {
        const body = (await Promise.resolve(result)) as { action: string };
        return body.action;
      })()).toBe('update');
      expect(result).toMatchObject({
        action: 'update',
        profile: { currentConfigId: ACFG_B, currentGeneration: 3 },
      });
    }
    {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname } = pathAndQuery(request);
        if (pathname.endsWith('/agent-configs')) {
          return jsonResponse(configBody({ id: ACFG_B }), 201);
        }
        return jsonResponse(
          {
            error: 'conflict',
            code: 'edit_conflict',
            current_digest: DIGEST_A,
            issues: [{ path: '/agents', message: 'bad' }],
          },
          409,
        );
      });
      const harness = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_agent_profiles')!;
      let caught: unknown;
      try {
        await tool.execute(
          {
            action: 'update',
            agentProfileId: APRF_A,
            configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
            expectedCurrentConfigId: ACFG_A,
          },
          execFor(),
        );
      } catch (error) {
        caught = error;
      }
      expect(requests).toHaveLength(2);
      expect(caught).toMatchObject({
        name: 'OmnaraApiError',
        status: 409,
        code: 'edit_conflict',
        currentDigest: DIGEST_A,
      });
      expect((caught as { issues?: unknown[] }).issues).toHaveLength(1);
      const message = (caught as Error).message;
      expect(message).toContain(`A config was created first (${ACFG_B})`);
      expect(message).toContain(`reuse configId "${ACFG_B}" with action "update"`);
      expect(message).toContain('Profile config changed concurrently');
      expect(message).toContain('read it with action "get"');
      expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    }
  });

  it('bounds a huge 409 API error while preserving created-config note and fields on update', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      return jsonResponse(
        {
          error: `conflict Bearer ${PAT} ${'x'.repeat(6000)}`,
          code: 'edit_conflict',
          current_digest: DIGEST_A,
          issues: [{ path: '/agents', message: 'bad' }],
        },
        409,
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'update',
          agentProfileId: APRF_A,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
          expectedCurrentConfigId: ACFG_A,
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(2);
    expect(caught).toMatchObject({
      name: 'OmnaraApiError',
      status: 409,
      code: 'edit_conflict',
      currentDigest: DIGEST_A,
    });
    expect((caught as { issues?: unknown[] }).issues).toHaveLength(1);
    const message = (caught as Error).message;
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(message).toContain(`A config was created first (${ACFG_B})`);
    expect(message).toContain(`reuse configId "${ACFG_B}" with action "update"`);
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
    expect(occurrences(message, 'A config was created first')).toBe(1);
  });

  it('bounds a huge transport rejection while preserving created-config note on update', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      return Promise.reject(
        new Error(`connect ECONNRESET Bearer ${PAT} ${'y'.repeat(6000)}`),
      );
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'update',
          agentProfileId: APRF_A,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
          expectedCurrentConfigId: ACFG_A,
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(requests).toHaveLength(2);
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(message).toContain(`A config was created first (${ACFG_B})`);
    expect(message).toContain(`reuse configId "${ACFG_B}" with action "update"`);
    expect(message).not.toContain(PAT);
    expect(occurrences(message, 'A config was created first')).toBe(1);
  });

  it('maps 409 conflict hints with currentDigest/issues and preserves 422 field diagnostics on update', async () => {
    {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse(
          {
            error: `edit conflict Bearer ${PAT}`,
            code: 'edit_conflict',
            current_digest: DIGEST_A,
            issues: [{ path: '/instruction', message: 'stale', line: 1, column: 1 }],
          },
          409,
        ),
      );
      const harness = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_agent_profiles')!;
      let caught: unknown;
      try {
        await tool.execute(
          {
            action: 'update',
            agentProfileId: APRF_A,
            configId: ACFG_B,
            expectedCurrentConfigId: ACFG_A,
          },
          execFor(),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({
        name: 'OmnaraApiError',
        status: 409,
        code: 'edit_conflict',
        currentDigest: DIGEST_A,
      });
      expect((caught as { issues?: unknown[] }).issues).toHaveLength(1);
      const message = (caught as Error).message;
      expect(message).toContain('Profile config changed concurrently');
      expect(message).toContain('read it with action "get" and retry with expectedCurrentConfigId set to its currentConfigId');
      expect(message).toContain(`Current digest: ${DIGEST_A}`);
      expect(message).toContain('Field issues: /instruction (line 1, column 1): stale');
      expect(message).not.toContain(PAT);
      expect(occurrences(message, 'Profile config changed concurrently')).toBe(1);
    }
    {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse(
          {
            error: 'validation failed',
            code: 'validation_failed',
            issues: [
              { path: '/model/name', message: `unknown model ${PAT}`, line: 3, column: 5 },
              { path: '', message: 'document rejected' },
            ],
          },
          422,
        ),
      );
      const harness = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_agent_profiles')!;
      let caught: unknown;
      try {
        await tool.execute(
          {
            action: 'update',
            agentProfileId: APRF_A,
            configSource: { source: 'model:\n  name: bogus\n', sourceFormat: 'yaml' },
            expectedCurrentConfigId: ACFG_A,
          },
          execFor(),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 422 });
      const message = (caught as Error).message;
      expect(message).toContain('Field issues:');
      expect(message).toContain('/model/name (line 3, column 5): unknown model [REDACTED]');
      expect(message).toContain(': document rejected');
      expect(message).not.toContain(PAT);
    }
  });

  it('renames a profile with trimmed name and strict output', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(profileDetailBody({ name: 'New name' })),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      { action: 'rename', agentProfileId: APRF_A, name: '  New name  ' },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('PATCH');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${APRF_A}`,
    );
    expect(await requests[0]!.json()).toEqual({ name: 'New name' });
    expect(result).toMatchObject({
      action: 'rename',
      orgId: ORG_A,
      projectId: PROJ_A,
      profile: { agentProfileId: APRF_A, name: 'New name' },
    });
    const rendered = renderText(tool, { action: 'rename' }, result, 4_096);
    expect(rendered).toContain(`Renamed agent profile ${APRF_A} to New name.`);
  });

  it('deletes a profile on 204 with strict output', async () => {
    const { fetchImpl, requests } = createRecordingFetch(
      () => new Response(null, { status: 204 }),
    );
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute(
      { action: 'delete', agentProfileId: APRF_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('DELETE');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${APRF_A}`,
    );
    expect(result).toEqual({
      action: 'delete',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentProfileId: APRF_A,
      deleted: true,
    });
    const rendered = renderText(tool, { action: 'delete' }, result, 4_096);
    expect(rendered).toContain(`Deleted agent profile ${APRF_A} in project ${PROJ_A}.`);
  });

  it('rejects irrelevant, missing, conflicting, and malformed arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(profileDetailBody()));
    const harness = createProfileHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const invalidCases: Array<Record<string, unknown>> = [
      // agentProfileId rules
      { action: 'get' },
      { action: 'update', configId: ACFG_A, expectedCurrentConfigId: ACFG_A },
      { action: 'rename', name: 'x' },
      { action: 'delete' },
      { action: 'get', agentProfileId: '   ' },
      { action: 'get', agentProfileId: 'not-a-profile-id' },
      { action: 'get', agentProfileId: `agt_${'a'.repeat(26)}` },
      { action: 'get', agentProfileId: 42 },
      { action: 'list', agentProfileId: APRF_A },
      { action: 'create', name: 'x', configId: ACFG_A, agentProfileId: APRF_A },
      // name rules
      { action: 'create', configId: ACFG_A },
      { action: 'create', name: '   ', configId: ACFG_A },
      { action: 'create', name: 'n'.repeat(121), configId: ACFG_A },
      { action: 'rename', agentProfileId: APRF_A },
      { action: 'rename', agentProfileId: APRF_A, name: 'n'.repeat(121) },
      { action: 'get', agentProfileId: APRF_A, name: 'glob*' },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A, expectedCurrentConfigId: ACFG_A, name: 'x' },
      { action: 'delete', agentProfileId: APRF_A, name: 'x' },
      { action: 'list', name: '   ' },
      { action: 'list', name: 'n'.repeat(257) },
      { action: 'list', name: 42 },
      // configId/configSource exclusivity
      { action: 'create', name: 'x' },
      { action: 'create', name: 'x', configId: ACFG_A, configSource: { source: JSON_PROFILE, sourceFormat: 'json' } },
      { action: 'update', agentProfileId: APRF_A, expectedCurrentConfigId: ACFG_A },
      { action: 'update', agentProfileId: APRF_A, expectedCurrentConfigId: ACFG_A, configId: ACFG_A, configSource: { source: JSON_PROFILE, sourceFormat: 'json' } },
      { action: 'list', configId: ACFG_A },
      { action: 'get', agentProfileId: APRF_A, configId: ACFG_A },
      { action: 'rename', agentProfileId: APRF_A, name: 'x', configId: ACFG_A },
      { action: 'delete', agentProfileId: APRF_A, configSource: { source: JSON_PROFILE, sourceFormat: 'json' } },
      { action: 'create', name: 'x', configId: 'acfg bad' },
      { action: 'create', name: 'x', configId: `aprf_${'a'.repeat(26)}` },
      { action: 'create', name: 'x', configId: 42 },
      { action: 'create', name: 'x', configSource: { source: '', sourceFormat: 'yaml' } },
      { action: 'create', name: 'x', configSource: { source: JSON_PROFILE, sourceFormat: 'yaml' } },
      { action: 'create', name: 'x', configSource: { source: 'x', sourceFormat: 'toml' } },
      { action: 'create', name: 'x', configSource: { source: 'x', sourceFormat: 'yaml', extra: true } },
      { action: 'create', name: 'x', configSource: { source: 'x'.repeat(1_048_577), sourceFormat: 'yaml' } },
      { action: 'create', name: 'x', configSource: 'instruction: x' },
      // expectedCurrentConfigId rules
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A, expectedCurrentConfigId: '  ' },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A, expectedCurrentConfigId: 'acfg bad' },
      { action: 'create', name: 'x', configId: ACFG_A, expectedCurrentConfigId: ACFG_A },
      { action: 'list', expectedCurrentConfigId: ACFG_A },
      { action: 'get', agentProfileId: APRF_A, expectedCurrentConfigId: ACFG_A },
      { action: 'rename', agentProfileId: APRF_A, name: 'x', expectedCurrentConfigId: ACFG_A },
      { action: 'delete', agentProfileId: APRF_A, expectedCurrentConfigId: ACFG_A },
      // idempotencyKey rules
      { action: 'create', name: 'x', configId: ACFG_A, idempotencyKey: '' },
      { action: 'create', name: 'x', configId: ACFG_A, idempotencyKey: 'k'.repeat(256) },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A, expectedCurrentConfigId: ACFG_A, idempotencyKey: 'k' },
      { action: 'list', idempotencyKey: 'k' },
      { action: 'get', agentProfileId: APRF_A, idempotencyKey: 'k' },
      { action: 'rename', agentProfileId: APRF_A, name: 'x', idempotencyKey: 'k' },
      { action: 'delete', agentProfileId: APRF_A, idempotencyKey: 'k' },
      // list-only params
      { action: 'list', cursor: '   ' },
      { action: 'list', cursor: 'c'.repeat(1_025) },
      { action: 'list', limit: 0 },
      { action: 'list', limit: 101 },
      { action: 'list', limit: 1.5 },
      { action: 'list', includeStats: 'yes' },
      { action: 'list', statsSince: '2026-01-01T00:00:00Z' },
      { action: 'list', includeStats: true, statsSince: '2026-01-01T00:30:00Z' },
      { action: 'list', includeStats: true, statsSince: 'not-a-timestamp' },
      { action: 'list', includeStats: false, statsSince: '2026-01-01T00:00:00Z' },
      { action: 'get', agentProfileId: APRF_A, cursor: 'cur' },
      { action: 'get', agentProfileId: APRF_A, limit: 5 },
      { action: 'get', agentProfileId: APRF_A, sort: 'name' },
      { action: 'get', agentProfileId: APRF_A, includeStats: true },
      { action: 'get', agentProfileId: APRF_A, statsSince: '2026-01-01T00:00:00Z' },
      { action: 'create', name: 'x', configId: ACFG_A, cursor: 'cur' },
      { action: 'create', name: 'x', configId: ACFG_A, limit: 5 },
      { action: 'create', name: 'x', configId: ACFG_A, sort: 'name' },
      { action: 'create', name: 'x', configId: ACFG_A, includeStats: true },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_A, expectedCurrentConfigId: ACFG_A, cursor: 'cur' },
      { action: 'rename', agentProfileId: APRF_A, name: 'x', limit: 5 },
      { action: 'delete', agentProfileId: APRF_A, sort: 'name' },
      // scope
      { action: 'list', orgId: '   ' },
      { action: 'list', projectId: '   ' },
    ];
    for (const args of invalidCases) {
      let caught: unknown;
      try {
        await tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect((caught as Error).name, JSON.stringify(args)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
      const message = (caught as Error).message;
      expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain('acfg bad');
      expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain('not-a-profile-id');
      expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain(`agt_${'a'.repeat(26)}`);
      expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain(APRF_A);
    }
    for (const args of [
      {},
      { action: 'bogus' },
      { action: 'list', sort: 'bogus' },
      { action: 'list', limit: 'ten' },
    ]) {
      await expect(tool.execute(args, execFor()), JSON.stringify(args)).rejects.toMatchObject({
        name: 'ToolArgsError',
      });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('resolves credentials per call, forwards aborts on every SDK call, and normalizes 404', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/aprf_missing')) {
        return jsonResponse({ error: 'not found', code: 'not_found' }, 404);
      }
      if (pathname.endsWith('/agent-configs')) {
        return jsonResponse(configBody({ id: ACFG_B }), 201);
      }
      if (request.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (request.method === 'GET' && pathname.endsWith('/agent-profiles')) {
        return jsonResponse(profileListBody({ next_cursor: null }));
      }
      return jsonResponse(profileDetailBody(), request.method === 'POST' ? 201 : 200);
    });
    const harness = createProfileHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    await tool.execute({ action: 'list' }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ action: 'get', agentProfileId: APRF_A }, execFor());
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);

    const aborted = new AbortController();
    aborted.abort();
    for (const args of [
      { action: 'list' },
      { action: 'get', agentProfileId: APRF_A },
      { action: 'create', name: 'x', configId: ACFG_A },
      { action: 'create', name: 'x', configSource: { source: JSON_PROFILE, sourceFormat: 'json' } },
      { action: 'update', agentProfileId: APRF_A, configId: ACFG_B, expectedCurrentConfigId: ACFG_A },
      { action: 'rename', agentProfileId: APRF_A, name: 'x' },
      { action: 'delete', agentProfileId: APRF_A },
    ]) {
      await expect(
        tool.execute(args, execFor(aborted.signal)),
        JSON.stringify(args),
      ).rejects.toMatchObject({ name: 'AbortError' });
    }

    const abortCases: Array<{ label: string; args: Record<string, unknown> }> = [
      { label: 'omnara_agent_profiles list', args: { action: 'list' } },
      { label: 'omnara_agent_profiles get', args: { action: 'get', agentProfileId: APRF_A } },
      {
        label: 'omnara_agent_profiles create configId',
        args: { action: 'create', name: 'x', configId: ACFG_A },
      },
      {
        label: 'omnara_agent_profiles create configSource',
        args: {
          action: 'create',
          name: 'x',
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
        },
      },
      {
        label: 'omnara_agent_profiles update',
        args: {
          action: 'update',
          agentProfileId: APRF_A,
          configId: ACFG_B,
          expectedCurrentConfigId: ACFG_A,
        },
      },
      {
        label: 'omnara_agent_profiles update configSource',
        args: {
          action: 'update',
          agentProfileId: APRF_A,
          configSource: { source: JSON_PROFILE, sourceFormat: 'json' },
          expectedCurrentConfigId: ACFG_A,
        },
      },
      {
        label: 'omnara_agent_profiles rename',
        args: { action: 'rename', agentProfileId: APRF_A, name: 'x' },
      },
      {
        label: 'omnara_agent_profiles delete',
        args: { action: 'delete', agentProfileId: APRF_A },
      },
    ];
    for (const { label, args } of abortCases) {
      const controller = new AbortController();
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const hangingFetch = vi.fn(async (_input: FetchInput, _init?: FetchInit) => {
        markStarted();
        return await new Promise<Response>(() => {});
      }) as unknown as typeof fetch;
      const hanging = createProfileHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: hangingFetch },
      });
      const pending = hanging.byName
        .get('omnara_agent_profiles')!
        .execute(args, execFor(controller.signal));
      await started;
      const aborted = expectAborted(pending, label);
      controller.abort();
      await aborted;
    }

    await expect(
      tool.execute(
        { action: 'delete', agentProfileId: 'aprf_missing' },
        execFor(),
      ),
    ).rejects.toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
  });

  it('keeps omnara_list_resources agent_profiles behavior unchanged', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
      expect(query.get('include_stats')).toBe('true');
      return jsonResponse(profileListBody());
    });
    const harness = createHarness(registerProjectTools, {
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute(
      {
        resource: 'agent_profiles',
        action: 'list',
        includeStats: true,
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      resource: 'agent_profiles',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          id: APRF_A,
          name: PROFILE_NAME,
          currentConfigId: ACFG_A,
          currentGeneration: 2,
          updatedAt: UPDATED,
          agentCount: 3,
        },
      ],
      nextCursor: 'cursor_next',
    });
  });

  it('bounds rendered output to maxRenderTextChars with a truncation marker', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(profileListBody({ next_cursor: null })),
    );
    const harness = createProfileHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 40,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const result = await tool.execute({ action: 'list' }, execFor());
    validateOutput(tool, result);
    const rendered = renderText(tool, { action: 'list' }, result, 40);
    expect(rendered).toContain('[truncated]');
  });

  it('rejects extra secret-like fields on every output branch', () => {
    const harness = createProfileHarness();
    const tool = harness.byName.get('omnara_agent_profiles')!;
    const detail = {
      agentProfileId: APRF_A,
      name: PROFILE_NAME,
      currentConfigId: ACFG_A,
      currentGeneration: 2,
      createdAt: CREATED,
      updatedAt: UPDATED,
      currentConfig: {
        agentConfigId: ACFG_A,
        orgId: ORG_A,
        projectId: PROJ_A,
        effectiveDefinitionHash: DIGEST_A,
        createdAt: CREATED,
      },
    };
    const branches: Array<Record<string, unknown>> = [
      {
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        items: [{ id: APRF_A, name: PROFILE_NAME, currentConfigId: ACFG_A, currentGeneration: 2, updatedAt: UPDATED }],
        nextCursor: null,
      },
      { action: 'get', orgId: ORG_A, projectId: PROJ_A, profile: detail },
      {
        action: 'create',
        orgId: ORG_A,
        projectId: PROJ_A,
        profile: detail,
        replayed: false,
        idempotencyKey: 'key',
        configCreated: true,
        createdConfigId: ACFG_B,
      },
      { action: 'update', orgId: ORG_A, projectId: PROJ_A, profile: detail },
      { action: 'rename', orgId: ORG_A, projectId: PROJ_A, profile: detail },
      { action: 'delete', orgId: ORG_A, projectId: PROJ_A, agentProfileId: APRF_A, deleted: true },
    ];
    for (const valid of branches) {
      expect(validateJsonSchemaValue(tool.output.schema, valid), String(valid.action)).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }, String(valid.action)).length,
        `extra token rejected for ${String(valid.action)}`,
      ).toBeGreaterThan(0);
    }
  });
});
