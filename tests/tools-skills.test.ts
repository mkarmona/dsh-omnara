import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { registerSkillTools } from '../src/tools/skills.js';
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

const SKL_A = 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const SKL_B = 'skl_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const SREV_A = 'skr_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const GRANT_A = 'skg_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const GRANT_B = 'skg_bbbbbbbbbbbbbbbbbbbbbbbbbb';

afterEach(() => {
  clearEphemeralSecrets();
});

function createSkillHarness(options: Parameters<typeof createHarness>[1] = {}) {
  return createHarness(registerSkillTools, {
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

function skillListBody(overrides: Record<string, unknown> = {}) {
  return {
    id: SKL_A,
    org_id: ORG_A,
    owner: { kind: 'org' },
    name: 'deploy-checklist',
    revision_id: SREV_A,
    revision: 3,
    description: 'Run the deploy checklist',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function skillDetailBody(overrides: Record<string, unknown> = {}) {
  return {
    ...skillListBody(),
    skill_md: '# Deploy\n\nRun the checks.',
    files: [{ path: 'SKILL.md', size: 120 }],
    ...overrides,
  };
}

function expectedSummary(overrides: Record<string, unknown> = {}) {
  return {
    skillId: SKL_A,
    name: 'deploy-checklist',
    description: 'Run the deploy checklist',
    revision: 3,
    revisionId: SREV_A,
    owner: { kind: 'org' },
    createdAt: CREATED,
    updatedAt: UPDATED,
    ...overrides,
  };
}

/** True when the string contains an unpaired UTF-16 high or low surrogate. */
function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// Emoji (U+1F600) and mathematical script capital A (U+1D49C) are both surrogate pairs.
const ASTRAL_CHARS = ['\u{1f600}', '\u{1d49c}'] as const;

function grantBody(overrides: Record<string, unknown> = {}) {
  return {
    id: GRANT_A,
    org_id: ORG_A,
    skill_id: SKL_A,
    target_project_id: PROJ_B,
    created_at: CREATED,
    ...overrides,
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

function expectSchemaRejectsExtra(
  tool: ToolDefinition,
  value: unknown,
  extra: Record<string, unknown> = { secret: PAT },
) {
  validateOutput(tool, value);
  expect(
    (tool.output.schema as { oneOf?: unknown[] }).oneOf?.length,
    'strict oneOf branches',
  ).toBe(4);
  expect(value).toBeTruthy();
  const probe = Array.isArray(value)
    ? undefined
    : { ...(value as Record<string, unknown>), ...extra };
  if (probe !== undefined) {
    // Top-level additionalProperties:false must reject unknown keys for every action branch.
    // (validateOutput uses the oneOf schema, so an extra key must fail.)
    expect(() => validateOutput(tool, probe)).toThrow();
  }
}

describe('v0.12.0 P2 omnara_skills read-only tool', () => {
  it('registers the read-only tool with strict schema enums and keeps mutating/archive SDK methods out of source', () => {
    const harness = createSkillHarness();
    expect(harness.tools.map((tool) => tool.name)).toEqual(['omnara_skills']);
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    expect(tool.description).toMatch(/read-only/i);
    expect(tool.description).toMatch(/No skill CRUD or archive bytes/i);
    expect(tool.description).toMatch(/zero local filesystem I\/O/i);
    expect(tool.description).toMatch(/bounded\/redacted skill_md preview/i);
    expect(tool.description).toMatch(/list_grants/i);

    const parameters = tool.parameters as {
      properties: Record<string, { enum?: string[]; description?: string }>;
    };
    expect(parameters.properties.action?.enum).toEqual([
      'list',
      'list_project',
      'get',
      'list_grants',
    ]);
    expect(parameters.properties.ownerKind?.enum).toEqual(['org', 'project', 'user']);
    expect(parameters.properties.availabilitySource?.enum).toEqual(['direct', 'grant']);
    expect(parameters.properties.sort?.enum).toEqual([
      'name',
      '-name',
      '-updated_at',
      'updated_at',
      '-created_at',
      'created_at',
    ]);

    const source = readFileSync(join(import.meta.dirname, '..', 'src/tools/skills.ts'), 'utf8');
    for (const forbidden of [
      'createSkill',
      'updateSkill',
      'deleteSkill',
      'createSkillGrant',
      'deleteSkillGrant',
      'getSkillGrant',
      'getDaemonSkillArchive',
      'node:fs',
      'child_process',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'addEventListener',
      'eval(',
      'new Function',
    ]) {
      expect(source, `src/tools/skills.ts must not contain ${forbidden}`).not.toContain(forbidden);
    }
    for (const required of [
      "name: 'omnara_skills'",
      "const SKILL_ACTIONS = ['list', 'list_project', 'get', 'list_grants'] as const",
      "const GRANT_SORTS = ['name', '-name', '-created_at', 'created_at'] as const",
      'omnaraSdk.listSkills(',
      'omnaraSdk.listProjectAvailableSkills(',
      'omnaraSdk.getSkill(',
      'omnaraSdk.listSkillGrants(',
      'resolveOrgId(',
      'resolveScope(',
      '...signal',
    ]) {
      expect(source, `src/tools/skills.ts must contain ${required}`).toContain(required);
    }
    expect(source).not.toMatch(/isDestructiveAction|allowArchiveWithoutAsk|permissionMode/u);
  });

  it('lists org skills with exact wire query mapping and omits skill_md/files from summaries', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills`);
      expect(query.get('name')).toBe('deploy*');
      expect(query.get('owner_kind')).toBe('project');
      expect(query.get('owner_project_id')).toBe(PROJ_A);
      expect(query.get('sort')).toBe('-updated_at');
      expect(query.get('limit')).toBe('25');
      expect(query.get('cursor')).toBe('cur-1');
      return jsonResponse({
        data: [
          skillListBody({
            skill_md: 'should not be projected',
            files: [{ path: 'SKILL.md', size: 1 }],
          }),
        ],
        next_cursor: 'cur-2',
      });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute(
      {
        action: 'list',
        name: 'deploy*',
        ownerKind: 'project',
        ownerProjectId: PROJ_A,
        sort: '-updated_at',
        limit: 25,
        cursor: 'cur-1',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'list',
      orgId: ORG_A,
      items: [expectedSummary()],
      nextCursor: 'cur-2',
    });
    expectSchemaRejectsExtra(tool, result);
    expect('skillMd' in (result as { items: Array<Record<string, unknown>> }).items[0]!).toBe(false);
    expect('files' in (result as { items: Array<Record<string, unknown>> }).items[0]!).toBe(false);
    expect(requests).toHaveLength(1);
    const rendered = renderText(tool, { action: 'list' }, result, 4_000);
    expect(rendered).toContain('deploy-checklist');
    expect(rendered).toContain(SKL_A);
  });

  it('omits unprovided query params on every list-family action', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith('/grants')) return jsonResponse({ data: [], next_cursor: null });
      if (pathname.includes('/projects/')) return jsonResponse({ data: [], next_cursor: null });
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    await tool.execute({ action: 'list' }, execFor());
    await tool.execute({ action: 'list_project' }, execFor());
    await tool.execute({ action: 'list_grants', skillId: SKL_A }, execFor());
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      const { query } = pathAndQuery(request);
      expect(Array.from(query.keys())).toEqual([]);
    }
  });

  it('resolves org-only actions without project resolution, including sole-visible org and org-key 403 messaging', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(currentUser([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills`);
      return jsonResponse({ data: [skillListBody()], next_cursor: null });
    });
    const harness = createSkillHarness({
      config: Config({}),
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute({ action: 'list' }, execFor());
    validateOutput(tool, result);
    expect((result as { orgId: string }).orgId).toBe(ORG_A);
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/skills`,
    ]);

    const forbidden = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse({ error: 'forbidden', code: 'forbidden' }, 403);
      }
      throw new Error('unexpected request after /me 403');
    });
    const orgKeyHarness = createSkillHarness({
      config: Config({}),
      deps: { fetch: forbidden.fetchImpl },
    });
    const orgKeyTool = orgKeyHarness.byName.get('omnara_skills') as ToolDefinition;
    let orgKeyError: unknown;
    try {
      await orgKeyTool.execute({ action: 'list' }, execFor());
    } catch (error) {
      orgKeyError = error;
    }
    expect(orgKeyError).toBeInstanceOf(Error);
    expect((orgKeyError as Error).name).toBe('OmnaraMissingIdError');
    expect((orgKeyError as Error).message).toMatch(/HTTP 403/);
    expect((orgKeyError as Error).message).toMatch(/Pass orgId, set defaultOrgId/);
    expect((orgKeyError as Error).message).toContain('/omnara use');
    expect(forbidden.requests).toHaveLength(1);

    // Session org wins over /me discovery without any extra lookup.
    const session = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_B}/skills`);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const sessionHarness = createSkillHarness({
      config: Config({}),
      deps: { fetch: session.fetchImpl },
    });
    sessionHarness.service.setSessionScope({ orgId: ORG_B });
    const sessionResult = await sessionHarness.byName
      .get('omnara_skills')!
      .execute({ action: 'list' }, execFor());
    expect((sessionResult as { orgId: string }).orgId).toBe(ORG_B);
    expect(session.requests).toHaveLength(1);
  });

  it('lists project-available skills with availability direct/grant mapping and wire query params', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/skills`);
      expect(query.get('name')).toBe('s*');
      expect(query.get('owner_kind')).toBe('org');
      expect(query.get('availability_source')).toBe('grant');
      expect(query.get('sort')).toBe('name');
      expect(query.get('limit')).toBe('10');
      expect(query.get('cursor')).toBe('pcur');
      return jsonResponse({
        data: [
          {
            skill: skillListBody({ id: SKL_A, name: 'direct-skill' }),
            project_id: PROJ_A,
            availability: { source: 'direct' },
          },
          {
            skill: skillListBody({ id: SKL_B, name: 'granted-skill' }),
            project_id: PROJ_A,
            availability: { source: 'grant', grant_id: GRANT_A },
          },
        ],
        next_cursor: 'next-page',
      });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute(
      {
        action: 'list_project',
        name: 's*',
        ownerKind: 'org',
        availabilitySource: 'grant',
        sort: 'name',
        limit: 10,
        cursor: 'pcur',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'list_project',
      orgId: ORG_A,
      projectId: PROJ_A,
      items: [
        {
          skill: expectedSummary({ skillId: SKL_A, name: 'direct-skill' }),
          projectId: PROJ_A,
          availability: { source: 'direct' },
        },
        {
          skill: expectedSummary({ skillId: SKL_B, name: 'granted-skill' }),
          projectId: PROJ_A,
          availability: { source: 'grant', grantId: GRANT_A },
        },
      ],
      nextCursor: 'next-page',
    });
    expectSchemaRejectsExtra(tool, result);
    expect(requests).toHaveLength(1);
    const rendered = renderText(tool, { action: 'list_project' }, result, 4_000);
    expect(rendered).toContain('granted-skill');
    expect(rendered).toContain(GRANT_A);
    expect(rendered).toContain('direct');
  });

  it('validates ownerProjectId for list_project without serializing it in the wire query', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/skills`);
      expect(Array.from(query.keys())).toEqual(['owner_kind']);
      expect(query.get('owner_kind')).toBe('project');
      expect(query.get('owner_project_id')).toBeNull();
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute(
      { action: 'list_project', ownerKind: 'project', ownerProjectId: PROJ_B },
      execFor(),
    );
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
  });

  it('resolves org and project for list_project and rejects missing or ambiguous projects with actionable errors', async () => {
    const soleProject = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname === `/v1/orgs/${ORG_A}/projects`) {
        return jsonResponse({
          data: [projectRow(PROJ_A, 'Alpha Project')],
          next_cursor: null,
        });
      }
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/skills`);
      return jsonResponse({ data: [], next_cursor: null });
    });
    const soleHarness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A }),
      deps: { fetch: soleProject.fetchImpl },
    });
    const soleTool = soleHarness.byName.get('omnara_skills') as ToolDefinition;
    const soleResult = await soleTool.execute({ action: 'list_project' }, execFor());
    validateOutput(tool(soleHarness), soleResult);
    expect(soleProject.requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      `/v1/orgs/${ORG_A}/projects`,
      `/v1/orgs/${ORG_A}/projects/${PROJ_A}/skills`,
    ]);

    const ambiguous = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
      return jsonResponse({
        data: [projectRow(PROJ_A, 'Alpha Project'), projectRow(PROJ_B, 'Beta Project')],
        next_cursor: null,
      });
    });
    const ambiguousHarness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A }),
      deps: { fetch: ambiguous.fetchImpl },
    });
    const ambiguousTool = ambiguousHarness.byName.get('omnara_skills') as ToolDefinition;
    await expect(
      ambiguousTool.execute({ action: 'list_project' }, execFor()),
    ).rejects.toMatchObject({ name: 'OmnaraMissingIdError' });
    let ambiguousMessage = '';
    try {
      await ambiguousTool.execute({ action: 'list_project' }, execFor());
    } catch (error) {
      ambiguousMessage = (error as Error).message;
    }
    expect(ambiguousMessage).toContain(PROJ_A);
    expect(ambiguousMessage).toContain(PROJ_B);
    expect(ambiguousMessage).toMatch(/multiple projects are visible/i);
    expect(ambiguousMessage).toMatch(/Pass projectId/);

    const none = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const noneHarness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A }),
      deps: { fetch: none.fetchImpl },
    });
    const noneTool = noneHarness.byName.get('omnara_skills') as ToolDefinition;
    await expect(noneTool.execute({ action: 'list_project' }, execFor())).rejects.toMatchObject({
      name: 'OmnaraMissingIdError',
      code: 'omnara_missing_project_id',
    });

    function tool(harnessInstance: ReturnType<typeof createSkillHarness>): ToolDefinition {
      return harnessInstance.byName.get('omnara_skills') as ToolDefinition;
    }
  });

  it('gets one skill with a redacted, byte-bounded skill_md preview and bounded files metadata', async () => {
    const longMd = `${PAT} ${'m'.repeat(400)}`;
    const files = Array.from({ length: 205 }, (_value, index) => ({
      path:
        index === 0
          ? `${PAT}/${'p'.repeat(600)}`
          : index === 1
            ? `${'d'.repeat(600)}/file.md`
            : `file-${index}.md`,
      size: index + 1,
    }));
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}`);
      return jsonResponse(
        skillDetailBody({
          description: `desc ${PAT}`,
          owner: { kind: 'project', project_id: PROJ_B },
          skill_md: longMd,
          files,
        }),
      );
    });
    const harness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A, maxEventTextBytes: 64 }),
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute({ action: 'get', skillId: SKL_A }, execFor());
    validateOutput(tool, result);
    expectSchemaRejectsExtra(tool, result);
    const skill = (result as { skill: Record<string, unknown> }).skill;
    expect(skill.skillMd).toBeTypeOf('string');
    expect((skill.skillMd as string).length).toBeLessThanOrEqual(64);
    expect(skill.skillMd).not.toContain(PAT);
    expect(skill.skillMdTruncated).toBe(true);
    expect(skill.name).toBe('deploy-checklist');
    expect(skill.description).toBe('desc [REDACTED]');
    expect(skill.owner).toEqual({ kind: 'project', projectId: PROJ_B });

    const mappedFiles = skill.files as Array<{ path: string; size: number }>;
    expect(mappedFiles).toHaveLength(200);
    expect(skill.filesTruncated).toBe(true);
    expect(mappedFiles[0]?.path.length).toBeLessThanOrEqual(512);
    expect(mappedFiles[0]?.path).toContain('[REDACTED]');
    expect(mappedFiles[0]?.path).not.toContain(PAT);
    expect(mappedFiles[0]?.size).toBe(1);
    expect(mappedFiles[1]?.path.length).toBeLessThanOrEqual(512);
    expect(mappedFiles[1]?.path.startsWith('[REDACTED]')).toBe(false);
    expect(mappedFiles[1]?.path).toBe('d'.repeat(512));
    expect(mappedFiles[1]?.size).toBe(2);
    expect(mappedFiles[199]?.size).toBe(200);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);

    expect(requests).toHaveLength(1);
    const rendered = renderText(tool, { action: 'get' }, result, 4_000);
    expect(rendered).toContain(SKL_A);
    expect(rendered).not.toContain(PAT);
  });

  it('redacts skill_md before truncating so a partial token prefix cannot leak', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}`);
      return jsonResponse(skillDetailBody({ skill_md: `${PAT} tail` }));
    });
    const harness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A, maxEventTextBytes: 8 }),
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute({ action: 'get', skillId: SKL_A }, execFor());
    validateOutput(tool, result);
    const skill = (result as { skill: Record<string, unknown> }).skill;
    expect(skill.skillMd).toBe('[REDACTE');
    expect(skill.skillMd).not.toMatch(/omnara/u);
    expect(skill.skillMdTruncated).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('tolerates omitted optional skill fields, maps every owner kind, and normalizes malformed payloads', async () => {
    const minimal = createRecordingFetch(() =>
      jsonResponse({
        id: SKL_A,
        org_id: ORG_A,
        owner: { kind: 'org' },
        name: 'deploy-checklist',
        revision_id: SREV_A,
        revision: 1,
        description: 'Minimal skill',
        created_at: CREATED,
        updated_at: UPDATED,
      }),
    );
    const minimalHarness = createSkillHarness({ deps: { fetch: minimal.fetchImpl } });
    const minimalTool = minimalHarness.byName.get('omnara_skills') as ToolDefinition;
    const minimalResult = await minimalTool.execute(
      { action: 'get', skillId: SKL_A },
      execFor(),
    );
    validateOutput(minimalTool, minimalResult);
    const minimalSkill = (minimalResult as { skill: Record<string, unknown> }).skill;
    expect('files' in minimalSkill).toBe(false);
    expect('filesTruncated' in minimalSkill).toBe(false);
    expect('skillMd' in minimalSkill).toBe(false);
    expect('skillMdTruncated' in minimalSkill).toBe(false);
    expect(minimalSkill.owner).toEqual({ kind: 'org' });

    const empty = createRecordingFetch(() =>
      jsonResponse(
        skillDetailBody({
          owner: { kind: 'user', user_id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
          skill_md: '',
          files: [],
        }),
      ),
    );
    const emptyHarness = createSkillHarness({ deps: { fetch: empty.fetchImpl } });
    const emptyTool = emptyHarness.byName.get('omnara_skills') as ToolDefinition;
    const emptyResult = await emptyTool.execute({ action: 'get', skillId: SKL_A }, execFor());
    validateOutput(emptyTool, emptyResult);
    const emptySkill = (emptyResult as { skill: Record<string, unknown> }).skill;
    expect(emptySkill.owner).toEqual({
      kind: 'user',
      userId: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    expect(emptySkill.skillMd).toBe('');
    expect('skillMdTruncated' in emptySkill).toBe(false);
    expect(emptySkill.files).toEqual([]);
    expect('filesTruncated' in emptySkill).toBe(false);

    const projectOwner = createRecordingFetch(() =>
      jsonResponse(skillDetailBody({ owner: { kind: 'project', project_id: PROJ_B } })),
    );
    const projectHarness = createSkillHarness({ deps: { fetch: projectOwner.fetchImpl } });
    const projectTool = projectHarness.byName.get('omnara_skills') as ToolDefinition;
    const projectResult = await projectTool.execute({ action: 'get', skillId: SKL_A }, execFor());
    validateOutput(projectTool, projectResult);
    expect((projectResult as { skill: { owner: unknown } }).skill.owner).toEqual({
      kind: 'project',
      projectId: PROJ_B,
    });

    // Malformed server payloads fail closed as normalized, redacted errors (never raw throws).
    const malformed = createRecordingFetch(() =>
      jsonResponse({
        data: [{ grant: {}, target_project: { id: PROJ_B } }],
        next_cursor: null,
      }),
    );
    const malformedHarness = createSkillHarness({ deps: { fetch: malformed.fetchImpl } });
    const malformedTool = malformedHarness.byName.get('omnara_skills') as ToolDefinition;
    let malformedError: unknown;
    try {
      await malformedTool.execute({ action: 'list_grants', skillId: SKL_A }, execFor());
    } catch (error) {
      malformedError = error;
    }
    expect(malformedError).toBeInstanceOf(Error);
    expect((malformedError as Error).message).not.toContain(PAT);
  });

  it('lists grants with {grant, target_project} mapping, redaction, and bounded names', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}/grants`);
      expect(query.get('name')).toBe('beta*');
      expect(query.get('sort')).toBe('-created_at');
      expect(query.get('limit')).toBe('5');
      expect(query.get('cursor')).toBe('gcur');
      return jsonResponse({
        data: [
          {
            grant: grantBody(),
            target_project: {
              id: PROJ_B,
              org_id: ORG_A,
              name: `Beta ${PAT}`,
              created_at: CREATED,
              updated_at: UPDATED,
            },
          },
          {
            grant: grantBody({ id: GRANT_B, target_project_id: PROJ_A }),
            target_project: {
              id: PROJ_A,
              org_id: ORG_A,
              name: 'Alpha project',
              created_at: CREATED,
              updated_at: UPDATED,
            },
          },
        ],
        next_cursor: 'gnext',
      });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute(
      {
        action: 'list_grants',
        skillId: SKL_A,
        name: 'beta*',
        sort: '-created_at',
        limit: 5,
        cursor: 'gcur',
      },
      execFor(),
    );
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'list_grants',
      orgId: ORG_A,
      skillId: SKL_A,
      items: [
        {
          grantId: GRANT_A,
          skillId: SKL_A,
          targetProjectId: PROJ_B,
          targetProjectName: 'Beta [REDACTED]',
          createdAt: CREATED,
        },
        {
          grantId: GRANT_B,
          skillId: SKL_A,
          targetProjectId: PROJ_A,
          targetProjectName: 'Alpha project',
          createdAt: CREATED,
        },
      ],
      nextCursor: 'gnext',
    });
    expectSchemaRejectsExtra(tool, result);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(requests).toHaveLength(1);
    const rendered = renderText(tool, { action: 'list_grants' }, result, 4_000);
    expect(rendered).toContain(GRANT_A);
    expect(rendered).toContain('Beta [REDACTED]');
    expect(rendered).not.toContain(PAT);
  });

  it('rejects invalid and cross-action arguments before credentials or network without echoing input', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;

    const invalidCases: Array<Record<string, unknown>> = [
      // cross-action parameters
      { action: 'list', projectId: PROJ_A },
      { action: 'get', skillId: SKL_A, projectId: PROJ_A },
      { action: 'list_grants', skillId: SKL_A, projectId: PROJ_A },
      { action: 'list', skillId: SKL_A },
      { action: 'list_project', skillId: SKL_A },
      { action: 'get', skillId: SKL_A, name: 'glob*' },
      { action: 'get', skillId: SKL_A, ownerKind: 'org' },
      { action: 'list_grants', skillId: SKL_A, ownerKind: 'org' },
      { action: 'get', skillId: SKL_A, sort: 'name' },
      { action: 'get', skillId: SKL_A, cursor: 'cur' },
      { action: 'get', skillId: SKL_A, limit: 5 },
      { action: 'get', skillId: SKL_A, availabilitySource: 'direct' },
      { action: 'list', availabilitySource: 'direct' },
      { action: 'list_grants', skillId: SKL_A, availabilitySource: 'grant' },
      { action: 'list', ownerProjectId: PROJ_A },
      { action: 'list', ownerKind: 'org', ownerProjectId: PROJ_A },
      { action: 'list', ownerKind: 'project' },
      { action: 'list', ownerKind: 'project', ownerProjectId: 'not-a-project-id' },
      { action: 'list_project', ownerKind: 'user', ownerProjectId: PROJ_A },
      { action: 'list_grants', skillId: SKL_A, ownerProjectId: PROJ_A },
      // invalid ids and globs
      { action: 'get', skillId: '' },
      { action: 'get', skillId: '   ' },
      { action: 'get', skillId: 'not-a-skill-id' },
      { action: 'get', skillId: 'skl_bad value' },
      { action: 'get', skillId: `skl_${'a'.repeat(200)}` },
      { action: 'list_grants', skillId: 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
      { action: 'list_grants', skillId: 'skl_' },
      { action: 'list', name: '   ' },
      { action: 'list', name: 'a'.repeat(201) },
      { action: 'list', name: 'bad\u0000glob' },
      { action: 'list', name: 'bad\u0007glob' },
      { action: 'list', name: 'bad"glob' },
      { action: 'list', name: "bad'glob" },
      { action: 'list_project', name: 'bad\u0000glob' },
      { action: 'list_grants', skillId: SKL_A, name: '   ' },
      // sort enum per action
      { action: 'list_grants', skillId: SKL_A, sort: '-updated_at' },
      { action: 'list_grants', skillId: SKL_A, sort: 'updated_at' },
      // bad pagination
      { action: 'list', limit: 0 },
      { action: 'list', limit: 101 },
      { action: 'list', limit: 1.5 },
      { action: 'list', cursor: '   ' },
      { action: 'list', cursor: 'c'.repeat(1_025) },
      { action: 'list_project', limit: 0 },
      { action: 'list_project', cursor: '' },
      { action: 'list_grants', skillId: SKL_A, limit: 0 },
      { action: 'list_grants', skillId: SKL_A, cursor: '   ' },
      // unknown args and scope blanks
      { action: 'list', bogus: true },
      { action: 'list', orgId: '   ' },
      { action: 'list_project', projectId: '   ' },
      { action: 'get', skillId: SKL_A, orgId: '   ' },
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
        'not-a-skill-id',
        'skl_bad value',
        'not-a-project-id',
        'bad"glob',
        "bad'glob",
        'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      ]) {
        expect(message, `no echo for ${JSON.stringify(args)}`).not.toContain(echoed);
      }
    }

    for (const args of [
      {},
      { action: 'bogus' },
      { action: 42 },
      { action: 'list', name: 42 },
      { action: 'list', orgId: 42 },
      { action: 'list', limit: 'ten' },
      { action: 'list', cursor: 42 },
      { action: 'list', sort: 'bogus' },
      { action: 'list', ownerKind: 'team' },
      { action: 'list_project', availabilitySource: 'shared' },
      { action: 'get', skillId: 42 },
      { action: 'list_grants', skillId: SKL_A, limit: 'five' },
    ]) {
      let caught: unknown;
      try {
        await tool.execute(args, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toBeInstanceOf(Error);
      expect((caught as Error).name, JSON.stringify(args)).toMatch(
        /ToolArgsError|OmnaraInvalidArgumentError/,
      );
    }

    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('resolves credentials per call, forwards aborts on every SDK call, and normalizes 404/422 errors', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (pathname.endsWith(`/skills/${SKL_B}`)) {
        return jsonResponse({ error: 'not found', code: 'not_found' }, 404);
      }
      if (pathname.endsWith('/skills') && request.method === 'GET') {
        const { query } = pathAndQuery(request);
        if (query.get('sort') === 'name') {
          return jsonResponse({ error: `${PAT} invalid`, code: 'validation_failed' }, 422);
        }
        return jsonResponse({ data: [skillListBody()], next_cursor: null });
      }
      if (pathname.includes('/projects/')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (pathname.endsWith('/grants')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      return jsonResponse(skillDetailBody());
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;

    await tool.execute({ action: 'list' }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ action: 'get', skillId: SKL_A }, execFor());
    expect(requests.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT2}`,
    ]);

    const aborted = new AbortController();
    aborted.abort();
    for (const args of [
      { action: 'list' },
      { action: 'list_project' },
      { action: 'get', skillId: SKL_A },
      { action: 'list_grants', skillId: SKL_A },
    ]) {
      await expect(
        tool.execute(args, execFor(aborted.signal)),
        JSON.stringify(args),
      ).rejects.toMatchObject({ name: 'AbortError' });
    }

    const abortCases: Array<{ label: string; args: Record<string, unknown> }> = [
      { label: 'omnara_skills list', args: { action: 'list' } },
      { label: 'omnara_skills list_project', args: { action: 'list_project' } },
      { label: 'omnara_skills get', args: { action: 'get', skillId: SKL_A } },
      { label: 'omnara_skills list_grants', args: { action: 'list_grants', skillId: SKL_A } },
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
      const hanging = createSkillHarness({ deps: { fetch: hangingFetch } });
      const pending = hanging.byName
        .get('omnara_skills')!
        .execute(args, execFor(controller.signal));
      await started;
      const abortedExpectation = expectAborted(pending, label);
      controller.abort();
      await abortedExpectation;
    }

    await expect(
      tool.execute({ action: 'get', skillId: SKL_B }, execFor()),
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
      if (pathname.endsWith('/grants')) {
        return jsonResponse({
          data: [
            {
              grant: grantBody(),
              target_project: {
                id: PROJ_B,
                org_id: ORG_A,
                name: 'Beta',
                created_at: CREATED,
                updated_at: UPDATED,
              },
            },
          ],
          next_cursor: 'gc',
        });
      }
      if (pathname.includes('/projects/')) {
        return jsonResponse({
          data: [
            {
              skill: skillListBody(),
              project_id: PROJ_A,
              availability: { source: 'direct' },
            },
          ],
          next_cursor: null,
        });
      }
      if (pathname.endsWith(`/skills/${SKL_A}`)) {
        return jsonResponse(skillDetailBody());
      }
      return jsonResponse({ data: [skillListBody()], next_cursor: 'list-next' });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const tinyHarness = createSkillHarness({
      config: Config({ defaultOrgId: ORG_A, defaultProjectId: PROJ_A, maxRenderTextChars: 20 }),
      deps: { fetch: fetchImpl },
    });
    const tinyTool = tinyHarness.byName.get('omnara_skills') as ToolDefinition;
    const results: Array<{ args: Record<string, unknown>; result: unknown }> = [];
    for (const args of [
      { action: 'list' },
      { action: 'list_project' },
      { action: 'get', skillId: SKL_A },
      { action: 'list_grants', skillId: SKL_A },
    ]) {
      const result = await tool.execute(args, execFor());
      validateOutput(tool, result);
      results.push({ args, result });
      const full = renderText(tool, args, result, 4_000);
      expect(full.length).toBeGreaterThan(0);
      const tinyResult = await tinyTool.execute(args, execFor());
      validateOutput(tinyTool, tinyResult);
      const narrow = renderText(tinyTool, args, tinyResult, 20);
      expect(narrow, `tiny render ${JSON.stringify(args)}`).toContain('[truncated]');
      expect(narrow.length).toBeLessThanOrEqual(20);
    }
    expect(renderText(tool, { action: 'list' }, results[0]?.result, 4_000)).toContain(
      'More results: call omnara_skills',
    );
  });

  it('truncates unknown argument keys without splitting surrogate pairs', async () => {
    const harness = createSkillHarness();
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;

    for (const astral of ASTRAL_CHARS) {
      const straddlingKey = `${'a'.repeat(63)}${astral}tail`;
      let caught: unknown;
      try {
        await tool.execute({ action: 'list', [straddlingKey]: true }, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, straddlingKey).toBeInstanceOf(Error);
      const message = (caught as Error).message;
      expect(message).toBe(
        `unknown argument "${'a'.repeat(63)}" is not supported for omnara_skills.`,
      );
      expect(hasLoneSurrogate(message)).toBe(false);
      expect(JSON.stringify(message)).not.toMatch(/\\ud[89ab][0-9a-f]{2}/iu);
    }

    const longAsciiKey = 'k'.repeat(100);
    const asciiError = await tool
      .execute({ action: 'list', [longAsciiKey]: true }, execFor())
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      );
    expect(asciiError?.message).toBe(
      `unknown argument "${'k'.repeat(64)}" is not supported for omnara_skills.`,
    );

    const shortError = await tool.execute({ action: 'list', shortKey: true }, execFor()).then(
      () => undefined,
      (error: unknown) => error as Error,
    );
    expect(shortError?.message).toBe(
      'unknown argument "shortKey" is not supported for omnara_skills.',
    );

    const emptyError = await tool.execute({ action: 'list', '': true }, execFor()).then(
      () => undefined,
      (error: unknown) => error as Error,
    );
    expect(emptyError?.message).toBe('unknown argument "" is not supported for omnara_skills.');

    // Redaction must happen before the 64-code-unit slice: slicing first would cut a secret
    // straddling the cap and leak its prefix because the truncated token no longer redacts.
    const secret = 'SECRETVALUE123';
    const disposeSecret = registerEphemeralSecret(secret);
    let secretError: unknown;
    try {
      await tool.execute({ action: 'list', [`${'a'.repeat(60)}${secret}`]: true }, execFor());
    } catch (error) {
      secretError = error;
    } finally {
      disposeSecret();
    }
    expect(secretError, 'secret-bearing unknown key must throw').toBeInstanceOf(Error);
    const secretMessage = (secretError as Error).message;
    expect(secretMessage).toBe(
      `unknown argument "${'a'.repeat(60)}[RED" is not supported for omnara_skills.`,
    );
    expect(secretMessage).not.toContain('SECR');
    expect(secretMessage).not.toContain(secret);
  });

  it('truncates skill file paths without splitting surrogate pairs', async () => {
    const astralPaths = [
      `${'p'.repeat(511)}${ASTRAL_CHARS[0]}tail.md`,
      `${'q'.repeat(511)}${ASTRAL_CHARS[1]}tail.md`,
    ];
    const expectedAstralPaths = ['p'.repeat(511), 'q'.repeat(511)];
    const plainAsciiPath = 'f'.repeat(700);
    const files = [
      ...astralPaths.map((path, index) => ({ path, size: index + 1 })),
      { path: 'SKILL.md', size: 10 },
      { path: '', size: 11 },
      { path: plainAsciiPath, size: 12 },
    ];
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}`);
      return jsonResponse(skillDetailBody({ files }));
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const result = await tool.execute({ action: 'get', skillId: SKL_A }, execFor());
    validateOutput(tool, result);
    const mappedFiles = (result as { skill: { files: Array<{ path: string }> } }).skill.files;
    expect(mappedFiles).toHaveLength(files.length);

    const paths = mappedFiles.map((file) => file.path);
    for (const path of paths) {
      expect(hasLoneSurrogate(path), JSON.stringify(path)).toBe(false);
      expect(JSON.stringify(path)).not.toMatch(/\\ud[89ab][0-9a-f]{2}/iu);
      expect(path.length).toBeLessThanOrEqual(512);
    }
    expect(paths[0]).toBe(expectedAstralPaths[0]);
    expect(paths[1]).toBe(expectedAstralPaths[1]);
    expect(paths[2]).toBe('SKILL.md');
    expect(paths[3]).toBe('');
    expect(paths[4]).toBe('f'.repeat(512));
  });

  it('redacts skill file paths before slicing', async () => {
    const secret = 'SECRETVALUE123';
    const rawPath = `${'p'.repeat(508)}${secret}tail.md`;
    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}`);
      return jsonResponse(skillDetailBody({ files: [{ path: rawPath, size: 1 }] }));
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;
    const disposeSecret = registerEphemeralSecret(secret);
    let result: unknown;
    try {
      result = await tool.execute({ action: 'get', skillId: SKL_A }, execFor());
    } finally {
      disposeSecret();
    }
    validateOutput(tool, result);
    const path = (result as { skill: { files: Array<{ path: string }> } }).skill.files[0]?.path;
    expect(path).toBe(`${'p'.repeat(508)}[RED`);
    expect(path).not.toContain('SECR');
    expect(path).not.toContain(secret);
  });

  it('truncates grant target project names without splitting surrogate pairs', async () => {
    // The SDK response schema caps raw target_project.name at 64 Unicode chars, so exceed
    // the 256-code-unit cap through redaction expansion: each 'z' becomes '[REDACTED]'
    // (10 chars), placing the astral pair across the 256 boundary (25 * 10 + 5 = 255).
    // 'z' is not used by action names or any static fixture identifier.
    const stretchedPrefix = `${'z'.repeat(25)}bbbbb`;
    const expandedPrefix = `${'[REDACTED]'.repeat(25)}bbbbb`;
    expect(stretchedPrefix.length).toBe(30);
    expect(expandedPrefix.length).toBe(255);
    const astralNames = ASTRAL_CHARS.map((astral) => `${stretchedPrefix}${astral}tail`);
    const expandedAsciiName = 'z'.repeat(30);
    let names = [...astralNames, expandedAsciiName];

    const { fetchImpl } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/skills/${SKL_A}/grants`);
      return jsonResponse({
        data: names.map((name, index) => ({
          grant: grantBody({ id: index % 2 === 0 ? GRANT_A : GRANT_B }),
          target_project: {
            id: PROJ_B,
            org_id: ORG_A,
            name,
            created_at: CREATED,
            updated_at: UPDATED,
          },
        })),
        next_cursor: null,
      });
    });
    const harness = createSkillHarness({ deps: { fetch: fetchImpl } });
    const tool = harness.byName.get('omnara_skills') as ToolDefinition;

    const disposeSecret = registerEphemeralSecret('z');
    let result: unknown;
    try {
      result = await tool.execute({ action: 'list_grants', skillId: SKL_A }, execFor());
    } finally {
      disposeSecret();
    }
    const mappedNames = (result as { items: Array<{ targetProjectName?: string }> }).items.map(
      (item) => item.targetProjectName ?? '',
    );
    expect(mappedNames).toHaveLength(names.length);
    for (const name of mappedNames) {
      expect(hasLoneSurrogate(name), JSON.stringify(name)).toBe(false);
      expect(JSON.stringify(name)).not.toMatch(/\\ud[89ab][0-9a-f]{2}/iu);
      expect(name.length).toBeLessThanOrEqual(256);
    }
    validateOutput(tool, result);
    expect(mappedNames.slice(0, 2)).toEqual([expandedPrefix, expandedPrefix]);
    expect(mappedNames[2]).toBe(`${'[REDACTED]'.repeat(25)}[REDAC`);

    names = ['Alpha project', 'x'.repeat(60), `${ASTRAL_CHARS[0]} short`];
    const plainResult = await tool.execute({ action: 'list_grants', skillId: SKL_A }, execFor());
    validateOutput(tool, plainResult);
    const plainNames = (plainResult as { items: Array<{ targetProjectName?: string }> }).items.map(
      (item) => item.targetProjectName ?? '',
    );
    expect(plainNames).toEqual(names);
    for (const name of plainNames) {
      expect(hasLoneSurrogate(name), JSON.stringify(name)).toBe(false);
      expect(name.length).toBeLessThanOrEqual(256);
    }
  });
});
