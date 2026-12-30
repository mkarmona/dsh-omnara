import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import type { GenericCallView, GenericResultView, ToolDefinition, ToolResult } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { apply } from '../src/index.js';
import { truncateToBytes } from '../src/event-projection.js';
import {
  presentCall,
  presentResult,
  presentersFor,
  redactedSettingsPreview,
} from '../src/presentation.js';
import { registerEphemeralSecret } from '../src/redact.js';
import { describeTimelineFilter } from '../src/tools/timeline-filter.js';
import { PAT } from './helpers/omnara-tools.js';

const repoRoot = join(import.meta.dirname, '..');
const TOOL_NAMES = [
  'omnara_agent_backlog',
  'omnara_agent_config',
  'omnara_agent_profiles',
  'omnara_archive_agent',
  'omnara_artifact',
  'omnara_auth_status',
  'omnara_cancel_agent',
  'omnara_cron_triggers',
  'omnara_get_agent',
  'omnara_interactions',
  'omnara_launch_agent',
  'omnara_list_agents',
  'omnara_list_projects',
  'omnara_list_resources',
  'omnara_login_poll',
  'omnara_login_start',
  'omnara_logout',
  'omnara_memory_files',
  'omnara_memory_stores',
  'omnara_read_timeline',
  'omnara_send_message',
  'omnara_skills',
  'omnara_tokens',
  'omnara_usage',
  'omnara_wait_for_update',
  'omnara_watch_agent',
] as const;

const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ART_A = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const INT_A = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const MST_A = 'mst_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const DIGEST_A = `sha256:${'a'.repeat(64)}`;

const VALID_ARGS: Record<string, Record<string, unknown>> = {
  omnara_auth_status: {},
  omnara_login_start: {},
  omnara_login_poll: { loginSessionId: 'login_123' },
  omnara_logout: {},
  omnara_list_projects: {},
  omnara_list_resources: { resource: 'machine_pools' },
  omnara_list_agents: {},
  omnara_get_agent: { agentId: AGT_A },
  omnara_agent_backlog: { action: 'list', agentId: AGT_A },
  omnara_tokens: { action: 'list' },
  omnara_agent_config: { action: 'get', agentConfigId: 'acfg_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
  omnara_agent_profiles: { action: 'get', agentProfileId: 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
  omnara_skills: { action: 'get', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
  omnara_cron_triggers: { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
  omnara_usage: { target: 'project' },
  omnara_launch_agent: { profile: 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
  omnara_send_message: { agentId: AGT_A, message: 'hello' },
  omnara_cancel_agent: { agentId: AGT_A },
  omnara_archive_agent: { agentId: AGT_A },
  omnara_read_timeline: { agentId: AGT_A },
  omnara_watch_agent: { action: 'status', agentId: AGT_A },
  omnara_wait_for_update: { agentId: AGT_A },
  omnara_interactions: { action: 'list' },
  omnara_artifact: { action: 'get', agentId: AGT_A, artifactId: ART_A },
  omnara_memory_stores: { action: 'list' },
  omnara_memory_files: { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
};

function resultText(view: GenericResultView | undefined): string {
  const content = view?.content ?? [];
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function sourceModuleSpecifiers(source: string, fileName: string): string[] {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const specifiers = new Set<string>();
  const add = (node: ts.Node | undefined) => {
    if (node !== undefined && ts.isStringLiteral(node)) specifiers.add(node.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...specifiers];
}

function localModules(entry: string): { files: string[]; unresolved: string[] } {
  const seen = new Set<string>();
  const unresolved: string[] = [];
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const specifier of sourceModuleSpecifiers(source, file)) {
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
      const candidate = resolve(dirname(file), specifier.replace(/\.js$/u, '.ts'));
      if (existsSync(candidate)) visit(candidate);
      else unresolved.push(specifier);
    }
  };
  visit(entry);
  return { files: [...seen], unresolved };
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

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

function resultWithText(text: string, isError = false): ToolResult {
  return { content: [{ type: 'text', text }], isError };
}

function createApplyCapture() {
  const tools: ToolDefinition[] = [];
  const register = vi.fn((tool: ToolDefinition) => {
    tools.push(tool);
    return vi.fn();
  });
  const on = vi.fn(() => vi.fn(() => true));
  const effect = vi.fn((fn: () => (() => unknown) | void) => {
    fn();
  });
  const ctx = {
    on,
    effect,
    provide: vi.fn(),
    tools: { register },
    credentials: {
      resolve: vi.fn(),
      describe: vi.fn(),
      set: vi.fn(),
      unset: vi.fn(),
    },
  };
  return { ctx, tools, register };
}

describe('presentation presentCall', () => {
  it('returns deterministic generic call views for every shipped tool', () => {
    for (const name of TOOL_NAMES) {
      const args = deepFreeze({ action: 'list', agentId: AGT_A, artifactId: ART_A });
      const first = presentCall(name, args);
      const second = presentCall(name, args);
      expect(first, name).toBeDefined();
      expect(first).toEqual(second);
      expect(first).toMatchObject({ card: 'generic' });
      expect(typeof first!.title).toBe('string');
      expect(first!.title.length).toBeGreaterThan(0);
      expect(first!.title.length).toBeLessThanOrEqual(160);
      if (first!.kind !== undefined) {
        expect(['read', 'edit', 'delete', 'move', 'search', 'execute', 'fetch', 'other']).toContain(
          first!.kind,
        );
      }
    }
    expect(presentCall('unknown_tool', {})).toBeUndefined();
    expect(presentCall('', {})).toBeUndefined();
  });

  it('puts salient, redacted identifiers in titles and rawInput', () => {
    const agentTitle = presentCall('omnara_get_agent', { agentId: AGT_A })!;
    expect(agentTitle.title).toContain(AGT_A);
    expect(agentTitle.kind).toBe('read');

    const artifactTitle = presentCall('omnara_artifact', { action: 'read', artifactId: ART_A })!;
    expect(artifactTitle.title).toContain(ART_A);
    expect(artifactTitle.title).toMatch(/artifact/i);
    expect(artifactTitle.kind).toBe('read');

    const timelineTitle = presentCall('omnara_artifact', {
      action: 'list_from_timeline',
      agentId: AGT_A,
    })!;
    expect(timelineTitle.title).toContain(AGT_A);
    expect(timelineTitle.title).toMatch(/timeline/i);

    const resolveTitle = presentCall('omnara_interactions', {
      action: 'resolve',
      agentId: AGT_A,
      interactionId: INT_A,
      answers: [{ optionIndices: [0], text: 'yes' }],
    })!;
    expect(resolveTitle.title).toContain(INT_A);
    expect(resolveTitle.title).toMatch(/resolve/i);

    const storeListTitle = presentCall('omnara_memory_stores', { action: 'list' })!;
    expect(storeListTitle.title).toMatch(/memory stores/i);
    expect(storeListTitle.kind).toBe('search');

    const storeDeleteTitle = presentCall('omnara_memory_stores', {
      action: 'delete',
      memoryStoreId: MST_A,
    })!;
    expect(storeDeleteTitle.title).toContain(MST_A);
    expect(storeDeleteTitle.title).toMatch(/destructive/i);
    expect(storeDeleteTitle.kind).toBe('delete');
    expect(JSON.stringify(storeDeleteTitle.content)).toMatch(/destructive|permanently deletes/i);

    const fileReadTitle = presentCall('omnara_memory_files', {
      action: 'read',
      memoryStoreId: MST_A,
      path: 'notes.txt',
    })!;
    expect(fileReadTitle.title).toMatch(/memory file/i);
    expect(fileReadTitle.title).toContain('notes.txt');
    expect(fileReadTitle.kind).toBe('read');

    const fileDeleteTitle = presentCall('omnara_memory_files', {
      action: 'delete',
      memoryStoreId: MST_A,
      path: 'notes.txt',
      expectedDigest: DIGEST_A,
    })!;
    expect(fileDeleteTitle.title).toMatch(/destructive/i);
    expect(fileDeleteTitle.kind).toBe('delete');
    expect(JSON.stringify(fileDeleteTitle.content)).toMatch(/destructive|permanently deletes/i);

    const fileWriteCall = presentCall('omnara_memory_files', {
      action: 'write',
      memoryStoreId: MST_A,
      path: `notes-${PAT}.txt`,
      content: `secret payload Bearer ${PAT}`,
    })!;
    expect(fileWriteCall.kind).toBe('edit');
    const fileWriteRaw = JSON.stringify(fileWriteCall.rawInput);
    expect(fileWriteRaw).toContain('[REDACTED]');
    expect(fileWriteRaw).not.toContain(PAT);
    expect(fileWriteRaw).not.toContain('secret payload');
    expect((fileWriteCall.rawInput as Record<string, unknown> | undefined)?.content).toBeUndefined();
    expect(JSON.stringify(fileWriteCall)).not.toContain(PAT);

    const watchTitle = presentCall('omnara_watch_agent', { action: 'start', agentId: AGT_A })!;
    expect(watchTitle.title).toBe(`Start Omnara watch for ${AGT_A}`);
    expect(watchTitle.kind).toBe('execute');
    const watchStopTitle = presentCall('omnara_watch_agent', { action: 'stop', agentId: AGT_A })!;
    expect(watchStopTitle.title).toBe(`Stop Omnara watch for ${AGT_A}`);
    expect(watchStopTitle.kind).toBe('execute');
    const watchStatusTitle = presentCall('omnara_watch_agent', { action: 'status', agentId: AGT_A })!;
    expect(watchStatusTitle.title).toBe(`Check Omnara watch for ${AGT_A}`);
    expect(watchStatusTitle.kind).toBe('read');
    const watchMissingActionTitle = presentCall('omnara_watch_agent', { agentId: AGT_A })!;
    expect(watchMissingActionTitle.title).toBe(`Check Omnara watch for ${AGT_A}`);
    expect(watchMissingActionTitle.kind).toBe('read');
    const watchNoAgentTitle = presentCall('omnara_watch_agent', { action: 'start' })!;
    expect(watchNoAgentTitle.title).toBe('Start Omnara watch');
    expect(watchNoAgentTitle.kind).toBe('execute');
    expect(JSON.stringify([watchTitle, watchStopTitle, watchStatusTitle, watchMissingActionTitle])).not.toMatch(
      /inspect/i,
    );
    const wakeWatchTitle = presentCall('omnara_watch_agent', {
      action: 'start',
      agentId: AGT_A,
      notify: 'followup',
      notifyEvents: ['model_output', 'interaction'],
    })!;
    expect(wakeWatchTitle.title).toBe(`Start Omnara watch for ${AGT_A} (wake: followup)`);
    expect(wakeWatchTitle.kind).toBe('execute');
    expect(wakeWatchTitle.rawInput).toMatchObject({
      action: 'start',
      agentId: AGT_A,
      notify: 'followup',
      notifyEvents: ['model_output', 'interaction'],
    });
    const leakedNotify = presentCall('omnara_watch_agent', {
      action: 'start',
      agentId: AGT_A,
      notify: `Bearer ${PAT}`,
      notifyEvents: [`Bearer ${PAT}`],
    })!;
    expect(JSON.stringify(leakedNotify)).toContain('[REDACTED]');
    expect(JSON.stringify(leakedNotify)).not.toContain(PAT);

    const cronListTitle = presentCall('omnara_cron_triggers', { action: 'list' })!;
    expect(cronListTitle.title).toBe('List Omnara cron triggers');
    expect(cronListTitle.kind).toBe('search');
    const cronGetTitle = presentCall('omnara_cron_triggers', {
      action: 'get',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    })!;
    expect(cronGetTitle.title).toBe('Read Omnara cron trigger cron_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(cronGetTitle.kind).toBe('read');
    const cronCreateTitle = presentCall('omnara_cron_triggers', {
      action: 'create',
      name: 'nightly-report',
    })!;
    expect(cronCreateTitle.title).toBe('Create Omnara cron trigger nightly-report');
    expect(cronCreateTitle.kind).toBe('edit');
    expect(cronCreateTitle.rawInput).toMatchObject({ action: 'create', name: 'nightly-report' });
    const cronUpdateTitle = presentCall('omnara_cron_triggers', {
      action: 'update',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      name: 'renamed',
    })!;
    expect(cronUpdateTitle.title).toBe('Update Omnara cron trigger cron_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(cronUpdateTitle.kind).toBe('edit');
    const cronDeleteTitle = presentCall('omnara_cron_triggers', {
      action: 'delete',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    })!;
    expect(cronDeleteTitle.title).toBe(
      'Delete Omnara cron trigger cron_aaaaaaaaaaaaaaaaaaaaaaaaaa (destructive)',
    );
    expect(cronDeleteTitle.kind).toBe('delete');
    expect(resultText(cronDeleteTitle)).toMatch(/destructive|permanently deletes/i);
    expect(cronDeleteTitle.content?.[0]).toMatchObject({
      type: 'text',
      text: 'Destructive action: permanently deletes this cron trigger (irreversible).',
    });
    const cronDeleteNoId = presentCall('omnara_cron_triggers', { action: 'delete' })!;
    expect(cronDeleteNoId.title).toBe('Delete Omnara cron trigger (destructive)');
    expect(cronDeleteNoId.kind).toBe('delete');
    const cronRunTitle = presentCall('omnara_cron_triggers', {
      action: 'run',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    })!;
    expect(cronRunTitle.title).toBe('Run Omnara cron trigger cron_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(cronRunTitle.kind).toBe('execute');
    expect(cronRunTitle.rawInput).toMatchObject({
      action: 'run',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    const cronMissingActionTitle = presentCall('omnara_cron_triggers', {})!;
    expect(cronMissingActionTitle.title).toBe('Inspect Omnara cron triggers');
    expect(cronMissingActionTitle.kind).toBe('read');
    const leakedCron = presentCall('omnara_cron_triggers', {
      action: 'get',
      cronTriggerId: `cron_${PAT}`,
      name: `Bearer ${PAT}`,
    })!;
    expect(JSON.stringify(leakedCron)).toContain('[REDACTED]');
    expect(JSON.stringify(leakedCron)).not.toContain(PAT);

    const cronIntegrationId = 'itg_aaaaaaaaaaaaaaaaaaaaaaaaaa';
    const cronIntegrationCall = presentCall('omnara_cron_triggers', {
      action: 'create',
      integrationId: cronIntegrationId,
      settings: {
        [`Bearer ${PAT}`]: 'v1',
        channel: `C-${PAT}`,
        nested: { authorization: `Bearer ${PAT}` },
        huge: 'h'.repeat(1_000),
      },
    })!;
    expect(cronIntegrationCall.rawInput).toMatchObject({
      action: 'create',
      integrationId: cronIntegrationId,
      settingsTruncated: true,
    });
    const settingsPreview = (cronIntegrationCall.rawInput as Record<string, unknown>)[
      'settingsPreview'
    ];
    expect(typeof settingsPreview).toBe('string');
    expect(Buffer.byteLength(settingsPreview as string, 'utf8')).toBeLessThanOrEqual(512);
    expect(settingsPreview).toContain('[REDACTED]');
    expect(JSON.stringify(cronIntegrationCall)).toContain('[REDACTED]');
    expect(JSON.stringify(cronIntegrationCall)).not.toContain(PAT);

    const smallCronIntegration = presentCall('omnara_cron_triggers', {
      action: 'update',
      cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
      integrationId: cronIntegrationId,
      settings: { channel: 'C1', token: `Bearer ${PAT}` },
    })!;
    expect(smallCronIntegration.rawInput).toMatchObject({
      action: 'update',
      integrationId: cronIntegrationId,
      settingsTruncated: false,
    });
    expect(JSON.stringify(smallCronIntegration)).not.toContain(PAT);

    const quotedSecret = 'quote"back\\slash-secret-presenter';
    const keyMarker = 'pkey';
    const quotedKeySecret = `${keyMarker}\\with"escapes-presenter`;
    const unregister = registerEphemeralSecret(quotedSecret);
    const unregisterKey = registerEphemeralSecret(quotedKeySecret);
    try {
      const quotedCall = presentCall('omnara_cron_triggers', {
        action: 'create',
        integrationId: cronIntegrationId,
        settings: { token: quotedSecret, [quotedKeySecret]: 'v1' },
      })!;
      expect(JSON.stringify(quotedCall)).toContain('[REDACTED]');
      expect(JSON.stringify(quotedCall)).not.toContain(quotedSecret);
      expect(JSON.stringify(quotedCall)).not.toContain(keyMarker);
    } finally {
      unregister();
      unregisterKey();
    }

    const protoCall = presentCall('omnara_cron_triggers', {
      action: 'create',
      integrationId: cronIntegrationId,
      settings: JSON.parse(`{"__proto__":{"token":"Bearer ${PAT}"},"channel":"C1"}`),
    })!;
    const protoPreview = (protoCall.rawInput as Record<string, unknown>)[
      'settingsPreview'
    ] as string;
    expect(protoPreview).toContain('"__proto__"');
    expect(protoPreview).toContain('[REDACTED]');
    expect(protoPreview).not.toContain(PAT);

    for (const [label, settings] of [
      ['astral', { ch: 'a'.repeat(504) + '😀' }],
      ['multibyte', { ch: 'a'.repeat(503) + '漢' }],
    ] as const) {
      const call = presentCall('omnara_cron_triggers', {
        action: 'create',
        integrationId: cronIntegrationId,
        settings,
      })!;
      const raw = call.rawInput as Record<string, unknown>;
      const preview = raw['settingsPreview'] as string;
      expect(raw['settingsTruncated'], `${label} truncated flag`).toBe(true);
      expect(Buffer.byteLength(preview, 'utf8'), `${label} preview bytes`).toBeLessThanOrEqual(512);
      expect(preview, `${label} replacement char`).not.toContain('\uFFFD');
      expect(hasLoneSurrogate(preview), `${label} lone surrogate`).toBe(false);
    }

    const violations = presentCall('omnara_send_message', {
      agentId: AGT_A,
      message: `please use Bearer ${PAT}`,
    })!;
    const raw = JSON.stringify(violations);
    expect(raw).toContain('[REDACTED]');
    expect(raw).not.toContain(PAT);
  });

  it('keeps own __proto__ keys in presenter rawInput values while redacting nested secrets', () => {
    const view = presentCall(
      'omnara_watch_agent',
      JSON.parse(
        `{"action":"start","agentId":"agt_aaaaaaaaaaaaaaaaaaaaaaaaaa","notify":"followup","notifyEvents":[{"__proto__":{"text":"Bearer ${PAT}"},"safe":"v"}]}`,
      ),
    )!;
    const serialized = JSON.stringify(view);
    expect(serialized).toContain('"__proto__"');
    expect(serialized).toContain('"safe":"v"');
    expect(serialized).toContain('Bearer [REDACTED]');
    expect(serialized).not.toContain(PAT);
  });

  it('handles missing and odd arguments without throwing or leaking secrets', () => {
    const oddArgs: unknown[] = [undefined, null, 42, 'text', [], { action: 5 }, { agentId: {} }];
    for (const name of TOOL_NAMES) {
      for (const args of oddArgs) {
        expect(() => presentCall(name, args), `${name} with ${String(args)}`).not.toThrow();
        const view = presentCall(name, args);
        expect(view).toMatchObject({ card: 'generic' });
        expect(typeof view?.title).toBe('string');
        expect(view?.title.length).toBeGreaterThan(0);
      }
    }

    const leaked = presentCall('omnara_send_message', {
      agentId: `agt_${PAT}`,
      message: `Bearer ${PAT}`,
      nested: { token: PAT },
    })!;
    expect(JSON.stringify(leaked)).not.toContain(PAT);
  });
});

describe('presentation presentResult', () => {
  it('returns bounded, redacted generic result views for every tool', () => {
    const text = `result Bearer ${PAT} ${'x'.repeat(200)} tail`;
    for (const name of TOOL_NAMES) {
      const args = deepFreeze({ action: 'list', agentId: AGT_A });
      const result = deepFreeze(resultWithText(text));
      const first = presentResult(name, args, result, 80);
      const second = presentResult(name, args, result, 80);
      expect(first, name).toBeDefined();
      expect(first).toEqual(second);
      expect(first).toMatchObject({ card: 'generic' });
      const content = first!.content ?? [];
      expect(Array.isArray(content)).toBe(true);
      let combined = '';
      for (const block of content) {
        if (block.type === 'text') {
          expect(block.text.length).toBeLessThanOrEqual(80);
          expect(block.text).not.toContain(PAT);
          combined += block.text;
        }
      }
      expect(combined.length).toBeLessThanOrEqual(80);
      expect(combined).toMatch(/\[truncated\]/);
      expect(combined).toContain('[REDACTED]');
    }
  });

  it('keeps redactedSettingsPreview truncation in parity with truncateToBytes at byte boundaries', () => {
    const values: Array<{ label: string; value: Record<string, unknown> }> = [
      { label: 'ascii', value: { data: 'a'.repeat(40) } },
      { label: 'astral', value: { ch: 'a'.repeat(504) + '😀' } },
      { label: 'multibyte', value: { ch: 'a'.repeat(503) + '漢' } },
      {
        label: 'mixed',
        value: { data: 'x'.repeat(40) + '😀' + '漢'.repeat(12) + 'e\u0301' + 'y'.repeat(30) },
      },
      { label: 'nested', value: { a: ['😀😀', '漢漢', 'z'.repeat(70)], b: { c: 'tail' } } },
    ];
    for (const { label, value } of values) {
      const serialized = JSON.stringify(value);
      for (const maxBytes of [1, 2, 3, 4, 8, 16, 64, 100, 512]) {
        expect(
          redactedSettingsPreview(value, maxBytes),
          `${label} @ ${maxBytes} bytes`,
        ).toEqual(truncateToBytes(serialized, maxBytes));
      }
    }
  });

  it('redacts and bounds cron integration settings in presentResult text', () => {
    const view = presentResult(
      'omnara_cron_triggers',
      {
        action: 'update',
        cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        integrationId: 'itg_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        settings: { token: `Bearer ${PAT}` },
      },
      resultWithText(`Updated trigger. Integration settings (truncated): {"token":"${PAT}"} ${'x'.repeat(500)}`),
      200,
    )!;
    expect(JSON.stringify(view)).not.toContain(PAT);
    expect(JSON.stringify(view)).toContain('[REDACTED]');
    expect(resultText(view).length).toBeLessThanOrEqual(200);
    expect(resultText(view)).toContain('[truncated]');
  });

  it('defaults to a bounded render budget when no maxChars is supplied', () => {
    const view = presentResult(
      'omnara_read_timeline',
      { agentId: AGT_A },
      resultWithText('y'.repeat(10_000)),
    )!;
    const content = view.content ?? [];
    let combined = '';
    for (const block of content) {
      if (block.type === 'text') combined += block.text;
    }
    expect(combined.length).toBeLessThanOrEqual(4_096);
    expect(combined).toMatch(/\[truncated\]/);
  });

  it('handles missing and odd args and results without throwing or mutating inputs', () => {
    const oddResults: unknown[] = [
      undefined,
      null,
      {},
      { content: [], isError: false },
      { content: 'text', isError: false },
      { content: [{ type: 'image' }], isError: false },
      { content: [{ type: 'reasoning', text: `thinking ${PAT}` }], isError: true },
      { content: [{ type: 'text', text: 42 }], isError: 'yes' },
    ];
    for (const name of TOOL_NAMES) {
      for (const result of oddResults) {
        expect(() =>
          presentResult(name, { action: 9 }, result as ToolResult, 100),
        ).not.toThrow();
        const view = presentResult(name, { action: 9 }, result as ToolResult, 100);
        if (view !== undefined) {
          expect(view.card).toBe('generic');
          expect(JSON.stringify(view)).not.toContain(PAT);
        }
      }
    }

    const frozenArgs = deepFreeze({ agentId: AGT_A, artifacts: [ART_A] });
    const frozenResult = deepFreeze({
      content: [{ type: 'text' as const, text: `content ${PAT}` }],
      isError: false,
      meta: { artifactId: ART_A },
    });
    const argsSnapshot = JSON.stringify(frozenArgs);
    const resultSnapshot = JSON.stringify(frozenResult);
    const view = presentResult('omnara_artifact', frozenArgs, frozenResult, 100);
    expect(JSON.stringify(view)).not.toContain(PAT);
    expect(JSON.stringify(frozenArgs)).toBe(argsSnapshot);
    expect(JSON.stringify(frozenResult)).toBe(resultSnapshot);
    expect(presentResult('unknown_tool', {}, resultWithText('ok'), 100)).toBeUndefined();
  });

  it('renders error results redacted and bounded', () => {
    const view = presentResult(
      'omnara_interactions',
      { action: 'resolve', interactionId: INT_A },
      resultWithText(`error echoing Bearer ${PAT} ${'z'.repeat(120)}`, true),
      60,
    )!;
    expect(view.card).toBe('generic');
    const content = view.content ?? [];
    const text = content
      .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
      .map((block) => block.text)
      .join('');
    expect(text.length).toBeLessThanOrEqual(60);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(PAT);
  });
});

describe('presentation purity and wiring', () => {
  it('keeps the presentation module and its local imports free of I/O, clock, randomness, and forbidden globals', () => {
    const scan = localModules(join(repoRoot, 'src/presentation.ts'));
    expect(scan.unresolved).toEqual([]);
    const files = scan.files;
    expect(files.map((file) => file.slice(repoRoot.length + 1)).sort()).toEqual([
      'src/presentation.ts',
      'src/redact.ts',
    ]);
    const forbidden = [
      /\bDate\b/,
      /\bMath\s*\.\s*random\b/,
      /\bperformance\b/,
      /\bfetch\s*\(/,
      /\bsetTimeout\b/,
      /\bsetInterval\b/,
      /\bsetImmediate\b/,
      /\bqueueMicrotask\b/,
      /\bglobalThis\b/,
      /\bAtomics\b/,
      /\bcrypto\b/,
      /\brequire\b/,
      /\bprocess\b/,
      /\beval\s*\(/,
      /\bFunction\b/,
      /\bimport\s*\(/,
      /from\s+['"]node:/,
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const label = file.slice(repoRoot.length + 1);
      for (const pattern of forbidden) {
        expect(source, `${label} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it('scans side-effect, no-space, comment-separated, and export-from relative imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-presentation-scan-'));
    try {
      writeFileSync(join(dir, 'side-effect.ts'), 'queueMicrotask(() => {});\n');
      for (const [label, source] of [
        ['import spaces', "import './side-effect.js';\nexport const x = 1;\n"],
        ['import no spaces', "import'./side-effect.js';\nexport const x = 1;\n"],
        ['import block comment', "import/*hidden*/'./side-effect.js';\nexport const x = 1;\n"],
        ['export star no spaces', "export*from'./side-effect.js';\n"],
        ['export star spaces', "export * from './side-effect.js';\n"],
      ] as const) {
        const entry = join(dir, `entry-${label.replace(/\s+/gu, '-')}.ts`);
        writeFileSync(entry, source);
        const scan = localModules(entry);
        expect(scan.unresolved, label).toEqual([]);
        expect(scan.files, label).toHaveLength(2);
        expect(scan.files, label).toContain(join(dir, 'side-effect.ts'));
        const sideEffect = readFileSync(join(dir, 'side-effect.ts'), 'utf8');
        expect(sideEffect).toContain('queueMicrotask');
      }

      for (const [label, source] of [
        ['missing import', "import './missing-probe.js';\n"],
        ['missing no-space', "import'./missing-probe.js';\n"],
        ['missing comment', "import/*x*/'./missing-probe.js';\n"],
        ['missing export-from', "export*from'./missing-probe.js';\n"],
      ] as const) {
        const entry = join(dir, `missing-${label.replace(/\s+/gu, '-')}.ts`);
        writeFileSync(entry, source);
        const missing = localModules(entry);
        expect(missing.unresolved, label).toEqual(['./missing-probe.js']);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('calls no timers, network, or randomness and returns deterministic presenter output', () => {
    const spies = [
      vi.spyOn(globalThis, 'setTimeout'),
      vi.spyOn(globalThis, 'setInterval'),
      vi.spyOn(globalThis, 'setImmediate'),
      vi.spyOn(globalThis, 'queueMicrotask'),
      vi.spyOn(globalThis, 'fetch'),
      vi.spyOn(Date, 'now'),
      vi.spyOn(Math, 'random'),
      vi.spyOn(globalThis.crypto, 'getRandomValues'),
    ];
    try {
      for (const name of TOOL_NAMES) {
        const args = deepFreeze({ ...VALID_ARGS[name] });
        const result = deepFreeze(resultWithText(`ok Bearer ${PAT} ${'x'.repeat(200)}`));
        const callA = presentCall(name, args);
        const callB = presentCall(name, args);
        expect(callA, name).toEqual(callB);
        const resultA = presentResult(name, args, result, 60);
        const resultB = presentResult(name, args, result, 60);
        expect(resultA, name).toEqual(resultB);
        expect(resultText(resultA).length).toBeLessThanOrEqual(60);
        expect(JSON.stringify(resultA)).not.toContain(PAT);
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('wires pure presenters into all 26 registered tools with each tool honoring maxRenderTextChars', () => {
    const narrow = createApplyCapture();
    apply(narrow.ctx as never, Config({ maxRenderTextChars: 40 }));
    expect(narrow.tools).toHaveLength(26);
    expect(narrow.tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());

    const wide = createApplyCapture();
    apply(wide.ctx as never, Config({ maxRenderTextChars: 80 }));
    const wideByName = new Map(wide.tools.map((tool) => [tool.name, tool]));

    const longText = `ok Bearer ${PAT} ${'x'.repeat(200)}`;
    for (const tool of narrow.tools) {
      expect(typeof tool.presentCall, `${tool.name} presentCall`).toBe('function');
      expect(typeof tool.presentResult, `${tool.name} presentResult`).toBe('function');
      const args = VALID_ARGS[tool.name];
      expect(args, `${tool.name} valid args`).toBeDefined();
      const callView = tool.presentCall!(args);
      expect(callView, `${tool.name} call view`).toMatchObject({ card: 'generic' });
      const resultView = tool.presentResult!(args, resultWithText(longText)) as GenericResultView | undefined;
      expect(resultView, `${tool.name} result view`).toMatchObject({ card: 'generic' });
      const content = resultView?.content ?? [];
      expect(Array.isArray(content)).toBe(true);
      for (const block of content) {
        if (block.type === 'text') {
          expect(block.text.length, `${tool.name} result block`).toBeLessThanOrEqual(40);
          expect(block.text, `${tool.name} redaction`).not.toContain(PAT);
        }
      }
      const narrowText = resultText(resultView);
      expect(narrowText.length, `${tool.name} narrow length`).toBeLessThanOrEqual(40);
      expect(narrowText, `${tool.name} narrow truncation`).toContain('[truncated]');
      expect(JSON.stringify(callView)).not.toContain(PAT);

      const wideTool = wideByName.get(tool.name);
      expect(wideTool, `${tool.name} wide tool`).toBeDefined();
      const wideView = wideTool!.presentResult!(args, resultWithText(longText)) as
        | GenericResultView
        | undefined;
      const wideText = resultText(wideView);
      expect(wideText.length, `${tool.name} wide length`).toBeLessThanOrEqual(80);
      expect(wideText.length, `${tool.name} budget changes length`).toBeGreaterThan(
        narrowText.length,
      );
      expect(wideText).toContain('[truncated]');
    }
  });

  it('exposes a reusable presenter factory that binds the render budget', () => {
    const presenters = presentersFor('omnara_artifact', 50);
    expect(presenters.presentCall({ action: 'get', artifactId: ART_A })).toMatchObject({
      card: 'generic',
    });
    const view = presenters.presentResult(
      { action: 'get', artifactId: ART_A },
      resultWithText('w'.repeat(200)),
    );
    expect(view).toMatchObject({ card: 'generic' });
    const text = (view?.content ?? [])
      .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
      .map((block) => block.text)
      .join('');
    expect(text.length).toBeLessThanOrEqual(50);
    expect(text).toMatch(/\[truncated\]/);
  });
});

describe('v0.16.0 timeline filter call/result summaries', () => {
  it('shows messages view, eventKinds, and redacted sliceCharsSafe-clipped contains', () => {
    const args = deepFreeze({
      agentId: AGT_A,
      view: 'messages',
      eventKinds: ['model_output', 'agent_input'],
      contains: `needle Bearer ${PAT}`,
    });
    const call = presentCall('omnara_read_timeline', args)!;
    expect(call.title).toContain(AGT_A);
    expect(call.title).toContain('messages');
    expect(call.title).toContain('eventKinds: model_output, agent_input');
    expect(call.title).toMatch(/contains: "/);
    expect(JSON.stringify(call)).not.toContain(PAT);
    expect(JSON.stringify(call)).toContain('[REDACTED]');
    const callRaw = call.rawInput as Record<string, unknown> | undefined;
    expect(callRaw?.eventKinds).toEqual(['model_output', 'agent_input']);
    expect(callRaw?.view).toBe('messages');
    expect(typeof callRaw?.contains).toBe('string');
    expect(callRaw?.contains as string).toContain('[REDACTED]');

    const result = presentResult(
      'omnara_read_timeline',
      args,
      resultWithText('Timeline body'),
      4_096,
    )!;
    expect(result.title ?? '').toContain('messages');
    expect(result.title ?? '').toContain('eventKinds: model_output, agent_input');
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toBe(JSON.stringify(call));
  });

  it('clips long astral contains echoes on a surrogate-safe boundary in title and rawInput', () => {
    const contains = `${'x'.repeat(100)}${'😀'.repeat(12)}`;
    const call = presentCall('omnara_read_timeline', {
      agentId: AGT_A,
      view: 'messages',
      contains,
    })!;
    const raw = call.rawInput as Record<string, unknown> | undefined;
    const echoed = raw?.contains as string;
    expect(typeof echoed).toBe('string');
    expect(echoed.length).toBeLessThanOrEqual(64);
    expect(echoed.endsWith('…')).toBe(true);
    expect(hasLoneSurrogate(JSON.stringify(call))).toBe(false);
    const result = presentResult(
      'omnara_read_timeline',
      { agentId: AGT_A, view: 'messages', contains },
      resultWithText('body'),
      4_096,
    )!;
    expect(hasLoneSurrogate(JSON.stringify(result))).toBe(false);
    expect((result.title ?? '').length).toBeLessThanOrEqual(160);
  });

  it('echoes the same redacted, bounded contains summary as describeTimelineFilter', () => {
    const clipTitleForTest = (text: string): string => {
      const single = text.replace(/\s+/gu, ' ').trim();
      if (single.length <= 120) return single;
      return `${single.slice(0, 117)}...`;
    };
    const needles = [
      'needle',
      `Bearer ${PAT}`,
      `${'x'.repeat(100)}${'😀'.repeat(12)}`,
      '  spaced \t needle   with   spaces  ',
    ];
    for (const contains of needles) {
      const summary = describeTimelineFilter({ contains });
      expect(summary.startsWith('contains: "'), contains).toBe(true);
      expect(summary.endsWith('"'), contains).toBe(true);
      const echo = summary.slice('contains: "'.length, -1);
      const args = { agentId: AGT_A, view: 'messages', contains };
      const call = presentCall('omnara_read_timeline', args)!;
      const raw = call.rawInput as Record<string, unknown> | undefined;
      expect(raw?.contains, contains).toBe(echo);
      expect(call.title.length, contains).toBeLessThanOrEqual(120);
      const expectedTitle = clipTitleForTest(
        `Read Omnara timeline for ${AGT_A} [messages; contains: "${echo}"]`,
      );
      expect(call.title, contains).toBe(expectedTitle);
      const result = presentResult(
        'omnara_read_timeline',
        args,
        resultWithText('body'),
        4_096,
      )!;
      expect(result.title, contains).toBe(expectedTitle);
      expect(hasLoneSurrogate(JSON.stringify(call)), contains).toBe(false);
      if (contains.includes(PAT)) expect(JSON.stringify(call), contains).not.toContain(PAT);
    }
    const whitespaceNeedle = '  spaced \t needle   with   spaces  ';
    expect(describeTimelineFilter({ contains: whitespaceNeedle })).toBe(
      'contains: "spaced needle with spaces"',
    );
    const whitespaceCall = presentCall('omnara_read_timeline', {
      agentId: AGT_A,
      view: 'messages',
      contains: whitespaceNeedle,
    })!;
    expect(whitespaceCall.title).toBe(
      `Read Omnara timeline for ${AGT_A} [messages; contains: "spaced needle with spaces"]`,
    );
    const astralCall = presentCall('omnara_read_timeline', {
      agentId: AGT_A,
      view: 'messages',
      contains: `${'x'.repeat(100)}${'😀'.repeat(12)}`,
    })!;
    const astralEcho = (astralCall.rawInput as Record<string, unknown> | undefined)
      ?.contains as string;
    expect(astralEcho.length).toBe(64);
    expect(astralEcho.endsWith('…')).toBe(true);
    expect(hasLoneSurrogate(JSON.stringify(astralCall))).toBe(false);
  });

  it('keeps the existing timeline title for unfiltered events reads', () => {
    const call = presentCall('omnara_read_timeline', { agentId: AGT_A })!;
    expect(call.title).toBe(`Read Omnara timeline for ${AGT_A}`);
    expect(call.kind).toBe('read');
  });
});
