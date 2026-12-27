import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { MAX_ERROR_TEXT_CHARS } from '../src/client.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { registerProjectTools } from '../src/tools/projects.js';
import {
  ACFG_A,
  CREATED,
  MACHINE_A,
  MDL_A,
  MREV_A,
  ORG_A,
  ORG_B,
  ORG_DEFAULT,
  PAT,
  PAT2,
  POOL_A,
  PROFILE_A,
  PROJ_A,
  PROJ_B,
  PROJ_DEFAULT,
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
import type { FetchInit, FetchInput, HarnessOptions } from './helpers/omnara-tools.js';

function createProjectHarness(options: HarnessOptions = {}) {
  return createHarness(registerProjectTools, options);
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

const AGENT_CONFIG_SUMMARY = {
  id: ACFG_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  effective_definition_hash: 'sha256:abc',
  model: {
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
  },
  created_at: CREATED,
};

function machinePoolBody(overrides: Record<string, unknown> = {}) {
  return {
    id: POOL_A,
    org_id: ORG_A,
    name: 'Build pool',
    management_kind: 'tenant',
    description: 'Pool description',
    provider: 'modal',
    default_machine_cpu: null,
    default_machine_memory_mb: null,
    default_machine_env: {},
    default_machine_secret_env: {},
    default_machine_provider_options: {},
    default_cwd: '/workspace',
    provider_config: {},
    runtime_protection_enabled: false,
    max_total_machines: 10,
    max_total_cpu: null,
    max_total_memory_mb: null,
    min_machine_cpu: null,
    min_machine_memory_mb: null,
    max_machine_cpu: null,
    max_machine_memory_mb: null,
    delete_after_idle_minutes: null,
    metadata: {},
    created_at: CREATED,
    updated_at: UPDATED,
    usage: { machines: 2, cpu: 4, memory_mb: 8192 },
    ...overrides,
  };
}

function projectPage(overrides: Record<string, unknown> = {}) {
  return {
    data: [
      {
        id: PROJ_A,
        org_id: ORG_A,
        name: 'Alpha project',
        created_at: CREATED,
        updated_at: UPDATED,
        access: {
          can_read: true,
          can_manage: true,
          can_manage_access: false,
          can_operate: false,
        },
      },
    ],
    next_cursor: null,
    ...overrides,
  };
}

function currentUser(orgs: Array<{ id: string; name: string; role: string }>) {
  return {
    user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: 'user@example.test', display_name: 'Test User' },
    orgs: orgs.map((org) => ({ ...org, created_at: CREATED })),
  };
}

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('registerProjectTools metadata', () => {
  it('registers the two discovery tools with read-only concurrency and bounded timeouts', () => {
    const harness = createProjectHarness();

    expect(harness.register).toHaveBeenCalledTimes(2);
    expect([...harness.byName.keys()].sort()).toEqual([
      'omnara_list_projects',
      'omnara_list_resources',
    ]);

    const listProjects = harness.byName.get('omnara_list_projects')!;
    const listResources = harness.byName.get('omnara_list_resources')!;

    expect(listProjects.isConcurrencySafe?.({})).toBe(true);
    expect(listResources.isConcurrencySafe?.({ resource: 'machine_pools' })).toBe(true);
    expect(listResources.isConcurrencySafe).toBeDefined();

    for (const tool of [listProjects, listResources]) {
      expect(tool.timeoutMs).toBeGreaterThan(0);
      expect(Number.isFinite(tool.timeoutMs)).toBe(true);
      expect(tool.description.length).toBeGreaterThan(20);
      for (const implementationWord of [
        'ctx.',
        'sdk.',
        'getCurrentUser',
        'listVisibleProjects',
        'listAgentProfiles',
        'listMachinePools',
        'listVisibleProjectMachines',
      ]) {
        expect(tool.description, `${tool.name} description`).not.toContain(implementationWord);
      }
      const properties = (tool.parameters as { properties?: Record<string, { description?: string }> })
        .properties ?? {};
      for (const [name, schema] of Object.entries(properties)) {
        expect(typeof schema.description, `${tool.name}.${name} description`).toBe('string');
        expect(schema.description?.length ?? 0).toBeGreaterThan(10);
      }
    }

    const projectsProps = (listProjects.parameters as {
      properties?: Record<string, { description?: string }>;
    }).properties!;
    expect(projectsProps.cursor?.description).toMatch(/nextCursor/i);
    expect(projectsProps.limit?.description).toMatch(/1.*100/);
    expect(projectsProps.orgId?.description).toMatch(/defaultOrgId/);

    harness.dispose();
    for (const dispose of harness.disposers) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('keeps the list_resources projectId requirement and shared copy qualifiers', () => {
    const harness = createProjectHarness();
    const listResources = harness.byName.get('omnara_list_resources')!;
    const props = (listResources.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(props.orgId?.description).toBe(
      'Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.',
    );
    expect(props.projectId?.description).toBe(
      'Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; required for agent_profiles/machines lists; list via omnara_list_projects.',
    );
    const listProjects = harness.byName.get('omnara_list_projects')!;
    const listProps = (listProjects.parameters as { properties?: Record<string, { description?: string }> })
      .properties!;
    expect(listProps.cursor?.description).toBe('Cursor from nextCursor.');
    expect(listProps.limit?.description).toBe('1-100, default 50.');
  });
});

describe('omnara_list_projects tool', () => {
  it('uses an explicit orgId override instead of the configured default and passes pagination through', async () => {
    const config = Config({
      defaultOrgId: ORG_DEFAULT,
      defaultProjectId: PROJ_DEFAULT,
    });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
      expect(query.get('limit')).toBe('25');
      expect(query.get('cursor')).toBe('cursor_in');
      return jsonResponse(projectPage({ next_cursor: 'cursor_next' }));
    });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    const result = await tool.execute(
      { orgId: ORG_A, limit: 25, cursor: 'cursor_in' },
      execFor(),
    );
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projects: [
        {
          id: PROJ_A,
          name: 'Alpha project',
          canRead: true,
          canManage: true,
          canOperate: false,
        },
      ],
      nextCursor: 'cursor_next',
    });
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
  });

  it('falls back to the configured defaultOrgId when the orgId argument is omitted', async () => {
    const config = Config({ defaultOrgId: ORG_DEFAULT });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_DEFAULT}/projects`);
      expect(query.get('limit')).toBeNull();
      expect(query.get('cursor')).toBeNull();
      return jsonResponse(projectPage());
    });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({ orgId: ORG_DEFAULT, nextCursor: null });
    expect(requests).toHaveLength(1);
  });

  it('discovers the sole visible organization when no org default or argument is set', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(currentUser([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
      return jsonResponse(projectPage());
    });
    const harness = createProjectHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({ orgId: ORG_A });
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects`,
    ]);
  });

  it('throws an actionable typed error when several organizations are visible and none is selected', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(
          currentUser([
            { id: ORG_A, name: 'Alpha Org', role: 'owner' },
            { id: ORG_B, name: 'Beta Org', role: 'member' },
          ]),
        );
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    let caught: unknown;
    try {
      await tool.execute({}, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraMissingIdError', code: 'omnara_missing_org_id' });
    const message = (caught as Error).message;
    expect(message).toContain(ORG_A);
    expect(message).toContain(ORG_B);
    expect(message).toMatch(/orgId|defaultOrgId/);
    expect(message).not.toContain(PAT);
    expect(requests).toHaveLength(1);
  });

  it('rejects page limits outside 1..100 with a typed invalid-argument error before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(projectPage()));
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    for (const limit of [0, 101, -5]) {
      await expect(tool.execute({ limit }, execFor())).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    await expect(tool.execute({ limit: 100 }, execFor())).resolves.toBeDefined();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('fails with a typed not-authenticated error when no credential is stored', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(projectPage()));
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      deps: { fetch: fetchImpl },
    });
    const listProjects = harness.byName.get('omnara_list_projects')!;
    const listResources = harness.byName.get('omnara_list_resources')!;

    for (const [tool, args] of [
      [listProjects, {}],
      [listResources, { resource: 'machine_pools' }],
    ] as const) {
      let caught: unknown;
      try {
        await tool.execute(args as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({
        name: 'OmnaraNotAuthenticatedError',
        code: 'omnara_not_authenticated',
      });
      expect((caught as Error).message).toMatch(/omnara_login_start/);
      expect((caught as Error).message).not.toContain(PAT);
    }
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(spy).not.toHaveBeenCalled();
  });

  it('re-resolves credentials on every call without caching a client token', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(projectPage()));
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    await tool.execute({}, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({}, execFor());

    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);
  });

  it('normalizes 401, 403, 404, and 409 API failures and redacts echoed bearer tokens', async () => {
    for (const status of [401, 403, 404, 409]) {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse(
          {
            error: `upstream echoed Bearer ${PAT}`,
            code: status === 409 ? 'state_transition_conflict' : 'request_failed',
          },
          status,
        ),
      );
      const harness = createProjectHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_list_projects')!;

      let caught: unknown;
      try {
        await tool.execute({}, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ name: 'OmnaraApiError', status });
      const message = (caught as Error).message;
      expect(message).not.toContain(PAT);
      expect(message).toContain('[REDACTED]');
      if (status === 409) {
        expect(message).toMatch(/terminal state|omnara_get_agent/i);
      }
    }
  });

  it('adds a re-login hint to 401 errors from a non-auth tool while redacting the echoed token', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: `credential rejected Bearer ${PAT}`, code: 'unauthorized' },
        401,
      ),
    );
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName.get('omnara_list_projects')!.execute({}, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraApiError',
      status: 401,
      code: 'unauthorized',
    });
    const message = (caught as Error).message;
    expect(message).toContain(
      'The stored Omnara credential was rejected; call omnara_auth_status, then sign in again with /omnara login → /omnara poll (or omnara_login_start / omnara_login_poll).',
    );
    expect(message).toContain('If interactive tool approvals are disabled (ask auto-denied)');
    expect(message).toContain('A standalone omnara CLI login is not read by dsh-omnara');
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
  });

  it('redacts secrets echoed in result fields and rendered text', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        projectPage({
          data: [
            {
              id: PROJ_A,
              org_id: ORG_A,
              name: `Alpha ${PAT}`,
              created_at: CREATED,
              updated_at: UPDATED,
              access: { can_read: true, can_manage: false, can_manage_access: false, can_operate: true },
            },
          ],
        }),
      ),
    );
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);

    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
    expect(text).not.toContain('|');

    const rawWithSecret = {
      orgId: ORG_A,
      projects: [
        { id: PROJ_A, name: `Leaked ${PAT}`, canRead: true, canManage: true, canOperate: true },
      ],
      nextCursor: null,
    };
    const rawText = renderText(tool, {}, rawWithSecret, harness.config.maxRenderTextChars);
    expect(rawText).toContain('[REDACTED]');
    expect(rawText).not.toContain(PAT);
  });

  it('bounds rendered text with a truncation marker and shows pagination guidance', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(projectPage({ next_cursor: 'cursor_follow_up' })),
    );
    const stored = { value: PAT, source: 'env' };
    const tight = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, maxRenderTextChars: 48 }),
      stored,
      deps: { fetch: fetchImpl },
    });
    const tool = tight.byName.get('omnara_list_projects')!;
    const result = await tool.execute({}, execFor());

    const text = renderText(tool, {}, result, 48);
    expect(text.length).toBeLessThanOrEqual(48);
    expect(text).toContain('[truncated]');

    const fullTool = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored,
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_list_projects')!;
    const full = renderText(fullTool, {}, result, 4_096);
    expect(full).toContain('nextCursor');
    expect(full).toContain('cursor_follow_up');
    expect(full).toMatch(/Alpha project/);
    expect(full).toContain(PROJ_A);
  });

  it('keeps the output schema strict and rejects secret-like extra fields', () => {
    const harness = createProjectHarness();
    const tool = harness.byName.get('omnara_list_projects')!;
    const valid = {
      orgId: ORG_A,
      projects: [
        { id: PROJ_A, name: 'Alpha project', canRead: true, canManage: true, canOperate: false },
      ],
      nextCursor: 'cursor_next',
    };
    expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
    expect(
      validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...valid,
        projects: [{ ...valid.projects[0], secret: PAT }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...valid,
        projects: [{ id: PROJ_A, name: 'Alpha project' }],
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('omnara_list_resources tool', () => {
  it('lists agent profiles with SDK query parameter mapping and strict output', async () => {
    const config = Config({ defaultOrgId: ORG_DEFAULT, defaultProjectId: PROJ_DEFAULT });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
      expect(query.get('name')).toBe('prof*');
      expect(query.get('include_stats')).toBe('true');
      expect(query.get('sort')).toBe('-updated_at');
      expect(query.get('limit')).toBe('10');
      expect(query.get('cursor')).toBe('cur_profiles');
      return jsonResponse({
        data: [
          {
            id: PROFILE_A,
            org_id: ORG_A,
            project_id: PROJ_A,
            name: 'Coder profile',
            current_config_id: ACFG_A,
            current_generation: 2,
            created_at: CREATED,
            updated_at: UPDATED,
            current_config: AGENT_CONFIG_SUMMARY,
            stats: { agent_count: 3, usage: USAGE_TOTALS },
          },
        ],
        next_cursor: 'profiles_next',
      });
    });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    const result = await tool.execute(
      {
        resource: 'agent_profiles',
        orgId: ORG_A,
        projectId: PROJ_A,
        name: 'prof*',
        includeStats: true,
        sort: '-updated_at',
        limit: 10,
        cursor: 'cur_profiles',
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
          id: PROFILE_A,
          name: 'Coder profile',
          currentConfigId: ACFG_A,
          currentGeneration: 2,
          updatedAt: UPDATED,
          agentCount: 3,
        },
      ],
      nextCursor: 'profiles_next',
    });
  });

  it('lists machine pools without requiring a project ID', async () => {
    const config = Config({ defaultOrgId: ORG_A });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/machine-pools`);
      expect(query.get('limit')).toBeNull();
      expect(query.get('cursor')).toBeNull();
      return jsonResponse({
        data: [machinePoolBody()],
        next_cursor: null,
      });
    });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    const result = await tool.execute({ resource: 'machine_pools' }, execFor());
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      resource: 'machine_pools',
      orgId: ORG_A,
      items: [
        {
          id: POOL_A,
          name: 'Build pool',
          provider: 'modal',
          description: 'Pool description',
          managementKind: 'tenant',
          machines: 2,
          cpu: 4,
          memoryMb: 8192,
        },
      ],
      nextCursor: null,
    });
  });

  it('lists project machines with filters and cursor passthrough', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_DEFAULT });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/machines`);
      expect(query.get('name')).toBe('lap*');
      expect(query.get('source_kind')).toBe('byo');
      expect(query.get('machine_pool_id')).toBe(POOL_A);
      expect(query.get('limit')).toBe('5');
      expect(query.get('cursor')).toBe('cur_machines');
      return jsonResponse({
        data: [
          {
            id: MACHINE_A,
            org_id: ORG_A,
            source_kind: 'byo',
            display_name: 'Laptop',
            description: 'My laptop',
            provider: 'byo',
            lifecycle_state: 'active',
            connection_state: 'online',
            last_observed_at: UPDATED,
            deleted_at: null,
            created_at: CREATED,
            updated_at: UPDATED,
            access: { can_manage: true, sources: [] },
          },
        ],
        next_cursor: 'machines_next',
      });
    });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    const result = await tool.execute(
      {
        resource: 'machines',
        projectId: PROJ_A,
        sourceKind: 'byo',
        machinePoolId: POOL_A,
        name: 'lap*',
        limit: 5,
        cursor: 'cur_machines',
      },
      execFor(),
    );
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      resource: 'machines',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          id: MACHINE_A,
          displayName: 'Laptop',
          sourceKind: 'byo',
          provider: 'byo',
          lifecycleState: 'active',
          connectionState: 'online',
          description: 'My laptop',
          canManage: true,
        },
      ],
      nextCursor: 'machines_next',
    });
  });

  it('requires a project ID for profiles and machines and reports a typed actionable error', async () => {
    const { fetchImpl, spy, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    for (const resource of ['agent_profiles', 'machines'] as const) {
      const harness = createProjectHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_list_resources')!;
      let caught: unknown;
      try {
        await tool.execute({ resource }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({
        name: 'OmnaraMissingIdError',
        code: 'omnara_missing_project_id',
      });
      const message = (caught as Error).message;
      expect(message).toMatch(/projectId/);
      expect(message).toMatch(/defaultProjectId/);
      expect(message).toMatch(/omnara_list_projects/);
      expect(message).not.toContain(PAT);
    }
    // Auto-selection probes the org's visible projects before failing with zero visible.
    expect(spy).toHaveBeenCalledTimes(2);
    for (const request of requests) {
      expect(pathAndQuery(request).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
    }
  });

  it('rejects unknown resource kinds and out-of-range limits before calling the API', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null }));
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    await expect(tool.execute({ resource: 'bogus' }, execFor())).rejects.toThrow(
      /invalid arguments/i,
    );
    await expect(tool.execute({ resource: 'machine_pools', limit: 101 }, execFor())).rejects.toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('bounds a 100,000-character upstream 422 error_description and keeps boundary secrets redacted', async () => {
    const secret = 'devcode_error_boundary_secret_123';
    const unregister = registerEphemeralSecret(secret);
    try {
    const huge = `${'a'.repeat(MAX_ERROR_TEXT_CHARS - 40)}${secret} ${'b'.repeat(100_000)}`;
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: 'unprocessable', code: 'unprocessable_entity', error_description: huge },
        422,
      ),
    );
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_projects')!;

    let caught: unknown;
    try {
      await tool.execute({}, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraApiError',
      status: 422,
      code: 'unprocessable_entity',
    });
    const message = (caught as Error).message;
    expect(message.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_CHARS);
    expect(message).toContain('...[truncated]');
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain('devcode_');
    expect(message).not.toContain(secret);
    expect(message).not.toContain('omnara_pat_v1_');
    expect(message).not.toContain(PAT);
    } finally {
      unregister();
    }
  });

  it('redacts secrets in resource results and rendered text, and bounds render output', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [machinePoolBody({ name: `Pool ${PAT}`, description: 'desc' })],
        next_cursor: 'pool_next',
      }),
    );
    const config = Config({ defaultOrgId: ORG_A, maxRenderTextChars: 64 });
    const harness = createProjectHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    const result = await tool.execute({ resource: 'machine_pools' }, execFor());
    validateOutput(tool, result);
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);

    const text = renderText(tool, {}, result, 64);
    expect(text.length).toBeLessThanOrEqual(64);
    expect(text).toContain('[truncated]');
    expect(text).not.toContain(PAT);

    const raw = {
      resource: 'machine_pools',
      orgId: ORG_A,
      items: [{ id: POOL_A, name: `Pool ${PAT}`, provider: 'modal', description: 'desc' }],
      nextCursor: null,
    };
    const fullTool = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_list_resources')!;
    const rawText = renderText(fullTool, {}, raw, 4_096);
    expect(rawText).toContain('[REDACTED]');
    expect(rawText).not.toContain(PAT);
  });

  it('rejects extra secret-like fields on every resource output branch', () => {
    const harness = createProjectHarness();
    const tool = harness.byName.get('omnara_list_resources')!;
    const profiles = {
      resource: 'agent_profiles',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          id: PROFILE_A,
          name: 'Coder profile',
          currentConfigId: ACFG_A,
          currentGeneration: 2,
          updatedAt: UPDATED,
        },
      ],
      nextCursor: null,
    };
    const pools = {
      resource: 'machine_pools',
      orgId: ORG_A,
      items: [{ id: POOL_A, name: 'Build pool', provider: 'modal', description: 'desc' }],
      nextCursor: null,
    };
    const machines = {
      resource: 'machines',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          id: MACHINE_A,
          displayName: 'Laptop',
          sourceKind: 'byo',
          provider: 'byo',
          lifecycleState: 'active',
          connectionState: 'online',
          description: 'My laptop',
          canManage: true,
        },
      ],
      nextCursor: null,
    };

    for (const valid of [profiles, pools, machines]) {
      expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, accessToken: PAT }).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('project discovery credential and abort behavior', () => {
  it('re-resolves credentials on every list_resources call without caching', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [machinePoolBody()], next_cursor: null }),
    );
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    await tool.execute({ resource: 'machine_pools' }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ resource: 'machine_pools' }, execFor());

    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);
  });

  it('rejects pre-aborted discovery calls before resolving credentials or calling the API', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const controller = new AbortController();
    controller.abort();

    for (const [name, args] of [
      ['omnara_list_projects', {}],
      ['omnara_list_resources', { resource: 'machine_pools' }],
    ] as const) {
      await expect(
        harness.byName.get(name)!.execute(args as never, execFor(controller.signal)),
      ).rejects.toMatchObject({ name: 'AbortError' });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });
});


describe('project discovery in-flight abort and cursor boundaries', () => {
  it('forwards exec.signal so in-flight discovery requests abort with AbortError', async () => {
    for (const [name, args] of [
      ['omnara_list_projects', {}],
      ['omnara_list_resources', { resource: 'machine_pools' }],
    ] as const) {
      const controller = new AbortController();
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const requests: Request[] = [];
      const fetchImpl = vi.fn(async (input: FetchInput, init?: FetchInit) => {
        const request = input instanceof Request ? input.clone() : new Request(input, init);
        requests.push(request);
        markStarted();
        return await new Promise<Response>(() => {});
      }) as unknown as typeof fetch;
      const harness = createProjectHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const pending = harness.byName.get(name)!.execute(args as never, execFor(controller.signal));
      await started;
      controller.abort();
      await expectAborted(pending, name);
      expect(requests, name).toHaveLength(1);
      expect(requests[0]?.signal.aborted, name).toBe(true);
    }
  });

  it('rejects empty or over-long cursors before any request and passes a 1024-character cursor through', async () => {
    const maxCursor = 'c'.repeat(1024);
    const { fetchImpl, spy, requests } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      expect(query.get('cursor')).toBe(maxCursor);
      return jsonResponse(projectPage());
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    for (const [name, args] of [
      ['omnara_list_projects', {}],
      ['omnara_list_resources', { resource: 'machine_pools' }],
    ] as const) {
      const tool = harness.byName.get(name)!;
      for (const cursor of ['', 'c'.repeat(1025)]) {
        await expect(tool.execute({ ...args, cursor }, execFor())).rejects.toMatchObject({
          name: 'OmnaraInvalidArgumentError',
          code: 'omnara_invalid_argument',
        });
      }
    }
    expect(spy).not.toHaveBeenCalled();

    const tool = harness.byName.get('omnara_list_projects')!;
    const result = await tool.execute({ cursor: maxCursor }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});


describe('project discovery input validation and error-code hygiene', () => {
  it('rejects explicit blank IDs and whitespace cursors before any request and normalizes blank upstream cursors', async () => {
    const { fetchImpl, spy, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectPage({ next_cursor: '   ' }));
      }
      return jsonResponse({ data: [machinePoolBody()], next_cursor: '' });
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const projects = harness.byName.get('omnara_list_projects')!;
    const resources = harness.byName.get('omnara_list_resources')!;

    for (const orgId of ['', '   ']) {
      let caught: unknown;
      try {
        await projects.execute({ orgId }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, `orgId=${JSON.stringify(orgId)}`).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((caught as Error).message).toMatch(/orgId must not be empty or whitespace/);
    }
    for (const projectId of ['', '  ']) {
      let caught: unknown;
      try {
        await resources.execute({ resource: 'agent_profiles', projectId }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, `projectId=${JSON.stringify(projectId)}`).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((caught as Error).message).toMatch(/projectId must not be empty or whitespace/);
    }
    await expect(
      resources.execute({ resource: 'machine_pools', projectId: '' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError', code: 'omnara_invalid_argument' });
    await expect(projects.execute({ cursor: '   ' }, execFor())).rejects.toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
    expect(spy).not.toHaveBeenCalled();

    // Blank/whitespace configured defaults are treated as unset (hand-edited
    // YAML must never yield orgID/projectID: ""); they fall through to
    // discovery instead of rejecting or forwarding the blank value.
    const blankFetch = createRecordingFetch(() =>
      jsonResponse(projectPage({ data: [], next_cursor: null })),
    );
    const blankDefault = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: '  ' }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: blankFetch.fetchImpl },
    });
    await expect(
      blankDefault.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'agent_profiles' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraMissingIdError', code: 'omnara_missing_project_id' });
    expect(
      blankFetch.requests.map((request) => pathAndQuery(request).pathname),
    ).toEqual([`/v1/orgs/${ORG_A}/projects`]);
    expect(spy).not.toHaveBeenCalled();

    const projectResult = await projects.execute({ cursor: 'valid_cursor' }, execFor());
    expect(projectResult).toMatchObject({ nextCursor: null });
    const resourceResult = await resources.execute({ resource: 'machine_pools' }, execFor());
    expect(resourceResult).toMatchObject({ nextCursor: null });
    expect(requests.length).toBeGreaterThanOrEqual(2);
  });

  it('sanitizes unsafe upstream error codes while preserving standard codes', async () => {
    const cases: Array<[string, string]> = [
      [`secret-${PAT}`, '[REDACTED]'],
      ['forbidden', 'forbidden'],
      ['rate_limited', 'rate_limited'],
      ['idempotency_key_conflict', 'idempotency_key_conflict'],
    ];
    for (const [code, expected] of cases) {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse({ error: 'upstream failure', code }, 401),
      );
      const harness = createProjectHarness({
        config: Config({ defaultOrgId: ORG_A }),
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      let caught: unknown;
      try {
        await harness.byName.get('omnara_list_projects')!.execute({}, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, code).toMatchObject({
        name: 'OmnaraApiError',
        status: 401,
        code: expected,
      });
      expect((caught as Error).message, code).not.toContain(PAT);
    }
  });
});

describe('v0.4.0 scope precedence and sole-org/sole-project auto-selection', () => {
  function projectList(items: Array<{ id: string; name: string }>, next: string | null = null) {
    return {
      data: items.map((item) => ({
        id: item.id,
        org_id: ORG_A,
        name: item.name,
        created_at: CREATED,
        updated_at: UPDATED,
        access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
      })),
      next_cursor: next,
    };
  }

  it('auto-selects the sole visible organization and sole visible project', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(currentUser([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute({ resource: 'agent_profiles' }, execFor());
    expect(result).toMatchObject({ resource: 'agent_profiles', orgId: ORG_A, projectId: PROJ_A });
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`,
    ]);
  });

  it('uses explicit tool arg > session default > config default > auto', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.includes('/agent-profiles')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_DEFAULT, defaultProjectId: PROJ_DEFAULT }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;

    expect(
      await tool.execute({ resource: 'agent_profiles' }, execFor()),
    ).toMatchObject({ orgId: ORG_DEFAULT, projectId: PROJ_DEFAULT });

    harness.service.setSessionScope({ orgId: ORG_A, projectId: PROJ_A });
    expect(
      await tool.execute({ resource: 'agent_profiles' }, execFor()),
    ).toMatchObject({ orgId: ORG_A, projectId: PROJ_A });

    expect(
      await tool.execute(
        { resource: 'agent_profiles', orgId: ORG_B, projectId: PROJ_B },
        execFor(),
      ),
    ).toMatchObject({ orgId: ORG_B, projectId: PROJ_B });

    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_DEFAULT}/projects/${PROJ_DEFAULT}/agent-profiles`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`,
      `/v1/orgs/${ORG_B}/projects/${PROJ_B}/agent-profiles`,
    ]);
  });

  it('auto-selects the sole visible project after config/session org without a project default', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_DEFAULT}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Only project' }]));
      }
      if (pathname === `/v1/orgs/${ORG_DEFAULT}/projects/${PROJ_A}/agent-profiles`) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_DEFAULT }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.byName
      .get('omnara_list_resources')!
      .execute({ resource: 'agent_profiles', projectId: PROJ_A }, execFor());
    expect(result).toMatchObject({ projectId: PROJ_A });
    expect(requests).toHaveLength(1);

    const auto = await harness.byName
      .get('omnara_list_resources')!
      .execute({ resource: 'agent_profiles' }, execFor());
    expect(auto).toMatchObject({ orgId: ORG_DEFAULT, projectId: PROJ_A });
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_DEFAULT}/projects/${PROJ_A}/agent-profiles`,
      `/v1/orgs/${ORG_DEFAULT}/projects`,
      `/v1/orgs/${ORG_DEFAULT}/projects/${PROJ_A}/agent-profiles`,
    ]);
  });

  it('never guesses when multiple organizations are visible and lists id/name pairs', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(
          currentUser([
            { id: ORG_A, name: 'Alpha Org', role: 'owner' },
            { id: ORG_B, name: 'Beta Org', role: 'member' },
          ]),
        );
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'machine_pools' }, execFor());
    } catch (error) {
      caught = error;
    }
    const message = (caught as Error).message;
    expect(caught).toMatchObject({ name: 'OmnaraMissingIdError', code: 'omnara_missing_org_id' });
    expect(message).toContain(ORG_A);
    expect(message).toContain('Alpha Org');
    expect(message).toContain(ORG_B);
    expect(message).toContain('Beta Org');
    expect(message).toMatch(/orgId/);
    expect(message).toMatch(/defaultOrgId/);
    expect(message).toMatch(/never guessed|ambiguous|multiple/i);
    expect(requests).toHaveLength(1);
  });

  it('never guesses when multiple projects are visible and lists id/name pairs (paged)', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_DEFAULT}/projects`) {
        if (query.get('cursor') === null) {
          return jsonResponse(projectList([{ id: PROJ_A, name: 'Alpha project' }], 'cur_p2'));
        }
        expect(query.get('cursor')).toBe('cur_p2');
        return jsonResponse(projectList([{ id: PROJ_B, name: 'Beta project' }]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_DEFAULT }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'agent_profiles' }, execFor());
    } catch (error) {
      caught = error;
    }
    const message = (caught as Error).message;
    expect(caught).toMatchObject({
      name: 'OmnaraMissingIdError',
      code: 'omnara_missing_project_id',
    });
    expect(message).toContain(PROJ_A);
    expect(message).toContain('Alpha project');
    expect(message).toContain(PROJ_B);
    expect(message).toContain('Beta project');
    expect(message).toMatch(/projectId/);
    expect(message).toMatch(/defaultProjectId/);
    expect(message).toMatch(/never guessed|multiple/i);
    expect(requests).toHaveLength(2);
  });

  it('reports a clear missing-project error when no projects are visible', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_DEFAULT}/projects`) {
        return jsonResponse(projectList([]));
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_DEFAULT }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'agent_profiles' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraMissingIdError',
      code: 'omnara_missing_project_id',
    });
    const message = (caught as Error).message;
    expect(message).toMatch(/no projects are visible/i);
    expect(message).toMatch(/projectId/);
    expect(message).toMatch(/defaultProjectId/);
    expect(message).toMatch(/omnara_list_projects|\/omnara projects/);
  });

  it('requires explicit orgId/defaultOrgId when /me returns 403 for an org key', async () => {
    const orgKey = 'omnara_org_v1_OrgKey403Sentinel';
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse({ error: 'forbidden', error_description: 'org keys cannot access /me' }, 403);
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'machine_pools' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraMissingIdError', code: 'omnara_missing_org_id' });
    const message = (caught as Error).message;
    expect(message).toMatch(/403/);
    expect(message).toMatch(/organization API key|org.*key/i);
    expect(message).toMatch(/orgId/);
    expect(message).toMatch(/defaultOrgId/);
    expect(message).toMatch(/cordis\.patch\.yml/);
    expect(message).toMatch(/\/omnara projects|\/omnara use/);
    expect(message).not.toContain(orgKey);
    expect(requests).toHaveLength(1);
  });

  it('works with an org-key credential plus defaultOrgId by auto-selecting a sole visible project', async () => {
    const orgKey = 'omnara_org_v1_OrgKey403Sentinel2';
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse(projectList([{ id: PROJ_A, name: 'Solo project' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: orgKey, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const result = await harness.byName
      .get('omnara_list_resources')!
      .execute({ resource: 'agent_profiles' }, execFor());
    expect(result).toMatchObject({ orgId: ORG_A, projectId: PROJ_A });
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_A}/projects`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`,
    ]);
  });
});

describe('v0.4.0 review round 1: bounded project discovery cap', () => {
  it('stops auto-selection after 5 pages of 100 projects and reports the bounded scan', async () => {
    let projectCalls = 0;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_DEFAULT}/projects`) {
        projectCalls += 1;
        expect(query.get('limit')).toBe('100');
        return jsonResponse(
          projectPage({
            data: Array.from({ length: 100 }, () => ({
              id: PROJ_A,
              org_id: ORG_DEFAULT,
              name: 'Repeated project',
              created_at: CREATED,
              updated_at: UPDATED,
              access: { can_read: true, can_manage: true, can_manage_access: false, can_operate: false },
            })),
            next_cursor: 'cur_forever',
          }),
        );
      }
      throw new Error(`unexpected request ${pathname}`);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_DEFAULT }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    let caught: unknown;
    try {
      await harness.byName
        .get('omnara_list_resources')!
        .execute({ resource: 'agent_profiles' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraMissingIdError',
      code: 'omnara_missing_project_id',
    });
    const message = (caught as Error).message;
    expect(message).toContain('bounded scan');
    expect(message).toMatch(/multiple projects are visible/);
    expect(projectCalls).toBe(5);
    expect(requests).toHaveLength(5);
  });
});

describe('v0.8.0 list_resources statsSince, machine/pool get, and connection check', () => {
  it('passes stats_since for agent_profiles with includeStats and validates whole-UTC-hour bounds', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles`);
      expect(query.get('include_stats')).toBe('true');
      expect(query.get('stats_since')).toBe('2026-01-01T00:00:00Z');
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute(
      {
        resource: 'agent_profiles',
        includeStats: true,
        statsSince: '2026-01-01T00:00:00Z',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);

    for (const args of [
      { resource: 'agent_profiles', statsSince: '2026-01-01T00:00:00Z' },
      { resource: 'agent_profiles', includeStats: true, statsSince: '2026-01-01T00:30:00Z' },
      { resource: 'machine_pools', includeStats: true, statsSince: 'bad' },
      { resource: 'agent_profiles', includeStats: true, statsSince: 'bad' },
    ]) {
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
    }
    expect(requests).toHaveLength(1);
  });

  it('gets one machine by org-scoped ID without leaking env, secret_env, or metadata', async () => {
    const machineBody = {
      id: MACHINE_A,
      org_id: ORG_A,
      source_kind: 'byo',
      machine_pool_id: POOL_A,
      display_name: 'Laptop',
      description: 'My laptop',
      provider: 'byo',
      lifecycle_state: 'active',
      connection_state: 'online',
      connection_state_reason: 'daemon_connected',
      last_observed_at: UPDATED,
      cwd: '/workspace',
      env: { SECRET_ENV: PAT },
      secret_env: { API_KEY: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
      lifecycle_reason_code: 'none',
      lifecycle_reason_message: '',
      next_reconcile_after: null,
      provision_attempts: 1,
      delete_attempts: 0,
      metadata: { owner: PAT },
      deleted_at: null,
      created_at: CREATED,
      updated_at: UPDATED,
    };
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/machines/${MACHINE_A}`);
      expect(query.toString()).toBe('');
      return jsonResponse(machineBody);
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute(
      { resource: 'machines', action: 'get', machineId: MACHINE_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toEqual({
      resource: 'machines',
      action: 'get',
      orgId: ORG_A,
      item: {
        id: MACHINE_A,
        displayName: 'Laptop',
        sourceKind: 'byo',
        provider: 'byo',
        lifecycleState: 'active',
        connectionState: 'online',
        description: 'My laptop',
        machinePoolId: POOL_A,
        connectionStateReason: 'daemon_connected',
        cwd: '/workspace',
        lastObservedAt: UPDATED,
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain('secret_env');
    expect(serialized).not.toContain('sec_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(renderText(tool, {}, result, 4_096)).toContain(`Machine Laptop (${MACHINE_A})`);
    expect(requests).toHaveLength(1);
  });

  it('gets one machine pool by org-scoped ID without leaking provider auth, env, or metadata', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/machine-pools/${POOL_A}`);
      return jsonResponse(
        machinePoolBody({
          provider_auth_secret_id: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
          default_machine_env: { TOKEN: PAT },
          default_machine_secret_env: { X: 'sec_bbbbbbbbbbbbbbbbbbbbbbbbbb' },
          default_machine_provider_options: { token: PAT },
          provider_config: { token: PAT },
          runtime_protection_enabled: true,
        }),
      );
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute(
      { resource: 'machine_pools', action: 'get', machinePoolId: POOL_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toEqual({
      resource: 'machine_pools',
      action: 'get',
      orgId: ORG_A,
      item: {
        id: POOL_A,
        name: 'Build pool',
        provider: 'modal',
        description: 'Pool description',
        managementKind: 'tenant',
        machines: 2,
        cpu: 4,
        memoryMb: 8192,
        maxTotalMachines: 10,
        runtimeProtectionEnabled: true,
        createdAt: CREATED,
        updatedAt: UPDATED,
      },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain('sec_');
    expect(renderText(tool, {}, result, 4_096)).toContain(`Machine pool Build pool (${POOL_A})`);
    expect(requests).toHaveLength(1);
  });

  it('checks machine pool connection with exact body mapping and normalized 422/424 errors', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/machine-pools/check-connection`);
      expect(request.method).toBe('POST');
      return new Response(null, { status: 204 });
    });
    const harness = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_resources')!;
    const result = await tool.execute(
      {
        resource: 'machine_pools',
        action: 'check_connection',
        provider: 'modal',
        providerAuthSecretId: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        providerConfig: { region: 'us-east' },
        defaultMachineProviderOptions: { image: 'base' },
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(await requests[0]!.json()).toEqual({
      provider: 'modal',
      provider_auth_secret_id: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      provider_config: { region: 'us-east' },
      default_machine_provider_options: { image: 'base' },
    });
    expect(result).toEqual({
      resource: 'machine_pools',
      action: 'check_connection',
      orgId: ORG_A,
      provider: 'modal',
      connected: true,
    });
    expect(renderText(tool, {}, result, 4_096)).toContain('Machine pool connection check');

    const fail422 = createProjectHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() =>
          jsonResponse(
            {
              error: `provider rejected credential Bearer ${PAT}`,
              code: 'unprocessable',
              details: `bad token ${PAT}`,
            },
            422,
          ),
        ).fetchImpl,
      },
    });
    let caught: unknown;
    try {
      await fail422.byName.get('omnara_list_resources')!.execute(
        {
          resource: 'machine_pools',
          action: 'check_connection',
          provider: 'modal',
          providerAuthSecretId: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(PAT);
  });

  it('rejects incompatible action/get/check arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createProjectHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_resources')!;
    const cases: Array<Record<string, unknown>> = [
      { resource: 'machines', action: 'get' },
      { resource: 'machines', action: 'get', machineId: MACHINE_A, machinePoolId: POOL_A },
      { resource: 'machine_pools', action: 'get' },
      { resource: 'agent_profiles', action: 'get' },
      { resource: 'machines', action: 'get', machineId: MACHINE_A, cursor: 'c' },
      { resource: 'machine_pools', action: 'get', machinePoolId: POOL_A, limit: 5 },
      { resource: 'machines', action: 'check_connection', provider: 'modal', providerAuthSecretId: 's' },
      { resource: 'machine_pools', action: 'check_connection' },
      {
        resource: 'machine_pools',
        action: 'check_connection',
        provider: 'modal',
      },
      {
        resource: 'machine_pools',
        action: 'check_connection',
        provider: 'modal',
        providerAuthSecretId: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        machinePoolId: POOL_A,
      },
      {
        resource: 'machine_pools',
        action: 'check_connection',
        provider: 'modal',
        providerAuthSecretId: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        providerConfig: [],
      },
      { resource: 'machine_pools', action: 'list', provider: 'modal' },
      { resource: 'machine_pools', action: 'list', machineId: MACHINE_A },
    ];
    for (const args of cases) {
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
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects extra secret-like fields on the new get/check output branches', () => {
    const harness = createProjectHarness();
    const tool = harness.byName.get('omnara_list_resources')!;
    const machineGet = {
      resource: 'machines',
      action: 'get',
      orgId: ORG_A,
      item: {
        id: MACHINE_A,
        displayName: 'Laptop',
        sourceKind: 'byo',
        provider: 'byo',
        lifecycleState: 'active',
        connectionState: 'online',
        description: 'desc',
      },
    };
    const poolGet = {
      resource: 'machine_pools',
      action: 'get',
      orgId: ORG_A,
      item: { id: POOL_A, name: 'Pool', provider: 'modal', description: 'desc' },
    };
    const check = {
      resource: 'machine_pools',
      action: 'check_connection',
      orgId: ORG_A,
      provider: 'modal',
      connected: true,
    };
    for (const valid of [machineGet, poolGet, check]) {
      expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
      ).toBeGreaterThan(0);
    }
  });
});
