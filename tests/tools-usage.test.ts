import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { registerUsageTool } from '../src/tools/usage.js';
import {
  AGT_A,
  MDL_A,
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
import type { FetchInit, FetchInput, HarnessOptions } from './helpers/omnara-tools.js';

const PROFILE_ID = 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const MPC_ID = 'mpc_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const USAGE_TOTALS = {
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
};

function usageReport() {
  return {
    totals: USAGE_TOTALS,
    by_model: [
      {
        model: {
          configured_model_id: MDL_A,
          name: 'claude-sonnet',
          provider_model_slug: 'claude-sonnet-4',
          model_provider_config_id: MPC_ID,
          model_provider_config_name: 'anthropic',
        },
        model_calls: 3,
        tokens: USAGE_TOTALS.tokens,
        cost: USAGE_TOTALS.cost,
      },
    ],
  };
}

function usageTimeseries(overrides: Record<string, unknown> = {}) {
  return {
    metric: 'sum_tokens',
    interval: 'day',
    timezone: 'UTC',
    bucket_starts: ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'],
    until: '2026-01-03T00:00:00Z',
    totals: USAGE_TOTALS,
    active_agents: 2,
    series: [
      { kind: 'model', id: MDL_A, name: 'claude-sonnet', total: 150, values: [100, 50] },
    ],
    ...overrides,
  };
}

function createUsageHarness(options: HarnessOptions = {}) {
  return createHarness(registerUsageTool, {
    config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
    ...options,
  });
}

afterEach(() => {
  clearEphemeralSecrets();
});

describe('omnara_usage tool', () => {
  it('registers one read-only concurrency-safe tool with strict schemas', () => {
    const harness = createUsageHarness();
    expect(harness.register).toHaveBeenCalledTimes(1);
    const tool = harness.byName.get('omnara_usage')!;
    expect(tool.name).toBe('omnara_usage');
    expect(tool.timeoutMs).toBe(30_000);
    expect(tool.isConcurrencySafe?.({ target: 'project' })).toBe(true);
  });

  it('maps project usage reports, totals, per-model rows, bounds, and render', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/usage`);
      expect(query.get('since')).toBe('2026-01-01T00:00:00Z');
      expect(query.get('until')).toBe('2026-01-02T00:00:00Z');
      return jsonResponse(usageReport());
    });
    const harness = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_usage')!;
    const result = await tool.execute(
      {
        target: 'project',
        since: '2026-01-01T00:00:00Z',
        until: '2026-01-02T00:00:00Z',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      target: 'project',
      view: 'report',
      orgId: ORG_A,
      projectId: PROJ_A,
      totals: {
        modelCalls: 3,
        inputTokens: 100,
        outputTokens: 50,
        cacheReadInputTokens: 10,
        cacheWriteInputTokens: 10,
        reasoningOutputTokens: 5,
        providerReportedUsd: '0.10',
        effectiveUsd: '0.12',
      },
      byModel: [
        {
          name: 'claude-sonnet',
          providerConfigName: 'anthropic',
          providerModelSlug: 'claude-sonnet-4',
          modelCalls: 3,
          inputTokens: 100,
          outputTokens: 50,
          effectiveUsd: '0.12',
        },
      ],
      truncated: false,
    });
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain('Omnara usage (project)');
    expect(rendered).toContain('3 model call(s)');
    expect(rendered).toContain('$0.12 effective');
    expect(rendered).toContain('claude-sonnet');
  });

  it('resolves only the organization for target org and maps projectIds to include_project_ids', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/usage`);
      expect(query.get('include_project_ids')).toBe(PROJ_A);
      return jsonResponse(usageReport());
    });
    const harness = createUsageHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_usage')!;
    const result = await tool.execute({ target: 'org', projectIds: [PROJ_A] }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({ target: 'org', orgId: ORG_A });
    await expect(
      tool.execute({ target: 'org', projectId: PROJ_A }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraInvalidArgumentError' });
  });

  it('maps agent_profile and agent reports including subagent query flags', async () => {
    for (const target of ['agent_profile', 'agent'] as const) {
      const { fetchImpl, requests } = createRecordingFetch((request) => {
        const { pathname, query } = pathAndQuery(request);
        if (target === 'agent_profile') {
          expect(pathname).toBe(
            `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-profiles/${PROFILE_ID}/usage`,
          );
        } else {
          expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/usage`);
        }
        expect(query.get('include_subagents')).toBe('true');
        expect(query.get('since')).toBeNull();
        return jsonResponse(usageReport());
      });
      const harness = createUsageHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_usage')!;
      const args =
        target === 'agent_profile'
          ? { target, agentProfileId: PROFILE_ID, includeSubagents: true }
          : { target, agentId: AGT_A, includeSubagents: true };
      const result = await tool.execute(args, execFor());
      validateOutput(tool, result);
      expect(requests).toHaveLength(1);
      expect(result).toMatchObject({
        target,
        view: 'report',
        orgId: ORG_A,
        projectId: PROJ_A,
        includeSubagents: true,
      });
    }
  });

  it('maps org usage timeseries query params, output, and render', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/usage/timeseries`);
      expect(query.get('since')).toBe('2026-01-01T00:00:00Z');
      expect(query.get('until')).toBe('2026-01-03T00:00:00Z');
      expect(query.get('timezone')).toBe('UTC');
      expect(query.get('interval')).toBe('day');
      expect(query.get('metric')).toBe('sum_cost');
      expect(query.get('group_by')).toBe('model');
      expect(query.get('group_limit')).toBe('5');
      expect(query.get('project_ids')).toBe(PROJ_A);
      expect(query.get('agent_profile_ids')).toBe(PROFILE_ID);
      expect(query.get('include_subagents')).toBe('true');
      return jsonResponse(
        usageTimeseries({
          metric: 'sum_cost',
          interval: 'day',
          group_by: 'model',
        }),
      );
    });
    const harness = createUsageHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_usage')!;
    const result = await tool.execute(
      {
        target: 'org',
        view: 'timeseries',
        since: '2026-01-01T00:00:00Z',
        until: '2026-01-03T00:00:00Z',
        timezone: 'UTC',
        interval: 'day',
        metric: 'sum_cost',
        groupBy: 'model',
        groupLimit: 5,
        projectIds: [PROJ_A],
        agentProfileIds: [PROFILE_ID],
        includeSubagents: true,
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      target: 'org',
      view: 'timeseries',
      orgId: ORG_A,
      timezone: 'UTC',
      interval: 'day',
      metric: 'sum_cost',
      groupBy: 'model',
      groupLimit: 5,
      bucketStarts: ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'],
      windowUntil: '2026-01-03T00:00:00Z',
      activeAgents: 2,
      series: [
        {
          kind: 'model',
          id: MDL_A,
          name: 'claude-sonnet',
          total: 150,
          values: [100, 50],
        },
      ],
      truncated: false,
    });
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain('Omnara usage timeseries');
    expect(rendered).toContain('2 bucket(s)');
    expect(rendered).toContain('[model] claude-sonnet');
  });

  it('bounds model rows, series, and buckets by caps/response bytes with strict output', async () => {
    const models = Array.from({ length: 55 }, (_, index) => ({
      model: {
        configured_model_id: MDL_A,
        name: `model-${index}`,
        provider_model_slug: 'slug',
        model_provider_config_id: MPC_ID,
        model_provider_config_name: 'provider',
      },
      model_calls: index,
      tokens: USAGE_TOTALS.tokens,
      cost: USAGE_TOTALS.cost,
    }));
    const reportFetch = createRecordingFetch(() =>
      jsonResponse({ totals: USAGE_TOTALS, by_model: models }),
    );
    const reportHarness = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: reportFetch.fetchImpl },
    });
    const reportTool = reportHarness.byName.get('omnara_usage')!;
    const reportResult = await reportTool.execute({ target: 'project' }, execFor());
    validateOutput(reportTool, reportResult);
    expect((reportResult as { byModel: unknown[] }).byModel).toHaveLength(50);
    expect((reportResult as { omittedModels?: number }).omittedModels).toBe(5);
    expect((reportResult as { truncated: boolean }).truncated).toBe(true);
    expect(renderText(reportTool, {}, reportResult, 4_096)).toContain('5 more model row(s) omitted');

    const series = Array.from({ length: 52 }, (_, index) => ({
      kind: 'model',
      id: `mdl_${String(index).padStart(26, 'a')}`,
      name: `series-${index}`,
      total: index,
      values: [1, 2],
    }));
    const tsFetch = createRecordingFetch(() =>
      jsonResponse(usageTimeseries({ series })),
    );
    const tsHarness = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: tsFetch.fetchImpl },
    });
    const tsTool = tsHarness.byName.get('omnara_usage')!;
    const tsResult = await tsTool.execute({ target: 'org', view: 'timeseries' }, execFor());
    validateOutput(tsTool, tsResult);
    expect((tsResult as { series: unknown[] }).series).toHaveLength(50);
    expect((tsResult as { omittedSeries?: number }).omittedSeries).toBe(2);
    expect((tsResult as { truncated: boolean }).truncated).toBe(true);

    const manyBuckets = Array.from({ length: 30 }, (_, index) =>
      new Date(Date.UTC(2026, 0, 1, index)).toISOString().replace('.000Z', 'Z'),
    );
    const trimSeries = Array.from({ length: 2 }, (_, index) => ({
      kind: 'model',
      id: `mdl_${String(index).padStart(26, 'b')}`,
      name: `trim-series-${index}`,
      total: 1_000 + index,
      values: manyBuckets.map((_, bucket) => 100_000 + index * 1_000 + bucket),
    }));
    const trimFetch = createRecordingFetch(() =>
      jsonResponse(
        usageTimeseries({
          interval: 'hour',
          bucket_starts: manyBuckets,
          until: manyBuckets[manyBuckets.length - 1],
          series: trimSeries,
        }),
      ),
    );
    const tight = createUsageHarness({
      config: Config({ defaultOrgId: ORG_A, maxResponseBytes: 1_200 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: trimFetch.fetchImpl },
    });
    const tightTool = tight.byName.get('omnara_usage')!;
    const tightResult = (await tightTool.execute(
      { target: 'org', view: 'timeseries' },
      execFor(),
    )) as {
      truncated: boolean;
      omittedSeries?: number;
      omittedBuckets?: number;
      bucketStarts: string[];
      series: Array<{ values: number[] }>;
    };
    validateOutput(tightTool, tightResult);
    expect(JSON.stringify(tightResult).length).toBeLessThanOrEqual(1_200);
    expect(tightResult.truncated).toBe(true);
    expect(tightResult.omittedSeries).toBe(1);
    expect(tightResult.omittedBuckets).toBeGreaterThan(0);
    expect(tightResult.bucketStarts.length).toBeLessThan(manyBuckets.length);
    expect(tightResult.bucketStarts).toEqual(manyBuckets.slice(0, tightResult.bucketStarts.length));
    expect(tightResult.omittedBuckets).toBe(manyBuckets.length - tightResult.bucketStarts.length);
    expect(tightResult.series).toHaveLength(1);
    expect(tightResult.series[0]!.values).toHaveLength(tightResult.bucketStarts.length);

    const singleSeriesFetch = createRecordingFetch(() =>
      jsonResponse(
        usageTimeseries({
          interval: 'hour',
          bucket_starts: manyBuckets,
          until: manyBuckets[manyBuckets.length - 1],
          series: [trimSeries[0]!],
        }),
      ),
    );
    const bucketTrim = createUsageHarness({
      config: Config({ defaultOrgId: ORG_A, maxResponseBytes: 1_200 }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: singleSeriesFetch.fetchImpl },
    });
    const bucketTrimTool = bucketTrim.byName.get('omnara_usage')!;
    const bucketTrimResult = (await bucketTrimTool.execute(
      { target: 'org', view: 'timeseries' },
      execFor(),
    )) as {
      truncated: boolean;
      omittedSeries?: number;
      omittedBuckets?: number;
      bucketStarts: string[];
      series: Array<{ values: number[] }>;
    };
    validateOutput(bucketTrimTool, bucketTrimResult);
    expect(JSON.stringify(bucketTrimResult).length).toBeLessThanOrEqual(1_200);
    expect(bucketTrimResult.truncated).toBe(true);
    expect(bucketTrimResult.omittedSeries).toBeUndefined();
    expect(bucketTrimResult.omittedBuckets).toBeGreaterThan(0);
    expect(bucketTrimResult.bucketStarts.length).toBeGreaterThan(0);
    expect(bucketTrimResult.bucketStarts.length).toBeLessThan(manyBuckets.length);
    expect(bucketTrimResult.omittedBuckets).toBe(
      manyBuckets.length - bucketTrimResult.bucketStarts.length,
    );
    expect(bucketTrimResult.series[0]!.values).toHaveLength(bucketTrimResult.bucketStarts.length);
  });

  it('redacts secrets in usage names and totals before exposure and render', async () => {
    const fetchResult = createRecordingFetch(() =>
      jsonResponse({
        totals: USAGE_TOTALS,
        by_model: [
          {
            model: {
              configured_model_id: MDL_A,
              name: `model ${PAT}`,
              provider_model_slug: 'slug',
              model_provider_config_id: MPC_ID,
              model_provider_config_name: `provider ${PAT}`,
            },
            model_calls: 1,
            tokens: USAGE_TOTALS.tokens,
            cost: USAGE_TOTALS.cost,
          },
        ],
      }),
    );
    const harness = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchResult.fetchImpl },
    });
    const tool = harness.byName.get('omnara_usage')!;
    const result = await tool.execute({ target: 'project' }, execFor());
    validateOutput(tool, result);
    const serialized = JSON.stringify(result);
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).not.toContain(PAT);
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain('[REDACTED]');
    expect(rendered).not.toContain(PAT);
  });

  it('rejects invalid arguments and incompatible combinations before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse(usageReport()));
    const harness = createUsageHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_usage')!;
    const schemaCases: Array<Record<string, unknown>> = [
      {},
      { target: 'bogus' },
      { target: 'project', view: 'bogus' },
      { target: 'project', interval: 'minute' },
      { target: 'project', metric: 'sum_bogus' },
      { target: 'project', groupBy: 'bogus' },
    ];
    for (const args of schemaCases) {
      await expect(tool.execute(args, execFor()), JSON.stringify(args)).rejects.toMatchObject({
        name: 'ToolArgsError',
      });
    }
    const invalidCases: Array<Record<string, unknown>> = [
      { target: 'project', view: 'timeseries' },
      { target: 'agent_profile', agentProfileId: PROFILE_ID, view: 'timeseries' },
      { target: 'project', metric: 'sum_tokens' },
      { target: 'project', groupLimit: 5 },
      { target: 'org', view: 'timeseries', groupBy: 'model', groupLimit: 0 },
      { target: 'org', view: 'timeseries', groupBy: 'model', groupLimit: 101 },
      { target: 'org', view: 'timeseries', groupLimit: 5 },
      { target: 'org', view: 'timeseries', includeSubagents: true },
      { target: 'org', view: 'timeseries', includeSubagents: false },
      { target: 'project', includeSubagents: true },
      { target: 'project', projectIds: [PROJ_A] },
      { target: 'project', agentProfileId: PROFILE_ID },
      { target: 'agent_profile' },
      { target: 'agent' },
      { target: 'agent', agentId: AGT_A, projectIds: [PROJ_A] },
      { target: 'agent_profile', agentProfileId: PROFILE_ID, agentId: AGT_A },
      { target: 'project', since: '2026-01-01T00:30:00Z' },
      { target: 'project', since: 'not-a-date' },
      {
        target: 'project',
        since: '2026-01-02T00:00:00Z',
        until: '2026-01-01T00:00:00Z',
      },
      { target: 'org', view: 'timeseries', timezone: 'Not/AZone' },
      { target: 'org', view: 'timeseries', agentProfileIds: [] },
      { target: 'org', view: 'timeseries', agentProfileIds: 'aprf_x' },
      { target: 'org', view: 'timeseries', projectId: PROJ_A },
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

  it('normalizes auth/API failures, re-resolves credentials per call, and honors abort signals', async () => {
    const unauthenticated = createUsageHarness();
    await expect(
      unauthenticated.byName.get('omnara_usage')!.execute({ target: 'project' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraNotAuthenticatedError', code: 'omnara_not_authenticated' });

    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(usageReport()));
    const harness = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_usage')!;
    await tool.execute({ target: 'project' }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ target: 'project' }, execFor());
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      tool.execute({ target: 'project' }, execFor(aborted.signal)),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const hangingFetch = vi.fn(async (_input: FetchInput, _init?: FetchInit) => {
      markStarted();
      return await new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hanging = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.byName
      .get('omnara_usage')!
      .execute({ target: 'project' }, execFor(controller.signal));
    await started;
    controller.abort();
    await expectAborted(pending, 'omnara_usage');

    const failing = createUsageHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: createRecordingFetch(() =>
          jsonResponse({ error: `forbidden Bearer ${PAT}`, code: 'forbidden' }, 403),
        ).fetchImpl,
      },
    });
    let caught: unknown;
    try {
      await failing.byName.get('omnara_usage')!.execute({ target: 'project' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 403, code: 'forbidden' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);
  });

  it('rejects extra secret-like fields on both output branches', () => {
    const harness = createUsageHarness();
    const tool = harness.byName.get('omnara_usage')!;
    const report = {
      target: 'project',
      view: 'report',
      orgId: ORG_A,
      projectId: PROJ_A,
      totals: {
        modelCalls: 1,
        inputTokens: 1,
        outputTokens: 1,
        cacheReadInputTokens: 0,
        cacheWriteInputTokens: 0,
        reasoningOutputTokens: 0,
        providerReportedUsd: '0',
        effectiveUsd: '0',
      },
      byModel: [],
      truncated: false,
    };
    const timeseries = {
      target: 'org',
      view: 'timeseries',
      orgId: ORG_A,
      timezone: 'UTC',
      interval: 'day',
      metric: 'sum_tokens',
      bucketStarts: [],
      windowUntil: UPDATED,
      activeAgents: 0,
      totals: report.totals,
      series: [],
      truncated: false,
    };
    for (const valid of [report, timeseries]) {
      expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
      ).toBeGreaterThan(0);
    }
  });
});
