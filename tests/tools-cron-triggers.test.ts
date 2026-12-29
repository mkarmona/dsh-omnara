import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import {
  MAX_CRON_PREVIEW_BYTES,
  MAX_INTEGRATION_SETTINGS_BYTES,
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

describe('v0.13.0 omnara_cron_triggers tool', () => {
  it('registers one tool with strict action enum, lean description, and no runtime fs/timer side effects', () => {
    const harness = createCronHarness();
    expect(harness.tools.map((tool) => tool.name)).toEqual(['omnara_cron_triggers']);
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    expect(tool.description.length).toBeLessThanOrEqual(300);
    expect(tool.description.split(/(?<=[.!?])\s+/u).filter((s) => s.length > 0).length).toBeLessThanOrEqual(2);
    expect(tool.description).toMatch(/cron triggers/i);
    expect(tool.description).toMatch(/bounded, redacted/i);
    expect(tool.description).toMatch(/previews/i);
    expect(tool.description).toMatch(/permanent/i);
    expect(tool.description).not.toMatch(/allowArchiveWithoutAsk|allowCronDeleteWithoutAsk|permissionMode/);
    expect(tool.description).not.toMatch(/cron syntax|five-field/i);

    const parameters = tool.parameters as {
      properties: Record<string, { enum?: string[]; description?: string }>;
      required?: string[];
    };
    expect(parameters.properties.action?.enum).toEqual([
      'list',
      'get',
      'create',
      'update',
      'delete',
      'run',
    ]);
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
      "const CRON_ACTIONS = ['list', 'get', 'create', 'update', 'delete', 'run'] as const",
      "const CRON_TRIGGER_ID_PATTERN = /^cron_[a-z2-7]{26}$/u;",
      'const AGENT_ID_PATTERN = /^agt_[a-z2-7]{26}$/u;',
      'const AGENT_PROFILE_ID_PATTERN = /^aprf_[a-z2-7]{26}$/u;',
      'const INTEGRATION_ID_PATTERN = /^itg_[a-z2-7]{26}$/u;',
      'const MAX_NAME_FILTER_CHARS = 200;',
      'omnaraSdk.listCronTriggers(',
      'omnaraSdk.getCronTrigger(',
      'omnaraSdk.createCronTrigger(',
      'omnaraSdk.updateCronTrigger(',
      'omnaraSdk.deleteCronTrigger(',
      'omnaraSdk.runCronTrigger(',
      "'Idempotency-Key'",
      'resolveIdempotencyKey(',
      'timeoutMs: MUTATION_TIMEOUT_MS',
      'Retry key:',
      'resolveScope(',
      '...signal',
      'assertNotAborted(exec.signal)',
      'redactDeep(result)',
      'trimToBudget(',
      'normalizeToolError(error)',
      'previewKey(',
      "throw invalid('action must be one of list, get, create, update, delete, or run.')",
    ]) {
      expect(source, `src/tools/cron-triggers.ts must contain ${required}`).toContain(required);
    }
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
      { action: 'get', cronTriggerId: CRON_A, settings: { channel: 'C1' } },
      { action: 'get', cronTriggerId: CRON_A, sort: 'name' },
      { action: 'get', cronTriggerId: CRON_A, cursor: 'cur' },
      { action: 'get', cronTriggerId: CRON_A, limit: 5 },
      { action: 'list', cronTriggerId: CRON_A },
      { action: 'list', settings: {} },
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

  it('rejects unsupported actions and missing required mutation fields without echoing input', async () => {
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


  it('pins the S1 get boundary at size - 1 and list/get truncation parity at the same budget', async () => {
    const body = triggerBody({
      name: 'get-boundary',
      message_template: 'm'.repeat(1_000),
    });
    const mapped = mapCronTrigger(body);
    const getFetch = createRecordingFetch(() => jsonResponse(body));
    const wideGetHarness = createCronHarness({ deps: { fetch: getFetch.fetchImpl } });
    const wideGetTool = wideGetHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const fullGet = (await wideGetTool.execute(
      { action: 'get', cronTriggerId: CRON_A },
      execFor(),
    )) as {
      action: 'get';
      trigger: Record<string, unknown>;
      truncated: boolean;
    };
    validateOutput(wideGetTool, fullGet);
    expect(fullGet.truncated).toBe(false);
    expect(fullGet.trigger).toEqual(mapped);
    const fullSize = byteLength(fullGet);
    const budget = fullSize - 1;

    const narrowGetHarness = createCronHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: budget,
      }),
      deps: { fetch: getFetch.fetchImpl },
    });
    const narrowGetTool = narrowGetHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const narrowGet = (await narrowGetTool.execute(
      { action: 'get', cronTriggerId: CRON_A },
      execFor(),
    )) as {
      action: 'get';
      trigger: {
        messageTemplatePreview?: string;
        messageTemplateTruncated?: boolean;
      };
      truncated: boolean;
    };
    validateOutput(narrowGetTool, narrowGet);
    expect(byteLength(narrowGet)).toBeLessThanOrEqual(budget);
    expect(narrowGet.truncated).toBe(true);
    expect(narrowGet.trigger.messageTemplatePreview).toBeDefined();
    expect(Buffer.byteLength(narrowGet.trigger.messageTemplatePreview ?? '', 'utf8')).toBeLessThan(
      Buffer.byteLength(mapped.messageTemplatePreview ?? '', 'utf8'),
    );

    const listFetch = createRecordingFetch(() =>
      jsonResponse({ data: [body], next_cursor: null }),
    );
    const narrowListHarness = createCronHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxResponseBytes: budget,
      }),
      deps: { fetch: listFetch.fetchImpl },
    });
    const narrowListTool = narrowListHarness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const narrowList = (await narrowListTool.execute({ action: 'list' }, execFor())) as {
      action: 'list';
      items: Array<{ messageTemplatePreview?: string }>;
      truncated: boolean;
      rowsDropped: boolean;
    };
    validateOutput(narrowListTool, narrowList);
    expect(byteLength(narrowList)).toBeLessThanOrEqual(budget);
    expect(narrowList.truncated, 'list/get parity at the same budget').toBe(true);
    expect(narrowList.truncated).toBe(narrowGet.truncated);
    if (!narrowList.rowsDropped && narrowList.items.length > 0) {
      expect(
        Buffer.byteLength(narrowList.items[0]?.messageTemplatePreview ?? '', 'utf8'),
      ).toBeLessThan(Buffer.byteLength(mapped.messageTemplatePreview ?? '', 'utf8'));
    }
  });

});

describe('v0.13.0 C2 omnara_cron_triggers mutations', () => {
  const agentTarget = { type: 'agent', agent_id: AGT_A } as const;
  const profileTarget = { type: 'profile', agent_profile_id: APRF_A } as const;

  function mutationHarness(
    handler: (request: Request) => Response | Promise<Response>,
    configOverrides: Record<string, unknown> = {},
  ) {
    const recorder = createRecordingFetch(handler);
    const harness = createCronHarness({
      config: Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        ...configOverrides,
      }),
      deps: { fetch: recorder.fetchImpl },
    });
    return { ...recorder, harness, tool: harness.byName.get('omnara_cron_triggers') as ToolDefinition };
  }

  async function expectReject(
    promise: Promise<unknown>,
    label: string,
    pattern: RegExp,
  ): Promise<void> {
    let caught: unknown;
    try {
      await promise;
    } catch (error) {
      caught = error;
    }
    expect(caught, label).toBeInstanceOf(Error);
    expect((caught as Error).name, label).toMatch(
      /OmnaraInvalidArgumentError|ToolArgsError/,
    );
    expect((caught as Error).message, label).toMatch(pattern);
  }

  function updateHarness(
    current: Record<string, unknown>,
    updated: Record<string, unknown>,
    onPut?: (request: Request, body: Record<string, unknown>) => void,
  ) {
    return mutationHarness(async (request) => {
      const { pathname } = pathAndQuery(request);
      if (request.method === 'GET') {
        expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
        return jsonResponse(current);
      }
      expect(request.method).toBe('PATCH');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
      expect(request.headers.get('idempotency-key')).toBeNull();
      const body = (await request.json()) as Record<string, unknown>;
      onPut?.(request, body);
      return jsonResponse(updated);
    });
  }

  it('creates an agent-target trigger with exact SDK body, default omission rules, and Idempotency-Key', async () => {
    const { harness, tool, requests } = mutationHarness(async (request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('POST');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers`);
      expect(request.headers.get('idempotency-key')).toBe('create-key-1');
      const body = (await request.json()) as Record<string, unknown>;
      expect(body).toEqual({
        name: 'nightly-report',
        target: { type: 'agent', agent_id: AGT_A, delivery_mode: 'steering' },
        cron: '0 9 * * *',
        timezone: 'Europe/Paris',
        message_template: 'Run {{.trigger.local_date}}',
        enabled: false,
      });
      return jsonResponse(
        triggerBody({
          target: { type: 'agent', agent_id: AGT_A, delivery_mode: 'steering' },
          cron: '0 9 * * *',
          timezone: 'Europe/Paris',
          message_template: 'Run {{.trigger.local_date}}',
          enabled: false,
          next_fire_at: null,
        }),
        201,
      );
    });
    const result = await tool.execute(
      {
        action: 'create',
        name: 'nightly-report',
        agentId: AGT_A,
        deliveryMode: 'steering',
        cron: '0 9 * * *',
        timezone: 'Europe/Paris',
        messageTemplate: 'Run {{.trigger.local_date}}',
        enabled: false,
        idempotencyKey: 'create-key-1',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'create',
      orgId: ORG_A,
      projectId: PROJ_A,
      idempotencyKey: 'create-key-1',
      trigger: {
        id: CRON_A,
        name: 'nightly-report',
        target: { type: 'agent', agentId: AGT_A, deliveryMode: 'steering' },
        enabled: false,
      },
    });
    expect(requests).toHaveLength(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    const rendered = renderText(tool, { action: 'create' }, result, 4_096);
    expect(rendered).toMatch(/created/i);
    expect(rendered).toContain('nightly-report');
    expect(rendered).toContain('Retry key: create-key-1');
    expect(rendered).toMatch(/paus|reversible/i);
    expect(rendered).toMatch(/delete/i);
    expect(rendered).toMatch(/permanent/i);
  });

  it('creates a profile-target trigger with enabled default true and a generated echoed Idempotency-Key when omitted', async () => {
    let sentKey: string | null = null;
    const { tool, requests } = mutationHarness(async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      const generatedKey = request.headers.get('idempotency-key');
      expect(generatedKey).toMatch(/^dsh-omnara-[0-9a-f-]{36}$/i);
      sentKey = generatedKey;
      expect(body).toEqual({
        name: 'profile-launch',
        target: { type: 'profile', agent_profile_id: APRF_A },
        cron: '* * * * *',
        message_template: 'launch {{.trigger.local_date}}',
        enabled: true,
      });
      expect(Object.keys(body).sort()).toEqual([
        'cron',
        'enabled',
        'message_template',
        'name',
        'target',
      ]);
      return jsonResponse(
        triggerBody({
          name: 'profile-launch',
          target: profileTarget,
          cron: '* * * * *',
          message_template: 'launch {{.trigger.local_date}}',
          enabled: true,
        }),
        201,
      );
    });
    const result = await tool.execute(
      {
        action: 'create',
        name: 'profile-launch',
        agentProfileId: APRF_A,
        cron: '* * * * *',
        messageTemplate: 'launch {{.trigger.local_date}}',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'create',
      idempotencyKey: sentKey,
      trigger: { target: { type: 'profile', agentProfileId: APRF_A }, enabled: true },
    });
    expect(sentKey).toMatch(/^dsh-omnara-[0-9a-f-]{36}$/i);
    expect(requests).toHaveLength(1);
    const rendered = renderText(
      tool,
      { action: 'create', name: 'profile-launch' },
      result,
      4_096,
    );
    expect(rendered).toContain(`Retry key: ${sentKey}`);
  });

  it('accepts create boundary lengths and rejects invalid fields pre-network', async () => {
    const boundaries = mutationHarness(async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      expect(Array.from(body['name'] as string).length).toBe(64);
      expect((body['name'] as string).length).toBe(128);
      expect((body['cron'] as string).length).toBe(256);
      expect((body['timezone'] as string).length).toBe(64);
      expect((body['message_template'] as string).length).toBe(65_536);
      return jsonResponse(triggerBody({ name: body['name'] as string }), 201);
    });
    const boundaryResult = await boundaries.tool.execute(
      {
        action: 'create',
        name: '😀'.repeat(64),
        agentId: AGT_A,
        cron: 'x'.repeat(256),
        timezone: 'a'.repeat(64),
        messageTemplate: 'm'.repeat(65_536),
      },
      execFor(),
    );
    validateOutput(boundaries.tool, boundaryResult);
    expect(boundaries.requests).toHaveLength(1);

    const normalized = mutationHarness(async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      expect(body['name']).toBe('Café');
      expect(Array.from(body['name'] as string).length).toBe(4);
      return jsonResponse(triggerBody({ name: body['name'] as string }), 201);
    });
    const normalizedResult = await normalized.tool.execute(
      {
        action: 'create',
        name: 'Cafe\u0301',
        agentId: AGT_A,
        cron: '0 9 * * *',
        messageTemplate: 'hi',
      },
      execFor(),
    );
    validateOutput(normalized.tool, normalizedResult);
    expect(normalized.requests).toHaveLength(1);
    expect(normalizedResult).toMatchObject({ trigger: { name: 'Café' } });

    const { harness, tool, spy } = mutationHarness(() => {
      throw new Error('create validation must not reach fetch');
    });
    const base = {
      action: 'create',
      name: 'nightly-report',
      agentId: AGT_A,
      cron: '0 9 * * *',
      messageTemplate: 'Run {{.trigger.local_date}}',
    };
    const omit = (record: Record<string, unknown>, ...keys: string[]) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
    const withoutAgent = omit(base, 'agentId');
    const integrationBase = omit(base, 'agentId', 'messageTemplate');
    const invalidCases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['integration without settings', { ...integrationBase, integrationId: ITG_A }, /settings/i],
      ['integration mixed with agent', { ...integrationBase, agentId: AGT_A, integrationId: ITG_A, settings: { channel: 'C1' } }, /provide only one/i],
      ['integration mixed with profile', { ...integrationBase, agentProfileId: APRF_A, integrationId: ITG_A, settings: { channel: 'C1' } }, /provide only one/i],
      ['integration with messageTemplate', { ...integrationBase, integrationId: ITG_A, settings: { channel: 'C1' }, messageTemplate: 'hi' }, /messageTemplate/i],
      ['integration with deliveryMode', { ...integrationBase, integrationId: ITG_A, settings: { channel: 'C1' }, deliveryMode: 'queued' }, /deliveryMode/i],
      ['settings without integrationId', { ...base, settings: { channel: 'C1' } }, /integrationId/i],
      ['bad integrationId', { ...integrationBase, integrationId: 'itg_bad', settings: { channel: 'C1' } }, /integrationId/i],
      ['array settings', { ...integrationBase, integrationId: ITG_A, settings: [PAT] }, /plain JSON object/i],
      ['null settings', { ...integrationBase, integrationId: ITG_A, settings: null }, /plain JSON object/i],
      ['string settings', { ...integrationBase, integrationId: ITG_A, settings: 'x' }, /plain JSON object/i],
      ['oversized settings', { ...integrationBase, integrationId: ITG_A, settings: { data: `${'x'.repeat(MAX_INTEGRATION_SETTINGS_BYTES)}${PAT}` } }, /at most .* bytes/i],
      ['both targets', { ...base, agentProfileId: APRF_A }, /one of|only one|target/i],
      ['missing target', withoutAgent, /agentId|agentProfileId|target/i],
      ['bad agentId', { ...base, agentId: 'agt_bad' }, /agentId/i],
      ['bad agentProfileId', { ...withoutAgent, agentProfileId: 'aprf_bad' }, /agentProfileId/i],
      ['empty name', { ...base, name: '' }, /name/i],
      ['whitespace name', { ...base, name: ' padded ' }, /name/i],
      ['control name', { ...base, name: 'bad\u0000name' }, /name/i],
      ['zero width name', { ...base, name: 'bad\u200bname' }, /name/i],
      ['long name', { ...base, name: 'a'.repeat(65) }, /name/i],
      ['long emoji name', { ...base, name: '😀'.repeat(65) }, /name/i],
      ['default ignorable name', { ...base, name: 'a\u034Fb' }, /name/i],
      ['variation selector name', { ...base, name: 'a\uFE0Fb' }, /name/i],
      ['hangul filler name', { ...base, name: 'a\u3164b' }, /name/i],
      ['braille blank name', { ...base, name: 'a\u2800b' }, /name/i],
      ['replacement char name', { ...base, name: 'a\uFFFDb' }, /name/i],
      ['interior nbsp name', { ...base, name: 'a\u00A0b' }, /name/i],
      ['interior ideographic-space name', { ...base, name: 'a\u3000b' }, /name/i],
      ['interior line-separator name', { ...base, name: 'a\u2028b' }, /name/i],
      ['edge nbsp name', { ...base, name: '\u00A0name' }, /name/i],
      ['post-NFC overlong name', { ...base, name: '\u0344'.repeat(40) }, /name/i],
      ['short cron', { ...base, cron: '0 9 * *' }, /cron/i],
      ['long cron', { ...base, cron: 'x'.repeat(257) }, /cron/i],
      ['TZ prefix', { ...base, cron: 'TZ=UTC * * * * *' }, /TZ=|timezone/i],
      ['CRON_TZ prefix', { ...base, cron: 'CRON_TZ=Europe/Paris 0 9 * * *' }, /TZ=|timezone/i],
      ['long timezone', { ...base, timezone: 'a'.repeat(65) }, /timezone/i],
      ['missing messageTemplate', omit(base, 'messageTemplate'), /messageTemplate/i],
      ['long messageTemplate', { ...base, messageTemplate: 'm'.repeat(65_537) }, /messageTemplate/i],
      ['bad enabled', { ...base, enabled: 'yes' }, /enabled/i],
      ['bad deliveryMode', { ...base, deliveryMode: 'bogus' }, /deliveryMode/i],
      ['profile deliveryMode', { ...withoutAgent, agentProfileId: APRF_A, deliveryMode: 'queued' }, /deliveryMode/i],
      ['empty idempotencyKey', { ...base, idempotencyKey: '' }, /idempotencyKey/i],
      ['long idempotencyKey', { ...base, idempotencyKey: 'k'.repeat(256) }, /idempotencyKey/i],
      ['list-only sort', { ...base, sort: 'name' }, /sort/i],
      ['list-only cursor', { ...base, cursor: 'cur' }, /cursor/i],
      ['list-only limit', { ...base, limit: 5 }, /limit/i],
      ['unknown arg', { ...base, bogus: PAT }, /unknown argument/i],
    ];
    for (const [label, args, pattern] of invalidCases) {
      await expectReject(tool.execute(args, execFor()), label, pattern);
      const error = await tool.execute(args, execFor()).catch((caught: Error) => caught);
      expect((error as Error).message, label).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('updates mutable fields with exact body, omits target/delivery_mode, and keeps matching target declarations', async () => {
    const current = triggerBody({
      target: { type: 'agent', agent_id: AGT_A, delivery_mode: 'queued' },
    });
    const sets: Array<{
      label: string;
      args: Record<string, unknown>;
      expectBody: Record<string, unknown>;
    }> = [
      {
        label: 'mutable fields only',
        args: {
          action: 'update',
          cronTriggerId: CRON_A,
          name: 'renamed',
          cron: '0 10 * * *',
          timezone: 'UTC',
          messageTemplate: 'new template',
          enabled: true,
        },
        expectBody: {
          name: 'renamed',
          cron: '0 10 * * *',
          timezone: 'UTC',
          message_template: 'new template',
          enabled: true,
        },
      },
      {
        label: 'matching agent target without delivery_mode',
        args: {
          action: 'update',
          cronTriggerId: CRON_A,
          agentId: AGT_A,
          name: 'renamed',
        },
        expectBody: { name: 'renamed', target: { type: 'agent', agent_id: AGT_A } },
      },
      {
        label: 'deliveryMode alone on an agent target',
        args: { action: 'update', cronTriggerId: CRON_A, deliveryMode: 'steering' },
        expectBody: {
          target: { type: 'agent', agent_id: AGT_A, delivery_mode: 'steering' },
        },
      },
      {
        label: 'matching agent target with deliveryMode',
        args: {
          action: 'update',
          cronTriggerId: CRON_A,
          agentId: AGT_A,
          enabled: true,
          deliveryMode: 'steering',
        },
        expectBody: {
          enabled: true,
          target: { type: 'agent', agent_id: AGT_A, delivery_mode: 'steering' },
        },
      },
    ];
    for (const { label, args, expectBody } of sets) {
      const recorder = mutationHarness(async (request) => {
        const { pathname } = pathAndQuery(request);
        if (request.method === 'GET') {
          expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
          return jsonResponse(current);
        }
        expect(request.method).toBe('PATCH');
        expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
        expect(request.headers.get('idempotency-key')).toBeNull();
        const body = (await request.json()) as Record<string, unknown>;
        expect(body, label).toEqual(expectBody);
        const serialized = JSON.stringify(body);
        if (!JSON.stringify(expectBody).includes('delivery_mode')) {
          expect(serialized, label).not.toContain('delivery_mode');
        }
        if (expectBody['target'] === undefined) {
          expect(Object.prototype.hasOwnProperty.call(body, 'target'), label).toBe(false);
        }
        return jsonResponse(
          triggerBody({
            name: (body['name'] as string) ?? 'nightly-report',
            target: (body['target'] as Record<string, unknown>) ?? current['target'],
            enabled: (body['enabled'] as boolean | undefined) ?? true,
          }),
        );
      });
      const result = await recorder.tool.execute(args, execFor());
      validateOutput(recorder.tool, result);
      expect(result, label).toMatchObject({ action: 'update', trigger: { id: CRON_A } });
      expect(recorder.requests.map((request) => request.method), label).toEqual(['GET', 'PATCH']);
      const rendered = renderText(recorder.tool, args, result, 4_096);
      expect(rendered, label).toMatch(/updated/i);
    }
  });

  it('accepts a matching profile target declaration and rejects deliveryMode on profile targets', async () => {
    const current = triggerBody({ target: profileTarget });
    const matching = mutationHarness(async (request) => {
      if (request.method === 'GET') return jsonResponse(current);
      const body = (await request.json()) as Record<string, unknown>;
      expect(body).toEqual({
        name: 'renamed',
        target: { type: 'profile', agent_profile_id: APRF_A },
      });
      expect(JSON.stringify(body)).not.toContain('delivery_mode');
      return jsonResponse(triggerBody({ name: 'renamed', target: profileTarget }));
    });
    const result = await matching.tool.execute(
      {
        action: 'update',
        cronTriggerId: CRON_A,
        agentProfileId: APRF_A,
        name: 'renamed',
      },
      execFor(),
    );
    validateOutput(matching.tool, result);
    expect(matching.requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);

    const mismatch = mutationHarness(async (request) => {
      expect(request.method).toBe('GET');
      return jsonResponse(current);
    });
    await expectReject(
      mismatch.tool.execute(
        { action: 'update', cronTriggerId: CRON_A, deliveryMode: 'steering', name: 'x' },
        execFor(),
      ),
      'profile deliveryMode',
      /deliveryMode|agent target/i,
    );
    expect(mismatch.requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('renders honest reversible pause copy for update(enabled: false) and resume copy for enabled: true', async () => {
    const current = triggerBody({ enabled: true });
    const pausing = updateHarness(
      current,
      triggerBody({ enabled: false, next_fire_at: null }),
      (_request, body) => {
        expect(body).toEqual({ enabled: false });
      },
    );
    const paused = await pausing.tool.execute(
      { action: 'update', cronTriggerId: CRON_A, enabled: false },
      execFor(),
    );
    validateOutput(pausing.tool, paused);
    expect(paused).toMatchObject({ action: 'update', trigger: { enabled: false, nextFireAt: null } });
    const pausedText = renderText(
      pausing.tool,
      { action: 'update', cronTriggerId: CRON_A, enabled: false },
      paused,
      4_096,
    );
    expect(pausedText).toMatch(/paus(?:e|es|ed|ing).*future firings/i);
    expect(pausedText).toMatch(/reversible/i);
    expect(pausedText).toMatch(/delete/i);
    expect(pausedText).toMatch(/permanent/i);

    const resuming = updateHarness(
      triggerBody({ enabled: false, next_fire_at: null }),
      triggerBody({ enabled: true }),
      (_request, body) => {
        expect(body).toEqual({ enabled: true });
      },
    );
    const resumed = await resuming.tool.execute(
      { action: 'update', cronTriggerId: CRON_A, enabled: true },
      execFor(),
    );
    validateOutput(resuming.tool, resumed);
    const resumedText = renderText(
      resuming.tool,
      { action: 'update', cronTriggerId: CRON_A, enabled: true },
      resumed,
      4_096,
    );
    expect(resumedText).toMatch(/updated/i);
  });

  it('rejects update no-ops, idempotencyKey, invalid fields, and invalid integration args pre-network', async () => {
    const { harness, tool, spy } = mutationHarness(() => {
      throw new Error('update validation must not reach fetch');
    });
    const invalidCases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['missing cronTriggerId', { action: 'update', name: 'x' }, /cronTriggerId/i],
      ['bad cronTriggerId', { action: 'update', cronTriggerId: 'not-a-cron-id', name: 'x' }, /cronTriggerId/i],
      ['uppercase cronTriggerId', { action: 'update', cronTriggerId: `cron_${'A'.repeat(26)}`, name: 'x' }, /cronTriggerId/i],
      ['only cronTriggerId', { action: 'update', cronTriggerId: CRON_A }, /at least one|mutable|no-op/i],
      ['target only no-op', { action: 'update', cronTriggerId: CRON_A, agentId: AGT_A }, /at least one|mutable|no-op/i],
      ['target only profile no-op', { action: 'update', cronTriggerId: CRON_A, agentProfileId: APRF_A }, /at least one|mutable|no-op/i],
      ['idempotencyKey rejected', { action: 'update', cronTriggerId: CRON_A, name: 'x', idempotencyKey: 'k' }, /idempotencyKey/i],
      ['idempotencyKey rejected with integration', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { channel: 'C1' }, idempotencyKey: 'k' }, /idempotencyKey/i],
      ['integrationId without settings', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, name: 'x' }, /provided together|settings/i],
      ['settings without integrationId', { action: 'update', cronTriggerId: CRON_A, settings: { channel: 'C1' }, name: 'x' }, /provided together|integrationId/i],
      ['bad integrationId', { action: 'update', cronTriggerId: CRON_A, integrationId: 'itg_bad', settings: {} }, /integrationId/i],
      ['array settings', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: [PAT] }, /plain JSON object/i],
      ['null settings', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: null }, /plain JSON object/i],
      ['string settings', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: 'x' }, /plain JSON object/i],
      ['oversized settings', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { data: `${'x'.repeat(MAX_INTEGRATION_SETTINGS_BYTES)}${PAT}` } }, /at most .* bytes/i],
      ['deliveryMode mixed with integration', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { channel: 'C1' }, deliveryMode: 'queued' }, /deliveryMode/i],
      ['messageTemplate with integration', { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { channel: 'C1' }, messageTemplate: 'hi' }, /messageTemplate/i],
      ['integration mixed with agent', { action: 'update', cronTriggerId: CRON_A, agentId: AGT_A, integrationId: ITG_A, settings: { channel: 'C1' } }, /provide only one/i],
      ['integration mixed with profile', { action: 'update', cronTriggerId: CRON_A, agentProfileId: APRF_A, integrationId: ITG_A, settings: { channel: 'C1' } }, /provide only one/i],
      ['both targets', { action: 'update', cronTriggerId: CRON_A, agentId: AGT_A, agentProfileId: APRF_A, name: 'x' }, /one of|only one|target/i],
      ['profile deliveryMode', { action: 'update', cronTriggerId: CRON_A, agentProfileId: APRF_A, deliveryMode: 'queued' }, /deliveryMode/i],
      ['bad agentId', { action: 'update', cronTriggerId: CRON_A, agentId: 'agt_bad', name: 'x' }, /agentId/i],
      ['bad agentProfileId', { action: 'update', cronTriggerId: CRON_A, agentProfileId: 'aprf_bad', name: 'x' }, /agentProfileId/i],
      ['empty name', { action: 'update', cronTriggerId: CRON_A, name: '' }, /name/i],
      ['long name', { action: 'update', cronTriggerId: CRON_A, name: 'a'.repeat(65) }, /name/i],
      ['short cron', { action: 'update', cronTriggerId: CRON_A, cron: '0 9 * *' }, /cron/i],
      ['TZ prefix', { action: 'update', cronTriggerId: CRON_A, cron: 'TZ=UTC * * * * *' }, /TZ=|timezone/i],
      ['CRON_TZ prefix', { action: 'update', cronTriggerId: CRON_A, cron: 'CRON_TZ=UTC 0 9 * * *' }, /TZ=|timezone/i],
      ['long timezone', { action: 'update', cronTriggerId: CRON_A, timezone: 'a'.repeat(65) }, /timezone/i],
      ['long messageTemplate', { action: 'update', cronTriggerId: CRON_A, messageTemplate: 'm'.repeat(65_537) }, /messageTemplate/i],
      ['bad enabled', { action: 'update', cronTriggerId: CRON_A, enabled: 'yes' }, /enabled/i],
      ['bad deliveryMode', { action: 'update', cronTriggerId: CRON_A, deliveryMode: 'bogus' }, /deliveryMode/i],
      ['list-only sort', { action: 'update', cronTriggerId: CRON_A, name: 'x', sort: 'name' }, /sort/i],
      ['list-only cursor', { action: 'update', cronTriggerId: CRON_A, name: 'x', cursor: 'cur' }, /cursor/i],
      ['list-only limit', { action: 'update', cronTriggerId: CRON_A, name: 'x', limit: 5 }, /limit/i],
      ['unknown arg', { action: 'update', cronTriggerId: CRON_A, name: 'x', bogus: PAT }, /unknown argument/i],
    ];
    for (const [label, args, pattern] of invalidCases) {
      await expectReject(tool.execute(args, execFor()), label, pattern);
      const error = await tool.execute(args, execFor()).catch((caught: Error) => caught);
      expect((error as Error).message, label).not.toContain(PAT);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('fails closed on update retargeting and unsupported integration target updates before the update SDK call', async () => {
    const integrationCurrent = triggerBody({
      target: { type: 'integration', integration_id: ITG_A, settings: {} },
      message_template: undefined,
    });
    const cases: Array<{
      label: string;
      current: Record<string, unknown>;
      args: Record<string, unknown>;
      pattern: RegExp;
    }> = [
      {
        label: 'agent to other agent',
        current: triggerBody({ target: agentTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, agentId: CRON_B.replace('cron_', 'agt_'), name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'agent to profile',
        current: triggerBody({ target: agentTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, agentProfileId: APRF_A, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'profile to agent',
        current: triggerBody({ target: profileTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, agentId: AGT_A, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'profile to other profile',
        current: triggerBody({ target: profileTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, agentProfileId: 'aprf_bbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'integration to other integration via settings',
        current: integrationCurrent,
        args: { action: 'update', cronTriggerId: CRON_A, integrationId: 'itg_bbbbbbbbbbbbbbbbbbbbbbbbbb', settings: { channel: 'C1' }, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'integration to agent',
        current: integrationCurrent,
        args: { action: 'update', cronTriggerId: CRON_A, agentId: AGT_A, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'integration to profile',
        current: integrationCurrent,
        args: { action: 'update', cronTriggerId: CRON_A, agentProfileId: APRF_A, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'agent to integration via settings',
        current: triggerBody({ target: agentTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { channel: 'C1' }, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'profile to integration via settings',
        current: triggerBody({ target: profileTarget }),
        args: { action: 'update', cronTriggerId: CRON_A, integrationId: ITG_A, settings: { channel: 'C1' }, name: 'x' },
        pattern: /immutable|cannot change|mismatch|target/i,
      },
      {
        label: 'integration trigger messageTemplate update',
        current: integrationCurrent,
        args: { action: 'update', cronTriggerId: CRON_A, name: 'x', messageTemplate: 'hi' },
        pattern: /messageTemplate/i,
      },
      {
        label: 'integration trigger deliveryMode update',
        current: integrationCurrent,
        args: { action: 'update', cronTriggerId: CRON_A, name: 'x', deliveryMode: 'queued' },
        pattern: /deliveryMode|agent target/i,
      },
    ];
    for (const { label, current, args, pattern } of cases) {
      const recorder = mutationHarness(async (request) => {
        expect(request.method, label).toBe('GET');
        return jsonResponse(current);
      });
      await expectReject(recorder.tool.execute(args, execFor()), label, pattern);
      expect(
        recorder.requests.map((request) => request.method),
        `${label}: only GET, never update`,
      ).toEqual(['GET']);
    }
  });

  it('deletes with honest permanent/no-undo and unaffected running agents/watches copy', async () => {
    const { harness, tool, requests } = mutationHarness(async (request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('DELETE');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`);
      expect(request.headers.get('idempotency-key')).toBeNull();
      expect(request.body).toBeNull();
      return new Response(null, { status: 204 });
    });
    const result = await tool.execute(
      { action: 'delete', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'delete',
      orgId: ORG_A,
      projectId: PROJ_A,
      cronTriggerId: CRON_A,
      deleted: true,
    });
    expect(requests).toHaveLength(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    const rendered = renderText(
      tool,
      { action: 'delete', cronTriggerId: CRON_A },
      result,
      4_096,
    );
    expect(rendered).toMatch(/permanent/i);
    expect(rendered).toMatch(/no undo|cannot be undone|irreversible/i);
    expect(rendered).toMatch(/already launched|launched agents/i);
    expect(rendered).toMatch(/keep running/i);
    expect(rendered).toMatch(/watch/i);
    expect(rendered).toMatch(/unaffected/i);
    expect(rendered).toContain('omnara_watch_agent');
    expect(rendered).toContain('omnara_cancel_agent');
    expect(rendered).not.toContain(PAT);

    const { harness: rejectHarness, tool: rejectTool, spy: rejectSpy } = mutationHarness(
      () => {
        throw new Error('delete validation must not reach fetch');
      },
    );
    const invalidCases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['missing id', { action: 'delete' }, /cronTriggerId/i],
      ['bad id', { action: 'delete', cronTriggerId: 'cron_bad' }, /cronTriggerId/i],
      ['idempotencyKey rejected', { action: 'delete', cronTriggerId: CRON_A, idempotencyKey: 'k' }, /idempotencyKey/i],
      ['list-only name', { action: 'delete', cronTriggerId: CRON_A, name: 'x' }, /name/i],
      ['list-only sort', { action: 'delete', cronTriggerId: CRON_A, sort: 'name' }, /sort/i],
      ['list-only limit', { action: 'delete', cronTriggerId: CRON_A, limit: 5 }, /limit/i],
      ['unknown arg', { action: 'delete', cronTriggerId: CRON_A, bogus: PAT }, /unknown argument/i],
    ];
    for (const [label, args, pattern] of invalidCases) {
      await expectReject(rejectTool.execute(args, execFor()), label, pattern);
    }
    expect(rejectSpy).not.toHaveBeenCalled();
    expect(rejectHarness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('runs a trigger with Idempotency-Key, reports agentId honestly (including null), and gives a follow-up hint without auto-watch', async () => {
    const { harness, tool, requests } = mutationHarness(async (request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('POST');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}/run`);
      expect(request.headers.get('idempotency-key')).toBe('run-key-1');
      expect(request.body).toBeNull();
      return jsonResponse({ agent_id: AGT_A });
    });
    const result = await tool.execute(
      { action: 'run', cronTriggerId: CRON_A, idempotencyKey: 'run-key-1' },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'run',
      orgId: ORG_A,
      projectId: PROJ_A,
      cronTriggerId: CRON_A,
      agentId: AGT_A,
      agentIdKind: 'agent',
      idempotencyKey: 'run-key-1',
    });
    expect(requests).toHaveLength(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    const rendered = renderText(
      tool,
      { action: 'run', cronTriggerId: CRON_A },
      result,
      4_096,
    );
    expect(rendered).toContain(AGT_A);
    expect(rendered).toContain('Retry key: run-key-1');
    expect(rendered).toContain('omnara_watch_agent');
    expect(rendered).toContain('omnara_read_timeline');
    expect(rendered).toMatch(/no .*watch.*automatically|watch was not started|nothing is watched/i);

    let generatedRunKey: string | null = null;
    const noKey = mutationHarness(async (request) => {
      const header = request.headers.get('idempotency-key');
      expect(header).toMatch(/^dsh-omnara-[0-9a-f-]{36}$/i);
      generatedRunKey = header;
      return jsonResponse({ agent_id: AGT_A });
    });
    const generatedResult = await noKey.tool.execute(
      { action: 'run', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(noKey.tool, generatedResult);
    expect(generatedResult).toMatchObject({
      action: 'run',
      agentId: AGT_A,
      agentIdKind: 'agent',
      idempotencyKey: generatedRunKey,
    });
    const generatedText = renderText(
      noKey.tool,
      { action: 'run', cronTriggerId: CRON_A },
      generatedResult,
      4_096,
    );
    expect(generatedText).toContain(`Retry key: ${generatedRunKey}`);
    expect(noKey.requests).toHaveLength(1);

    const integrationRun = mutationHarness(() => jsonResponse({ agent_id: null }));
    const nullResult = await integrationRun.tool.execute(
      { action: 'run', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(integrationRun.tool, nullResult);
    expect(nullResult).toMatchObject({ action: 'run', agentId: null, agentIdKind: 'integration' });
    const nullText = renderText(
      integrationRun.tool,
      { action: 'run', cronTriggerId: CRON_A },
      nullResult,
      4_096,
    );
    expect(nullText).toMatch(/integration/i);
    expect(nullText).toMatch(/no agent/i);
    expect(nullText).toContain('Retry key:');
    expect(nullText).not.toContain('omnara_watch_agent');
    expect(nullText).not.toContain('omnara_read_timeline');
    expect(nullText).not.toContain('Follow up with');

    const { harness: rejectHarness, tool: rejectTool, spy: rejectSpy } = mutationHarness(
      () => {
        throw new Error('run validation must not reach fetch');
      },
    );
    const invalidCases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['missing id', { action: 'run' }, /cronTriggerId/i],
      ['bad id', { action: 'run', cronTriggerId: 'not-a-cron-id' }, /cronTriggerId/i],
      ['empty idempotencyKey', { action: 'run', cronTriggerId: CRON_A, idempotencyKey: '' }, /idempotencyKey/i],
      ['long idempotencyKey', { action: 'run', cronTriggerId: CRON_A, idempotencyKey: 'k'.repeat(256) }, /idempotencyKey/i],
      ['list-only name', { action: 'run', cronTriggerId: CRON_A, name: 'x' }, /name/i],
      ['list-only cursor', { action: 'run', cronTriggerId: CRON_A, cursor: 'c' }, /cursor/i],
      ['unknown arg', { action: 'run', cronTriggerId: CRON_A, bogus: PAT }, /unknown argument/i],
    ];
    for (const [label, args, pattern] of invalidCases) {
      await expectReject(rejectTool.execute(args, execFor()), label, pattern);
    }
    expect(rejectSpy).not.toHaveBeenCalled();
    expect(rejectHarness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('does not claim an integration target when run omits or nulls out agent_id', async () => {
    // Real-SDK JSON bodies missing/malformed agent_id fail closed in the SDK
    // response schema before this branch; this fake-client pin covers the
    // tool-boundary unknown handling if such a response reaches execute().
    const harness = createCronHarness();
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    const spy = vi.spyOn(harness.service, 'resolveClient');
    try {
      for (const body of [{}, { agent_id: undefined }]) {
        const post = vi.fn(async () => ({ data: body }));
        spy.mockResolvedValue({ post } as never);
        const result = await tool.execute(
          { action: 'run', cronTriggerId: CRON_A },
          execFor(),
        );
        validateOutput(tool, result);
        expect(result).toMatchObject({
          action: 'run',
          agentId: null,
          agentIdKind: 'unknown',
        });
        expect(typeof (result as { idempotencyKey?: unknown }).idempotencyKey).toBe('string');
        const rendered = renderText(
          tool,
          { action: 'run', cronTriggerId: CRON_A },
          result,
          4_096,
        );
        expect(rendered).not.toMatch(/no agent was launched/i);
        expect(rendered).not.toMatch(/no agent launched/i);
        expect(rendered).not.toContain('for an integration target: no agent');
        expect(rendered).toContain('omnara_list_agents');
        expect(rendered).toMatch(/before re-running/i);
        expect(rendered).toContain('Retry key:');
        expect(post).toHaveBeenCalledTimes(1);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('pins wire-level run unknown responses through the real SDK (text/plain 200, empty 200, 204)', async () => {
    const cases: Array<[string, () => Response]> = [
      [
        'text/plain 200',
        () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }),
      ],
      ['empty 200', () => new Response(null, { status: 200 })],
      ['204', () => new Response(null, { status: 204 })],
    ];
    for (const [label, response] of cases) {
      const { tool, requests } = mutationHarness(async (request) => {
        const { pathname } = pathAndQuery(request);
        expect(request.method, label).toBe('POST');
        expect(pathname, label).toBe(
          `/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}/run`,
        );
        return response();
      });
      const result = await tool.execute(
        { action: 'run', cronTriggerId: CRON_A },
        execFor(),
      );
      validateOutput(tool, result);
      expect(result, label).toMatchObject({
        action: 'run',
        agentId: null,
        agentIdKind: 'unknown',
      });
      expect(typeof (result as { idempotencyKey?: unknown }).idempotencyKey, label).toBe(
        'string',
      );
      const rendered = renderText(
        tool,
        { action: 'run', cronTriggerId: CRON_A },
        result,
        4_096,
      );
      expect(rendered, label).not.toContain('for an integration target: no agent');
      expect(rendered, label).not.toMatch(/no agent was launched/i);
      expect(rendered, label).toContain('omnara_list_agents');
      expect(rendered, label).toMatch(/before re-running/i);
      expect(rendered, label).toContain('Retry key:');
      expect(requests, label).toHaveLength(1);
    }

    // JSON-content-type bodies whose agent_id is missing or malformed
    // (including empty/'null'/'[]'/unparsable JSON 200s) fail closed earlier
    // in the SDK response schema before the tool's unknown branch.
    const jsonFailures: Array<[string, Response | Record<string, unknown>]> = [
      ['{}', {}],
      ['agent_id malformed', { agent_id: 'nope' }],
      [
        'empty JSON 200',
        new Response('', { status: 200, headers: { 'content-type': 'application/json' } }),
      ],
      [
        'null JSON 200',
        new Response('null', { status: 200, headers: { 'content-type': 'application/json' } }),
      ],
      [
        'array JSON 200',
        new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }),
      ],
      [
        'unparsable JSON 200',
        new Response('{bad', { status: 200, headers: { 'content-type': 'application/json' } }),
      ],
    ];
    for (const [label, body] of jsonFailures) {
      const { tool } = mutationHarness(() =>
        body instanceof Response ? body : jsonResponse(body),
      );
      let caught: unknown;
      try {
        await tool.execute({ action: 'run', cronTriggerId: CRON_A }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, label).toBeInstanceOf(Error);
      expect((caught as Error).name, label).not.toBe('AbortError');
    }
  });

  it('pins write-safe timeout and read-only isConcurrencySafe gating for every action', () => {
    const harness = createCronHarness();
    const tool = harness.byName.get('omnara_cron_triggers') as ToolDefinition;
    expect(tool.timeoutMs).toBe(30_000);
    const safe = tool.isConcurrencySafe as ((args: unknown) => boolean) | undefined;
    expect(typeof safe).toBe('function');
    expect(safe?.({ action: 'list' })).toBe(true);
    expect(safe?.({ action: 'get', cronTriggerId: CRON_A })).toBe(true);
    for (const args of [
      { action: 'create' },
      { action: 'update', cronTriggerId: CRON_A },
      { action: 'delete', cronTriggerId: CRON_A },
      { action: 'run', cronTriggerId: CRON_A },
      { action: 'bogus' },
      {},
      { action: 42 },
      { action: null },
      undefined,
      null,
      42,
      'list',
      [],
    ]) {
      expect(safe?.(args), JSON.stringify(args)).toBe(false);
    }
  });

  it('forwards aborts on create/update/delete/run and normalizes API errors', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const abortedRecorder = mutationHarness(() =>
      jsonResponse(triggerBody()),
    );
    for (const args of [
      {
        action: 'create',
        name: 'nightly',
        agentId: AGT_A,
        cron: '0 9 * * *',
        messageTemplate: 'hi',
      },
      { action: 'update', cronTriggerId: CRON_A, name: 'renamed' },
      { action: 'delete', cronTriggerId: CRON_A },
      { action: 'run', cronTriggerId: CRON_A },
    ]) {
      await expect(
        abortedRecorder.tool.execute(args, execFor(aborted.signal)),
        JSON.stringify(args),
      ).rejects.toMatchObject({ name: 'AbortError' });
    }
    expect(abortedRecorder.spy).not.toHaveBeenCalled();
    expect(abortedRecorder.harness.fake.spies.resolve).not.toHaveBeenCalled();

    const notFound = mutationHarness(() => jsonResponse({ error: `${PAT} missing`, code: 'not_found' }, 404));
    for (const args of [
      { action: 'delete', cronTriggerId: CRON_A },
      { action: 'run', cronTriggerId: CRON_A },
      {
        action: 'create',
        name: 'nightly',
        agentId: AGT_A,
        cron: '0 9 * * *',
        messageTemplate: 'hi',
      },
    ]) {
      let caught: unknown;
      try {
        await notFound.tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect((caught as Error).name, JSON.stringify(args)).toBe('OmnaraApiError');
      expect((caught as Error).message).not.toContain(PAT);
      expect((caught as Error).message).toContain('[REDACTED]');
    }
    expect(notFound.requests).toHaveLength(3);
  });

  it('bounds and redacts mutation renderings under tiny maxRenderTextChars', async () => {
    const secretName = `name-${PAT}`;
    const recorder = updateHarness(
      triggerBody({ name: `current-${PAT}` }),
      triggerBody({ name: secretName, message_template: `template ${PAT}` }),
    );
    const tiny = mutationHarness(
      (request) => {
        if (request.method === 'GET') return jsonResponse(triggerBody({ name: `current-${PAT}` }));
        return jsonResponse(triggerBody({ name: secretName, message_template: `template ${PAT}` }));
      },
      { maxRenderTextChars: 20 },
    );
    const cases: Array<{
      tool: ToolDefinition;
      args: Record<string, unknown>;
      handlerRequests: typeof recorder.requests;
    }> = [
      {
        tool: recorder.tool,
        args: { action: 'update', cronTriggerId: CRON_A, name: secretName },
        handlerRequests: recorder.requests,
      },
      {
        tool: tiny.tool,
        args: { action: 'update', cronTriggerId: CRON_A, name: secretName },
        handlerRequests: tiny.requests,
      },
    ];
    for (const { tool, args } of cases) {
      const result = await tool.execute(args, execFor());
      validateOutput(tool, result);
      expect(JSON.stringify(result)).not.toContain(PAT);
      const full = renderText(tool, args, result, 4_096);
      expect(full).not.toContain(PAT);
    }
    const runTiny = mutationHarness(() => jsonResponse({ agent_id: AGT_A }), {
      maxRenderTextChars: 20,
    });
    const runResult = await runTiny.tool.execute({ action: 'run', cronTriggerId: CRON_A }, execFor());
    validateOutput(runTiny.tool, runResult);
    const runNarrow = renderText(
      runTiny.tool,
      { action: 'run', cronTriggerId: CRON_A },
      runResult,
      20,
    );
    expect(runNarrow).toContain('[truncated]');
    expect(runNarrow.length).toBeLessThanOrEqual(20);
    const deleteTiny = mutationHarness(() => new Response(null, { status: 204 }), {
      maxRenderTextChars: 20,
    });
    const deleteResult = await deleteTiny.tool.execute(
      { action: 'delete', cronTriggerId: CRON_A },
      execFor(),
    );
    validateOutput(deleteTiny.tool, deleteResult);
    const deleteNarrow = renderText(
      deleteTiny.tool,
      { action: 'delete', cronTriggerId: CRON_A },
      deleteResult,
      20,
    );
    expect(deleteNarrow).toContain('[truncated]');
    expect(deleteNarrow.length).toBeLessThanOrEqual(20);
  });
  it('creates an integration-target trigger without message_template, echoes Idempotency-Key, and redacts/bounds settings', async () => {
    const settings = {
      [`Bearer ${PAT}`]: 'v1',
      channel: `C-${PAT}`,
      token: `Bearer ${PAT}`,
      nested: { secret: PAT2, blob: 's'.repeat(2_000) },
      list: [PAT, { note: `token ${PAT2}` }],
    };
    const { tool, requests, harness } = mutationHarness(async (request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('POST');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers`);
      expect(request.headers.get('idempotency-key')).toBe('create-int-key-1');
      const body = (await request.json()) as Record<string, unknown>;
      expect(body).toEqual({
        name: 'integration-handoff',
        target: { type: 'integration', integration_id: ITG_A, settings },
        cron: '0 9 * * *',
        enabled: true,
      });
      expect(Object.keys(body).sort()).toEqual(['cron', 'enabled', 'name', 'target']);
      expect(JSON.stringify(body)).not.toContain('message_template');
      return jsonResponse(
        triggerBody({
          name: 'integration-handoff',
          target: { type: 'integration', integration_id: ITG_A, settings },
          message_template: undefined,
        }),
        201,
      );
    });
    const result = await tool.execute(
      {
        action: 'create',
        name: 'integration-handoff',
        integrationId: ITG_A,
        settings,
        cron: '0 9 * * *',
        idempotencyKey: 'create-int-key-1',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'create',
      orgId: ORG_A,
      projectId: PROJ_A,
      idempotencyKey: 'create-int-key-1',
      trigger: {
        id: CRON_A,
        name: 'integration-handoff',
        target: { type: 'integration', integrationId: ITG_A, settingsTruncated: true },
      },
    });
    const target = (result as { trigger: { target: Record<string, unknown> } }).trigger.target;
    const preview = target['settingsPreview'] as string;
    expect(Buffer.byteLength(preview, 'utf8')).toBeLessThanOrEqual(MAX_CRON_PREVIEW_BYTES);
    expect(preview).toContain('[REDACTED]');
    expect(preview).not.toContain(PAT);
    expect(preview).not.toContain(PAT2);
    expect('settings' in target).toBe(false);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain(PAT2);
    expect(requests).toHaveLength(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    const rendered = renderText(tool, { action: 'create', name: 'integration-handoff' }, result, 4_096);
    expect(rendered).toContain('Retry key: create-int-key-1');
    expect(rendered).toContain('Integration settings');
    expect(rendered).toMatch(/truncated/i);
    expect(rendered).not.toContain(PAT);
    expect(rendered).not.toContain(PAT2);

    const smallSettings = { channel: 'C123', token: `Bearer ${PAT2}` };
    const small = mutationHarness(async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      expect(body['target']).toEqual({
        type: 'integration',
        integration_id: ITG_A,
        settings: smallSettings,
      });
      return jsonResponse(
        triggerBody({
          target: { type: 'integration', integration_id: ITG_A, settings: smallSettings },
          message_template: undefined,
        }),
        201,
      );
    });
    const smallResult = await small.tool.execute(
      {
        action: 'create',
        name: 'nightly-report',
        integrationId: ITG_A,
        settings: smallSettings,
        cron: '0 9 * * *',
      },
      execFor(),
    );
    validateOutput(small.tool, smallResult);
    expect(smallResult).toMatchObject({
      trigger: { target: { type: 'integration', integrationId: ITG_A, settingsTruncated: false } },
    });
    const smallPreview = (
      smallResult as { trigger: { target: { settingsPreview: string } } }
    ).trigger.target.settingsPreview;
    expect(smallPreview).not.toContain(PAT2);
    expect(smallPreview).toContain('[REDACTED]');
    const smallText = renderText(
      small.tool,
      { action: 'create', name: 'nightly-report' },
      smallResult,
      4_096,
    );
    expect(smallText).not.toContain(PAT2);
  });

  it('enforces the exact outbound settings byte boundary on create and update', async () => {
    expect(MAX_INTEGRATION_SETTINGS_BYTES).toBe(65_536);
    const baseBytes = Buffer.byteLength(JSON.stringify({ data: '' }), 'utf8');
    const boundary = { data: 'x'.repeat(MAX_INTEGRATION_SETTINGS_BYTES - baseBytes) };
    expect(Buffer.byteLength(JSON.stringify(boundary), 'utf8')).toBe(
      MAX_INTEGRATION_SETTINGS_BYTES,
    );
    const oversized = { data: 'x'.repeat(MAX_INTEGRATION_SETTINGS_BYTES - baseBytes + 1) };
    expect(Buffer.byteLength(JSON.stringify(oversized), 'utf8')).toBe(
      MAX_INTEGRATION_SETTINGS_BYTES + 1,
    );

    const created = mutationHarness(async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      expect((body['target'] as Record<string, unknown>)['settings']).toEqual(boundary);
      return jsonResponse(
        triggerBody({
          target: { type: 'integration', integration_id: ITG_A, settings: boundary },
          message_template: undefined,
        }),
        201,
      );
    });
    const createdResult = await created.tool.execute(
      {
        action: 'create',
        name: 'nightly-report',
        integrationId: ITG_A,
        settings: boundary,
        cron: '0 9 * * *',
      },
      execFor(),
    );
    validateOutput(created.tool, createdResult);
    expect(created.requests).toHaveLength(1);

    const oversizedCreate = mutationHarness(() => {
      throw new Error('oversized create must not reach fetch');
    });
    await expectReject(
      oversizedCreate.tool.execute(
        {
          action: 'create',
          name: 'nightly-report',
          integrationId: ITG_A,
          settings: oversized,
          cron: '0 9 * * *',
        },
        execFor(),
      ),
      'oversized create settings',
      /at most 65536 bytes/i,
    );
    expect(oversizedCreate.spy).not.toHaveBeenCalled();
    expect(oversizedCreate.harness.fake.spies.resolve).not.toHaveBeenCalled();

    const current = triggerBody({
      target: { type: 'integration', integration_id: ITG_A, settings: {} },
      message_template: undefined,
    });
    const updated = mutationHarness(async (request) => {
      if (request.method === 'GET') return jsonResponse(current);
      expect(request.method).toBe('PATCH');
      const body = (await request.json()) as Record<string, unknown>;
      expect(body).toEqual({
        target: { type: 'integration', integration_id: ITG_A, settings: boundary },
      });
      return jsonResponse(
        triggerBody({
          target: { type: 'integration', integration_id: ITG_A, settings: boundary },
          message_template: undefined,
        }),
      );
    });
    const updatedResult = await updated.tool.execute(
      {
        action: 'update',
        cronTriggerId: CRON_A,
        integrationId: ITG_A,
        settings: boundary,
      },
      execFor(),
    );
    validateOutput(updated.tool, updatedResult);
    expect(updated.requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);

    const oversizedUpdate = mutationHarness(() => {
      throw new Error('oversized update must not reach fetch');
    });
    await expectReject(
      oversizedUpdate.tool.execute(
        {
          action: 'update',
          cronTriggerId: CRON_A,
          integrationId: ITG_A,
          settings: oversized,
        },
        execFor(),
      ),
      'oversized update settings',
      /at most 65536 bytes/i,
    );
    expect(oversizedUpdate.spy).not.toHaveBeenCalled();
    expect(oversizedUpdate.harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('rejects own __proto__ settings that exceed the 65536-byte cap and keeps the key in redacted previews', async () => {
    const oversized = JSON.parse(
      `{"__proto__":{"blob":"${'x'.repeat(MAX_INTEGRATION_SETTINGS_BYTES)}"},"channel":"C1"}`,
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(oversized, '__proto__')).toBe(true);
    for (const [label, args] of [
      [
        'create',
        {
          action: 'create',
          name: 'nightly-report',
          integrationId: ITG_A,
          settings: oversized,
          cron: '0 9 * * *',
        },
      ],
      [
        'update',
        {
          action: 'update',
          cronTriggerId: CRON_A,
          integrationId: ITG_A,
          settings: oversized,
        },
      ],
    ] as const) {
      const { harness, tool, spy } = mutationHarness(() => {
        throw new Error('__proto__ oversized settings must not reach fetch');
      });
      await expectReject(tool.execute(args, execFor()), label, /at most 65536 bytes/i);
      expect(spy, label).not.toHaveBeenCalled();
      expect(harness.fake.spies.resolve, label).not.toHaveBeenCalled();
    }

    const protoSettings = JSON.parse(
      `{"__proto__":{"token":"Bearer ${PAT}"},"channel":"C1"}`,
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(protoSettings, '__proto__')).toBe(true);
    const current = triggerBody({
      target: { type: 'integration', integration_id: ITG_A, settings: protoSettings },
      message_template: undefined,
    });
    const recorder = mutationHarness(async (request) => {
      if (request.method === 'GET') return jsonResponse(current);
      const body = (await request.json()) as Record<string, unknown>;
      expect(JSON.stringify(body)).toContain('"__proto__"');
      return jsonResponse(
        triggerBody({
          target: { type: 'integration', integration_id: ITG_A, settings: protoSettings },
          message_template: undefined,
        }),
      );
    });
    const result = await recorder.tool.execute(
      {
        action: 'update',
        cronTriggerId: CRON_A,
        integrationId: ITG_A,
        settings: protoSettings,
      },
      execFor(),
    );
    validateOutput(recorder.tool, result);
    const target = (result as { trigger: { target: Record<string, unknown> } }).trigger.target;
    const preview = target['settingsPreview'] as string;
    expect(preview).toContain('"__proto__"');
    expect(preview).toContain('[REDACTED]');
    expect(preview).not.toContain(PAT);
    expect(target['settingsTruncated']).toBe(false);
    const rendered = renderText(
      recorder.tool,
      { action: 'update', cronTriggerId: CRON_A },
      result,
      4_096,
    );
    expect(rendered).toContain('"__proto__"');
    expect(rendered).not.toContain(PAT);
  });

  it('updates integration settings with exact target body, no retargeting, no idempotencyKey, and redacted previews', async () => {
    const currentSettings = { channel: 'C-old', token: PAT };
    const nextSettings = {
      [`Bearer ${PAT2}`]: 'v2',
      channel: 'C-new',
      token: `Bearer ${PAT2}`,
      huge: 'h'.repeat(2_000),
    };
    const current = triggerBody({
      target: { type: 'integration', integration_id: ITG_A, settings: currentSettings },
      message_template: undefined,
    });
    const sets: Array<{
      label: string;
      args: Record<string, unknown>;
      expectBody: Record<string, unknown>;
    }> = [
      {
        label: 'settings plus mutable fields',
        args: {
          action: 'update',
          cronTriggerId: CRON_A,
          integrationId: ITG_A,
          settings: nextSettings,
          name: 'renamed-int',
          enabled: false,
        },
        expectBody: {
          name: 'renamed-int',
          enabled: false,
          target: { type: 'integration', integration_id: ITG_A, settings: nextSettings },
        },
      },
      {
        label: 'settings alone counts as mutable',
        args: {
          action: 'update',
          cronTriggerId: CRON_A,
          integrationId: ITG_A,
          settings: nextSettings,
        },
        expectBody: {
          target: { type: 'integration', integration_id: ITG_A, settings: nextSettings },
        },
      },
    ];
    for (const { label, args, expectBody } of sets) {
      const recorder = mutationHarness(async (request) => {
        const { pathname } = pathAndQuery(request);
        if (request.method === 'GET') {
          expect(pathname, label).toBe(
            `/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`,
          );
          return jsonResponse(current);
        }
        expect(request.method, label).toBe('PATCH');
        expect(pathname, label).toBe(
          `/v1/orgs/${ORG_A}/projects/${PROJ_A}/cron-triggers/${CRON_A}`,
        );
        expect(request.headers.get('idempotency-key'), label).toBeNull();
        const body = (await request.json()) as Record<string, unknown>;
        expect(body, label).toEqual(expectBody);
        expect(Object.prototype.hasOwnProperty.call(body, 'message_template'), label).toBe(false);
        return jsonResponse(
          triggerBody({
            name: (body['name'] as string | undefined) ?? 'nightly-report',
            target: { type: 'integration', integration_id: ITG_A, settings: nextSettings },
            message_template: undefined,
            enabled: (body['enabled'] as boolean | undefined) ?? true,
          }),
        );
      });
      const result = await recorder.tool.execute(args, execFor());
      validateOutput(recorder.tool, result);
      expect(result, label).toMatchObject({
        action: 'update',
        trigger: {
          id: CRON_A,
          target: { type: 'integration', integrationId: ITG_A, settingsTruncated: true },
        },
      });
      const target = (result as { trigger: { target: Record<string, unknown> } }).trigger.target;
      const preview = target['settingsPreview'] as string;
      expect(Buffer.byteLength(preview, 'utf8'), label).toBeLessThanOrEqual(MAX_CRON_PREVIEW_BYTES);
      expect(preview, label).toContain('[REDACTED]');
      expect(preview, label).not.toContain(PAT2);
      expect(JSON.stringify(result), label).not.toContain(PAT);
      expect(JSON.stringify(result), label).not.toContain(PAT2);
      expect(recorder.requests.map((request) => request.method), label).toEqual(['GET', 'PATCH']);
      const rendered = renderText(recorder.tool, args, result, 4_096);
      expect(rendered, label).toMatch(/updated/i);
      expect(rendered, label).toContain('Integration settings');
      expect(rendered, label).not.toContain(PAT);
      expect(rendered, label).not.toContain(PAT2);
      expect(rendered, label).not.toContain('Retry key:');
    }
  });

  it('redacts registered secrets inside integration settings before JSON serialization', async () => {
    const quotedSecret = 'quote"back\\slash-secret-9f2a';
    const keyMarker = 'ksec';
    const quotedKeySecret = `${keyMarker}\\with"escapes-9f2a`;
    const unregisterQuoted = registerEphemeralSecret(quotedSecret);
    const unregisterKey = registerEphemeralSecret(quotedKeySecret);
    try {
      const settings = {
        token: quotedSecret,
        note: `value ${quotedSecret}`,
        [quotedKeySecret]: 'key-value',
      };
      const current = triggerBody({
        target: { type: 'integration', integration_id: ITG_A, settings },
        message_template: undefined,
      });
      const updated = mutationHarness(async (request) => {
        if (request.method === 'GET') return jsonResponse(current);
        const body = (await request.json()) as Record<string, unknown>;
        expect(body['target']).toEqual({
          type: 'integration',
          integration_id: ITG_A,
          settings,
        });
        return jsonResponse(
          triggerBody({
            target: { type: 'integration', integration_id: ITG_A, settings },
            message_template: undefined,
          }),
        );
      });
      const result = await updated.tool.execute(
        {
          action: 'update',
          cronTriggerId: CRON_A,
          integrationId: ITG_A,
          settings,
        },
        execFor(),
      );
      validateOutput(updated.tool, result);
      const target = (result as { trigger: { target: { settingsPreview: string } } }).trigger
        .target;
      expect(target.settingsPreview).toContain('[REDACTED]');
      expect(target.settingsPreview).not.toContain(quotedSecret);
      expect(target.settingsPreview).not.toContain(keyMarker);
      expect(JSON.stringify(result)).not.toContain(quotedSecret);
      expect(JSON.stringify(result)).not.toContain(keyMarker);
      const rendered = renderText(
        updated.tool,
        { action: 'update', cronTriggerId: CRON_A },
        result,
        4_096,
      );
      expect(rendered).not.toContain(quotedSecret);
      expect(rendered).not.toContain(keyMarker);
      expect(rendered).toContain('[REDACTED]');
    } finally {
      unregisterQuoted();
      unregisterKey();
    }
  });

  it('forwards 400/409/422 validation errors with issues redacted and bounded through normalizeToolError', async () => {
    const issues = Array.from({ length: 25 }, (_, index) => ({
      path: `/settings/field${index}/${'p'.repeat(300)}/${PAT}`,
      message: `invalid ${PAT} ${'m'.repeat(600)} ${index}`,
      line: index + 1,
      column: index + 1,
    }));
    const current = triggerBody({
      target: { type: 'integration', integration_id: ITG_A, settings: {} },
      message_template: undefined,
    });
    for (const status of [400, 409, 422]) {
      const createFail = mutationHarness(() =>
        jsonResponse(
          {
            error: `bad settings Bearer ${PAT}`,
            code: 'validation_failed',
            issues,
          },
          status,
        ),
      );
      let caughtCreate: unknown;
      try {
        await createFail.tool.execute(
          {
            action: 'create',
            name: 'nightly-report',
            integrationId: ITG_A,
            settings: { channel: 'C1' },
            cron: '0 9 * * *',
          },
          execFor(),
        );
      } catch (error) {
        caughtCreate = error;
      }
      expect(caughtCreate, `create ${status}`).toMatchObject({
        name: 'OmnaraApiError',
        status,
      });
      const createError = caughtCreate as Error & {
        issues?: Array<{ path: string; message: string; line?: number; column?: number }>;
      };
      expect(createError.issues, `create ${status} issues`).toHaveLength(20);
      expect(createError.issues?.[0]?.path.length, `create ${status} path bound`).toBeLessThanOrEqual(256);
      expect(createError.issues?.[0]?.message.length, `create ${status} message bound`).toBeLessThanOrEqual(512);
      expect(JSON.stringify(createError.issues), `create ${status} issues redaction`).not.toContain(PAT);
      expect(createError.issues?.[0]?.message, `create ${status} issue redacted`).toContain('[REDACTED]');
      expect(createError.message, `create ${status} field issues`).toContain('Field issues:');
      expect(createError.message, `create ${status} redaction`).not.toContain(PAT);
      expect(createError.message, `create ${status} redacted marker`).toContain('[REDACTED]');
      expect(createError.message.length, `create ${status} message bound`).toBeLessThanOrEqual(4096);
      if (status === 409) {
        expect(createError.message, `create ${status} conflict hint`).toMatch(/retry|refresh|terminal/i);
      }
      expect(createFail.requests.map((request) => request.method)).toEqual(['POST']);

      const updateFail = mutationHarness((request) => {
        if (request.method === 'GET') return jsonResponse(current);
        expect(request.method).toBe('PATCH');
        return jsonResponse(
          {
            error: `bad update Bearer ${PAT}`,
            code: 'validation_failed',
            issues,
          },
          status,
        );
      });
      let caughtUpdate: unknown;
      try {
        await updateFail.tool.execute(
          {
            action: 'update',
            cronTriggerId: CRON_A,
            integrationId: ITG_A,
            settings: { channel: 'C2' },
          },
          execFor(),
        );
      } catch (error) {
        caughtUpdate = error;
      }
      expect(caughtUpdate, `update ${status}`).toMatchObject({
        name: 'OmnaraApiError',
        status,
      });
      const updateError = caughtUpdate as Error & {
        issues?: Array<{ path: string; message: string }>;
      };
      expect(updateError.issues, `update ${status} issues`).toHaveLength(20);
      expect(JSON.stringify(updateError.issues), `update ${status} issues redaction`).not.toContain(PAT);
      expect(updateError.message, `update ${status} field issues`).toContain('Field issues:');
      expect(updateError.message, `update ${status} redaction`).not.toContain(PAT);
      expect(updateError.message.length, `update ${status} message bound`).toBeLessThanOrEqual(4096);
      expect(updateFail.requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);
    }
  });
});
