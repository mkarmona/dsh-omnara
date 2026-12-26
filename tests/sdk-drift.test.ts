import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as omSdk from '@omnara/sdk';

const repoRoot = join(import.meta.dirname, '..');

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
