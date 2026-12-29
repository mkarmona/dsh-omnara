import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import {
  MAX_CRON_PREVIEW_BYTES,
  mapCronTrigger,
  registerCronTriggerTools,
} from '../src/tools/cron-triggers.js';
import {
  CREATED,
  ORG_A,
  ORG_B,
  PAT,
  PAT2,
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
import type { FetchInit, FetchInput } from './helpers/omnara-tools.js';

const CRON_A = 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const CRON_B = 'cron_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const APRF_A = 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ITG_A = 'itg_aaaaaaaaaaaaaaaaaaaaaaaaaa';

afterEach(() => {
  clearEphemeralSecrets();
});

function createCronHarness(options: Parameters<typeof createHarness>[1] = {}) {
  return createHarness(registerCronTriggerTools, {
    config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A }),
    stored: { value: PAT, source: 'env' },
    ...options,
  });
}

function currentUser(orgs: Array<{ id: string; name: string; role: string }>) {
  return {
    user: {
      id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      email: 'user@example.test',
      display_name: 'Test User',
    },
    orgs: orgs.map((org) => ({ ...org, created_at: CREATED })),
  };
}

function projectRow(id: string, name: string) {
  return {
    id,
    org_id: ORG_A,
    name,
    created_at: CREATED,
    updated_at: UPDATED,
    access: { can_read: true, can_manage: false, can_manage_access: false, can_operate: true },
  };
}

function triggerBody(overrides: Record<string, unknown> = {}) {
  return {
    id: CRON_A,
    org_id: ORG_A,
    project_id: PROJ_A,
    name: 'nightly-report',
    target: { type: 'agent', agent_id: AGT_A },
    cron: '0 9 * * *',
    timezone: 'UTC',
    message_template: 'Run {{.trigger.local_date}} report',
    enabled: true,
    last_fired_at: CREATED,
    next_fire_at: UPDATED,
    failure_report: null,
    last_run: null,
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function expectedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CRON_A,
    name: 'nightly-report',
    target: { type: 'agent', agentId: AGT_A },
    cron: '0 9 * * *',
    timezone: 'UTC',
    enabled: true,
    messageTemplatePreview: 'Run {{.trigger.local_date}} report',
    messageTemplateTruncated: false,
    lastFiredAt: CREATED,
    nextFireAt: UPDATED,
    failureReport: null,
    lastRun: null,
    createdAt: CREATED,
    updatedAt: UPDATED,
    ...overrides,
  };
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe('v0.13.0 C1 omnara_cron_triggers read-only tool', () => {
  it('registers one read-only tool with strict action enum, lean description, and no mutation SDK surface', () => {
    const harness = createCronHarness();
    expect(harness.tools.map((tool) => tool.name)).toEqual(['omnara_cron_triggers']);
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    expect(tool.description.length).toBeLessThanOrEqual(300);
    expect(tool.description.split(/(?<=[.!?])\s+/u).filter((s) => s.length > 0).length).toBeLessThanOrEqual(2);
    expect(tool.description).toMatch(/read-only/i);
    expect(tool.description).toMatch(/list/i);
    expect(tool.description).toMatch(/get/i);
    expect(tool.description).not.toMatch(/allowArchiveWithoutAsk|allowCronDeleteWithoutAsk|permissionMode/);
    expect(tool.description).not.toMatch(/cron syntax|five-field/i);

    const parameters = tool.parameters as {
      properties: Record<string, { enum?: string[]; description?: string }>;
      required?: string[];
    };
    expect(parameters.properties.action?.enum).toEqual(['list', 'get']);
    expect(parameters.required).toContain('action');
    expect(parameters.properties.sort?.enum).toEqual([
      'name',
      '-name',
      '-updated_at',
      'updated_at',
      '-created_at',
      'created_at',
    ]);

    const source = readFileSync(join(import.meta.dirname, '..', 'src/tools/cron-triggers.ts'), 'utf8');
    for (const forbidden of [
      'createCronTrigger',
      'updateCronTrigger',
      'deleteCronTrigger',
      'runCronTrigger',
      'node:fs',
      'child_process',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'addEventListener',
      'eval(',
      'new Function',
      'allowArchiveWithoutAsk',
      'allowCronDeleteWithoutAsk',
      'permissionMode',
      'isDestructiveAction',
    ]) {
      expect(source, `src/tools/cron-triggers.ts must not contain ${forbidden}`).not.toContain(
        forbidden,
      );
    }
    for (const required of [
      "name: 'omnara_cron_triggers'",
      "const CRON_ACTIONS = ['list', 'get'] as const",
      "const CRON_TRIGGER_ID_PATTERN = /^cron_[a-z2-7]{26}$/u;",
      'const AGENT_ID_PATTERN = /^agt_[a-z2-7]{26}$/u;',
      'const AGENT_PROFILE_ID_PATTERN = /^aprf_[a-z2-7]{26}$/u;',
      'const INTEGRATION_ID_PATTERN = /^itg_[a-z2-7]{26}$/u;',
      'const MAX_NAME_FILTER_CHARS = 200;',
      'omnaraSdk.listCronTriggers(',
      'omnaraSdk.getCronTrigger(',
      'resolveScope(',
      '...signal',
      'assertNotAborted(exec.signal)',
      'redactDeep(result)',
      'trimToBudget(',
      'normalizeToolError(error)',
      "throw invalid('action must be one of list or get.')",
    ]) {
      expect(source, `src/tools/cron-triggers.ts must contain ${required}`).toContain(required);
    }
    expect(source, 'no mutation SDK calls').not.toMatch(
      /omnaraSdk\.(?:create|update|delete|run)[A-Za-z]*CronTrigger/u,
    );
  });

  it('lists all three target types with exact wire query mapping and bounded/redacted previews', async () => {
    const settings = {
      channel: 'C123',
      apiKey: PAT,
      nested: { blob: 's'.repeat(5_000) },
    };
    const bigTemplate = `${'t'.repeat(65_000)}${PAT}${'z'.repeat(65_536 - 65_000 - PAT.length)}`;
    const boundaryTemplate = `${'a'.repeat(MAX_CRON_PREVIEW_BYTES - 6)}${PAT}${'b'.repeat(1_000)}`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers`);
      expect(query.get('name')).toBe('nightly-*?\\*');
      expect(query.get('agent_id')).toBe(AGT_A);
      expect(query.get('agent_profile_id')).toBe(APRF_A);
      expect(query.get('integration_id')).toBe(ITG_A);
      expect(query.get('sort')).toBe('-updated_at');
      expect(query.get('limit')).toBe('25');
      expect(query.get('cursor')).toBe('cur-1');
      return jsonResponse({
        data: [
          triggerBody(),
          triggerBody({
            id: CRON_B,
            name: 'profile-launch',
            target: { type: 'profile', agent_profile_id: APRF_A },
            message_template: 'Launch on {{.trigger.local_date}}',
          }),
          triggerBody({
            id: 'cron_cccccccccccccccccccccccccc',
            name: 'integration-handoff',
            target: { type: 'integration', integration_id: ITG_A, settings },
            message_template: undefined,
            failure_report: {
              message: `render failed ${PAT}`,
              will_retry: true,
              failed_at: CREATED,
              code: 'template_error',
            },
            last_run: {
              state: 'failed',
              created_at: CREATED,
              updated_at: UPDATED,
              failure_message: 'coarse provider failure',
            },
          }),
        ],
        next_cursor: 'cur-2',
      });
    });
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const result = await tool.execute(
      {
        action: 'list',
        name: 'nightly-*?\\*',
        agentId: AGT_A,
        agentProfileId: APRF_A,
        integrationId: ITG_A,
        sort: '-updated_at',
        limit: 25,
        cursor: 'cur-1',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'list',
      orgId: ORG_A,
      projectId: PROJ_A,
      nextCursor: 'cur-2',
      truncated: false,
    });
    const items = (result as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual(expectedRow());
    expect(items[1]).toEqual(
      expectedRow({
        id: CRON_B,
        name: 'profile-launch',
        target: { type: 'profile', agentProfileId: APRF_A },
        messageTemplatePreview: 'Launch on {{.trigger.local_date}}',
      }),
    );
    const integration = items[2] as Record<string, unknown>;
    expect(integration['id']).toBe('cron_cccccccccccccccccccccccccc');
    expect(integration['target']).toMatchObject({
      type: 'integration',
      integrationId: ITG_A,
      settingsTruncated: true,
    });
    const integrationTarget = integration['target'] as Record<string, unknown>;
    const settingsPreview = integrationTarget['settingsPreview'] as string;
    expect(Buffer.byteLength(settingsPreview, 'utf8')).toBeLessThanOrEqual(MAX_CRON_PREVIEW_BYTES);
    expect(settingsPreview).toContain('[REDACTED]');
    expect(settingsPreview).not.toContain(PAT);
    expect(integration['failureReport']).toEqual({
      message: 'render failed [REDACTED]',
      willRetry: true,
      failedAt: CREATED,
      code: 'template_error',
    });
    expect(integration['lastRun']).toEqual({
      state: 'failed',
      createdAt: CREATED,
      updatedAt: UPDATED,
      failureMessage: 'coarse provider failure',
    });
    expect(integration['messageTemplatePreview']).toBeUndefined();
    expect(integration['messageTemplateTruncated']).toBe(false);
    expect(requests).toHaveLength(1);

    const rendered = renderText(tool, { action: 'list' }, result, 4_096);
    expect(rendered).toContain('nightly-report');
    expect(rendered).toContain(CRON_A);
    expect(rendered).toContain('More results: call omnara_cron_triggers');
    expect(renderText(tool, { action: 'list' }, result, 4_096)).not.toContain(PAT);

    // Oversized message_template is redacted before truncation and bounded.
    const oversized = createRecordingFetch(() =>
      jsonResponse({
        data: [
          triggerBody({ message_template: bigTemplate }),
          triggerBody({ id: CRON_B, message_template: boundaryTemplate }),
        ],
        next_cursor: null,
      }),
    );
    const oversizedHarness = createCronHarness({ deps: { fetch: oversized.fetchImpl } });
    const oversizedTool = oversizedHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const oversizedResult = await oversizedTool.execute({ action: 'list' }, execFor());
    validateOutput(oversizedTool, oversizedResult);
    const rows = (oversizedResult as { items: Array<Record<string, unknown>> }).items;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const preview = row['messageTemplatePreview'] as string;
      expect(row['messageTemplateTruncated']).toBe(true);
      expect(Buffer.byteLength(preview, 'utf8')).toBeLessThanOrEqual(MAX_CRON_PREVIEW_BYTES);
      expect(preview).not.toContain('omnara_pat_v1');
      expect(preview).not.toContain(PAT);
    }
    expect(renderText(oversizedTool, { action: 'list' }, oversizedResult, 4_096)).not.toContain(PAT);
  });

  it('omits unprovided query params on list and accepts glob/backslash passthrough up to 200 chars', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    await tool.execute({ action: 'list' }, execFor());
    expect(requests).toHaveLength(1);
    expect(Array.from(pathAndQuery(requests[0]!).query.keys())).toEqual([]);

    const glob = `${'a'.repeat(190)}*?\\*`;
    await tool.execute({ action: 'list', name: glob }, execFor());
    expect(pathAndQuery(requests[1]!).query.get('name')).toBe(glob);
    await tool.execute({ action: 'list', name: 'a'.repeat(200) }, execFor());
    expect(pathAndQuery(requests[2]!).query.get('name')).toBe('a'.repeat(200));
  });

  it('resolves org/project scope with precedence, sole-visible auto-select, and ambiguity listing all without guessing', async () => {
    const explicit = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/cron-triggers`);
      expect(query.has('limit')).toBe(false);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const explicitHarness = createCronHarness({ deps: { fetch: explicit.fetchImpl } });
    const explicitTool = explicitHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    await explicitTool.execute(
      { action: 'list', orgId: ORG_B, projectId: PROJ_B },
      execFor(),
    );
    expect(explicit.requests).toHaveLength(1);

    const session = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/projects/${PROJ_B}/cron-triggers`);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const sessionHarness = createCronHarness({ deps: { fetch: session.fetchImpl } });
    sessionHarness.service.setSessionScope({ orgId: ORG_B, projectId: PROJ_B });
    await sessionHarness.byName
      .get('omnara_cron_triggers')!
      .execute({ action: 'list' }, execFor());
    expect(session.requests).toHaveLength(1);

    const sole = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(currentUser([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse({
          data: [projectRow(PROJ_A, 'Alpha Project')],
          next_cursor: null,
        });
      }
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers`);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const soleHarness = createCronHarness({ config: Config({}), deps: { fetch: sole.fetchImpl } });
    const soleResult = await soleHarness.byName
      .get('omnara_cron_triggers')!
      .execute({ action: 'list' }, execFor());
    expect((soleResult as { orgId: string }).orgId).toBe(ORG_A);
    expect((soleResult as { projectId: string }).projectId).toBe(PROJ_A);
    expect(sole.requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/projects`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers`,
    ]);

    const ambiguousOrgs = createRecordingFetch((request) => {
      expect(pathAndQuery(request).pathname).toBe('/v1/me');
      return jsonResponse(
        currentUser([
          { id: ORG_A, name: 'Alpha Org', role: 'owner' },
          { id: ORG_B, name: 'Beta Org', role: 'member' },
        ]),
      );
    });
    const ambiguousOrgHarness = createCronHarness({
      config: Config({}),
      deps: { fetch: ambiguousOrgs.fetchImpl },
    });
    let orgMessage = '';
    try {
      await ambiguousOrgHarness.byName
        .get('omnara_cron_triggers')!
        .execute({ action: 'list' }, execFor());
    } catch (error) {
      orgMessage = (error as Error).message;
      expect((error as Error).name).toBe('OmnaraMissingIdError');
    }
    expect(orgMessage).toContain(ORG_A);
    expect(orgMessage).toContain(ORG_B);
    expect(orgMessage).toMatch(/multiple organizations are visible/i);

    const ambiguousProjects = createRecordingFetch((request) => {
      expect(pathAndQuery(request).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
      return jsonResponse({
        data: [projectRow(PROJ_A, 'Alpha Project'), projectRow(PROJ_B, 'Beta Project')],
        next_cursor: null,
      });
    });
    const ambiguousProjectHarness = createCronHarness({
      config: Config({ defaultOrgId: ORG_A }),
      deps: { fetch: ambiguousProjects.fetchImpl },
    });
    let projectMessage = '';
    try {
      await ambiguousProjectHarness.byName
        .get('omnara_cron_triggers')!
        .execute({ action: 'list' }, execFor());
    } catch (error) {
      projectMessage = (error as Error).message;
      expect((error as Error).name).toBe('OmnaraMissingIdError');
    }
    expect(projectMessage).toContain(PROJ_A);
    expect(projectMessage).toContain(PROJ_B);
    expect(projectMessage).toMatch(/multiple projects are visible/i);

    const forbidden = createRecordingFetch((request) => {
      expect(pathAndQuery(request).pathname).toBe('/v1/me');
      return jsonResponse({ error: 'forbidden', code: 'forbidden' }, 403);
    });
    const orgKeyHarness = createCronHarness({ config: Config({}), deps: { fetch: forbidden.fetchImpl } });
    let orgKeyMessage = '';
    try {
      await orgKeyHarness.byName
        .get('omnara_cron_triggers')!
        .execute({ action: 'list' }, execFor());
    } catch (error) {
      orgKeyMessage = (error as Error).message;
    }
    expect(orgKeyMessage).toMatch(/HTTP 403/);
    expect(orgKeyMessage).toMatch(/Pass orgId, set defaultOrgId/);
  });

  it('gets one trigger with bounded/redacted detail and separate lastRun vs failureReport fields', async () => {
    const settings = { channel: `C-${PAT}`, token: `Bearer ${PAT}`, huge: 'h'.repeat(20_000) };
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
      return jsonResponse(
        triggerBody({
          name: `nightly-${PAT}`,
          target: { type: 'integration', integration_id: ITG_A, settings },
          message_template: `${'m'.repeat(MAX_CRON_PREVIEW_BYTES + 100)} ${PAT}`,
          failure_report: {
            message: `failure ${PAT} ${'f'.repeat(10_000)}`,
            will_retry: false,
            failed_at: CREATED,
          },
          last_run: {
            state: 'completed',
            created_at: CREATED,
            updated_at: UPDATED,
            failure_message: null,
          },
        }),
      );
    });
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const result = await tool.execute({ action: 'get', cronTriggerId: CRON_A }, execFor());
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'get',
      orgId: ORG_A,
      projectId: PROJ_A,
      truncated: false,
    });
    const trigger = (result as { trigger: Record<string, unknown> }).trigger;
    expect(trigger['id']).toBe(CRON_A);
    expect(trigger['name']).toBe('nightly-[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(trigger['messageTemplateTruncated']).toBe(true);
    const preview = trigger['messageTemplatePreview'] as string;
    expect(Buffer.byteLength(preview, 'utf8')).toBeLessThanOrEqual(MAX_CRON_PREVIEW_BYTES);
    expect(preview).not.toContain(PAT);
    const target = trigger['target'] as Record<string, unknown>;
    expect(target['type']).toBe('integration');
    expect(target['integrationId']).toBe(ITG_A);
    expect(target['settingsTruncated']).toBe(true);
    expect(Buffer.byteLength(target['settingsPreview'] as string, 'utf8')).toBeLessThanOrEqual(
      MAX_CRON_PREVIEW_BYTES,
    );
    const failureReport = trigger['failureReport'] as Record<string, unknown>;
    expect(failureReport['willRetry']).toBe(false);
    expect(failureReport['failedAt']).toBe(CREATED);
    expect(failureReport['message']).toContain('[REDACTED]');
    expect(failureReport['message']).not.toContain(PAT);
    expect(Buffer.byteLength(failureReport['message'] as string, 'utf8')).toBeLessThanOrEqual(512);
    expect(trigger['lastRun']).toEqual({
      state: 'completed',
      createdAt: CREATED,
      updatedAt: UPDATED,
      failureMessage: null,
    });
    // Never merge last_run into failure_report or vice versa.
    expect(trigger['lastRun']).not.toHaveProperty('message');
    expect(trigger['failureReport']).not.toHaveProperty('state');
    expect(JSON.stringify(trigger['failureReport'])).not.toContain('completed');
    expect(requests).toHaveLength(1);

    const rendered = renderText(tool, { action: 'get', cronTriggerId: CRON_A }, result, 4_096);
    expect(rendered).toContain(CRON_A);
    expect(rendered).not.toContain(PAT);

    // get with only last_run keeps failureReport null and lastRun separate.
    const lastRunOnly = createRecordingFetch(() =>
      jsonResponse(
        triggerBody({
          last_run: {
            state: 'failed',
            created_at: CREATED,
            updated_at: UPDATED,
            failure_message: 'coarse only',
          },
          failure_report: null,
        }),
      ),
    );
    const lastRunHarness = createCronHarness({ deps: { fetch: lastRunOnly.fetchImpl } });
    const lastRunTool = lastRunHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const lastRunResult = await lastRunTool.execute(
      { action: 'get', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(lastRunTool, lastRunResult);
    const lastRunTrigger = (lastRunResult as { trigger: Record<string, unknown> }).trigger;
    expect(lastRunTrigger['failureReport']).toBeNull();
    expect(lastRunTrigger['lastRun']).toEqual({
      state: 'failed',
      createdAt: CREATED,
      updatedAt: UPDATED,
      failureMessage: 'coarse only',
    });
  });

  it('maps unknown last_run states and unknown/malformed targets neutrally without fabricating failed or agent', async () => {
    const harness = createCronHarness();
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;

    const skippedBody = triggerBody({
      id: CRON_A,
      name: 'skipped-state',
      last_run: {
        state: 'skipped',
        created_at: CREATED,
        updated_at: UPDATED,
        failure_message: 'not a failure',
      },
    });
    const canceledBody = triggerBody({
      id: CRON_B,
      name: 'canceled-state',
      last_run: {
        state: 'canceled',
        created_at: CREATED,
        updated_at: UPDATED,
        failure_message: null,
      },
    });
    const futureBody = triggerBody({
      id: 'cron_cccccccccccccccccccccccccc',
      name: 'future-target',
      target: { type: 'future_kind', agent_id: AGT_A },
    });
    const { target: _omittedTarget, ...noTargetBody } = triggerBody({
      id: 'cron_dddddddddddddddddddddddddd',
      name: 'missing-target',
    });
    const emptyAgentBody = triggerBody({
      id: 'cron_eeeeeeeeeeeeeeeeeeeeeeeeee',
      name: 'empty-agent',
      target: { type: 'agent', agent_id: '' },
    });

    const rows = [skippedBody, canceledBody, futureBody, noTargetBody, emptyAgentBody].map((body) =>
      mapCronTrigger(body),
    );
    expect(rows[0]?.lastRun).toBeNull();
    expect(rows[1]?.lastRun).toBeNull();
    expect(rows[0]?.failureReport).toBeNull();
    expect(rows[1]?.failureReport).toBeNull();
    for (const row of rows.slice(2)) {
      expect(row.target).toEqual({ type: 'unknown' });
      expect(JSON.stringify(row.target)).not.toContain('"agentId":""');
    }

    // Real SDK fetch path: the SDK relaxedResponseValidator tolerates unknown
    // enum values and unknown string discriminators, so unknown target.type and
    // last_run.state reach mapCronTrigger in production. Only a missing target
    // and an empty/invalid agent_id (brand regex) are rejected upstream with
    // ZodError, so those two shapes use the fake-client block below instead.
    const realFetch = createRecordingFetch(() =>
      jsonResponse({
        data: [skippedBody, canceledBody, futureBody],
        next_cursor: null,
      }),
    );
    const realHarness = createCronHarness({ deps: { fetch: realFetch.fetchImpl } });
    const realTool = realHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const realResult = (await realTool.execute({ action: 'list' }, execFor())) as {
      action: string;
      orgId: string;
      projectId: string;
      items: typeof rows;
      nextCursor: null;
      truncated: boolean;
    };
    validateOutput(realTool, realResult);
    expect(realFetch.requests).toHaveLength(1);
    expect(realResult.items).toEqual(rows.slice(0, 3));
    expect(realResult.items[0]?.lastRun).toBeNull();
    expect(realResult.items[1]?.lastRun).toBeNull();
    expect(realResult.items[2]?.target).toEqual({ type: 'unknown' });
    const realJson = JSON.stringify(realResult);
    expect(realJson.toLowerCase()).not.toContain('failed');
    expect(realJson).not.toContain('"agentId":""');
    const realRendered = renderText(realTool, { action: 'list' }, realResult, 4_096);
    expect(realRendered).not.toContain('Last run: failed');
    expect(realRendered.toLowerCase()).not.toContain('failed');
    expect(realRendered).not.toMatch(/\bagent\s*[,)]/u);
    expect(realRendered).toContain('Last run: none');
    expect(realRendered).toContain('unknown target');

    // Fake SDK client for the two shapes the real response validator rejects
    // upstream (missing target, empty agent_id), pinning mapper/render directly.
    const fakeClient = {
      get: vi.fn(async () => ({
        data: { data: [noTargetBody, emptyAgentBody], next_cursor: null },
      })),
    };
    vi.spyOn(harness.service, 'resolveClient').mockResolvedValue(fakeClient as never);
    const result = (await tool.execute({ action: 'list' }, execFor())) as {
      action: string;
      orgId: string;
      projectId: string;
      items: typeof rows;
      nextCursor: null;
      truncated: boolean;
    };
    validateOutput(tool, result);
    expect(result.items).toEqual(rows.slice(3));
    expect(fakeClient.get).toHaveBeenCalledTimes(1);
    const json = JSON.stringify(result);
    expect(json.toLowerCase()).not.toContain('failed');
    expect(json).not.toContain('"agentId":""');

    const rendered = renderText(tool, { action: 'list' }, result, 4_096);
    expect(rendered).not.toContain('Last run: failed');
    expect(rendered.toLowerCase()).not.toContain('failed');
    expect(rendered).not.toMatch(/\bagent\s*[,)]/u);
    expect(rendered).toContain('unknown target');
  });

  it('rejects missing/invalid cronTriggerId and cross-action args before network without echoing input', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const invalidCases: Array<Record<string, unknown>> = [
      { action: 'get' },
      { action: 'get', cronTriggerId: '' },
      { action: 'get', cronTriggerId: '   ' },
      { action: 'get', cronTriggerId: 'not-a-cron-id' },
      { action: 'get', cronTriggerId: 'cron_BADVALUE' },
      { action: 'get', cronTriggerId: `cron_${'a'.repeat(200)}` },
      { action: 'get', cronTriggerId: CRON_A, name: 'glob*' },
      { action: 'get', cronTriggerId: CRON_A, agentId: AGT_A },
      { action: 'get', cronTriggerId: CRON_A, agentProfileId: APRF_A },
      { action: 'get', cronTriggerId: CRON_A, integrationId: ITG_A },
      { action: 'get', cronTriggerId: CRON_A, sort: 'name' },
      { action: 'get', cronTriggerId: CRON_A, cursor: 'cur' },
      { action: 'get', cronTriggerId: CRON_A, limit: 5 },
      { action: 'list', cronTriggerId: CRON_A },
      { action: 'list', name: '   ' },
      { action: 'list', name: 'a'.repeat(201) },
      { action: 'list', name: 'bad\u0000glob' },
      { action: 'list', name: `name-${PAT}` + 'a'.repeat(300) },
      { action: 'list', name: 42 },
      { action: 'list', agentId: 'not-an-agent-id' },
      { action: 'list', agentId: `agt_${PAT}` },
      { action: 'list', agentProfileId: 'aprf_bad value' },
      { action: 'list', integrationId: `itg_${'z'.repeat(30)}` },
      { action: 'list', sort: 'bogus' },
      { action: 'list', limit: 0 },
      { action: 'list', limit: 101 },
      { action: 'list', limit: 1.5 },
      { action: 'list', limit: '50' },
      { action: 'list', cursor: '   ' },
      { action: 'list', cursor: 'c'.repeat(1_025) },
      { action: 'list', cursor: 42 },
      { action: 'list', bogus: true },
      { action: 'list', bogus: PAT },
      { action: 'get', cronTriggerId: CRON_A, bogus: PAT },
      { action: 'list', orgId: '   ' },
      { action: 'get', cronTriggerId: CRON_A, projectId: '   ' },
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
      for (const echoed of [
        'not-a-cron-id',
        'cron_BADVALUE',
        'not-an-agent-id',
        'aprf_bad value',
        PAT,
        'bad\u0000glob',
      ]) {
        expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain(echoed);
      }
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('fails closed for unknown/not-yet-supported actions without echoing input', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const cases: unknown[] = [
      { action: 'create' },
      { action: 'update' },
      { action: 'delete' },
      { action: 'run' },
      { action: 'bogus' },
      { action: 'list ' },
      { action: 42 },
      { action: null },
      { action: { secret: PAT } },
      { action: `bogus-${PAT}` },
      { action: 'create', cron: '* * * * *', messageTemplate: PAT },
    ];
    for (const args of cases) {
      let caught: unknown;
      try {
        await tool.execute(args as Record<string, unknown>, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect((caught as Error).name, JSON.stringify(args)).toMatch(
        /OmnaraInvalidArgumentError|ToolArgsError/,
      );
      if ((caught as Error).name === 'OmnaraInvalidArgumentError') {
        expect((caught as { code?: string }).code, JSON.stringify(args)).toBe('omnara_invalid_argument');
      }
      expect((caught as Error).message, JSON.stringify(args)).not.toContain(PAT);
    }
    // Missing/non-string action is rejected by strict tool-args validation too.
    let missingAction: unknown;
    try {
      await tool.execute({}, execFor());
    } catch (error) {
      missingAction = error;
    }
    expect(missingAction).toBeInstanceOf(Error);
    expect((missingAction as Error).name).toMatch(/OmnaraInvalidArgumentError|ToolArgsError/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('stays bounded for 50 triggers x 64 KiB message_template and trims under maxResponseBytes', async () => {
    const template = `${'x'.repeat(65_536 - PAT.length)}${PAT}`;
    const data = Array.from({ length: 50 }, (_value, index) =>
      triggerBody({
        id: `cron_${'a'.repeat(26)}`.replace('cron_a', `cron_${String.fromCharCode(97 + (index % 26))}`),
        name: `trigger-${index}`,
        message_template: template,
      }),
    );
    const { fetchImpl } = createRecordingFetch(() => jsonResponse({ data, next_cursor: null }));
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const result = await tool.execute({ action: 'list', limit: 50 }, execFor());
    validateOutput(tool, result);
    expect(byteLength(result)).toBeLessThanOrEqual(131_072);
    const items = (result as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(50);
    for (const item of items) {
      expect(item['messageTemplateTruncated']).toBe(true);
      expect(Buffer.byteLength(item['messageTemplatePreview'] as string, 'utf8')).toBeLessThanOrEqual(
        MAX_CRON_PREVIEW_BYTES,
      );
    }
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(renderText(tool, { action: 'list' }, result, 4_096)).not.toContain(PAT);

    const tiny = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 4_096 }),
      deps: { fetch: fetchImpl },
    });
    const tinyTool = tiny.byName.get('omnara_cron_triggers') as ToolDefinition;
    const tinyResult = await tinyTool.execute({ action: 'list', limit: 50 }, execFor());
    validateOutput(tinyTool, tinyResult);
    expect(byteLength(tinyResult)).toBeLessThanOrEqual(4_096);
    expect((tinyResult as { truncated: boolean }).truncated).toBe(true);
    expect((tinyResult as { nextCursor: string | null }).nextCursor).toBeNull();
    expect((tinyResult as { items: unknown[] }).items.length).toBeLessThan(50);

    // get trims previews to fit maxResponseBytes instead of overflowing.
    const getFetch = createRecordingFetch(() =>
      jsonResponse(triggerBody({ message_template: template })),
    );
    const tinyGet = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 900 }),
      deps: { fetch: getFetch.fetchImpl },
    });
    const tinyGetTool = tinyGet.byName.get('omnara_cron_triggers') as ToolDefinition;
    const tinyGetResult = await tinyGetTool.execute(
      { action: 'get', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(tinyGetTool, tinyGetResult);
    expect(byteLength(tinyGetResult)).toBeLessThanOrEqual(900);
    expect((tinyGetResult as { truncated: boolean }).truncated).toBe(true);
  });

  it('keeps list within maxResponseBytes or fails with the typed maxResponseBytes error', async () => {
    const fetch = createRecordingFetch(() =>
      jsonResponse({
        data: [triggerBody({ message_template: 'x'.repeat(4_000) })],
        next_cursor: null,
      }),
    );
    for (const maxBytes of [600, 400]) {
      const harness = createCronHarness({
        config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: maxBytes }),
        deps: { fetch: fetch.fetchImpl },
      });
      const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
      let result: unknown;
      let caught: unknown;
      try {
        result = await tool.execute({ action: 'list' }, execFor());
      } catch (error) {
        caught = error;
      }
      if (caught !== undefined) {
        expect((caught as Error).name, `maxBytes ${maxBytes}`).toBe('OmnaraInvalidArgumentError');
        expect((caught as { code?: string }).code, `maxBytes ${maxBytes}`).toBe(
          'omnara_invalid_argument',
        );
        expect((caught as Error).message, `maxBytes ${maxBytes}`).toContain(
          'maxResponseBytes is too small to fit this response; raise maxResponseBytes.',
        );
      } else {
        expect(result, `maxBytes ${maxBytes}`).toBeDefined();
        validateOutput(tool, result);
        expect(byteLength(result), `maxBytes ${maxBytes}`).toBeLessThanOrEqual(maxBytes);
      }
    }
  });

  it('keeps metadata fields and unknown-argument echoes surrogate-clean and bounded', async () => {
    for (const emoji of ['😀'.repeat(300), `a${'😀'.repeat(300)}`]) {
      const row = mapCronTrigger(
        triggerBody({
          name: emoji,
          created_at: emoji,
          updated_at: emoji,
          last_fired_at: emoji,
          next_fire_at: emoji,
        }),
      );
      for (const field of [
        row.name,
        row.createdAt,
        row.updatedAt,
        row.lastFiredAt ?? '',
        row.nextFireAt ?? '',
      ]) {
        expect(field.length).toBeLessThanOrEqual(256);
        expect(hasLoneSurrogate(field)).toBe(false);
        expect(JSON.parse(JSON.stringify(field))).toBe(field);
      }
      expect(row.name.length).toBeGreaterThan(0);
    }

    const harness = createCronHarness();
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    let caught: unknown;
    try {
      await tool.execute(
        { action: 'list', [`a${'😀'.repeat(100)}`]: true } as Record<string, unknown>,
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('OmnaraInvalidArgumentError');
    expect(hasLoneSurrogate((caught as Error).message)).toBe(false);
    expect((caught as Error).message).toContain('unknown argument');
  });

  it('uses the maxResponseBytes budget for multibyte CJK previews without exceeding it', async () => {
    const fetch = createRecordingFetch(() =>
      jsonResponse(triggerBody({ message_template: '漢'.repeat(300) })),
    );
    const harness = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 900 }),
      deps: { fetch: fetch.fetchImpl },
    });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const result = await tool.execute({ action: 'get', cronTriggerId: CRON_A }, execFor());
    validateOutput(tool, result);
    const bytes = byteLength(result);
    expect(bytes).toBeLessThanOrEqual(900);
    expect(bytes, 'CJK preview should use the byte budget, not a UTF-16 fraction').toBeGreaterThanOrEqual(
      892,
    );
  });

  it('keeps get within maxResponseBytes when redaction inflates metadata', async () => {
    const unregister = registerEphemeralSecret('ab');
    try {
      const fetch = createRecordingFetch(() => jsonResponse(triggerBody({ name: 'ab'.repeat(32) })));
      for (const maxBytes of [1_000, 900, 800, 600, 500]) {
        const harness = createCronHarness({
          config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: maxBytes }),
          deps: { fetch: fetch.fetchImpl },
        });
        const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
        let result: unknown;
        let caught: unknown;
        try {
          result = await tool.execute({ action: 'get', cronTriggerId: CRON_A }, execFor());
        } catch (error) {
          caught = error;
        }
        if (caught !== undefined) {
          expect((caught as Error).name, `maxBytes ${maxBytes}`).toBe('OmnaraInvalidArgumentError');
          expect((caught as { code?: string }).code, `maxBytes ${maxBytes}`).toBe(
            'omnara_invalid_argument',
          );
          expect((caught as Error).message, `maxBytes ${maxBytes}`).toContain(
            'maxResponseBytes is too small to fit this response; raise maxResponseBytes.',
          );
        } else {
          validateOutput(tool, result);
          expect(byteLength(result), `maxBytes ${maxBytes}`).toBeLessThanOrEqual(maxBytes);
          const json = JSON.stringify(result);
          expect(json).toContain('[REDACTED]');
          expect(json).not.toContain('ab'.repeat(32));
        }
      }
    } finally {
      unregister();
    }
  });

  it('reports truncated when a single list row is shrunk and keeps nextCursor provenance', async () => {
    const longFailure = '"'.repeat(2_000);
    const body = triggerBody({
      name: 'single-row',
      failure_report: {
        message: longFailure,
        will_retry: false,
        failed_at: CREATED,
      },
      last_run: {
        state: 'failed',
        created_at: CREATED,
        updated_at: UPDATED,
        failure_message: longFailure,
      },
    });
    const listFetch = createRecordingFetch(() =>
      jsonResponse({ data: [body], next_cursor: 'cur-next' }),
    );
    const listHarness = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 2_000 }),
      deps: { fetch: listFetch.fetchImpl },
    });
    const listTool = listHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const listResult = (await listTool.execute({ action: 'list' }, execFor())) as {
      action: 'list';
      orgId: string;
      projectId: string;
      items: Array<{
        failureReport: { message: string };
        lastRun: { failureMessage: string };
      }>;
      nextCursor: string | null;
      truncated: boolean;
      rowsDropped: boolean;
    };
    validateOutput(listTool, listResult);
    expect(listResult.truncated).toBe(true);
    expect(listResult.nextCursor).toBe('cur-next');
    expect(listResult.rowsDropped).toBe(false);
    expect(listResult.items).toHaveLength(1);
    expect(byteLength(listResult)).toBeLessThanOrEqual(2_000);
    expect(Buffer.byteLength(listResult.items[0]!.failureReport.message, 'utf8')).toBeLessThanOrEqual(512);
    expect(Buffer.byteLength(listResult.items[0]!.lastRun.failureMessage, 'utf8')).toBeLessThanOrEqual(512);
    const listRendered = renderText(listTool, { action: 'list' }, listResult, 4_096);
    expect(listRendered).toContain('Output truncated by maxResponseBytes.');
    expect(listRendered).not.toContain('Output truncated by maxResponseBytes; narrow the filters or limit.');
    expect(listRendered).toContain('More results: call omnara_cron_triggers');

    const getFetch = createRecordingFetch(() => jsonResponse(body));
    const getHarness = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxResponseBytes: 2_000 }),
      deps: { fetch: getFetch.fetchImpl },
    });
    const getTool = getHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const getResult = (await getTool.execute(
      { action: 'get', cronTriggerId: CRON_A },
      execFor(),
    )) as { action: 'get'; trigger: { failureReport: { message: string } }; truncated: boolean };
    validateOutput(getTool, getResult);
    expect(getResult.truncated).toBe(true);
    expect(byteLength(getResult)).toBeLessThanOrEqual(2_000);
    expect(Buffer.byteLength(getResult.trigger.failureReport.message, 'utf8')).toBeLessThanOrEqual(512);
    const getRendered = renderText(getTool, { action: 'get', cronTriggerId: CRON_A }, getResult, 4_096);
    expect(getRendered).toContain('Output truncated by maxResponseBytes.');
  });

  it('resolves credentials per call, forwards aborts on every SDK call, and normalizes 404/422 errors', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (pathname.endsWith(`/cron-triggers/${CRON_B}`)) {
        return jsonResponse({ error: 'not found', code: 'not_found' }, 404);
      }
      if (pathname.endsWith('/cron-triggers')) {
        if (query.get('sort') === 'name') {
          return jsonResponse({ error: `${PAT} invalid`, code: 'validation_failed' }, 422);
        }
        return jsonResponse({ data: [triggerBody()], next_cursor: null });
      }
      return jsonResponse(triggerBody());
    });
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;

    await tool.execute({ action: 'list' }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ action: 'get', cronTriggerId: CRON_A }, execFor());
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);

    const aborted = new AbortController();
    aborted.abort();
    const { fetchImpl: abortedFetch, spy: abortedSpy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const abortedHarness = createCronHarness({ deps: { fetch: abortedFetch } });
    const abortedTool = abortedHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    for (const args of [
      { action: 'list' },
      { action: 'get', cronTriggerId: CRON_A },
    ]) {
      await expect(
        abortedTool.execute(args, execFor(aborted.signal)),
        JSON.stringify(args),
      ).rejects.toMatchObject({ name: 'AbortError' });
    }
    expect(abortedSpy).not.toHaveBeenCalled();
    expect(abortedHarness.fake.spies.resolve).not.toHaveBeenCalled();

    for (const { label, args } of [
      { label: 'omnara_cron_triggers list', args: { action: 'list' } },
      { label: 'omnara_cron_triggers get', args: { action: 'get', cronTriggerId: CRON_A } },
    ]) {
      const controller = new AbortController();
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const hangingFetch = vi.fn(async (_input: FetchInput, _init?: FetchInit) => {
        markStarted();
        return await new Promise<Response>(() => {});
      }) as unknown as typeof fetch;
      const hanging = createCronHarness({ deps: { fetch: hangingFetch } });
      const pending = hanging.byName
        .get('omnara_cron_triggers')!
        .execute(args, execFor(controller.signal));
      await started;
      const abortedExpectation = expectAborted(pending, label);
      controller.abort();
      await abortedExpectation;
    }

    await expect(
      tool.execute({ action: 'get', cronTriggerId: CRON_B }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });

    let caught422: unknown;
    try {
      await tool.execute({ action: 'list', sort: 'name' }, execFor());
    } catch (error) {
      caught422 = error;
    }
    expect(caught422).toBeInstanceOf(Error);
    expect((caught422 as Error).name).toBe('OmnaraApiError');
    expect((caught422 as { status?: number }).status).toBe(422);
    expect((caught422 as Error).message).not.toContain(PAT);
    expect((caught422 as Error).message).toContain('[REDACTED]');
  });

  it('renders bounded redacted text for every action and truncates under a tiny maxRenderTextChars', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith(`/cron-triggers/${CRON_A}`)) {
        return jsonResponse(
          triggerBody({
            message_template: `${PAT} ${'x'.repeat(2_000)}`,
            failure_report: {
              message: `failed ${PAT}`,
              will_retry: true,
              failed_at: CREATED,
            },
          }),
        );
      }
      return jsonResponse({ data: [triggerBody()], next_cursor: 'next' });
    });
    const harness = createCronHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const tinyHarness = createCronHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 20 }),
      deps: { fetch: fetchImpl },
    });
    const tinyTool = tinyHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    for (const args of [
      { action: 'list' },
      { action: 'get', cronTriggerId: CRON_A },
    ]) {
      const result = await tool.execute(args, execFor());
      validateOutput(tool, result);
      const full = renderText(tool, args, result, 4_096);
      expect(full.length).toBeGreaterThan(0);
      expect(full).not.toContain(PAT);
      const tinyResult = await tinyTool.execute(args, execFor());
      validateOutput(tinyTool, tinyResult);
      const narrow = renderText(tinyTool, args, tinyResult, 20);
      expect(narrow, `tiny render ${JSON.stringify(args)}`).toContain('[truncated]');
      expect(narrow.length).toBeLessThanOrEqual(20);
    }
  });
  it('pins the C1 S4 boundary: a content-identical shrink cannot flip truncated at budget = size - 1', async () => {
    const body = triggerBody({
      name: 'boundary-row',
      message_template: 'm'.repeat(1_000),
    });
    const mapped = mapCronTrigger(body);
    const wideFetch = createRecordingFetch(() =>
      jsonResponse({ data: [body], next_cursor: null }),
    );
    const wideHarness = createCronHarness({ deps: { fetch: wideFetch.fetchImpl } });
    const wideTool = wideHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const full = (await wideTool.execute({ action: 'list' }, execFor())) as {
      items: Array<Record<string, unknown>>;
      truncated: boolean;
    };
    validateOutput(wideTool, full);
    expect(full.truncated).toBe(false);
    const fullSize = byteLength(full);

    const exactFetch = createRecordingFetch(() =>
      jsonResponse({ data: [body], next_cursor: null }),
    );
    const exactHarness = createCronHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: fullSize,
      }),
      deps: { fetch: exactFetch.fetchImpl },
    });
    const exactTool = exactHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const exact = (await exactTool.execute({ action: 'list' }, execFor())) as {
      items: Array<Record<string, unknown>>;
      truncated: boolean;
    };
    validateOutput(exactTool, exact);
    expect(exact.truncated).toBe(false);
    expect(exact.items[0]).toEqual(mapped);

    const budget = fullSize - 1;
    const narrowFetch = createRecordingFetch(() =>
      jsonResponse({ data: [body], next_cursor: null }),
    );
    const narrowHarness = createCronHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: budget,
      }),
      deps: { fetch: narrowFetch.fetchImpl },
    });
    const narrowTool = narrowHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const narrow = (await narrowTool.execute({ action: 'list' }, execFor())) as {
      items: Array<Record<string, unknown>>;
      truncated: boolean;
      rowsDropped: boolean;
    };
    validateOutput(narrowTool, narrow);
    expect(byteLength(narrow)).toBeLessThanOrEqual(budget);
    expect(narrow.truncated).toBe(true);
    expect(narrow.items).toHaveLength(1);
    expect(narrow.rowsDropped).toBe(false);

    const previewTextsOf = (row: Record<string, unknown>): Array<string | null> => [
      typeof row['messageTemplatePreview'] === 'string'
        ? (row['messageTemplatePreview'] as string)
        : null,
      row['failureReport'] !== null && typeof row['failureReport'] === 'object'
        ? ((row['failureReport'] as Record<string, unknown>)['message'] as string) ?? null
        : null,
      row['lastRun'] !== null && typeof row['lastRun'] === 'object'
        ? (((row['lastRun'] as Record<string, unknown>)['failureMessage'] as string | null) ??
          null)
        : null,
      row['target'] !== null &&
      typeof row['target'] === 'object' &&
      (row['target'] as Record<string, unknown>)['type'] === 'integration'
        ? ((row['target'] as Record<string, unknown>)['settingsPreview'] as string) ?? null
        : null,
    ];
    const original = previewTextsOf(mapped as unknown as Record<string, unknown>);
    const shrunk = previewTextsOf(narrow.items[0]!);
    const strictlyShorter = shrunk.some((text, index) => {
      const before = original[index];
      return (
        typeof text === 'string' &&
        typeof before === 'string' &&
        Buffer.byteLength(text, 'utf8') < Buffer.byteLength(before, 'utf8')
      );
    });
    expect(
      strictlyShorter,
      'truncated: true at budget = size - 1 must reflect strictly shorter preview/failure text',
    ).toBe(true);
  });

});
