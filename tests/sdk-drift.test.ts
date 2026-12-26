import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as omSdk from '@omnara/sdk';

const repoRoot = join(import.meta.dirname, '..');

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
      .filter((name) => /^sdk\.gen-.*\.d\.ts$/u.test(name))
      .sort();
  } catch (error) {
    throw new Error(
      `B4 media_ref gate: could not locate SDK sdk.gen-*.d.ts in ${sdkDist}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (entries.length === 0) {
    throw new Error(`B4 media_ref gate: could not locate SDK sdk.gen-*.d.ts in ${sdkDist}`);
  }
  for (const entry of entries) {
    const source = readFileSync(join(sdkDist, entry), 'utf8');
    const start = source.search(/^type CreateAgentInputContentBlock\s*=/mu);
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
    if (input.sdk[method] !== undefined) {
      throw new Error(
        `B4 media_ref gate: @omnara/sdk@${input.installedVersion} now exposes sdk.${method}; re-evaluate B4 artifact/media_ref support`,
      );
    }
  }
  const source = input.createInputContentBlockSource;
  const hasText = /type:\s*'text'/u.test(source) || /type:\s*"text"/u.test(source);
  const hasMedia = /type:\s*'media'/u.test(source) || /type:\s*"media"/u.test(source);
  if (!hasText || !hasMedia) {
    throw new Error(
      `B4 media_ref gate: could not verify CreateAgentInputContentBlock is text|media only (found text=${String(hasText)}, media=${String(hasMedia)})`,
    );
  }
  for (const capability of B4_MEDIA_REF_GATE.missingInputCapabilities) {
    if (source.includes(capability)) {
      throw new Error(
        `B4 media_ref gate: CreateAgentInputContentBlock now references ${capability}; re-evaluate B4 media_ref support and update the gate`,
      );
    }
  }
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
  'createAgentInput',
  'createMemoryStore',
  'deleteMemoryFile',
  'deleteMemoryStore',
  'demoteSteeringInputToQueued',
  'downloadMemoryFile',
  'getAgent',
  'getAgentConfig',
  'getAgentProfile',
  'getAgentProfileUsage',
  'getAgentUsage',
  'getArtifact',
  'getArtifactContent',
  'getCurrentUser',
  'getMachine',
  'getMachinePool',
  'getMemoryStore',
  'getOrgUsage',
  'getOrgUsageTimeseries',
  'getProjectUsage',
  'getTurnTrace',
  'listAgentInteractions',
  'listAgentProfiles',
  'listAgentSubagents',
  'listAgents',
  'listEvents',
  'listMachinePools',
  'listMemoryFiles',
  'listMemoryStores',
  'listOrgMemoryStores',
  'listPersonalAccessTokens',
  'listProjectInteractions',
  'listQueuedBacklogInputs',
  'listTurnEvents',
  'listTurns',
  'listVisibleMachines',
  'listVisibleProjectMachines',
  'listVisibleProjects',
  'moveQueuedBacklogInput',
  'promoteQueuedInputToSteering',
  'resolveAgentInteraction',
  'revokePersonalAccessToken',
  'updateAgentConfig',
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
    ).toThrow(/media_ref/);
    expect(() =>
      assertB4MediaRefGate({
        ...base,
        createInputContentBlockSource: "type CreateAgentInputContentBlock = { type: 'text' };",
      }),
    ).toThrow(/could not verify.*media/i);
    expect(() => readCreateInputContentBlockSource(join(repoRoot, 'missing-sdk-dist-dir'))).toThrow(
      /could not locate SDK sdk\.gen-\*\.d\.ts/i,
    );
  });
});
