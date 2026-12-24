import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GenericCallView, GenericResultView, ToolDefinition, ToolResult } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import { apply } from '../src/index.js';
import { presentCall, presentResult, presentersFor } from '../src/presentation.js';
import { PAT } from './helpers/omnara-tools.js';

const repoRoot = join(import.meta.dirname, '..');
const TOOL_NAMES = [
  'omnara_archive_agent',
  'omnara_artifact',
  'omnara_auth_status',
  'omnara_cancel_agent',
  'omnara_get_agent',
  'omnara_interactions',
  'omnara_launch_agent',
  'omnara_list_agents',
  'omnara_list_projects',
  'omnara_list_resources',
  'omnara_login_poll',
  'omnara_login_start',
  'omnara_logout',
  'omnara_read_timeline',
  'omnara_send_message',
  'omnara_wait_for_update',
  'omnara_watch_agent',
] as const;

const AGT_A = 'agt_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const ART_A = 'art_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const INT_A = 'int_aaaaaaaaaaaaaaaaaaaaaaaaaa';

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

    const watchTitle = presentCall('omnara_watch_agent', { action: 'start', agentId: AGT_A })!;
    expect(watchTitle.title).toMatch(/start/i);
    expect(watchTitle.title).toContain(AGT_A);

    const violations = presentCall('omnara_send_message', {
      agentId: AGT_A,
      message: `please use Bearer ${PAT}`,
    })!;
    const raw = JSON.stringify(violations);
    expect(raw).toContain('[REDACTED]');
    expect(raw).not.toContain(PAT);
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
  it('keeps the presentation module free of I/O, clock, randomness, and forbidden imports', () => {
    const source = readFileSync(join(repoRoot, 'src/presentation.ts'), 'utf8');
    for (const pattern of [
      /\bDate\b/,
      /\bMath\s*\.\s*random\b/,
      /\bperformance\b/,
      /\bfetch\s*\(/,
      /\bsetTimeout\b/,
      /\bsetInterval\b/,
      /\bprocess\s*\./,
      /\bimport\s*\(/,
      /from\s+['"]node:/,
    ]) {
      expect(source, `presentation.ts must not match ${pattern}`).not.toMatch(pattern);
    }
  });

  it('wires pure presenters into all 17 registered tools via apply', () => {
    const { ctx, tools } = createApplyCapture();
    apply(ctx as never, Config({}));
    expect(tools).toHaveLength(17);
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());

    const validArgs: Record<string, Record<string, unknown>> = {
      omnara_auth_status: {},
      omnara_login_start: {},
      omnara_login_poll: { loginSessionId: 'login_123' },
      omnara_logout: {},
      omnara_list_projects: {},
      omnara_list_resources: { resource: 'machine_pools' },
      omnara_list_agents: {},
      omnara_get_agent: { agentId: AGT_A },
      omnara_launch_agent: { profile: 'aprf_aaaaaaaaaaaaaaaaaaaaaaaaaa' },
      omnara_send_message: { agentId: AGT_A, message: 'hello' },
      omnara_cancel_agent: { agentId: AGT_A },
      omnara_archive_agent: { agentId: AGT_A },
      omnara_read_timeline: { agentId: AGT_A },
      omnara_watch_agent: { action: 'status', agentId: AGT_A },
      omnara_wait_for_update: { agentId: AGT_A },
      omnara_interactions: { action: 'list' },
      omnara_artifact: { action: 'get', agentId: AGT_A, artifactId: ART_A },
    };
    for (const tool of tools) {
      expect(typeof tool.presentCall, `${tool.name} presentCall`).toBe('function');
      expect(typeof tool.presentResult, `${tool.name} presentResult`).toBe('function');
      const args = validArgs[tool.name];
      expect(args, `${tool.name} valid args`).toBeDefined();
      const callView = tool.presentCall!(args);
      expect(callView, `${tool.name} call view`).toMatchObject({ card: 'generic' });
      const resultView = tool.presentResult!(
        args,
        resultWithText(`ok Bearer ${PAT}`),
      );
      expect(resultView, `${tool.name} result view`).toMatchObject({ card: 'generic' });
      expect(JSON.stringify(resultView)).not.toContain(PAT);
      expect(JSON.stringify(callView)).not.toContain(PAT);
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
