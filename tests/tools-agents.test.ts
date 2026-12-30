import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { OmnaraService } from '../src/service.js';
import { testConfig } from './helpers/config.js';
import { OmnaraStreamLimitError } from '../src/stream-hub.js';
import { OmnaraInvalidArgumentError } from '../src/tool-helpers.js';
import { DEFAULT_NOTIFY_EVENTS, NOTIFY_EVENTS } from '../src/wake-bridge.js';
import { registerAgentTools } from '../src/tools/agents.js';
import { parseLaunchInitialInput, parseLaunchTools } from '../src/tools/config-mappers.js';
import {
  ACFG_A,
  AGT_A,
  AGT_B,
  AGT_SUB,
  AGT_X,
  AGT_Y,
  AIN_A,
  APRF_A,
  ARCHIVED,
  CREATED,
  EVT_A,
  MCH_1,
  MCH_2,
  MDL_A,
  MREV_A,
  ORG_A,
  ORG_B,
  PAT,
  PAT2,
  PRC_A,
  PROJ_A,
  PROJ_B,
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
import { createFakeClock, createFakeOpenStream } from './helpers/stream.js';
import { execWithAgent, fakeAgent, modelOutputRaw } from './helpers/wake.js';

const AGENT_DEFAULT_CONFIG = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A });

function createAgentHarness(options: HarnessOptions = {}) {
  return createHarness(registerAgentTools, {
    config: AGENT_DEFAULT_CONFIG,
    ...options,
  });
}

const AGENT = {
  id: AGT_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  agent_profile_id: APRF_A,
  state: 'active' as const,
  name: 'Builder',
  model: { provider_config: 'anthropic', name: 'claude-sonnet' },
  activity: {
    state: 'waiting_on_interaction' as const,
    last_activity_at: UPDATED,
    open_interactions: { question_count: 1, permission_request_count: 2 },
    running_processes: { count: 1, process_ids: [PRC_A] },
    working_subagents: { count: 2, agent_ids: [AGT_X, AGT_Y] },
  },
  created_at: CREATED,
  updated_at: UPDATED,
};

const SUBAGENT_NODE = {
  id: AGT_SUB,
  project_id: PROJ_A,
  agent_profile_id: APRF_A,
  parent_agent_id: AGT_A,
  subagent_key: 'worker',
  name: 'Worker',
  state: 'active' as const,
  activity: {
    state: 'running' as const,
    last_activity_at: UPDATED,
    open_interactions: { question_count: 0, permission_request_count: 0 },
    running_processes: { count: 0, process_ids: [] },
    working_subagents: { count: 0, agent_ids: [] },
  },
  has_subagents: false,
  created_at: CREATED,
  updated_at: UPDATED,
};


const AGENT_CONFIG_MODEL = {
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

const AGENT_CONFIG = {
  id: ACFG_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  effective_definition_hash: 'sha256:abc',
  model: AGENT_CONFIG_MODEL,
  created_at: CREATED,
  compiled_definition: {
    instruction: 'Do the work',
    model: { configured_model_id: MDL_A },
  },
};

const AGENT_INPUT = {
  id: AIN_A,
  agent_id: AGT_A,
  state: 'received' as const,
  delivery_mode: 'queued' as const,
  input_kind: 'content' as const,
  queued_at: CREATED,
  input_idempotency_key: 'server-echo',
};

const USAGE_REPORT = {
  totals: {
    model_calls: 3,
    tokens: {
      input_tokens_total: 100,
      uncached_input_tokens: 80,
      cache_read_input_tokens: 10,
      cache_write_input_tokens: 10,
      output_tokens_total: 50,
      reasoning_output_tokens: 5,
    },
    cost: {
      provider_reported_usd: '0.10',
      model_calls_with_reported_cost: 2,
      effective_usd: '0.12',
      model_calls_with_effective_cost: 3,
    },
  },
  by_model: [],
};

const VALID_ARGS: Record<string, unknown> = {
  omnara_list_agents: {},
  omnara_get_agent: { agentId: AGT_A },
  omnara_agent_backlog: { action: 'list', agentId: AGT_A },
  omnara_launch_agent: { profile: APRF_A },
  omnara_send_message: { agentId: AGT_A, message: 'hello' },
  omnara_cancel_agent: { agentId: AGT_A },
  omnara_archive_agent: { agentId: AGT_A },
};

afterEach(() => {
  vi.useRealTimers();
  clearEphemeralSecrets();
});

describe('registerAgentTools metadata', () => {
  it('registers the seven agent tools with concurrency, timeouts, and bounded descriptions', () => {
    const harness = createAgentHarness();

    expect(harness.register).toHaveBeenCalledTimes(7);
    expect([...harness.byName.keys()].sort()).toEqual([
      'omnara_agent_backlog',
      'omnara_archive_agent',
      'omnara_cancel_agent',
      'omnara_get_agent',
      'omnara_launch_agent',
      'omnara_list_agents',
      'omnara_send_message',
    ]);

    expect(harness.byName.get('omnara_list_agents')!.isConcurrencySafe?.(VALID_ARGS.omnara_list_agents)).toBe(true);
    expect(harness.byName.get('omnara_get_agent')!.isConcurrencySafe?.(VALID_ARGS.omnara_get_agent)).toBe(true);
    for (const name of [
      'omnara_launch_agent',
      'omnara_send_message',
      'omnara_cancel_agent',
      'omnara_archive_agent',
    ]) {
      const tool = harness.byName.get(name)!;
      expect(tool.timeoutMs, `${name} mutation timeout`).toBe(30_000);
      expect(tool.isConcurrencySafe?.(VALID_ARGS[name]), `${name} must be exclusive`).toBe(false);
      expect(tool.isConcurrencySafe?.({}), `${name} invalid args`).toBe(false);
    }

    for (const tool of harness.tools) {
      expect(tool.timeoutMs).toBeGreaterThan(0);
      expect(Number.isFinite(tool.timeoutMs)).toBe(true);
      expect(tool.description.length).toBeGreaterThan(20);
      for (const implementationWord of [
        'ctx.',
        'sdk.',
        'listAgents',
        'listAgentSubagents',
        'getAgent',
        'getAgentUsage',
        'createAgent',
        'createAgentInput',
        'cancelAgent',
        'cancelQueuedBacklogInput',
        'archiveAgent',
        'listQueuedBacklogInputs',
        'moveQueuedBacklogInput',
        'promoteQueuedInputToSteering',
        'demoteSteeringInputToQueued',
        'Idempotency-Key',
      ]) {
        expect(tool.description, `${tool.name} description`).not.toContain(implementationWord);
      }
      expect(tool.description, `${tool.name} description`).not.toMatch(/idempotency/i);
      const properties = (tool.parameters as { properties?: Record<string, { description?: string }> })
        .properties ?? {};
      for (const [name, schema] of Object.entries(properties)) {
        expect(typeof schema.description, `${tool.name}.${name} description`).toBe('string');
        expect(schema.description?.length ?? 0).toBeGreaterThan(10);
      }
    }

    const agentsProps = (harness.byName.get('omnara_list_agents')!.parameters as {
      properties?: Record<string, { description?: string }>;
    }).properties!;
    expect(agentsProps.cursor?.description).toMatch(/nextCursor/i);
    expect(agentsProps.limit?.description).toMatch(/1.*100/);
    expect(agentsProps.parentAgentId?.description).toBe(
      'List direct subagents instead of top-level agents; only cursor and limit apply (includeSubagents: true is accepted as a no-op); other filters reject.',
    );

    for (const name of ['omnara_launch_agent', 'omnara_send_message']) {
      const props = (harness.byName.get(name)!.parameters as {
        properties?: Record<string, { description?: string }>;
      }).properties!;
      expect(props.idempotencyKey?.description).toMatch(/same key|reuse/i);
    }

    harness.dispose();
    for (const dispose of harness.disposers) expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('omnara_list_agents tool', () => {
  it('overrides default org and project IDs, maps query filters, and passes pagination through', async () => {
    const config = Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A });
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/agents`);
      expect(query.get('name')).toBe('Build*');
      expect(query.get('agent_profile_id')).toBe(APRF_A);
      expect(query.get('include_subagents')).toBe('true');
      expect(query.get('include_archived')).toBe('true');
      expect(query.get('activity_state')).toBe('idle');
      expect(query.get('sort')).toBe('-updated_at');
      expect(query.get('cursor')).toBe('cur_in');
      expect(query.get('limit')).toBe('100');
      return jsonResponse({ data: [AGENT], next_cursor: 'agents_next' });
    });
    const harness = createAgentHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute(
      {
        orgId: ORG_B,
        projectId: PROJ_B,
        name: 'Build*',
        agentProfileId: APRF_A,
        includeSubagents: true,
        includeArchived: true,
        activityState: 'idle',
        sort: '-updated_at',
        cursor: 'cur_in',
        limit: 100,
      },
      execFor(),
    );
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_B,
      projectId: PROJ_B,
      scope: 'agents',
      agents: [
        {
          id: AGT_A,
          name: 'Builder',
          state: 'active',
          activityState: 'waiting_on_interaction',
          lastActivityAt: UPDATED,
          agentProfileId: APRF_A,
          createdAt: CREATED,
          updatedAt: UPDATED,
        },
      ],
      nextCursor: 'agents_next',
    });
  });

  it('implies include_archived when activityState is archived and includeArchived is omitted', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute({ activityState: 'archived' }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const { pathname, query } = pathAndQuery(requests[0]!);
    expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
    expect(query.get('include_archived')).toBe('true');
    expect(query.get('activity_state')).toBe('archived');
  });

  it('does not override explicit includeArchived: false when activityState is archived', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute(
      { activityState: 'archived', includeArchived: false },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    const { query } = pathAndQuery(requests[0]!);
    expect(query.get('include_archived')).toBe('false');
    expect(query.get('include_archived')).not.toBe('true');
    expect(query.get('activity_state')).toBe('archived');
  });

  it('uses configured default org and project IDs and omits absent query params', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
      expect(query.get('cursor')).toBeNull();
      expect(query.get('limit')).toBeNull();
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({
      orgId: ORG_A,
      projectId: PROJ_A,
      scope: 'agents',
      agents: [],
      nextCursor: null,
    });
    expect(requests).toHaveLength(1);
  });

  it('lists direct subagents when parentAgentId is set and accepts includeSubagents: true as a redundant no-op', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/subagents`);
      expect([...query.keys()].sort()).toEqual(['cursor', 'limit']);
      expect(query.get('limit')).toBe('10');
      expect(query.get('cursor')).toBe('sub_cursor');
      for (const forbidden of [
        'include_subagents',
        'name',
        'agent_profile_id',
        'include_archived',
        'activity_state',
        'sort',
        'include_usage',
      ]) {
        expect(query.get(forbidden), `${forbidden} must not reach subagent wire query`).toBeNull();
      }
      return jsonResponse({ data: [SUBAGENT_NODE], next_cursor: null });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute(
      { parentAgentId: AGT_A, includeSubagents: true, cursor: 'sub_cursor', limit: 10 },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      scope: 'subagents',
      agents: [
        {
          id: AGT_SUB,
          name: 'Worker',
          state: 'active',
          activityState: 'running',
          lastActivityAt: UPDATED,
          parentAgentId: AGT_A,
          agentProfileId: APRF_A,
          subagentKey: 'worker',
          hasSubagents: false,
          createdAt: CREATED,
          updatedAt: UPDATED,
        },
      ],
      nextCursor: null,
    });
  });

  it('rejects includeSubagents: false with parentAgentId before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [SUBAGENT_NODE], next_cursor: null }),
    );
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_agents')!;

    await expect(
      tool.execute({ parentAgentId: AGT_A, includeSubagents: false }, execFor()),
    ).rejects.toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
      message:
        "includeSubagents: false contradicts listing a parent agent's subagents; omit includeSubagents or pass true.",
    });
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects non-boolean includeSubagents with parentAgentId before credentials or network without echoing input', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [SUBAGENT_NODE], next_cursor: null }),
    );
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_agents')!;

    for (const malformed of ['sentinel-includeSubagents-no-echo', 1, null]) {
      let caught: unknown;
      try {
        await tool.execute(
          { parentAgentId: AGT_A, includeSubagents: malformed } as never,
          execFor(),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught, String(malformed)).toBeInstanceOf(Error);
      expect((caught as Error).name, String(malformed)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
      expect((caught as Error).message).not.toContain('sentinel-includeSubagents-no-echo');
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects every other unsupported filter with parentAgentId before credentials or network', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['name', { name: 'Build*' }],
      ['agentProfileId', { agentProfileId: APRF_A }],
      ['includeArchived', { includeArchived: true }],
      ['activityState', { activityState: 'idle' }],
      ['sort', { sort: '-updated_at' }],
      ['includeUsage', { includeUsage: true }],
    ];
    for (const [filter, args] of cases) {
      const { fetchImpl, spy } = createRecordingFetch(() =>
        jsonResponse({ data: [SUBAGENT_NODE], next_cursor: null }),
      );
      const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
      const tool = harness.byName.get('omnara_list_agents')!;
      await expect(
        tool.execute({ parentAgentId: AGT_A, ...args } as never, execFor()),
      ).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
        message: `${filter} cannot be used with parentAgentId; subagent listings support only cursor and limit.`,
      });
      expect(spy, `${filter} must not reach network`).not.toHaveBeenCalled();
      expect(harness.fake.spies.resolve, `${filter} must not resolve credentials`).not.toHaveBeenCalled();
    }
  });

  it('passes includeSubagents true and false through as include_subagents without parentAgentId', async () => {
    for (const value of [true, false]) {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQuery(request);
        expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
        expect([...query.keys()]).toEqual(['include_subagents']);
        expect(query.get('include_subagents')).toBe(String(value));
        return jsonResponse({ data: [], next_cursor: null });
      });
      const harness = createAgentHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_list_agents')!;
      const result = await tool.execute({ includeSubagents: value }, execFor());
      validateOutput(tool, result);
      expect(requests).toHaveLength(1);
      expect(result).toMatchObject({ scope: 'agents', agents: [] });
    }
  });

  it('renders archivedAt on archived rows while leaving active rows byte-identical', async () => {
    const archivedAgent = {
      ...AGENT,
      id: AGT_B,
      name: 'Archivist',
      state: 'archived' as const,
      activity: undefined,
      archived_at: ARCHIVED,
    };
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: [archivedAgent, AGENT], next_cursor: null }),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute({ includeArchived: true }, execFor());
    validateOutput(tool, result);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toBe(
      [
        `Agents (2) in project ${PROJ_A} [agents]:`,
        `- Archivist (${AGT_B}) — archived ${ARCHIVED}`,
        `- Builder (${AGT_A}) — active / waiting_on_interaction`,
      ].join('\n'),
    );

    // 156 = header + archived row + "\n[truncated]": the archived row and its
    // timestamp survive inside the kept prefix; the later active row is dropped.
    const budgetTool = createAgentHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 156,
      }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_list_agents')!;
    const budgeted = renderText(budgetTool, {}, result, 156);
    expect(budgeted).toBe(
      [
        `Agents (2) in project ${PROJ_A} [agents]:`,
        `- Archivist (${AGT_B}) — archived ${ARCHIVED}`,
        '[truncated]',
      ].join('\n'),
    );
  });

  it('keeps the inline archived suffix when archivedAt is set without an archived state', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [{ ...AGENT, activity: undefined, archived_at: ARCHIVED }],
        next_cursor: null,
      }),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute({ includeArchived: true }, execFor());
    validateOutput(tool, result);
    const text = renderText(tool, {}, result, harness.config.maxRenderTextChars);
    expect(text).toBe(
      [
        `Agents (1) in project ${PROJ_A} [agents]:`,
        `- Builder (${AGT_A}) — active · archived ${ARCHIVED}`,
      ].join('\n'),
    );
  });

  it('rejects out-of-range page limits before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_agents')!;

    for (const limit of [0, 101]) {
      await expect(tool.execute({ limit }, execFor())).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('normalizes and redacts API failures while preserving status and code', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `upstream echoed Bearer ${PAT}`, code: 'forbidden' }, 403),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_agents')!;

    let caught: unknown;
    try {
      await tool.execute({}, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 403, code: 'forbidden' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
  });

  it('redacts agent names echoed from the API and bounds rendered text', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [{ ...AGENT, name: `Builder ${PAT}` }],
        next_cursor: 'agents_next',
      }),
    );
    const stored = { value: PAT, source: 'env' };
    const harness = createAgentHarness({ stored, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_list_agents')!;

    const result = await tool.execute({}, execFor());
    validateOutput(tool, result);
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);

    const tightTool = createAgentHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxRenderTextChars: 80,
      }),
      stored,
      deps: { fetch: fetchImpl },
    }).byName.get('omnara_list_agents')!;
    const truncated = renderText(tightTool, {}, result, 80);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated).toContain('[truncated]');
    expect(truncated).not.toContain(PAT);

    const full = renderText(tool, {}, result, 4_096);
    expect(full).toContain('Builder');
    expect(full).toContain(AGT_A);
    expect(full).toContain('agents_next');
    expect(full).not.toContain('|');

    const raw = {
      orgId: ORG_A,
      projectId: PROJ_A,
      scope: 'agents',
      agents: [
        {
          id: AGT_A,
          name: `Leaked ${PAT}`,
          state: 'active',
          createdAt: CREATED,
          updatedAt: UPDATED,
        },
      ],
      nextCursor: null,
    };
    const rawText = renderText(tool, {}, raw, 4_096);
    expect(rawText).toContain('[REDACTED]');
    expect(rawText).not.toContain(PAT);
  });
});

describe('omnara_get_agent tool', () => {
  it('maps agent details and pending interaction counts without a usage request', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}`);
      return jsonResponse({
        agent: AGENT,
        managed: false,
        machine_ids: [MCH_1, MCH_2],
        mcp_connections: [],
      });
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_get_agent')!;

    const result = await tool.execute({ agentId: AGT_A }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      managed: false,
      machineCount: 2,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'active',
      agentProfileId: APRF_A,
      modelProvider: 'anthropic',
      modelName: 'claude-sonnet',
      createdAt: CREATED,
      updatedAt: UPDATED,
      activity: {
        state: 'waiting_on_interaction',
        lastActivityAt: UPDATED,
        openQuestions: 1,
        openPermissionRequests: 2,
        runningProcesses: 1,
        workingSubagents: 2,
      },
    });
  });

  it('includes bounded usage totals only when includeUsage is requested', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/usage')) return jsonResponse(USAGE_REPORT);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}`);
      return jsonResponse({
        agent: AGENT,
        managed: false,
        machine_ids: [],
        mcp_connections: [],
      });
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_get_agent')!;

    const result = await tool.execute({ agentId: AGT_A, includeUsage: true }, execFor());
    validateOutput(tool, result);
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/usage`,
    ]);
    expect((result as { usage?: unknown }).usage).toEqual({
      modelCalls: 3,
      inputTokens: 100,
      outputTokens: 50,
      effectiveUsd: '0.12',
    });
  });

  it('reports normalized redacted 404 errors', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `missing agent Bearer ${PAT}`, code: 'not_found' }, 404),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_get_agent')!;

    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
  });

  it('renders agent state, interactions, usage, and redacts secrets', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/usage')) return jsonResponse(USAGE_REPORT);
      return jsonResponse({
        agent: { ...AGENT, name: `Builder ${PAT}` },
        managed: false,
        machine_ids: [],
        mcp_connections: [],
      });
    });
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxRenderTextChars: 4_096,
    });
    const harness = createAgentHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_get_agent')!;

    const result = await tool.execute({ agentId: AGT_A, includeUsage: true }, execFor());
    validateOutput(tool, result);
    expect(JSON.stringify(result)).not.toContain(PAT);

    const text = renderText(tool, { agentId: AGT_A }, result, 4_096);
    expect(text).toContain(AGT_A);
    expect(text).toContain('waiting_on_interaction');
    expect(text).toMatch(/open interactions: 1 question/i);
    expect(text).toMatch(/2 permission/i);
    expect(text).toMatch(/3 model calls/i);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);

    const tight = createAgentHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 40 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tightText = renderText(tight.byName.get('omnara_get_agent')!, {}, result, 40);
    expect(tightText.length).toBeLessThanOrEqual(40);
    expect(tightText).toContain('[truncated]');
  });
});

describe('omnara_launch_agent tool', () => {
  it('sends the caller idempotencyKey verbatim as a per-call header and maps the launched agent', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        {
          agent: AGENT,
          agent_config: AGENT_CONFIG,
          machine_bindings: [],
          agent_input: { ...AGENT_INPUT, input_idempotency_key: 'retry-launch-1' },
        },
        201,
      ),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;

    const result = await tool.execute(
      { profile: APRF_A, name: 'Worker', message: 'Hello', idempotencyKey: 'retry-launch-1' },
      execFor(),
    );
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
    expect(requests[0]?.headers.get('Idempotency-Key')).toBe('retry-launch-1');
    expect(await requests[0]!.json()).toEqual({
      profile: APRF_A,
      name: 'Worker',
      message: 'Hello',
    });
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'active',
      agentProfileId: APRF_A,
      createdAt: CREATED,
      updatedAt: UPDATED,
      inputId: AIN_A,
      agentConfigId: ACFG_A,
      idempotencyKey: 'retry-launch-1',
      replayed: false,
    });
  });

  it('returns the same stable agent on retry with the same caller key and marks the replay', async () => {
    let calls = 0;
    const { fetchImpl, requests } = createRecordingFetch(() => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(
          {
            agent: AGENT,
            agent_config: AGENT_CONFIG,
            machine_bindings: [],
            agent_input: { ...AGENT_INPUT, input_idempotency_key: 'retry-same' },
          },
          201,
        );
      }
      return jsonResponse({ agent: AGENT }, 200);
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;
    const args = { profile: APRF_A, message: 'Hello', idempotencyKey: 'retry-same' };

    const first = await tool.execute(args, execFor());
    const second = await tool.execute(args, execFor());
    validateOutput(tool, first);
    validateOutput(tool, second);

    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.headers.get('Idempotency-Key'))).toEqual([
      'retry-same',
      'retry-same',
    ]);
    expect(await requests[0]!.json()).toEqual(await requests[1]!.json());
    expect(first).toMatchObject({ agentId: AGT_A, idempotencyKey: 'retry-same', replayed: false });
    expect(second).toMatchObject({ agentId: AGT_A, idempotencyKey: 'retry-same', replayed: true });
    expect('inputId' in (second as object)).toBe(false);
  });

  it('generates a distinct per-call idempotency key when the caller omits one', async () => {
    const keys = ['auto-launch-1', 'auto-launch-2'];
    let index = 0;
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ agent: AGENT }, 200),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: fetchImpl,
        generateIdempotencyKey: () => keys[index++] ?? 'overflow-key',
      },
    });
    const tool = harness.byName.get('omnara_launch_agent')!;

    const first = await tool.execute({ profile: APRF_A }, execFor());
    const second = await tool.execute({ profile: APRF_A }, execFor());
    validateOutput(tool, first);
    validateOutput(tool, second);

    expect(requests.map((request) => request.headers.get('Idempotency-Key'))).toEqual(keys);
    expect(first).toMatchObject({ idempotencyKey: 'auto-launch-1', replayed: true });
    expect(second).toMatchObject({ idempotencyKey: 'auto-launch-2', replayed: true });
    expect((first as { idempotencyKey: string }).idempotencyKey).not.toBe(
      (second as { idempotencyKey: string }).idempotencyKey,
    );
  });

  it('defaults to unique dsh-omnara idempotency keys from the service', () => {
    const service = new OmnaraService(testConfig());
    const first = service.nextIdempotencyKey();
    const second = service.nextIdempotencyKey();
    expect(first).toMatch(/^dsh-omnara-/);
    expect(first.length).toBeLessThanOrEqual(255);
    expect(first).not.toBe(second);
  });

  it('rejects empty or over-long caller idempotency keys before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({ agent: AGENT }, 200));
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;

    for (const key of ['', 'k'.repeat(256)]) {
      await expect(
        tool.execute({ profile: APRF_A, idempotencyKey: key }, execFor()),
      ).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    expect(spy).not.toHaveBeenCalled();

    const maxKey = 'k'.repeat(255);
    const result = await tool.execute({ profile: APRF_A, idempotencyKey: maxKey }, execFor());
    expect(result).toMatchObject({ idempotencyKey: maxKey });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('normalizes idempotency conflicts and redacts echoed bearer tokens', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        { error: `idempotency conflict Bearer ${PAT}`, code: 'idempotency_key_conflict' },
        409,
      ),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;

    let caught: unknown;
    try {
      await tool.execute({ profile: APRF_A, idempotencyKey: 'k1' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraApiError',
      status: 409,
      code: 'idempotency_key_conflict',
    });
    const message = (caught as Error).message;
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
    expect(message).toMatch(/idempotencyKey|original request/i);
    expect(requests).toHaveLength(1);
  });

  it('rejects missing or mutually exclusive launch sources before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}, 500));
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;
    await expect(tool.execute({}, execFor())).rejects.toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
    await expect(
      tool.execute({ profile: APRF_A, config: ACFG_A }, execFor()),
    ).rejects.toThrow(/mutually exclusive/i);
    await expect(
      tool.execute(
        {
          profile: APRF_A,
          configSource: { source: 'instruction: hi\nmodel: {}\n', sourceFormat: 'yaml' },
        },
        execFor(),
      ),
    ).rejects.toThrow(/mutually exclusive/i);
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });
});

describe('omnara_send_message tool', () => {
  it('sends content blocks with per-call idempotency key and stable input identifiers', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        {
          agent_input: {
            ...AGENT_INPUT,
            delivery_mode: 'steering',
            input_idempotency_key: 'retry-send-1',
          },
        },
        201,
      ),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_send_message')!;

    const result = await tool.execute(
      {
        agentId: AGT_A,
        message: 'ping',
        deliveryMode: 'steering',
        idempotencyKey: 'retry-send-1',
      },
      execFor(),
    );
    validateOutput(tool, result);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs`,
    );
    expect(requests[0]?.headers.get('Idempotency-Key')).toBe('retry-send-1');
    expect(await requests[0]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'ping' }],
      delivery_mode: 'steering',
    });
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      inputId: AIN_A,
      inputState: 'received',
      deliveryMode: 'steering',
      queuedAt: CREATED,
      idempotencyKey: 'retry-send-1',
      replayed: false,
    });
    expect('sequence' in (result as object)).toBe(false);
  });

  it('omits delivery_mode when not requested and generates a per-call key when omitted', async () => {
    const keys = ['auto-send-1', 'auto-send-2'];
    let index = 0;
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ agent_input: AGENT_INPUT }, 201),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl, generateIdempotencyKey: () => keys[index++] ?? 'overflow' },
    });
    const tool = harness.byName.get('omnara_send_message')!;

    await tool.execute({ agentId: AGT_A, message: 'one' }, execFor());
    await tool.execute({ agentId: AGT_A, message: 'two' }, execFor());

    expect(requests.map((request) => request.headers.get('Idempotency-Key'))).toEqual(keys);
    expect(await requests[0]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'one' }],
    });
    expect(await requests[1]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'two' }],
    });
  });

  it('never double-sends when retried with the same caller key and reports the replay', async () => {
    const seenKeys = new Set<string>();
    let serverCreates = 0;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const key = request.headers.get('Idempotency-Key') ?? '';
      if (seenKeys.has(key)) {
        return jsonResponse({ agent_input: { ...AGENT_INPUT, input_idempotency_key: key } }, 200);
      }
      seenKeys.add(key);
      serverCreates += 1;
      return jsonResponse(
        { agent_input: { ...AGENT_INPUT, input_idempotency_key: key } },
        201,
      );
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_send_message')!;
    const args = { agentId: AGT_A, message: 'hello', idempotencyKey: 'retry-send-same' };

    const first = await tool.execute(args, execFor());
    const second = await tool.execute(args, execFor());
    validateOutput(tool, first);
    validateOutput(tool, second);

    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.headers.get('Idempotency-Key'))).toEqual([
      'retry-send-same',
      'retry-send-same',
    ]);
    expect(serverCreates).toBe(1);
    expect(first).toMatchObject({ inputId: AIN_A, idempotencyKey: 'retry-send-same', replayed: false });
    expect(second).toMatchObject({ inputId: AIN_A, idempotencyKey: 'retry-send-same', replayed: true });
  });

  it('rejects invalid idempotency keys and missing arguments before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ agent_input: AGENT_INPUT }, 201),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_send_message')!;

    await expect(
      tool.execute({ agentId: AGT_A, message: 'x', idempotencyKey: '' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError' });
    await expect(tool.execute({ agentId: AGT_A }, execFor())).rejects.toThrow(/invalid arguments/i);
    await expect(tool.execute({ message: 'x' }, execFor())).rejects.toThrow(/invalid arguments/i);
    expect(spy).not.toHaveBeenCalled();
  });

  it('normalizes send conflicts with redacted hints', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: `state conflict Bearer ${PAT}`, code: 'state_transition_conflict' },
        409,
      ),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_send_message')!;

    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A, message: 'x', idempotencyKey: 'k2' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 409 });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
    expect((caught as Error).message).toMatch(/terminal state|omnara_get_agent/i);
  });
});

describe('omnara_cancel_agent tool', () => {
  it('cancels the running agent and maps the durable cancel response', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/cancel`);
      return jsonResponse({
        event: null,
        runtime_cancel_requested: true,
        affected: true,
      });
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cancel_agent')!;

    const result = await tool.execute({ agentId: AGT_A }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      target: 'agent',
      runtimeCancelRequested: true,
      affected: true,
    });
    const text = renderText(tool, { agentId: AGT_A }, result, harness.config.maxRenderTextChars);
    expect(text).toContain(AGT_A);
    expect(text).toMatch(/affected: true/i);
  });

  it('cancels a queued backlog input when inputId is supplied', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/inputs/${AIN_A}/cancel`,
      );
      return jsonResponse({ ok: true });
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cancel_agent')!;

    const result = await tool.execute({ agentId: AGT_A, inputId: AIN_A }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      target: 'backlog_input',
      inputId: AIN_A,
      ok: true,
    });
    const text = renderText(tool, { agentId: AGT_A, inputId: AIN_A }, result, 4_096);
    expect(text).toContain(AIN_A);
    expect(text).toMatch(/canceled/i);
  });

  it('normalizes already-terminal conflicts and 500 failures as redacted errors', async () => {
    for (const [status, code, hint] of [
      [409, 'state_transition_conflict', /terminal state|omnara_get_agent/i],
      [500, 'internal_error', null],
    ] as const) {
      const { fetchImpl, requests } = createRecordingFetch(() =>
        jsonResponse({ error: `failure Bearer ${PAT}`, code }, status),
      );
      const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
      const tool = harness.byName.get('omnara_cancel_agent')!;

      let caught: unknown;
      try {
        await tool.execute({ agentId: AGT_A }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ name: 'OmnaraApiError', status, code });
      const message = (caught as Error).message;
      expect(message).toContain('[REDACTED]');
      expect(message).not.toContain(PAT);
      if (hint) expect(message).toMatch(hint);
      expect(requests).toHaveLength(1);
    }
  });
});

describe('omnara_archive_agent tool', () => {
  it('archives the agent and maps the archived state', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/archive`);
      return jsonResponse({
        agent: { ...AGENT, state: 'archived', archived_at: ARCHIVED },
      });
    });
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_archive_agent')!;

    const result = await tool.execute({ agentId: AGT_A }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'archived',
      archivedAt: ARCHIVED,
    });
    const text = renderText(tool, { agentId: AGT_A }, result, harness.config.maxRenderTextChars);
    expect(text).toContain(AGT_A);
    expect(text).toMatch(/archived/i);
  });

  it('normalizes and redacts 403 failures', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `forbidden Bearer ${PAT}`, code: 'forbidden' }, 403),
    );
    const harness = createAgentHarness({ stored: { value: PAT, source: 'env' }, deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_archive_agent')!;

    let caught: unknown;
    try {
      await tool.execute({ agentId: AGT_A }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 403, code: 'forbidden' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
  });
});

describe('agent tools credential and project resolution', () => {
  it('fails every agent tool with a typed not-authenticated error when no credential is stored', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });

    for (const [name, tool] of harness.byName) {
      let caught: unknown;
      try {
        await tool.execute(VALID_ARGS[name] as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, name).toMatchObject({
        name: 'OmnaraNotAuthenticatedError',
        code: 'omnara_not_authenticated',
      });
      expect((caught as Error).message, name).toMatch(/omnara_login_start/);
    }
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(7);
    expect(spy).not.toHaveBeenCalled();
  });

  it('re-resolves credentials per call for agent reads and mutations', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/archive')) {
        return jsonResponse({ agent: { ...AGENT, state: 'archived', archived_at: ARCHIVED } });
      }
      return jsonResponse({
        agent: AGENT,
        managed: false,
        machine_ids: [],
        mcp_connections: [],
      });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const getTool = harness.byName.get('omnara_get_agent')!;
    const archiveTool = harness.byName.get('omnara_archive_agent')!;

    await getTool.execute({ agentId: AGT_A }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await getTool.execute({ agentId: AGT_A }, execFor());
    await archiveTool.execute({ agentId: AGT_A }, execFor());

    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(3);
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
      `Bearer ${PAT2}`,
    ]);
  });

  it('requires a project ID for all agent tools and reports a typed actionable error', async () => {
    const { fetchImpl, spy, requests } = createRecordingFetch((request) => {
      if (new URL(request.url).pathname.endsWith('/projects')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse({});
    });
    const harness = createAgentHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });

    for (const [name, tool] of harness.byName) {
      let caught: unknown;
      try {
        await tool.execute(VALID_ARGS[name] as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, name).toMatchObject({
        name: 'OmnaraMissingIdError',
        code: 'omnara_missing_project_id',
      });
      const message = (caught as Error).message;
      expect(message, name).toMatch(/projectId/);
      expect(message, name).toMatch(/defaultProjectId/);
      expect(message, name).toMatch(/omnara_list_projects/);
      expect(message, name).not.toContain(PAT);
    }
    // Auto-selection probes visible projects before failing with zero visible.
    expect(spy).toHaveBeenCalledTimes(harness.byName.size);
    for (const request of requests) {
      expect(new URL(request.url).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
    }
  });
});

describe('agent tool output schemas are strict', () => {
  it('rejects unexpected secret-like fields on every agent tool output', () => {
    const harness = createAgentHarness();
    const byName = harness.byName;

    const agents = {
      orgId: ORG_A,
      projectId: PROJ_A,
      scope: 'agents',
      agents: [
        {
          id: AGT_A,
          name: 'Builder',
          state: 'active',
          createdAt: CREATED,
          updatedAt: UPDATED,
        },
      ],
      nextCursor: null,
    };
    const agent = {
      orgId: ORG_A,
      projectId: PROJ_A,
      managed: false,
      machineCount: 0,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'active',
      createdAt: CREATED,
      updatedAt: UPDATED,
      activity: {
        openQuestions: 0,
        openPermissionRequests: 0,
        runningProcesses: 0,
        workingSubagents: 0,
      },
    };
    const launched = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'active',
      createdAt: CREATED,
      updatedAt: UPDATED,
      idempotencyKey: 'k',
      replayed: false,
    };
    const sent = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      inputId: AIN_A,
      inputState: 'received',
      deliveryMode: 'queued',
      queuedAt: CREATED,
      idempotencyKey: 'k',
      replayed: false,
    };
    const cancelAgent = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      target: 'agent',
      runtimeCancelRequested: true,
      affected: true,
    };
    const cancelInput = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      target: 'backlog_input',
      inputId: AIN_A,
      ok: true,
    };
    const archived = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'archived',
      archivedAt: ARCHIVED,
    };

    const cases: Array<[string, unknown]> = [
      ['omnara_list_agents', agents],
      ['omnara_get_agent', agent],
      ['omnara_launch_agent', launched],
      ['omnara_send_message', sent],
      ['omnara_cancel_agent', cancelAgent],
      ['omnara_cancel_agent', cancelInput],
      ['omnara_archive_agent', archived],
    ];
    for (const [name, valid] of cases) {
      const tool = byName.get(name)!;
      expect(validateJsonSchemaValue(tool.output.schema, valid), name).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...(valid as object), token: PAT }).length,
        `${name} must reject token`,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...(valid as object), secret: PAT }).length,
        `${name} must reject secret`,
      ).toBeGreaterThan(0);
    }

    expect(
      validateJsonSchemaValue(
        byName.get('omnara_get_agent')!.output.schema,
        { ...agent, activity: { ...agent.activity, token: PAT } },
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateJsonSchemaValue(byName.get('omnara_launch_agent')!.output.schema, {
        orgId: ORG_A,
        projectId: PROJ_A,
      }).length,
    ).toBeGreaterThan(0);
  });

  it('bounds and redacts every agent tool render projection', () => {
    const harness = createAgentHarness();
    const cases: Array<[string, unknown]> = [
      [
        'omnara_list_agents',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          scope: 'agents',
          agents: [
            {
              id: AGT_A,
              name: `Builder ${PAT}`,
              state: 'active',
              createdAt: CREATED,
              updatedAt: UPDATED,
            },
          ],
          nextCursor: null,
        },
      ],
      [
        'omnara_get_agent',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          managed: false,
          machineCount: 0,
          agentId: AGT_A,
          agentName: `Builder ${PAT}`,
          agentState: 'active',
          createdAt: CREATED,
          updatedAt: UPDATED,
          activity: {
            openQuestions: 0,
            openPermissionRequests: 0,
            runningProcesses: 0,
            workingSubagents: 0,
          },
        },
      ],
      [
        'omnara_launch_agent',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          agentId: AGT_A,
          agentName: `Builder ${PAT}`,
          agentState: 'active',
          createdAt: CREATED,
          updatedAt: UPDATED,
          idempotencyKey: 'k',
          replayed: false,
        },
      ],
      [
        'omnara_send_message',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          agentId: AGT_A,
          inputId: AIN_A,
          inputState: 'received',
          deliveryMode: 'queued',
          queuedAt: CREATED,
          idempotencyKey: `key ${PAT}`,
          replayed: false,
        },
      ],
      [
        'omnara_cancel_agent',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          agentId: AGT_A,
          target: 'agent',
          runtimeCancelRequested: true,
          affected: true,
        },
      ],
      [
        'omnara_archive_agent',
        {
          orgId: ORG_A,
          projectId: PROJ_A,
          agentId: AGT_A,
          agentName: `Builder ${PAT}`,
          agentState: 'archived',
          archivedAt: ARCHIVED,
        },
      ],
    ];

    const tightHarness = createAgentHarness({ config: Config({ maxRenderTextChars: 24 }) });
    for (const [name, value] of cases) {
      const tool = harness.byName.get(name)!;
      const args = VALID_ARGS[name];
      const text = renderText(tool, args, value, 4_096);
      expect(text, name).not.toContain(PAT);
      expect(text, name).not.toContain('|');
      const tightTool = tightHarness.byName.get(name)!;
      const tight = renderText(tightTool, args, value, 24);
      expect(tight.length, name).toBeLessThanOrEqual(24);
    }
  });
});

describe('agent tools per-call credentials, abort, and echo redaction', () => {
  it('re-resolves credentials on every call for all seven agent tools', async () => {
    const handler = (request: Request): Response => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/archive')) {
        return jsonResponse({ agent: { ...AGENT, state: 'archived', archived_at: ARCHIVED } });
      }
      if (pathname.endsWith('/cancel')) {
        return jsonResponse({ event: null, runtime_cancel_requested: true, affected: true });
      }
      if (pathname.endsWith('/inputs/backlog')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (pathname.endsWith('/inputs')) {
        return jsonResponse({ agent_input: AGENT_INPUT }, 201);
      }
      if (request.method === 'POST' && pathname.endsWith('/agents')) {
        return jsonResponse({ agent: AGENT }, 200);
      }
      if (pathname.endsWith(`/agents/${AGT_A}`)) {
        return jsonResponse({
          agent: AGENT,
          managed: false,
          machine_ids: [],
          mcp_connections: [],
        });
      }
      if (pathname.endsWith('/agents')) {
        return jsonResponse({ data: [AGENT], next_cursor: null });
      }
      throw new Error(`unexpected ${request.method} ${pathname}`);
    };

    for (const [name, args] of Object.entries(VALID_ARGS)) {
      const { fetchImpl, requests } = createRecordingFetch(handler);
      const harness = createAgentHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get(name)!;
      await tool.execute(args as never, execFor());
      harness.fake.setStored({ value: PAT2, source: 'file' });
      await tool.execute(args as never, execFor());

      expect(harness.fake.spies.resolve, name).toHaveBeenCalledTimes(2);
      expect(
        requests.map((request) => request.headers.get('authorization')),
        name,
      ).toEqual([`Bearer ${PAT}`, `Bearer ${PAT2}`]);
    }
  });

  it('rejects pre-aborted executions for all agent tools before credential resolution or requests', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const controller = new AbortController();
    controller.abort();

    for (const [name, tool] of harness.byName) {
      await expect(
        tool.execute(VALID_ARGS[name] as never, execFor(controller.signal)),
        name,
      ).rejects.toMatchObject({ name: 'AbortError' });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('redacts secrets echoed in mutation responses and caller idempotency keys', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/archive')) {
        return jsonResponse({
          agent: { ...AGENT, name: `Archived ${PAT}`, state: 'archived', archived_at: ARCHIVED },
        });
      }
      if (pathname.endsWith('/inputs/backlog')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (pathname.endsWith('/inputs')) {
        return jsonResponse({ agent_input: AGENT_INPUT }, 201);
      }
      return jsonResponse(
        {
          agent: AGENT,
          agent_config: AGENT_CONFIG,
          machine_bindings: [],
          agent_input: AGENT_INPUT,
        },
        201,
      );
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });

    const launch = await harness.byName.get('omnara_launch_agent')!.execute(
      { profile: APRF_A, name: `Launched ${PAT}`, idempotencyKey: `key-${PAT}` },
      execFor(),
    );
    const send = await harness.byName.get('omnara_send_message')!.execute(
      { agentId: AGT_A, message: 'x', idempotencyKey: PAT },
      execFor(),
    );
    const archive = await harness.byName.get('omnara_archive_agent')!.execute(
      { agentId: AGT_A },
      execFor(),
    );

    const launchTool = harness.byName.get('omnara_launch_agent')!;
    const sendTool = harness.byName.get('omnara_send_message')!;
    const archiveTool = harness.byName.get('omnara_archive_agent')!;
    for (const [tool, args, result] of [
      [launchTool, { profile: APRF_A }, launch],
      [sendTool, { agentId: AGT_A, message: 'x' }, send],
      [archiveTool, { agentId: AGT_A }, archive],
    ] as const) {
      validateOutput(tool, result);
      const serialized = JSON.stringify(result);
      expect(serialized).toContain('[REDACTED]');
      expect(serialized).not.toContain(PAT);
      const text = renderText(tool, args, result, 4_096);
      expect(text).toContain('[REDACTED]');
      expect(text).not.toContain(PAT);
    }
  });
});


describe('agent tools in-flight abort and cursor boundaries', () => {
  it('forwards exec.signal so in-flight requests abort with AbortError for every agent tool', async () => {
    for (const [name, args] of Object.entries(VALID_ARGS)) {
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
      const harness = createAgentHarness({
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
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents`);
      expect(query.get('cursor')).toBe(maxCursor);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;
    for (const cursor of ['', '   ', 'c'.repeat(1025)]) {
      await expect(tool.execute({ cursor }, execFor())).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    expect(spy).not.toHaveBeenCalled();

    const result = await tool.execute({ cursor: maxCursor }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});


describe('agent tools input validation and managed flag', () => {
  it('reports managed agents as managed: true', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ agent: AGENT, managed: true, machine_ids: [], mcp_connections: [] }),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_get_agent')!;
    const result = await tool.execute({ agentId: AGT_A }, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({ managed: true, agentId: AGT_A });
  });

  it('rejects explicit blank IDs for every agent tool before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['omnara_list_agents', { orgId: '' }, /orgId/],
      ['omnara_list_agents', { projectId: '' }, /projectId/],
      ['omnara_list_agents', { projectId: '   ' }, /projectId/],
      ['omnara_list_agents', { parentAgentId: '   ' }, /parentAgentId/],
      ['omnara_get_agent', { agentId: '' }, /agentId/],
      ['omnara_launch_agent', { profile: '  ' }, /profile/],
      ['omnara_send_message', { agentId: '   ', message: 'hi' }, /agentId/],
      ['omnara_cancel_agent', { agentId: AGT_A, inputId: '' }, /inputId/],
      ['omnara_archive_agent', { agentId: '' }, /agentId/],
    ];
    for (const [name, override, label] of cases) {
      const args = {
        ...(VALID_ARGS[name] as Record<string, unknown>),
        ...override,
      };
      let caught: unknown;
      try {
        await harness.byName.get(name)!.execute(args as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, name).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((caught as Error).message, name).toMatch(
        /must not be empty or whitespace/,
      );
      expect((caught as Error).message, name).toMatch(label);
    }
    expect(spy).not.toHaveBeenCalled();
  });
});


describe('v0.5.0 watch/wait next-step guidance', () => {
  it('renders watch/notify + wait next-step guidance for launch and send and mentions it in descriptions', () => {
    const harness = createAgentHarness();
    const launchTool = harness.byName.get('omnara_launch_agent')!;
    const sendTool = harness.byName.get('omnara_send_message')!;
    for (const tool of [launchTool, sendTool]) {
      expect(tool.description).toMatch(/watch\/notify \+ wait/i);
      expect(tool.description).toMatch(/sleep\/poll/i);
    }
    const launch = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentName: 'Builder',
      agentState: 'active',
      createdAt: CREATED,
      updatedAt: UPDATED,
      idempotencyKey: 'k',
      replayed: false,
    };
    const send = {
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      inputId: AIN_A,
      inputState: 'received',
      deliveryMode: 'queued',
      queuedAt: CREATED,
      idempotencyKey: 'k',
      replayed: false,
    };
    for (const [tool, args, value] of [
      [launchTool, { profile: APRF_A }, launch],
      [sendTool, { agentId: AGT_A, message: 'hi' }, send],
    ] as const) {
      const text = renderText(tool, args, value, 4_096);
      expect(text).toContain(
        `Next: call omnara_watch_agent(action: "start", agentId: "${AGT_A}", notify: "followup") to wake on reply, or omnara_wait_for_update if watching — do not sleep/poll with bash.`,
      );
    }
    harness.dispose();
  });
});


describe('v0.7.0 omnara_send_message scheduling and cancelOpenInteractions', () => {
  it('maps scheduledFor to scheduled_for and returns the server scheduled timestamp', async () => {
    const scheduledFor = new Date(Date.now() + 3_600_000).toISOString();
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        {
          agent_input: {
            ...AGENT_INPUT,
            state: 'scheduled',
            scheduled_for: scheduledFor,
          },
        },
        201,
      ),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_send_message')!;
    const result = await tool.execute(
      { agentId: AGT_A, message: 'later', scheduledFor, idempotencyKey: 'sched-1' },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(await requests[0]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'later' }],
      scheduled_for: scheduledFor,
    });
    expect(result).toMatchObject({
      inputState: 'scheduled',
      scheduledFor,
      idempotencyKey: 'sched-1',
      replayed: false,
    });
    const text = renderText(tool, { agentId: AGT_A, message: 'later' }, result, 4_096);
    expect(text).toContain(`Scheduled for: ${scheduledFor}`);
    harness.dispose();
  });

  it('maps cancelOpenInteractions to cancel_open_interactions only for steering sends without scheduledFor', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ agent_input: { ...AGENT_INPUT, delivery_mode: 'steering' } }, 201),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_send_message')!;
    const result = await tool.execute(
      {
        agentId: AGT_A,
        message: 'steer now',
        deliveryMode: 'steering',
        cancelOpenInteractions: true,
        idempotencyKey: 'steer-cancel-1',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(await requests[0]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'steer now' }],
      delivery_mode: 'steering',
      cancel_open_interactions: true,
    });
    const falseResult = await tool.execute(
      {
        agentId: AGT_A,
        message: 'steer false',
        deliveryMode: 'steering',
        cancelOpenInteractions: false,
        idempotencyKey: 'steer-cancel-2',
      },
      execFor(),
    );
    validateOutput(tool, falseResult);
    expect(await requests[1]!.json()).toEqual({
      content_blocks: [{ type: 'text', text: 'steer false' }],
      delivery_mode: 'steering',
      cancel_open_interactions: false,
    });
    harness.dispose();
  });

  it('rejects invalid, past, and over-90-day scheduledFor and invalid cancelOpenInteractions combinations before any request', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ agent_input: AGENT_INPUT }, 201),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_send_message')!;
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const tooFar = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000 + 60_000).toISOString();
    const cases: Array<Record<string, unknown>> = [
      { agentId: AGT_A, message: 'x', scheduledFor: 'tomorrow' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2026-01-01T00:00:00' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2027-01-01T00:00:00' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2099-12-31T23:59:59+24:00' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2026-02-30T00:00:00Z' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2027-02-30T00:00:00Z' },
      { agentId: AGT_A, message: 'x', scheduledFor: '2027-01-01T24:00:00Z' },
      { agentId: AGT_A, message: 'x', scheduledFor: 123 },
      { agentId: AGT_A, message: 'x', scheduledFor: '2020-01-01T00:00:00.000Z' },
      { agentId: AGT_A, message: 'x', scheduledFor: new Date().toISOString() },
      { agentId: AGT_A, message: 'x', scheduledFor: tooFar },
      { agentId: AGT_A, message: 'x', cancelOpenInteractions: 'yes' },
      { agentId: AGT_A, message: 'x', cancelOpenInteractions: true },
      { agentId: AGT_A, message: 'x', deliveryMode: 'queued', cancelOpenInteractions: true },
      { agentId: AGT_A, message: 'x', deliveryMode: 'steering', scheduledFor: future, cancelOpenInteractions: true },
    ];
    for (const args of cases) {
      let caught: unknown;
      try {
        await tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      const failure = caught as Error;
      expect(failure.name, JSON.stringify(args)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
      expect(failure.message).toMatch(/scheduledFor|cancelOpenInteractions/);
      if ('scheduledFor' in args) expect(failure.message).toMatch(/scheduledFor/);
      if ('cancelOpenInteractions' in args) expect(failure.message).toMatch(/cancelOpenInteractions/);
    }
    expect(spy).not.toHaveBeenCalled();
    harness.dispose();
  });
});

describe('v0.8.0 launch config, tools, budgets, initial input, and read additions', () => {
  const CONFIG_WITH_TOOLS = {
    ...AGENT_CONFIG,
    source_format: 'yaml',
    source: 'instruction: Do the work\n',
    compiled_definition: {
      instruction: 'Do the work',
      model: { configured_model_id: MDL_A },
      tools: {
        web_search: { enabled: true, permission: { mode: 'always_allow', parameters: {} } },
        web_fetch: { enabled: true, permission: { mode: 'always_allow', parameters: {} } },
      },
    },
  };

  it('launches from an existing config ID without a profile and reports config/current config IDs', async () => {
    const agent = { ...AGENT, current_config_id: ACFG_A };
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        { agent, agent_config: CONFIG_WITH_TOOLS, machine_bindings: [] },
        201,
      ),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_launch_agent')!;
    const result = await tool.execute({ config: ACFG_A }, execFor());
    validateOutput(tool, result);
    expect(await requests[0]!.json()).toEqual({ config: ACFG_A });
    expect(result).toMatchObject({
      agentId: AGT_A,
      agentConfigId: ACFG_A,
      currentConfigId: ACFG_A,
      agentProfileId: APRF_A,
      replayed: false,
    });
  });

  it('maps configSource, tools, budgets, and text initialInput to exact SDK request fields', async () => {
    const agent = { ...AGENT, current_config_id: ACFG_A };
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        {
          agent,
          agent_config: { ...CONFIG_WITH_TOOLS, source_format: 'yaml' },
          machine_bindings: [],
          agent_input: AGENT_INPUT,
        },
        201,
      ),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_launch_agent')!;
    const result = await tool.execute(
      {
        configSource: { source: 'instruction: Do the work\nmodel: {}\n', sourceFormat: 'yaml' },
        initialInput: { text: 'Start working' },
        tools: {
          int__github__list_issues: {
            enabled: true,
            permission: { mode: 'always_allow', parameters: {} },
          },
          list_interaction_handlers: {},
        },
        budgets: [{ interval: 'month', amountUsd: '25.00' }],
        idempotencyKey: 'launch-v080',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(await requests[0]!.json()).toEqual({
      config_source: {
        source: 'instruction: Do the work\nmodel: {}\n',
        source_format: 'yaml',
      },
      initial_input: { content_blocks: [{ type: 'text', text: 'Start working' }] },
      tools: {
        int__github__list_issues: {
          enabled: true,
          permission: { mode: 'always_allow', parameters: {} },
        },
        list_interaction_handlers: {},
      },
      budgets: [{ interval: 'month', amount_usd: '25.00' }],
    });
    expect(result).toMatchObject({
      agentConfigId: ACFG_A,
      currentConfigId: ACFG_A,
      configSourceFormat: 'yaml',
      toolCount: 2,
      toolNames: ['int__github__list_issues', 'list_interaction_handlers'],
      budgetCount: 1,
      budgetIntervals: ['month'],
      inputId: AIN_A,
    });
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain(`Config: ${ACFG_A} (yaml)`);
    expect(rendered).toContain('Budgets: 1 (month)');
  });

  it('accepts a JSON object source only with sourceFormat json', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse(
        { agent: { ...AGENT, current_config_id: ACFG_A }, agent_config: CONFIG_WITH_TOOLS, machine_bindings: [] },
        201,
      ),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_launch_agent')!;
    const result = await tool.execute(
      { configSource: { source: { instruction: 'Do it', model: {} }, sourceFormat: 'json' } },
      execFor(),
    );
    validateOutput(tool, result);
    expect(await requests[0]!.json()).toEqual({
      config_source: { source: { instruction: 'Do it', model: {} }, source_format: 'json' },
    });
    await expect(
      tool.execute(
        { configSource: { source: { instruction: 'Do it' }, sourceFormat: 'yaml' } },
        execFor(),
      ),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError' });
  });

  it('rejects initialInput unknown fields and >1MiB text at the parser boundary too', () => {
    expect(() => parseLaunchInitialInput({ text: 'hi', media_ref: {} })).toThrow(
      /unknown field/i,
    );
    expect(() => parseLaunchInitialInput({ text: 'hi', content_blocks: [] })).toThrow(
      /unknown field/i,
    );
    expect(() => parseLaunchInitialInput({ text: 'x'.repeat(1_048_577) })).toThrow(/UTF-8 bytes/);
    expect(parseLaunchInitialInput({ text: 'hi' })).toEqual({
      sdk: { content_blocks: [{ type: 'text', text: 'hi' }] },
      bytes: 2,
    });
  });

  it('rejects invalid launch configSource, tools, budgets, and initialInput before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}, 500));
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;
    const invalidCases: Array<Record<string, unknown>> = [
      { configSource: { source: 'x' } },
      { configSource: { source: '   ', sourceFormat: 'yaml' } },
      { configSource: { source: 'x', sourceFormat: 'toml' } },
      { configSource: { source: 'x', sourceFormat: 'yaml', extra: true } },
      { configSource: { source: 'x'.repeat(1_048_577), sourceFormat: 'yaml' } },
      { profile: APRF_A, message: 'hi', initialInput: { text: 'hi' } },
      { profile: APRF_A, initialInput: { text: 'hi', media_ref: { artifact_id: 'art_x' } } },
      { profile: APRF_A, initialInput: { content_blocks: [{ type: 'text', text: 'hi' }] } },
      { profile: APRF_A, initialInput: { text: '' } },
      { profile: APRF_A, initialInput: { text: 'x'.repeat(1_048_577) } },
      { profile: APRF_A, tools: { web_search: {} } },
      { profile: APRF_A, tools: { 'int__github__list_issues': { bogus: true } } },
      { profile: APRF_A, tools: { 'int__github__list_issues': { enabled: 'yes' } } },
      { profile: APRF_A, tools: {} },
      { profile: APRF_A, budgets: 'month' },
      { profile: APRF_A, budgets: [] },
      { profile: APRF_A, budgets: [{ interval: 'year', amountUsd: '5' }] },
      { profile: APRF_A, budgets: [{ interval: 'day', amountUsd: '0' }] },
      { profile: APRF_A, budgets: [{ interval: 'day', amountUsd: '1.5' }, { interval: 'day', amountUsd: '2' }] },
      { profile: APRF_A, budgets: [{ interval: 'day', amountUsd: '1', extra: true }] },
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
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('surfaces 422 config field issues and line/column diagnostics from launch', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        {
          error: 'agent config failed validation',
          code: 'validation_failed',
          issues: [
            { path: '/instruction', message: 'must be a string', line: 2, column: 3 },
          ],
        },
        422,
      ),
    );
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_launch_agent')!;
    let caught: unknown;
    try {
      await tool.execute(
        { configSource: { source: 'instruction: 42\n', sourceFormat: 'yaml' } },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 422 });
    const message = (caught as Error).message;
    expect(message).toContain('Field issues:');
    expect(message).toContain('/instruction (line 2, column 3): must be a string');
  });

  it('lists agents with includeUsage and maps bounded usage totals without breaking subagent rejection', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      expect(query.get('include_usage')).toBe('true');
      return jsonResponse({
        data: [
          {
            ...AGENT,
            current_config_id: ACFG_A,
            usage: USAGE_REPORT.totals,
          },
        ],
        next_cursor: null,
      });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_list_agents')!;
    const result = await tool.execute({ includeUsage: true }, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({
      agents: [
        {
          id: AGT_A,
          usage: { modelCalls: 3, inputTokens: 100, outputTokens: 50, effectiveUsd: '0.12' },
        },
      ],
    });
    expect(renderText(tool, {}, result, 4_096)).toContain('usage: 3 call(s), $0.12');
    await expect(
      tool.execute({ parentAgentId: AGT_A, includeUsage: true }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError' });
  });

  it('gets ancestors, currentConfigId, and usage window filters with validation', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (pathname.endsWith('/usage')) {
        expect(query.get('since')).toBe('2026-01-01T00:00:00Z');
        expect(query.get('until')).toBe('2026-01-02T00:00:00Z');
        expect(query.get('include_subagents')).toBe('true');
        return jsonResponse(USAGE_REPORT);
      }
      expect(query.get('include_ancestors')).toBe('true');
      return jsonResponse({
        agent: { ...AGENT, current_config_id: ACFG_A },
        managed: false,
        machine_ids: [],
        mcp_connections: [],
        ancestors: [
          {
            id: AGT_X,
            project_id: PROJ_A,
            agent_profile_id: APRF_A,
            name: 'Root',
            state: 'active',
            activity: {
              state: 'idle',
              last_activity_at: UPDATED,
              open_interactions: { question_count: 0, permission_request_count: 0 },
              running_processes: { count: 0, process_ids: [] },
              working_subagents: { count: 0, agent_ids: [] },
            },
            has_subagents: true,
            created_at: CREATED,
            updated_at: UPDATED,
          },
        ],
      });
    });
    const harness = createAgentHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_get_agent')!;
    const result = await tool.execute(
      {
        agentId: AGT_A,
        includeAncestors: true,
        includeUsage: true,
        since: '2026-01-01T00:00:00Z',
        until: '2026-01-02T00:00:00Z',
        includeSubagents: true,
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      currentConfigId: ACFG_A,
      ancestors: [
        {
          id: AGT_X,
          name: 'Root',
          state: 'active',
          activityState: 'idle',
          hasSubagents: true,
        },
      ],
      usage: { modelCalls: 3, inputTokens: 100, outputTokens: 50, effectiveUsd: '0.12' },
    });
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain(`Current config: ${ACFG_A}`);
    expect(rendered).toContain(`Ancestors: Root (${AGT_X})`);

    const invalidCases: Array<Record<string, unknown>> = [
      { agentId: AGT_A, since: '2026-01-01T00:00:00Z' },
      { agentId: AGT_A, includeUsage: true, since: '2026-01-01T00:30:00Z' },
      { agentId: AGT_A, includeUsage: true, since: '2026-01-02T00:00:00Z', until: '2026-01-01T00:00:00Z' },
      { agentId: AGT_A, includeAncestors: 'yes' },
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
    }
    expect(requests).toHaveLength(2);
  });

  it('caps get_agent ancestors at 100 and reports ancestorsOmitted', async () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
    const ancestorId = (index: number): string => {
      let value = index;
      let encoded = '';
      for (let position = 0; position < 26; position += 1) {
        encoded = alphabet[value % 32]! + encoded;
        value = Math.floor(value / 32);
      }
      return `agt_${encoded}`;
    };
    const ancestors = Array.from({ length: 101 }, (_, index) => ({
      id: ancestorId(index),
      project_id: PROJ_A,
      agent_profile_id: APRF_A,
      name: `Ancestor ${index}`,
      state: 'active',
      activity: {
        state: 'idle',
        last_activity_at: UPDATED,
        open_interactions: { question_count: 0, permission_request_count: 0 },
        running_processes: { count: 0, process_ids: [] },
        working_subagents: { count: 0, agent_ids: [] },
      },
      has_subagents: index % 2 === 0,
      created_at: CREATED,
      updated_at: UPDATED,
    }));
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}`);
      expect(query.get('include_ancestors')).toBe('true');
      return jsonResponse({
        agent: AGENT,
        managed: false,
        machine_ids: [],
        mcp_connections: [],
        ancestors,
      });
    });
    const harness = createAgentHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 20_000 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_get_agent')!;
    const result = await tool.execute({ agentId: AGT_A, includeAncestors: true }, execFor());
    validateOutput(tool, result);
    const typed = result as {
      ancestors: Array<Record<string, unknown>>;
      ancestorsOmitted?: number;
    };
    expect(typed.ancestors).toHaveLength(100);
    expect(typed.ancestorsOmitted).toBe(1);
    expect(typed.ancestors[0]).toEqual({
      id: ancestorId(0),
      name: 'Ancestor 0',
      state: 'active',
      activityState: 'idle',
      agentProfileId: APRF_A,
      hasSubagents: true,
      createdAt: CREATED,
      updatedAt: UPDATED,
    });
    expect(typed.ancestors[99]).toMatchObject({
      id: ancestorId(99),
      name: 'Ancestor 99',
      hasSubagents: false,
    });
    expect(JSON.stringify(typed.ancestors)).not.toContain('Ancestor 100');
    const rendered = renderText(tool, {}, result, 20_000);
    expect(rendered).toContain('Ancestors: Ancestor 0');
    expect(rendered).toContain('(+1 more omitted)');
    expect(requests).toHaveLength(1);
  });

  it('rejects unknown launch tools definition keys and initialInput fields at parser and tool boundaries', async () => {
    expect(() =>
      parseLaunchTools({ 'int__slack__post': { artifact_ids: ['art_1'] } }),
    ).toThrow('tools["int__slack__post"] does not accept unknown field "artifact_ids".');
    expect(() =>
      parseLaunchInitialInput({ text: 'hi', attachments: [{ artifact_id: 'art_1' }] }),
    ).toThrow('initialInput does not accept unknown field "attachments".');

    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}, 500));
    const harness = createAgentHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_launch_agent')!;

    let toolError: unknown;
    try {
      await tool.execute(
        {
          profile: APRF_A,
          tools: { 'int__slack__post': { artifact_ids: ['art_1'] } },
        },
        execFor(),
      );
    } catch (error) {
      toolError = error;
    }
    expect(toolError).toMatchObject({ name: 'OmnaraInvalidArgumentError' });
    expect((toolError as Error).message).toBe(
      'tools["int__slack__post"] does not accept unknown field "artifact_ids".',
    );

    let initialInputError: unknown;
    try {
      await tool.execute(
        {
          profile: APRF_A,
          initialInput: { text: 'hi', attachments: [{ artifact_id: 'art_1' }] },
        },
        execFor(),
      );
    } catch (error) {
      initialInputError = error;
    }
    expect(initialInputError).toBeInstanceOf(Error);
    expect((initialInputError as Error).name).toMatch(
      /OmnaraInvalidArgumentError|ToolArgsError/,
    );
    expect((initialInputError as Error).message).toMatch(/attachments/);
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });
});


function baselineEventsBody(sequence: number) {
  return {
    data: sequence > 0 ? [modelOutputRaw(sequence, { text: `baseline ${sequence}` })] : [],
    next_after_sequence: sequence,
    next_before_sequence: null,
    has_more: false,
  };
}

function defaultWatchToolRoute(request: Request, baseline: number): Response | Promise<Response> {
  const { pathname } = pathAndQuery(request);
  if (request.method === 'POST' && pathname.endsWith('/inputs')) {
    return jsonResponse(
      { agent_input: { ...AGENT_INPUT, delivery_mode: 'queued' } },
      201,
    );
  }
  if (request.method === 'POST' && pathname.endsWith('/agents')) {
    return jsonResponse(
      {
        agent: AGENT,
        agent_config: AGENT_CONFIG,
        machine_bindings: [],
        agent_input: { ...AGENT_INPUT, input_idempotency_key: 'launch-key' },
      },
      201,
    );
  }
  if (request.method === 'GET' && pathname.endsWith('/events')) {
    return jsonResponse(baselineEventsBody(baseline));
  }
  return jsonResponse({ error: 'unexpected test request' }, 500);
}

const WATCH_TOOL_CASES = [
  {
    name: 'omnara_send_message',
    args: { agentId: AGT_A, message: 'ping' },
    coreFields: { agentId: AGT_A, inputId: AIN_A, replayed: false },
    successNoun: 'message',
    schemaVerb: 'send',
  },
  {
    name: 'omnara_launch_agent',
    args: { profile: APRF_A, message: 'Hello' },
    coreFields: { agentId: AGT_A, agentName: 'Builder', replayed: false },
    successNoun: 'launch',
    schemaVerb: 'launch',
  },
] as const;

function createWatchToolHarness(
  options: {
    config?: ReturnType<typeof Config>;
    baselineSequence?: number;
    handler?: (request: Request) => Response | Promise<Response>;
  } = {},
) {
  const config = options.config ?? AGENT_DEFAULT_CONFIG;
  const baselineSequence = options.baselineSequence ?? 42;
  const fakeStream = createFakeOpenStream();
  const clock = createFakeClock();
  const fetchRecorder = createRecordingFetch((request: Request) =>
    options.handler !== undefined
      ? options.handler(request)
      : defaultWatchToolRoute(request, baselineSequence),
  );
  const harness = createHarness(registerAgentTools, {
    config,
    stored: { value: PAT, source: 'env' },
    deps: {
      fetch: fetchRecorder.fetchImpl,
      openAgentEventStream: fakeStream.open as never,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    },
  });
  return { harness, config, fakeStream, clock, fetchRecorder, requests: fetchRecorder.requests };
}

describe('v0.11.0 E2 opt-in watch on omnara_send_message and omnara_launch_agent', () => {
  it('omits all watch fields and opens no baseline lookup or stream when watch is omitted', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness();
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(toolCase.args, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(requests, toolCase.name).toHaveLength(1);
      expect(fakeStream.open, toolCase.name).not.toHaveBeenCalled();
      expect(
        Object.keys(result).filter((key) => key.startsWith('watch')),
        toolCase.name,
      ).toEqual([]);
      expect(result, toolCase.name).toMatchObject(toolCase.coreFields);
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).not.toContain('Watch started');
      expect(text).not.toContain('Watch not started');
      expect(text).not.toContain('Watch already active');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('starts a passive host watch for notify off after send/launch and resolves the latest saved baseline', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const config = Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        streamDeltas: true,
      });
      const { harness, fakeStream, requests } = createWatchToolHarness({
        config,
        baselineSequence: 42,
      });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'off' } },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: true,
        watchNotify: 'off',
        watchBaselineSequence: 42,
        watchHint: `Call omnara_wait_for_update for agent ${AGT_A}.`,
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchSkipped' in result).toBe(false);
      expect(requests, toolCase.name).toHaveLength(2);
      expect(requests[0]!.method).toBe('POST');
      expect(requests[1]!.method).toBe('GET');
      const { pathname, query } = pathAndQuery(requests[1]!);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/events`);
      expect(query.get('before_sequence')).toBe('0');
      expect(query.get('limit')).toBe('1');
      expect(fakeStream.open).toHaveBeenCalledTimes(1);
      expect(fakeStream.stream().options.query).toEqual({
        stream_deltas: true,
        after_sequence: 42,
      });
      expect(fakeStream.stream().options.headers).toEqual({ 'Last-Event-ID': 42 });
      expect(harness.service.streamHub.status(AGT_A).active).toBe(true);
      expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
        mode: 'off',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch started (notify off, baseline sequence 42); next: omnara_wait_for_update.',
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('arms followup wake with baseline and acknowledged sequence on both tools', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, requests } = createWatchToolHarness({ baselineSequence: 42 });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: true,
        watchNotify: 'followup',
        watchBaselineSequence: 42,
        watchHint: `Call omnara_wait_for_update for agent ${AGT_A}.`,
      });
      expect('watchSkipped' in result).toBe(false);
      const wake = harness.service.wakeBridge.status(AGT_A);
      expect(wake, toolCase.name).toMatchObject({
        mode: 'followup',
        events: [...DEFAULT_NOTIFY_EVENTS],
        baselineSequence: 42,
        acknowledgedSequence: 42,
        pending: false,
      });
      expect(wake.includeIntermediateToolUse).toBeUndefined();
      expect(requests).toHaveLength(2);
      expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch started (notify followup, baseline sequence 42); next: omnara_wait_for_update.',
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('arms inject wake with selected notifyEvents and includeIntermediateToolUse on both tools', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness } = createWatchToolHarness({ baselineSequence: 17 });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        {
          ...toolCase.args,
          watch: {
            notify: 'inject',
            notifyEvents: ['interaction'],
            includeIntermediateToolUse: true,
          },
        },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: true,
        watchNotify: 'inject',
        watchBaselineSequence: 17,
      });
      expect(harness.service.wakeBridge.status(AGT_A)).toMatchObject({
        mode: 'inject',
        events: ['interaction'],
        includeIntermediateToolUse: true,
        baselineSequence: 17,
        acknowledgedSequence: 17,
      });
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch started (notify inject, baseline sequence 17); next: omnara_wait_for_update.',
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('rejects invalid watch options before credentials, send/launch requests, or streams on both tools', async () => {
    const invalidWatches: unknown[] = [
      {},
      { notify: 'bogus' },
      { notify: 42 },
      { notify: null },
      { notify: 'off', notifyEvents: ['model_output'] },
      { notify: 'off', includeIntermediateToolUse: true },
      { notify: 'off', includeIntermediateToolUse: false },
      { notify: 'followup', notifyEvents: 'model_output' },
      { notify: 'followup', notifyEvents: [] },
      { notify: 'followup', notifyEvents: ['bogus'] },
      { notify: 'followup', notifyEvents: ['turn_error'] },
      { notify: 'followup', notifyEvents: ['model_output', 'model_output'] },
      { notify: 'followup', includeIntermediateToolUse: 'yes' },
      { notify: 'followup', includeIntermediateToolUse: 1 },
      { notify: 'followup', includeIntermediateToolUse: null },
      { notify: 'followup', extra: true },
      [],
      null,
      'off',
    ];
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness();
      const tool = harness.byName.get(toolCase.name)!;
      for (const watch of invalidWatches) {
        let caught: unknown;
        try {
          await tool.execute(
            { ...toolCase.args, watch },
            execWithAgent(fakeAgent()),
          );
        } catch (error) {
          caught = error;
        }
        expect(caught, `${toolCase.name} ${JSON.stringify(watch)}`).toBeInstanceOf(
          OmnaraInvalidArgumentError,
        );
        expect((caught as { code?: string }).code).toBe('omnara_invalid_argument');
        expect((caught as Error).message).toMatch(/watch|notify|includeIntermediateToolUse/i);
      }
      expect(requests, toolCase.name).toHaveLength(0);
      expect(fakeStream.open).not.toHaveBeenCalled();
      expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and reports max_active_streams when capacity is full', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const config = Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxActiveStreams: 1,
      });
      const { harness, fakeStream, requests } = createWatchToolHarness({ config });
      harness.service.streamHub.startWatch({
        client: {} as never,
        orgId: ORG_A,
        projectId: PROJ_A,
        agentId: AGT_B,
      });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'off' } },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'off',
        watchSkipped: 'max_active_streams',
        watchHint:
          'Watch not started: active-stream limit reached; stop an unused watch with omnara_watch_agent action "stop" and retry.',
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(requests).toHaveLength(1);
      expect(fakeStream.open).toHaveBeenCalledTimes(1);
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.streamHub.status(AGT_B).active).toBe(true);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch not started (max_active_streams): Watch not started: active-stream limit reached; stop an unused watch with omnara_watch_agent action "stop" and retry.',
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and reports no_agent_context when wake needs an agent', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness();
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'no_agent_context',
        watchHint: 'Watch not started: notify wake needs an agent context.',
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(requests).toHaveLength(1);
      expect(fakeStream.open).not.toHaveBeenCalled();
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch not started (no_agent_context): Watch not started: notify wake needs an agent context.',
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and reports watch_error when baseline lookup or stream start fails', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, requests } = createWatchToolHarness({
        handler: (request) => {
          const { pathname } = pathAndQuery(request);
          if (request.method === 'GET' && pathname.endsWith('/events')) {
            return jsonResponse({ error: { message: 'baseline boom' } }, 400);
          }
          return defaultWatchToolRoute(request, 42);
        },
      });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'watch_error',
        watchHint: `Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(requests).toHaveLength(2);
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        `Watch not started (watch_error): Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      );
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and cleans up when the stream fails to open', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream } = createWatchToolHarness();
      fakeStream.open.mockImplementationOnce(() => {
        throw new Error('stream open boom');
      });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'watch_error',
      });
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and cleans up the watch and wake when arming the wake fails', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness({ baselineSequence: 42 });
      const arm = vi
        .spyOn(harness.service.wakeBridge, 'arm')
        .mockImplementationOnce(() => {
          throw new Error('arm boom');
        });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'watch_error',
        watchHint: `Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(arm).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(2);
      expect(fakeStream.open).toHaveBeenCalledTimes(1);
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.streamHub.status(AGT_A).connectionState).toBe('not_started');
      expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
        mode: 'off',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        `Watch not started (watch_error): Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      );
      arm.mockRestore();
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('keeps send/launch successful and explicitly disarms an armed wake when the hub reports inactive after arm fails', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness({ baselineSequence: 42 });
      const realArm = harness.service.wakeBridge.arm.bind(harness.service.wakeBridge);
      const arm = vi
        .spyOn(harness.service.wakeBridge, 'arm')
        .mockImplementationOnce((params) => {
          realArm(params);
          throw new Error('arm boom after arming');
        });
      const realStatus = harness.service.streamHub.status.bind(harness.service.streamHub);
      const status = vi
        .spyOn(harness.service.streamHub, 'status')
        .mockImplementation((agentId) => ({ ...realStatus(agentId), active: false }));
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'watch_error',
        watchHint: `Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(arm).toHaveBeenCalledTimes(1);
      expect(status.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(requests).toHaveLength(2);
      expect(fakeStream.open).toHaveBeenCalledTimes(1);
      expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
        mode: 'off',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        `Watch not started (watch_error): Watch not started: baseline lookup or stream start failed; the ${toolCase.successNoun} succeeded — retry with omnara_watch_agent action "start".`,
      );
      status.mockRestore();
      arm.mockRestore();
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('maps a concurrent capacity error from stream start to max_active_streams without leaving a watch or wake', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness({ baselineSequence: 42 });
      const startWatch = vi
        .spyOn(harness.service.streamHub, 'startWatch')
        .mockImplementationOnce(() => {
          throw new OmnaraStreamLimitError(
            `Maximum of ${harness.config.maxActiveStreams} active streams reached.`,
          );
        });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'max_active_streams',
        watchHint:
          'Watch not started: active-stream limit reached; stop an unused watch with omnara_watch_agent action "stop" and retry.',
      });
      expect('watchAlreadyActive' in result).toBe(false);
      expect('watchBaselineSequence' in result).toBe(false);
      expect(startWatch).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(2);
      expect(fakeStream.open).not.toHaveBeenCalled();
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A)).toEqual({
        mode: 'off',
        paused: false,
        pending: false,
        wakesSent: 0,
      });
      const text = renderText(tool, toolCase.args, result, 4_096);
      expect(text).toContain(
        'Watch not started (max_active_streams): Watch not started: active-stream limit reached; stop an unused watch with omnara_watch_agent action "stop" and retry.',
      );
      startWatch.mockRestore();
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('returns the succeeded send/launch result with watch_error when the signal aborts during watch start', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const controller = new AbortController();
      const { harness } = createWatchToolHarness({
        handler: (request) => {
          const { pathname } = pathAndQuery(request);
          if (request.method === 'GET' && pathname.endsWith('/events')) {
            controller.abort();
            return Promise.reject(
              Object.assign(new Error('aborted during baseline'), { name: 'AbortError' }),
            );
          }
          return defaultWatchToolRoute(request, 42);
        },
      });
      const tool = harness.byName.get(toolCase.name)!;
      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent(), controller.signal),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: false,
        watchNotify: 'followup',
        watchSkipped: 'watch_error',
      });
      expect(harness.service.streamHub.status(AGT_A).active).toBe(false);
      expect(harness.service.wakeBridge.status(AGT_A).mode).toBe('off');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('leaves an already-active watch and its wake settings untouched', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness, fakeStream, requests } = createWatchToolHarness({
        baselineSequence: 42,
      });
      const tool = harness.byName.get(toolCase.name)!;
      const first = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'followup' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, first);
      expect(first).toMatchObject({
        watchStarted: true,
        watchNotify: 'followup',
        watchBaselineSequence: 42,
      });
      expect(requests).toHaveLength(2);
      const beforeWake = harness.service.wakeBridge.status(AGT_A);
      const second = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'inject' } },
        execWithAgent(fakeAgent()),
      )) as Record<string, unknown>;
      validateOutput(tool, second);
      expect(second, toolCase.name).toMatchObject({
        ...toolCase.coreFields,
        watchStarted: true,
        watchNotify: 'inject',
        watchArmedNotify: 'followup',
        watchAlreadyActive: true,
        watchHint:
          'A watch was already active with notify followup; requested notify inject was not applied (left unchanged).',
      });
      expect('watchBaselineSequence' in second).toBe(false);
      expect('watchSkipped' in second).toBe(false);
      expect(requests).toHaveLength(3);
      expect(requests[2]!.method).toBe('POST');
      expect(fakeStream.open).toHaveBeenCalledTimes(1);
      expect(harness.service.wakeBridge.status(AGT_A)).toEqual(beforeWake);
      expect(beforeWake).toMatchObject({
        mode: 'followup',
        baselineSequence: 42,
        acknowledgedSequence: 42,
      });
      const text = renderText(tool, toolCase.args, second, 4_096);
      expect(text).toContain(
        'Watch already active (armed notify followup, requested inject not applied); next: omnara_wait_for_update.',
      );
      expect(text).not.toContain('Watch already active (notify inject left unchanged)');
      harness.service.dispose();
      harness.dispose();
    }
  });

  it('declares strict watch option/output schemas and rejects unlisted watch output fields', async () => {
    for (const toolCase of WATCH_TOOL_CASES) {
      const { harness } = createWatchToolHarness({ baselineSequence: 42 });
      const tool = harness.byName.get(toolCase.name)!;
      const params = (tool.parameters as {
        properties?: Record<string, Record<string, unknown>>;
      }).properties!;
      const watch = params.watch as {
        additionalProperties?: unknown;
        description?: string;
        required?: string[];
        properties?: Record<string, Record<string, unknown> & { items?: Record<string, unknown> }>;
      };
      expect(watch.additionalProperties).toBe(false);
      expect(watch.description).toContain('Optional opt-in host SSE watch');
      expect(watch.description).toContain('omitted = no watch');
      expect(watch.description).toMatch(/never defaults/i);
      expect(watch.description).toContain(`after the ${toolCase.schemaVerb} succeeds`);
      expect(watch.description).toContain(`never fails the ${toolCase.schemaVerb}`);
      expect(watch.properties?.notify?.enum).toEqual(['off', 'followup', 'inject', 'steer']);
      expect(watch.required).toEqual(['notify']);
      expect(watch.properties?.notifyEvents?.items?.enum).toEqual([...NOTIFY_EVENTS]);
      expect(watch.properties?.includeIntermediateToolUse?.type).toBe('boolean');

      const result = (await tool.execute(
        { ...toolCase.args, watch: { notify: 'off' } },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...result, watchUnlisted: true }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...result, watchNotify: 'bogus' }).length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...result, watchArmedNotify: 'bogus' })
          .length,
      ).toBeGreaterThan(0);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...result, watchSkipped: 'bogus' }).length,
      ).toBeGreaterThan(0);
      harness.service.dispose();
      harness.dispose();
    }
  });
});
