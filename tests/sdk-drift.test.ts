import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as omSdk from '@omnara/sdk';

const repoRoot = join(import.meta.dirname, '..');

const ARTIFACT_METHOD_PATTERN = /^(?:list|upload|delete|get|create).*Artifact/u;
const KNOWN_ARTIFACT_METHODS = new Set<string>(['getArtifact', 'getArtifactContent']);
const BANNED_CREATE_MEMBER_PATTERN = /media_ref|artifact_id|artifact|ref/iu;

/** Split a TypeScript union body on top-level `|`, ignoring strings and nested brackets. */
export function splitCreateInputUnionMembers(unionBody: string): string[] {
  const members: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  let start = 0;
  for (let i = 0; i < unionBody.length; i += 1) {
    const ch = unionBody[i];
    if (quote !== undefined) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth += 1;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (ch === '|' && depth === 0) {
      members.push(unionBody.slice(start, i).trim());
      start = i + 1;
    }
  }
  members.push(unionBody.slice(start).trim());
  return members
    .map((member) => member.replace(/;+\s*$/u, '').trim())
    .filter((member) => member.length > 0);
}

/**
 * Single source of truth for the v1.0.0 B4 media_ref gate.
 * B4 stays blocked while @omnara/sdk@0.1.67 lacks media_ref/artifact_id in
 * CreateAgentInputContentBlock and has no list/upload/delete artifact endpoints.
 * Any SDK version bump or new endpoint fails the B4 gate so every PR/CI
 * re-surfaces B4 readiness.
 */
export const B4_MEDIA_REF_GATE = {
  sdkVersion: '0.1.67',
  status: 'blocked',
  missingInputCapabilities: ['media_ref', 'artifact_id'],
  missingSdkMethods: ['listArtifacts', 'uploadArtifact', 'deleteArtifact'],
  statusLine:
    'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
} as const;

export interface B4MediaRefGateInput {
  installedVersion: string;
  sdk: Record<string, unknown>;
  createInputContentBlockSource: string;
}

/** Extract the CreateAgentInputContentBlock union source from the installed SDK .d.ts files. */
export function readCreateInputContentBlockSource(sdkDist: string): string {
  let entries: string[];
  try {
    entries = readdirSync(sdkDist)
      .filter((name) => /^sdk\.gen[.-].*\.d\.ts$/u.test(name))
      .sort();
  } catch (error) {
    throw new Error(
      `B4 media_ref gate: could not locate SDK sdk.gen[.-]*.d.ts in ${sdkDist}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (entries.length === 0) {
    throw new Error(`B4 media_ref gate: could not locate SDK sdk.gen[.-]*.d.ts in ${sdkDist}`);
  }
  for (const entry of entries) {
    const source = readFileSync(join(sdkDist, entry), 'utf8');
    const start = source.search(/^(?:export\s+)?type CreateAgentInputContentBlock\s*=/mu);
    if (start === -1) continue;
    const rest = source.slice(start);
    const nextType = /\n(?:export\s+)?type\s+/u.exec(rest.slice(1));
    return nextType === null ? rest : rest.slice(0, nextType.index + 1);
  }
  throw new Error(
    `B4 media_ref gate: could not locate CreateAgentInputContentBlock in ${sdkDist} (${entries.join(', ')})`,
  );
}

/** Fail loudly if the B4 blocker is stale: version moved, endpoint appeared, or create union changed. */
export function assertB4MediaRefGate(input: B4MediaRefGateInput): void {
  if (input.installedVersion !== B4_MEDIA_REF_GATE.sdkVersion) {
    throw new Error(
      `@omnara/sdk version moved to ${input.installedVersion} (B4 gate pinned ${B4_MEDIA_REF_GATE.sdkVersion}); re-evaluate B4 media_ref gate and artifact endpoints`,
    );
  }
  for (const method of B4_MEDIA_REF_GATE.missingSdkMethods) {
    if (Object.prototype.hasOwnProperty.call(input.sdk, method)) {
      throw new Error(
        `B4 media_ref gate: @omnara/sdk@${input.installedVersion} now exposes sdk.${method}; re-evaluate B4 artifact/media_ref support`,
      );
    }
  }
  for (const key of Object.keys(input.sdk)) {
    if (!ARTIFACT_METHOD_PATTERN.test(key) || KNOWN_ARTIFACT_METHODS.has(key)) continue;
    throw new Error(
      `B4 media_ref gate: @omnara/sdk@${input.installedVersion} now exposes sdk.${key}; re-evaluate B4 artifact/media_ref support`,
    );
  }
  const source = input.createInputContentBlockSource;
  const equalsIndex = source.indexOf('=');
  if (equalsIndex === -1) {
    throw new Error(
      'B4 media_ref gate: could not verify CreateAgentInputContentBlock is text|media only (missing "=" declaration)',
    );
  }
  const members = splitCreateInputUnionMembers(source.slice(equalsIndex + 1));
  const memberSummary = members.join(' | ');
  const failUnion = (): never => {
    throw new Error(
      `B4 media_ref gate: CreateAgentInputContentBlock is no longer text|media only (members=${members.length}): ${memberSummary}; re-evaluate B4 media_ref support`,
    );
  };
  if (members.length !== 2) failUnion();
  const tags = new Set<string>();
  for (const member of members) {
    if (BANNED_CREATE_MEMBER_PATTERN.test(member)) failUnion();
    const memberTags = [
      ...member.matchAll(/type:\s*['"]([^'"]+)['"]/gu),
    ].map((match) => match[1] ?? '');
    if (memberTags.length !== 1) failUnion();
    const tag = memberTags[0] ?? '';
    if (tag !== 'text' && tag !== 'media') failUnion();
    tags.add(tag);
  }
  if (tags.size !== 2 || !tags.has('text') || !tags.has('media')) failUnion();
}
const REQUIRED_EXPORTS = [
  'ApiError',
  'AgentEventStreamError',
  'OMNARA_CLI_OAUTH_CLIENT_ID',
  'OAUTH_DEVICE_GRANT_TYPE',
  'MAX_MEMORY_FILE_BYTES',
  'FILE_DIGEST_HEADER',
  'DeviceAuthError',
  'bearerToken',
  'createOmnaraClient',
  'openAgentEventStream',
  'startDeviceAuth',
  'pollDeviceAuthToken',
  'sdk',
  'schemas',
] as const;

const REQUIRED_SDK_METHODS = [
  'archiveAgent',
  'cancelAgent',
  'cancelQueuedBacklogInput',
  'createAgent',
  'createAgentConfig',
  'createAgentInput',
  'createAgentProfile',
  'createMemoryStore',
  'deleteAgentProfile',
  'deleteMemoryFile',
  'deleteMemoryStore',
  'demoteSteeringInputToQueued',
  'downloadMemoryFile',
  'getAgent',
  'getAgentConfig',
  'getAgentProfile',
  'getAgentProfileUsage',
  'getAgentUsage',
  'getCronTrigger',
  'getArtifact',
  'getArtifactContent',
  'getCurrentUser',
  'getMachine',
  'getMachinePool',
  'getMemoryStore',
  'getOrgUsage',
  'getOrgUsageTimeseries',
  'getProjectUsage',
  'getSkill',
  'getTurnTrace',
  'listAgentInteractions',
  'listAgentProfiles',
  'listAgentSubagents',
  'listAgents',
  'listCronTriggers',
  'listEvents',
  'listMachinePools',
  'listMemoryFiles',
  'listMemoryStores',
  'listOrgMemoryStores',
  'listPersonalAccessTokens',
  'listProjectAvailableSkills',
  'listProjectInteractions',
  'listQueuedBacklogInputs',
  'listSkillGrants',
  'listSkills',
  'listTurnEvents',
  'listTurns',
  'listVisibleMachines',
  'listVisibleProjectMachines',
  'listVisibleProjects',
  'moveQueuedBacklogInput',
  'promoteQueuedInputToSteering',
  'renameAgentProfile',
  'resolveAgentInteraction',
  'revokePersonalAccessToken',
  'updateAgentConfig',
  'updateAgentProfile',
  'updateMemoryStore',
  'writeMemoryFile',
  'checkMachinePoolConnection',
] as const;

interface AssertInput {
  installedVersion: string;
  pinnedVersion: string;
  exports: Record<string, unknown>;
  sdk: Record<string, unknown>;
}

/** Pure drift guard so version/export/method drift fails with an actionable error. */
export function assertSdkSurface(input: AssertInput): void {
  if (input.installedVersion !== input.pinnedVersion) {
    throw new Error(
      `@omnara/sdk version drift: installed ${input.installedVersion} != pinned ${input.pinnedVersion}`,
    );
  }
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in input.exports)) {
      throw new Error(`@omnara/sdk missing export "${name}"`);
    }
  }
  for (const name of ['ApiError', 'createOmnaraClient', 'openAgentEventStream', 'startDeviceAuth', 'pollDeviceAuthToken']) {
    if (typeof input.exports[name] !== 'function') {
      throw new Error(`@omnara/sdk export "${name}" is not callable`);
    }
  }
  for (const method of REQUIRED_SDK_METHODS) {
    if (typeof input.sdk[method] !== 'function') {
      throw new Error(`@omnara/sdk missing sdk method "${method}"`);
    }
  }
}

describe('v0.8.0 SDK drift guard', () => {
  it('pins the installed @omnara/sdk version to package.json and required exports/methods', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const pinned = pkg.dependencies?.['@omnara/sdk'];
    expect(pinned).toBe('0.1.67');
    const sdkPkgPath = join(repoRoot, 'node_modules', '@omnara', 'sdk', 'package.json');
    const installed = JSON.parse(readFileSync(sdkPkgPath, 'utf8')) as { version?: string };
    expect(installed.version).toBe('0.1.67');
    const sdkDist = join(dirname(sdkPkgPath), 'dist');
    const sdkDts = readFileSync(join(sdkDist, 'index.d.ts'), 'utf8');
    for (const snippet of [
      'readonly issues: AgentConfigErrorIssue[]',
      'readonly currentDigest: string | undefined',
      'readonly retryAfterMs: number | undefined',
    ]) {
      expect(sdkDts, `verified .d.ts snippet ${snippet}`).toContain(snippet);
    }
    const sdkGenDts = readFileSync(join(sdkDist, 'sdk.gen-h0DJOX-c.d.ts'), 'utf8');
    for (const snippet of [
      'stream_deltas?: boolean',
      'scheduled_for?: Timestamp',
      'cancel_open_interactions?: boolean',
      'type ToolCallOutcome = \'succeeded\' | \'failed\' | \'denied\' | \'canceled\'',
      'type AgentConfigErrorIssue = {',
      'type CreateAgentProfileRequest = {',
      'type UpdateAgentProfileRequest = {',
      'type RenameAgentProfileRequest = {',
      "url: '/orgs/{orgID}/projects/{projectID}/agent-configs';",
      "url: '/orgs/{orgID}/projects/{projectID}/agent-profiles/{agentProfileID}/config';",
      'type Skill = {',
      'type SkillGrant = {',
      'type SkillFile = {',
      "url: '/orgs/{orgID}/skills';",
      "url: '/orgs/{orgID}/projects/{projectID}/skills';",
      "url: '/orgs/{orgID}/skills/{skillID}';",
      "url: '/orgs/{orgID}/skills/{skillID}/grants';",
      'type CronTrigger = {',
      'type CronTriggerTarget =',
      "url: '/orgs/{orgID}/projects/{projectID}/cron-triggers';",
      "url: '/orgs/{orgID}/projects/{projectID}/cron-triggers/{cronTriggerID}';",
    ]) {
      expect(sdkGenDts, `verified sdk.gen .d.ts snippet ${snippet}`).toContain(snippet);
    }
    const configSourceDts = readFileSync(join(sdkDist, 'config-source.d.ts'), 'utf8');
    expect(configSourceDts).toContain('declare function parseConfigDocument');
    expect(configSourceDts).toContain('declare function serializeConfigDocument');
    expect(() =>
      assertSdkSurface({
        installedVersion: installed.version ?? '',
        pinnedVersion: pinned ?? '',
        exports: omSdk as unknown as Record<string, unknown>,
        sdk: omSdk.sdk as unknown as Record<string, unknown>,
      }),
    ).not.toThrow();
    // ApiError.fromBody/fromResponse expose the structured fields we preserve.
    const apiError = omSdk.ApiError.fromBody(422, { error: 'bad', code: 'validation_failed' });
    expect(Array.isArray(apiError.issues)).toBe(true);
    expect(apiError.currentDigest).toBeUndefined();
    expect(apiError.retryAfterMs).toBeUndefined();
  });

  it('pins the cron trigger SDK surface and Idempotency-Key header shapes', () => {
    const sdk = omSdk.sdk as unknown as Record<string, unknown>;
    for (const method of [
      'listCronTriggers',
      'getCronTrigger',
      'createCronTrigger',
      'updateCronTrigger',
      'deleteCronTrigger',
      'runCronTrigger',
    ]) {
      expect(typeof sdk[method], `sdk.${method}`).toBe('function');
    }
    const sdkGenDts = readFileSync(
      join(repoRoot, 'node_modules', '@omnara', 'sdk', 'dist', 'sdk.gen-h0DJOX-c.d.ts'),
      'utf8',
    );
    for (const snippet of [
      'declare const listCronTriggers:',
      'declare const getCronTrigger:',
      'declare const createCronTrigger:',
      'declare const updateCronTrigger:',
      'declare const deleteCronTrigger:',
      'declare const runCronTrigger:',
      'type ListCronTriggersData = {',
      'type GetCronTriggerData = {',
      'type CreateCronTriggerData = {',
      'type UpdateCronTriggerData = {',
      'type DeleteCronTriggerData = {',
      'type RunCronTriggerData = {',
      'type CreateCronTriggerRequest = {',
      'type UpdateCronTriggerRequest = {',
      'type RunCronTriggerResponse = {',
      'type CronTrigger = {',
      'type CronTriggerTarget =',
      'type CronTriggerLastRun = {',
      'type CronTriggerFailureReport = {',
      'next_cursor: string | null;',
      'failure_report: CronTriggerFailureReport | null;',
      'last_run: CronTriggerLastRun | null;',
      "url: '/orgs/{orgID}/projects/{projectID}/cron-triggers';",
      "url: '/orgs/{orgID}/projects/{projectID}/cron-triggers/{cronTriggerID}';",
      "url: '/orgs/{orgID}/projects/{projectID}/cron-triggers/{cronTriggerID}/run';",
    ]) {
      expect(sdkGenDts, `verified cron .d.ts snippet ${snippet}`).toContain(snippet);
    }
    const dataBlock = (name: string): string => {
      const startIndex = sdkGenDts.indexOf(`type ${name} = {`);
      const endIndex = sdkGenDts.indexOf(`type ${name.replace(/Data$/u, '')}Errors = {`, startIndex);
      expect(startIndex, `missing ${name}`).toBeGreaterThan(-1);
      expect(endIndex, `missing ${name}Errors`).toBeGreaterThan(startIndex);
      return sdkGenDts.slice(startIndex, endIndex);
    };
    for (const name of ['CreateCronTriggerData', 'RunCronTriggerData']) {
      const block = dataBlock(name);
      expect(block, `${name} headers block`).toContain('headers?: {');
      expect(block, `${name} Idempotency-Key header`).toContain("'Idempotency-Key'?: string;");
    }
    for (const name of ['UpdateCronTriggerData', 'DeleteCronTriggerData']) {
      const block = dataBlock(name);
      expect(block, `${name} must not expose headers`).not.toContain('headers');
      expect(block, `${name} must not expose Idempotency-Key`).not.toContain('Idempotency-Key');
    }
    const createRequest = sdkGenDts.slice(
      sdkGenDts.indexOf('type CreateCronTriggerRequest = {'),
      sdkGenDts.indexOf('type UpdateCronTriggerRequest = {'),
    );
    for (const field of [
      'name: ResourceName;',
      'target: CronTriggerTarget;',
      'cron: CronExpression;',
      'timezone?: CronTimezone;',
      'message_template?: CronMessageTemplate;',
      'enabled?: boolean;',
    ]) {
      expect(createRequest, `CreateCronTriggerRequest field ${field}`).toContain(field);
    }
    const updateRequest = sdkGenDts.slice(
      sdkGenDts.indexOf('type UpdateCronTriggerRequest = {'),
      sdkGenDts.indexOf('type CronTriggerLastRunState ='),
    );
    for (const field of [
      'target?: CronTriggerTarget;',
      'name?: ResourceName;',
      'cron?: CronExpression;',
      'timezone?: CronTimezone;',
      'message_template?: CronMessageTemplate;',
      'enabled?: boolean;',
    ]) {
      expect(updateRequest, `UpdateCronTriggerRequest field ${field}`).toContain(field);
    }
    expect(sdkGenDts).toContain('agent_id: AgentId | null;');
    // C2 surface: every SDK-exact action is wired in src/tools/cron-triggers.ts.
    const source = readFileSync(join(repoRoot, 'src/tools/cron-triggers.ts'), 'utf8');
    for (const required of [
      'omnaraSdk.listCronTriggers(',
      'omnaraSdk.getCronTrigger(',
      'omnaraSdk.createCronTrigger(',
      'omnaraSdk.updateCronTrigger(',
      'omnaraSdk.deleteCronTrigger(',
      'omnaraSdk.runCronTrigger(',
      "'Idempotency-Key'",
    ]) {
      expect(source, `cron-triggers.ts must contain ${required}`).toContain(required);
    }
    for (const forbidden of [
      'allowArchiveWithoutAsk',
      'allowCronDeleteWithoutAsk',
      'permissionMode',
      'isDestructiveAction',
    ]) {
      expect(source, `cron-triggers.ts must not contain ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('fails cleanly on version, export, and method drift', () => {
    const base: AssertInput = {
      installedVersion: '0.1.67',
      pinnedVersion: '0.1.67',
      exports: omSdk as unknown as Record<string, unknown>,
      sdk: omSdk.sdk as unknown as Record<string, unknown>,
    };
    expect(() => assertSdkSurface({ ...base, installedVersion: '0.1.68' })).toThrow(
      /version drift.*0\.1\.68.*0\.1\.67/i,
    );
    const missingExport = { ...base.exports };
    delete missingExport['openAgentEventStream'];
    expect(() => assertSdkSurface({ ...base, exports: missingExport })).toThrow(
      /missing export "openAgentEventStream"/,
    );
    const missingMethod = { ...base.sdk };
    delete missingMethod['listQueuedBacklogInputs'];
    expect(() => assertSdkSurface({ ...base, sdk: missingMethod })).toThrow(
      /missing sdk method "listQueuedBacklogInputs"/,
    );
    const nonCallable = { ...base.exports, ApiError: {} };
    expect(() => assertSdkSurface({ ...base, exports: nonCallable })).toThrow(/not callable/);
  });

  it('does not ship media_ref or artifactIds forwarding in create/send paths', () => {
    for (const relative of ['src/tools/agents-lifecycle.ts', 'src/tools/config-mappers.ts']) {
      const source = readFileSync(join(repoRoot, relative), 'utf8');
      expect(source, `${relative} must not ship media_ref`).not.toContain('media_ref');
      expect(source, `${relative} must not ship artifactIds`).not.toContain('artifactIds');
      expect(source, `${relative} must not ship artifact_id`).not.toContain('artifact_id');
    }
  });

  it('does not use the maintainer-excluded custom tool worker surface anywhere in src', () => {
    const sourceRoot = join(repoRoot, 'src');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const files = walk(sourceRoot).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(20);
    const relativeFiles = files.map((file) => file.slice(repoRoot.length + 1));
    expect(relativeFiles).toContain('src/tools/agent-backlog.ts');
    expect(relativeFiles).toContain('src/tools/tokens.ts');
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const relative = file.slice(repoRoot.length + 1);
      expect(source, relative).not.toContain('createCustomToolWorker');
      expect(source, relative).not.toContain('omnara_tool_calls');
    }
  });
});

describe('v0.9.0 B4 media_ref self-surfacing gate', () => {
  it('keeps the B4 blocker pinned and logs the machine-readable status line', () => {
    const sdkPkgPath = join(repoRoot, 'node_modules', '@omnara', 'sdk', 'package.json');
    const installed = JSON.parse(readFileSync(sdkPkgPath, 'utf8')) as { version?: string };
    const sdkDist = join(dirname(sdkPkgPath), 'dist');
    const createInputBlock = readCreateInputContentBlockSource(sdkDist);
    console.info(B4_MEDIA_REF_GATE.statusLine);

    expect(B4_MEDIA_REF_GATE).toEqual({
      sdkVersion: '0.1.67',
      status: 'blocked',
      missingInputCapabilities: ['media_ref', 'artifact_id'],
      missingSdkMethods: ['listArtifacts', 'uploadArtifact', 'deleteArtifact'],
      statusLine:
        'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
    });
    expect(
      installed.version,
      `B4 media_ref gate: @omnara/sdk version moved to ${installed.version ?? 'unknown'}; re-evaluate B4 media_ref gate (pinned ${B4_MEDIA_REF_GATE.sdkVersion})`,
    ).toBe(B4_MEDIA_REF_GATE.sdkVersion);
    expect(installed.version).toBe('0.1.67');
    for (const method of B4_MEDIA_REF_GATE.missingSdkMethods) {
      expect(
        (omSdk.sdk as unknown as Record<string, unknown>)[method],
        `B4 media_ref gate: sdk.${method} must stay absent while B4 is blocked`,
      ).toBeUndefined();
      expect(
        Object.prototype.hasOwnProperty.call(omSdk, method),
        `B4 media_ref gate: export ${method} must stay absent while B4 is blocked`,
      ).toBe(false);
    }
    expect(createInputBlock, 'create-input union still accepts text').toContain("type: 'text'");
    expect(createInputBlock, 'create-input union still accepts media').toContain("type: 'media'");
    expect(createInputBlock, 'create-input union has no media_ref').not.toContain('media_ref');
    expect(createInputBlock, 'create-input union has no artifact_id').not.toContain('artifact_id');
    expect(() =>
      assertB4MediaRefGate({
        installedVersion: installed.version ?? '',
        sdk: omSdk.sdk as unknown as Record<string, unknown>,
        createInputContentBlockSource: createInputBlock,
      }),
    ).not.toThrow();
  });

  it('fails loudly on SDK version bumps, new artifact endpoints, media_ref in the create union, or unverifiable types', () => {
    const sdkPkgPath = join(repoRoot, 'node_modules', '@omnara', 'sdk', 'package.json');
    const installed = JSON.parse(readFileSync(sdkPkgPath, 'utf8')) as { version?: string };
    const sdkDist = join(dirname(sdkPkgPath), 'dist');
    const createInputBlock = readCreateInputContentBlockSource(sdkDist);
    const baseSdk = omSdk.sdk as unknown as Record<string, unknown>;
    const base = {
      installedVersion: installed.version ?? '',
      sdk: baseSdk,
      createInputContentBlockSource: createInputBlock,
    };
    expect(() => assertB4MediaRefGate({ ...base, installedVersion: '0.1.68' })).toThrow(
      /version moved to 0\.1\.68.*re-evaluate B4 media_ref gate/i,
    );
    for (const method of B4_MEDIA_REF_GATE.missingSdkMethods) {
      expect(() =>
        assertB4MediaRefGate({ ...base, sdk: { ...baseSdk, [method]: () => undefined } }),
      ).toThrow(new RegExp(`exposes sdk\\.${method}`));
    }
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource: `${createInputBlock}\ntype Extra = { type: 'media_ref'; artifact_id: string };`,
      }),
    ).toThrow(/media_ref|no longer text\|media only/i);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource: "type CreateAgentInputContentBlock = { type: 'text' };",
      }),
    ).toThrow(/no longer text\|media only \(members=1\)/i);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource:
          "type CreateAgentInputContentBlock = ({ type: 'text'; } & TextContentBlock) | ({ type: 'media'; } & InlineMediaContentBlock) | MediaRefContentBlock;",
      }),
    ).toThrow(/no longer text\|media only \(members=3\)/i);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource:
          "type CreateAgentInputContentBlock = ({ type: 'text'; } & TextContentBlock) | MediaRefContentBlock;",
      }),
    ).toThrow(/no longer text\|media only \(members=2\)/i);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource:
          "type CreateAgentInputContentBlock = ({ type: 'text'; } & MediaRefContentBlock) | ({ type: 'media'; } & InlineMediaContentBlock);",
      }),
    ).toThrow(/no longer text\|media only \(members=2\)/i);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource:
          "type CreateAgentInputContentBlock = ({ type: 'text'; } & TextContentBlock) | ({ type: 'artifact'; } & ArtifactContentBlock);",
      }),
    ).toThrow(/no longer text\|media only \(members=2\)/i);
    for (const method of ['listAgentArtifacts', 'getArtifactDownloadUrl']) {
      expect(() =>
        assertB4MediaRefGate({ ...base, sdk: { ...baseSdk, [method]: () => undefined } }),
      ).toThrow(new RegExp(`exposes sdk\\.${method}; re-evaluate B4 artifact/media_ref support`));
    }
    // export type formatting and sdk.gen[.-]*.d.ts lookup.
    const tempDist = mkdtempSync(join(tmpdir(), 'sdk-b4-'));
    try {
      writeFileSync(
        join(tempDist, 'sdk.gen.probe.d.ts'),
        "export type CreateAgentInputContentBlock = ({ type: 'text'; } & TextContentBlock) | ({ type: 'media'; } & InlineMediaContentBlock);\n",
      );
      const exportedBlock = readCreateInputContentBlockSource(tempDist);
      expect(exportedBlock).toContain('export type CreateAgentInputContentBlock');
      expect(exportedBlock).toContain("type: 'text'");
      expect(exportedBlock).toContain("type: 'media'");
      expect(() =>
        assertB4MediaRefGate({ ...base, createInputContentBlockSource: exportedBlock }),
      ).not.toThrow();
      writeFileSync(
        join(tempDist, 'sdk.gen.probe.d.ts'),
        "export type CreateAgentInputContentBlock = ({ type: 'text'; } & TextContentBlock) | MediaRefContentBlock;\n",
      );
      const exportedMediaRef = readCreateInputContentBlockSource(tempDist);
      expect(() =>
        assertB4MediaRefGate({ ...base, createInputContentBlockSource: exportedMediaRef }),
      ).toThrow(/no longer text\|media only \(members=2\)/i);
    } finally {
      rmSync(tempDist, { recursive: true, force: true });
    }
    expect(() => readCreateInputContentBlockSource(join(repoRoot, 'missing-sdk-dist-dir'))).toThrow(
      /could not locate SDK sdk\.gen\[\.-\]\*\.d\.ts/i,
    );
  });
});
