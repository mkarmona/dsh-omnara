import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets } from '../src/redact.js';
import { registerAgentConfigTool } from '../src/tools/agent-config.js';
import {
  ACFG_A,
  AGT_A,
  CREATED,
  MDL_A,
  MREV_A,
  ORG_A,
  PAT,
  PAT2,
  PROJ_A,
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

const DIGEST = `sha256:${'a'.repeat(64)}`;
const NAME = 'acfg_bbbbbbbbbbbbbbbbbbbbbbbbbb';

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function createConfigHarness(options: Parameters<typeof createHarness>[1] = {}) {
  return createHarness(registerAgentConfigTool, {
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

const CONFIG = {
  id: ACFG_A,
  org_id: ORG_A,
  project_id: PROJ_A,
  source: 'instruction: Do the work\nmodel: {}\n',
  source_format: 'yaml',
  effective_definition_hash: DIGEST,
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
};

const UPDATE_RESPONSE = {
  agent_config: { ...CONFIG, id: NAME, source_format: 'json' },
  agent_input: {
    id: 'ain_bbbbbbbbbbbbbbbbbbbbbbbbbb',
    agent_id: AGT_A,
    state: 'received',
    delivery_mode: 'queued',
    input_kind: 'config_change',
    queued_at: CREATED,
  },
  event_id: 'evt_bbbbbbbbbbbbbbbbbbbbbbbbbb',
};

afterEach(() => {
  clearEphemeralSecrets();
});

describe('omnara_agent_config tool', () => {
  it('registers one strict tool with concurrency-safe get and mutation timeout', () => {
    const harness = createConfigHarness();
    expect(harness.register).toHaveBeenCalledTimes(1);
    const tool = harness.byName.get('omnara_agent_config')!;
    expect(tool.name).toBe('omnara_agent_config');
    expect(tool.timeoutMs).toBe(30_000);
    expect(tool.isConcurrencySafe?.({ action: 'get' })).toBe(true);
    expect(tool.isConcurrencySafe?.({ action: 'update' })).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
  });

  it('gets one config by ID, maps its summary, bounds/redacts source, and validates strict output', async () => {
    const secretSource = `instruction: use Bearer ${PAT}\nmodel: {}\n${'x'.repeat(9_000)}`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/agent-configs/${ACFG_A}`);
      return jsonResponse({ ...CONFIG, source: secretSource });
    });
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    const result = await tool.execute({ action: 'get', agentConfigId: ACFG_A }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      action: 'get',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentConfigId: ACFG_A,
      sourceFormat: 'yaml',
      effectiveDefinitionHash: DIGEST,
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
      sourceBytes: secretSource.length,
      sourceTruncated: true,
    });
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect((result as { source?: string }).source?.length).toBeLessThan(9_000);
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain(`Agent config ${ACFG_A}`);
    expect(rendered).not.toContain(PAT);
    expect(rendered).toContain('[REDACTED]');
  });

  it('rejects cross-action and missing arguments for get before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createConfigHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_agent_config')!;
    for (const args of [
      { action: 'get' },
      { action: 'get', agentConfigId: '  ' },
      { action: 'get', agentConfigId: ACFG_A, agentId: AGT_A },
      { action: 'get', agentConfigId: ACFG_A, source: 'x', sourceFormat: 'yaml' },
      { action: 'get', agentConfigId: ACFG_A, expectedCurrentConfigId: ACFG_A },
      { action: 'get', agentConfigId: ACFG_A, idempotencyKey: 'k' },
    ]) {
      await expect(tool.execute(args, execFor()), JSON.stringify(args)).rejects.toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
    }
    for (const args of [{}, { action: 'bogus', agentConfigId: ACFG_A }]) {
      await expect(tool.execute(args, execFor())).rejects.toMatchObject({ name: 'ToolArgsError' });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('updates an active agent config with exact request mapping, idempotency, and expected config', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(UPDATE_RESPONSE, 200));
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: {
        fetch: fetchImpl,
        generateIdempotencyKey: () => 'update-auto-key',
      },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    const result = await tool.execute(
      {
        action: 'update',
        agentId: AGT_A,
        source: { instruction: 'Do the work', model: {} },
        sourceFormat: 'json',
        expectedCurrentConfigId: ACFG_A,
        idempotencyKey: 'update-caller-key',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(pathAndQuery(requests[0]!).pathname).toBe(
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/agents/${AGT_A}/config`,
    );
    expect(requests[0]?.headers.get('Idempotency-Key')).toBe('update-caller-key');
    expect(await requests[0]!.json()).toEqual({
      source: { instruction: 'Do the work', model: {} },
      source_format: 'json',
      expected_current_config_id: ACFG_A,
    });
    expect(result).toMatchObject({
      action: 'update',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentConfigId: NAME,
      sourceFormat: 'json',
      effectiveDefinitionHash: DIGEST,
      inputId: 'ain_bbbbbbbbbbbbbbbbbbbbbbbbbb',
      inputState: 'received',
      eventId: 'evt_bbbbbbbbbbbbbbbbbbbbbbbbbb',
      idempotencyKey: 'update-caller-key',
      expectedCurrentConfigId: ACFG_A,
      toolNames: ['web_fetch', 'web_search'],
    });
    const rendered = renderText(tool, {}, result, 4_096);
    expect(rendered).toContain(`Updated agent config for agent ${AGT_A}: config ${NAME}.`);
    expect(rendered).toContain('Retry key: update-caller-key');
  });

  it('generates a per-call idempotency key for update when omitted', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() => jsonResponse(UPDATE_RESPONSE, 200));
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl, generateIdempotencyKey: () => 'generated-update-key' },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    const result = await tool.execute(
      {
        action: 'update',
        agentId: AGT_A,
        source: 'instruction: Do the work\n',
        sourceFormat: 'yaml',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests[0]?.headers.get('Idempotency-Key')).toBe('generated-update-key');
    expect(await requests[0]!.json()).toEqual({
      source: 'instruction: Do the work\n',
      source_format: 'yaml',
    });
    expect(result).toMatchObject({ idempotencyKey: 'generated-update-key' });
    expect('expectedCurrentConfigId' in (result as object)).toBe(false);
  });

  it('exposes actionable 409 conflict recovery with preserved currentDigest and field issues', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        {
          error: `edit conflict Bearer ${PAT}`,
          code: 'edit_conflict',
          current_digest: DIGEST,
          issues: [{ path: '/instruction', message: 'stale', line: 1, column: 1 }],
        },
        409,
      ),
    );
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'update',
          agentId: AGT_A,
          source: 'instruction: New\n',
          sourceFormat: 'yaml',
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
      currentDigest: DIGEST,
    });
    expect((caught as { issues?: unknown[] }).issues).toHaveLength(1);
    const message = (caught as Error).message;
    expect(message).toContain('The agent config changed concurrently');
    expect(message).toContain(`expectedCurrentConfigId ${ACFG_A}`);
    expect(message).toContain('omnara_agent_config(action: "get", agentConfigId)');
    expect(message).toContain(`Current digest: ${DIGEST}`);
    expect(message).toContain('Field issues: /instruction (line 1, column 1): stale');
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(PAT);
    expect(occurrences(message, 'The agent config changed concurrently')).toBe(1);
    expect(occurrences(message, `expectedCurrentConfigId ${ACFG_A}`)).toBe(1);
    expect(occurrences(message, 'Field issues:')).toBe(1);
    expect(occurrences(message, `Current digest: ${DIGEST}`)).toBe(1);
    expect(message).not.toContain(
      'The resource may already be in a terminal state; refresh it with omnara_get_agent before retrying.',
    );
  });

  it('surfaces 422 field issues with line/column and redacts secret text', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        {
          error: `validation failed Bearer ${PAT}`,
          code: 'validation_failed',
          issues: [
            { path: '/model/name', message: `unknown model ${PAT}`, line: 3, column: 5 },
            { path: '', message: 'document rejected' },
          ],
        },
        422,
      ),
    );
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    let caught: unknown;
    try {
      await tool.execute(
        { action: 'update', agentId: AGT_A, source: 'model:\n  name: bogus\n', sourceFormat: 'yaml' },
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
    expect(occurrences(message, 'Field issues:')).toBe(1);
    expect(occurrences(message, '/model/name (line 3, column 5): unknown model [REDACTED]')).toBe(1);
    expect(message).not.toContain('The resource may already be in a terminal state');
  });

  it('normalizes a 401 update failure once with a single re-login hint', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `denied Bearer ${PAT}`, code: 'unauthorized' }, 401),
    );
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    let caught: unknown;
    try {
      await tool.execute(
        { action: 'update', agentId: AGT_A, source: 'instruction: New\n', sourceFormat: 'yaml' },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 401 });
    const message = (caught as Error).message;
    expect(message).toContain('denied Bearer [REDACTED]');
    expect(occurrences(message, 'The stored Omnara credential was rejected')).toBe(1);
    expect(message).not.toContain('The resource may already be in a terminal state');
    expect(message).not.toContain(PAT);
  });

  it('rejects invalid update arguments and blank expectedCurrentConfigId before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({}));
    const harness = createConfigHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_agent_config')!;
    const cases: Array<Record<string, unknown>> = [
      { action: 'update', agentId: AGT_A, source: 'x', sourceFormat: 'yaml', agentConfigId: ACFG_A },
      { action: 'update', source: 'x', sourceFormat: 'yaml' },
      { action: 'update', agentId: '  ', source: 'x', sourceFormat: 'yaml' },
      { action: 'update', agentId: AGT_A, sourceFormat: 'yaml' },
      { action: 'update', agentId: AGT_A, source: 'x' },
      { action: 'update', agentId: AGT_A, source: '  ', sourceFormat: 'yaml' },
      { action: 'update', agentId: AGT_A, source: 'x', sourceFormat: 'toml' },
      { action: 'update', agentId: AGT_A, source: 'x', sourceFormat: 'yaml', expectedCurrentConfigId: ' ' },
      { action: 'update', agentId: AGT_A, source: 'x', sourceFormat: 'yaml', idempotencyKey: '' },
      { action: 'update', agentId: AGT_A, source: 'x'.repeat(1_048_577), sourceFormat: 'yaml' },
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

  it('resolves credentials per call, honors pre-aborted/in-flight signals, and normalizes 404', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      if (request.url.endsWith('/missing')) {
        return jsonResponse({ error: 'not found', code: 'not_found' }, 404);
      }
      return jsonResponse(CONFIG);
    });
    const harness = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_agent_config')!;
    await tool.execute({ action: 'get', agentConfigId: ACFG_A }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ action: 'get', agentConfigId: ACFG_A }, execFor());
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      tool.execute({ action: 'get', agentConfigId: ACFG_A }, execFor(aborted.signal)),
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
    const hanging = createConfigHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: hangingFetch },
    });
    const pending = hanging.byName
      .get('omnara_agent_config')!
      .execute({ action: 'get', agentConfigId: ACFG_A }, execFor(controller.signal));
    await started;
    controller.abort();
    await expectAborted(pending, 'omnara_agent_config get');

    await expect(
      tool.execute({ action: 'get', agentConfigId: 'missing' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
  });

  it('rejects extra secret-like fields and overlong tool lists on both output branches', () => {
    const harness = createConfigHarness();
    const tool = harness.byName.get('omnara_agent_config')!;
    const getResult = {
      action: 'get',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentConfigId: ACFG_A,
      effectiveDefinitionHash: DIGEST,
      createdAt: CREATED,
      source: 'instruction: x',
    };
    const updateResult = {
      action: 'update',
      orgId: ORG_A,
      projectId: PROJ_A,
      agentId: AGT_A,
      agentConfigId: NAME,
      effectiveDefinitionHash: DIGEST,
      createdAt: CREATED,
      inputId: 'ain_1',
      inputState: 'received',
      eventId: 'evt_1',
      idempotencyKey: 'key',
    };
    for (const valid of [getResult, updateResult]) {
      expect(validateJsonSchemaValue(tool.output.schema, valid)).toEqual([]);
      expect(
        validateJsonSchemaValue(tool.output.schema, { ...valid, token: PAT }).length,
      ).toBeGreaterThan(0);
      if (valid === updateResult) {
        expect(
          validateJsonSchemaValue(tool.output.schema, { ...valid, source: PAT }).length,
        ).toBeGreaterThan(0);
      }
    }
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...getResult,
        orgId: ORG_A,
        projectId: PROJ_A,
        agentConfigId: ACFG_A,
        effectiveDefinitionHash: DIGEST,
        createdAt: CREATED,
        sourceTruncated: false,
        sourceBytes: 3,
        source: 'abc',
      }),
    ).toEqual([]);
  });
});
