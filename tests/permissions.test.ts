import { describe, expect, it, vi } from 'vitest';
import type { PreToolDecision } from '@deepseek-ai/dsh-tools';
import { Config } from '../src/config.js';
import type { PermissionMode } from '../src/config.js';
import {
  classifyPermission,
  isDestructiveAction,
  registerPermissionGate,
} from '../src/permissions.js';

interface GateExec {
  name: string;
  arguments: unknown;
  signal: AbortSignal;
}

type GateListener = (exec: GateExec, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>;

function setupGate(mode: PermissionMode, toolsConfig = Config({ permissionMode: mode })) {
  const off = vi.fn(() => true);
  const on = vi.fn((_event: string, _listener: GateListener) => off);
  const dispose = registerPermissionGate({ on } as never, toolsConfig);
  expect(on).toHaveBeenCalledTimes(1);
  expect(on.mock.calls[0]?.[0]).toBe('tools/pre-execute');
  const listener = on.mock.calls[0]?.[1] as GateListener;
  const next = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
  const exec = (name: string, args: unknown = {}, signal = new AbortController().signal): GateExec => ({
    name,
    arguments: args,
    signal,
  });
  return { on, off, dispose, listener, next, exec };
}

const READ_ONLY_NAMES: Array<[string, Record<string, unknown>]> = [
  ['omnara_auth_status', {}],
  ['omnara_list_projects', {}],
  ['omnara_list_resources', { resource: 'machine_pools', action: 'list' }],
  ['omnara_list_agents', {}],
  ['omnara_get_agent', { agentId: 'agt_123' }],
  ['omnara_read_timeline', { agentId: 'agt_123' }],
  ['omnara_watch_agent', { action: 'status' }],
  ['omnara_wait_for_update', { agentId: 'agt_123' }],
  ['omnara_interactions', { action: 'list' }],
  ['omnara_artifact', { action: 'get' }],
  ['omnara_artifact', { action: 'read' }],
  ['omnara_artifact', { action: 'list_from_timeline' }],
  ['omnara_memory_stores', { action: 'list' }],
  ['omnara_memory_stores', { action: 'list_org' }],
  ['omnara_memory_stores', { action: 'get', memoryStoreId: 'mst_123' }],
  ['omnara_memory_files', { action: 'list', memoryStoreId: 'mst_123' }],
  ['omnara_memory_files', { action: 'read', memoryStoreId: 'mst_123', path: 'notes.txt' }],
  ['omnara_agent_config', { action: 'get', agentConfigId: 'acfg_123' }],
  ['omnara_agent_profiles', { action: 'list' }],
  ['omnara_agent_profiles', { action: 'get', agentProfileId: 'aprf_123' }],
  ['omnara_skills', { action: 'list' }],
  ['omnara_skills', { action: 'list_project' }],
  ['omnara_skills', { action: 'get', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['omnara_skills', { action: 'list_grants', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['omnara_cron_triggers', { action: 'list' }],
  ['omnara_cron_triggers', { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ['omnara_usage', { target: 'project' }],
  ['omnara_list_resources', { resource: 'machines', action: 'get', machineId: 'mch_123' }],
  [
    'omnara_list_resources',
    {
      resource: 'machine_pools',
      action: 'check_connection',
      provider: 'modal',
      providerAuthSecretId: 'sec_123',
    },
  ],
];

const MUTATING_NAMES: Array<[string, Record<string, unknown>]> = [
  ['omnara_login_start', {}],
  ['omnara_login_poll', { loginSessionId: 'login_123' }],
  ['omnara_logout', {}],
  ['omnara_launch_agent', { projectId: 'proj_123' }],
  ['omnara_send_message', { agentId: 'agt_123' }],
  ['omnara_cancel_agent', { agentId: 'agt_123' }],
  ['omnara_archive_agent', { agentId: 'agt_123' }],
  ['omnara_interactions', { action: 'resolve' }],
  ['omnara_watch_agent', { action: 'start', agentId: 'agt_123' }],
  ['omnara_watch_agent', { action: 'stop', agentId: 'agt_123' }],
  ['omnara_watch_agent', { action: 'stop', agentId: 'agt_123', forget: true }],
  ['omnara_watch_agent', { action: 'prune_retained' }],
  ['omnara_memory_stores', { action: 'create', name: 'notes' }],
  ['omnara_memory_stores', { action: 'update', memoryStoreId: 'mst_123' }],
  ['omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }],
  ['omnara_memory_files', { action: 'write', memoryStoreId: 'mst_123', path: 'notes.txt', content: 'x' }],
  [
    'omnara_memory_files',
    { action: 'delete', memoryStoreId: 'mst_123', path: 'notes.txt', expectedDigest: 'sha256:abc' },
  ],
  [
    'omnara_agent_config',
    {
      action: 'update',
      agentId: 'agt_123',
      source: 'instruction: x',
      sourceFormat: 'yaml',
    },
  ],
  ['omnara_agent_profiles', { action: 'create', name: 'reviewer', configId: 'acfg_123' }],
  [
    'omnara_agent_profiles',
    {
      action: 'update',
      agentProfileId: 'aprf_123',
      configId: 'acfg_456',
      expectedCurrentConfigId: 'acfg_123',
    },
  ],
  ['omnara_agent_profiles', { action: 'rename', agentProfileId: 'aprf_123', name: 'reviewer 2' }],
  ['omnara_agent_profiles', { action: 'delete', agentProfileId: 'aprf_123' }],
];

describe('classifyPermission', () => {
  it('allows every tool in allow-all mode', () => {
    for (const [name, args] of [...READ_ONLY_NAMES, ...MUTATING_NAMES]) {
      expect(classifyPermission(name, args, 'allow-all')).toBe('allow');
    }
    expect(classifyPermission('omnara_interactions', {}, 'allow-all')).toBe('allow');
    expect(classifyPermission('omnara_unknown_future_tool', {}, 'allow-all')).toBe('allow');
  });

  it('asks for every omnara tool in ask-all mode', () => {
    for (const [name, args] of [...READ_ONLY_NAMES, ...MUTATING_NAMES]) {
      expect(classifyPermission(name, args, 'ask-all')).toBe('ask');
    }
    expect(classifyPermission('omnara_auth_status', {}, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 'status' }, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_interactions', { action: 'list' }, 'ask-all')).toBe('ask');
  });

  it('allows read-only tools and asks for mutating/auth tools in ask-mutating mode', () => {
    for (const [name, args] of READ_ONLY_NAMES) {
      expect(classifyPermission(name, args, 'ask-mutating')).toBe('allow');
    }
    for (const [name, args] of MUTATING_NAMES) {
      expect(classifyPermission(name, args, 'ask-mutating')).toBe('ask');
    }
  });

  it('fails closed for unknown omnara tools and missing/invalid actions', () => {
    expect(classifyPermission('omnara_future_tool', {}, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_interactions', {}, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_interactions', { action: 'bogus' }, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_artifact', {}, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_artifact', { action: 'delete' }, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', {}, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 'bogus' }, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 42 }, 'ask-mutating')).toBe('ask');
  });

  it('classifies Batch 3 watch actions and read-only timeline/wait tools in ask-mutating mode', () => {
    expect(classifyPermission('omnara_read_timeline', { agentId: 'agt_123' }, 'ask-mutating')).toBe(
      'allow',
    );
    expect(classifyPermission('omnara_wait_for_update', { agentId: 'agt_123' }, 'ask-mutating')).toBe(
      'allow',
    );
    expect(classifyPermission('omnara_watch_agent', { action: 'status' }, 'ask-mutating')).toBe('allow');
    expect(classifyPermission('omnara_watch_agent', { action: 'start' }, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 'stop' }, 'ask-mutating')).toBe('ask');
  });

  it('classifies Batch 4 interactions and artifact actions across all three modes, failing closed on non-string actions', () => {
    const matrix: Array<[unknown, 'allow' | 'ask', 'allow' | 'ask', 'allow']> = [
      [{ action: 'list' }, 'allow', 'ask', 'allow'],
      [{ action: 'resolve' }, 'ask', 'ask', 'allow'],
      [{ action: 'delete' }, 'ask', 'ask', 'allow'],
      [{ action: 42 }, 'ask', 'ask', 'allow'],
      [{ action: null }, 'ask', 'ask', 'allow'],
      [{}, 'ask', 'ask', 'allow'],
    ];
    for (const [args, askMutating, askAll, allowAll] of matrix) {
      expect(classifyPermission('omnara_interactions', args, 'ask-mutating')).toBe(askMutating);
      expect(classifyPermission('omnara_interactions', args, 'ask-all')).toBe(askAll);
      expect(classifyPermission('omnara_interactions', args, 'allow-all')).toBe(allowAll);
    }

    const artifactMatrix: Array<[unknown, 'allow' | 'ask', 'allow' | 'ask', 'allow']> = [
      [{ action: 'get' }, 'allow', 'ask', 'allow'],
      [{ action: 'read' }, 'allow', 'ask', 'allow'],
      [{ action: 'list_from_timeline' }, 'allow', 'ask', 'allow'],
      [{ action: 'delete' }, 'ask', 'ask', 'allow'],
      [{ action: 42 }, 'ask', 'ask', 'allow'],
      [{ action: ['get'] }, 'ask', 'ask', 'allow'],
      [{}, 'ask', 'ask', 'allow'],
    ];
    for (const [args, askMutating, askAll, allowAll] of artifactMatrix) {
      expect(classifyPermission('omnara_artifact', args, 'ask-mutating')).toBe(askMutating);
      expect(classifyPermission('omnara_artifact', args, 'ask-all')).toBe(askAll);
      expect(classifyPermission('omnara_artifact', args, 'allow-all')).toBe(allowAll);
    }
  });

  it('classifies Batch 4b memory store and file actions across all three modes, failing closed on unknown/non-string actions', () => {
    const storeMatrix: Array<[unknown, 'allow' | 'ask', 'allow' | 'ask', 'allow']> = [
      [{ action: 'list' }, 'allow', 'ask', 'allow'],
      [{ action: 'list_org' }, 'allow', 'ask', 'allow'],
      [{ action: 'get' }, 'allow', 'ask', 'allow'],
      [{ action: 'create' }, 'ask', 'ask', 'allow'],
      [{ action: 'update' }, 'ask', 'ask', 'allow'],
      [{ action: 'delete' }, 'ask', 'ask', 'allow'],
      [{ action: 'bogus' }, 'ask', 'ask', 'allow'],
      [{ action: 42 }, 'ask', 'ask', 'allow'],
      [{ action: null }, 'ask', 'ask', 'allow'],
      [{}, 'ask', 'ask', 'allow'],
    ];
    for (const [args, askMutating, askAll, allowAll] of storeMatrix) {
      expect(classifyPermission('omnara_memory_stores', args, 'ask-mutating')).toBe(askMutating);
      expect(classifyPermission('omnara_memory_stores', args, 'ask-all')).toBe(askAll);
      expect(classifyPermission('omnara_memory_stores', args, 'allow-all')).toBe(allowAll);
    }

    const fileMatrix: Array<[unknown, 'allow' | 'ask', 'allow' | 'ask', 'allow']> = [
      [{ action: 'list' }, 'allow', 'ask', 'allow'],
      [{ action: 'read' }, 'allow', 'ask', 'allow'],
      [{ action: 'write' }, 'ask', 'ask', 'allow'],
      [{ action: 'delete' }, 'ask', 'ask', 'allow'],
      [{ action: 'bogus' }, 'ask', 'ask', 'allow'],
      [{ action: 42 }, 'ask', 'ask', 'allow'],
      [{ action: ['read'] }, 'ask', 'ask', 'allow'],
      [{}, 'ask', 'ask', 'allow'],
    ];
    for (const [args, askMutating, askAll, allowAll] of fileMatrix) {
      expect(classifyPermission('omnara_memory_files', args, 'ask-mutating')).toBe(askMutating);
      expect(classifyPermission('omnara_memory_files', args, 'ask-all')).toBe(askAll);
      expect(classifyPermission('omnara_memory_files', args, 'allow-all')).toBe(allowAll);
    }
  });

  it('classifies Batch 6 watch notify options as ask for start across all modes and fails closed on invalid notify values', () => {
    const notifyValues: unknown[] = [undefined, 'off', 'inject', 'followup', 'steer'];
    for (const notify of notifyValues) {
      const args = {
        action: 'start',
        agentId: 'agt_123',
        ...(notify !== undefined ? { notify } : {}),
      };
      expect(classifyPermission('omnara_watch_agent', args, 'ask-mutating'), String(notify)).toBe(
        'ask',
      );
      expect(classifyPermission('omnara_watch_agent', args, 'ask-all'), String(notify)).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', args, 'allow-all'), String(notify)).toBe(
        'allow',
      );
      const statusArgs = {
        action: 'status',
        agentId: 'agt_123',
        ...(notify !== undefined ? { notify } : {}),
      };
      expect(classifyPermission('omnara_watch_agent', statusArgs, 'ask-mutating')).toBe('allow');
      expect(classifyPermission('omnara_watch_agent', statusArgs, 'ask-all')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', statusArgs, 'allow-all')).toBe('allow');
      const stopArgs = {
        action: 'stop',
        agentId: 'agt_123',
        ...(notify !== undefined ? { notify } : {}),
      };
      expect(classifyPermission('omnara_watch_agent', stopArgs, 'ask-mutating')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', stopArgs, 'ask-all')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', stopArgs, 'allow-all')).toBe('allow');
    }
    for (const badNotify of [42, null, ['followup'], 'bogus']) {
      expect(
        classifyPermission(
          'omnara_watch_agent',
          { action: 'start', agentId: 'agt_123', notify: badNotify },
          'ask-mutating',
        ),
      ).toBe('ask');
    }
  });

  it('does not classify non-omnara tools as Omnara mutations', () => {
    expect(classifyPermission('bash', { command: 'ls' }, 'ask-mutating')).toBe('allow');
    expect(classifyPermission('read_file', {}, 'ask-all')).toBe('allow');
  });
});

describe('registerPermissionGate', () => {
  it('registers a tools/pre-execute waterfall listener and returns a disposer', () => {
    const { off, dispose } = setupGate('ask-mutating');
    expect(typeof dispose).toBe('function');
    dispose();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it.each<PermissionMode>(['ask-destructive', 'ask-mutating', 'ask-all', 'allow-all'])(
    'passes non-omnara tools through next() untouched in %s mode',
    async (mode) => {
      const { listener, next, exec } = setupGate(mode);
      const customDecision: PreToolDecision = { kind: 'allow' };
      const customNext = vi.fn(async () => customDecision);

      const result = await listener(exec('bash', { command: 'echo hi' }), customNext);

      expect(customNext).toHaveBeenCalledTimes(1);
      expect(result).toBe(customDecision);
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('delegates allowed Omnara tools to next() in ask-mutating mode', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    for (const [name, args] of READ_ONLY_NAMES) {
      const customNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
      const result = await listener(exec(name, args), customNext);
      expect(customNext, name).toHaveBeenCalledTimes(1);
      expect(result, name).toEqual({ kind: 'allow' });
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('asks for mutating auth tools without leaking raw arguments', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    const result = await listener(
      exec('omnara_login_start', { secretLookingArg: 'ShouldNotAppearInPrompt' }),
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(result.kind).toBe('ask');
    if (result.kind === 'ask') {
      expect(result.reason).toContain('omnara_login_start');
      expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
      expect(result.displayReason?.en).toMatch(/omnara_login_start/i);
      expect(result.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
    }
  });

  it('asks for read-only tools in ask-all mode', async () => {
    const { listener, next, exec } = setupGate('ask-all');
    const result = await listener(exec('omnara_auth_status'), next);
    expect(result.kind).toBe('ask');
    expect(next).not.toHaveBeenCalled();
  });

  it('allows mutating tools in allow-all mode via next()', async () => {
    const { listener, exec } = setupGate('allow-all');
    const customNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const result = await listener(exec('omnara_logout'), customNext);
    expect(customNext).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ kind: 'allow' });
  });

  it('adds an explicit destructive warning for memory delete approvals without leaking arguments', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    for (const [name, args] of [
      ['omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }],
      ['omnara_memory_files', { action: 'delete', path: 'secret.txt', expectedDigest: 'sha256:abc' }],
    ] as const) {
      const result = await listener(
        exec(name, { ...args, secretLookingArg: 'ShouldNotAppearInPrompt' }),
        next,
      );
      expect(result.kind).toBe('ask');
      if (result.kind === 'ask') {
        expect(result.reason).toMatch(/destructive|permanently delete/i);
        expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
        expect(result.displayReason?.en).toMatch(/destructive|permanently delete/i);
        expect(result.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
      }
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('explains followup/steer background turn wake-ups and inject silent-context semantics without leaking arguments', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    for (const notify of ['followup', 'steer']) {
      const result = await listener(
        exec('omnara_watch_agent', {
          action: 'start',
          agentId: 'agt_123',
          notify,
          secretLookingArg: 'ShouldNotAppearInPrompt',
        }),
        next,
      );
      expect(result.kind).toBe('ask');
      if (result.kind === 'ask') {
        expect(result.reason).toMatch(/background/i);
        expect(result.reason).toMatch(/wake/i);
        expect(result.reason).toMatch(/token/i);
        expect(result.reason).toContain(notify);
        expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
        expect(result.displayReason?.en).toMatch(/background wake-ups|token spend/i);
        expect(result.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
      }
    }
    const injectResult = await listener(
      exec('omnara_watch_agent', {
        action: 'start',
        agentId: 'agt_123',
        notify: 'inject',
        secretLookingArg: 'ShouldNotAppearInPrompt',
      }),
      next,
    );
    expect(injectResult.kind).toBe('ask');
    if (injectResult.kind === 'ask') {
      expect(injectResult.reason).toMatch(/inject/i);
      expect(injectResult.reason).toMatch(/silent model-facing context/i);
      expect(injectResult.reason).toMatch(/never wakes an idle driver/i);
      expect(injectResult.reason).toMatch(/token/i);
      expect(injectResult.reason).not.toMatch(/background turn wake-ups|background wake-ups/i);
      expect(injectResult.reason).not.toContain('ShouldNotAppearInPrompt');
      expect(injectResult.displayReason?.en).toMatch(/never wakes an idle driver/i);
      expect(injectResult.displayReason?.en).not.toMatch(/background wake-ups/i);
      expect(injectResult.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
    }
    for (const badNotify of [42, 'bogus', null]) {
      const result = await listener(
        exec('omnara_watch_agent', {
          action: 'start',
          agentId: 'agt_123',
          notify: badNotify,
        }),
        next,
      );
      expect(result.kind).toBe('ask');
      if (result.kind === 'ask') {
        expect(result.reason).not.toContain('42');
        expect(result.reason).not.toContain('bogus');
        expect(result.reason).not.toContain('null');
      }
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('cancels promptly when the execution signal is already aborted', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    const aborted = new AbortController();
    aborted.abort();
    const result = await listener(exec('omnara_login_start', {}, aborted.signal), next);
    expect(result).toEqual({ kind: 'cancel' });
    expect(next).not.toHaveBeenCalled();
  });
});


const ALL_TOOL_NAMES = [
  'omnara_auth_status',
  'omnara_login_start',
  'omnara_login_poll',
  'omnara_logout',
  'omnara_list_projects',
  'omnara_list_resources',
  'omnara_list_agents',
  'omnara_get_agent',
  'omnara_launch_agent',
  'omnara_send_message',
  'omnara_cancel_agent',
  'omnara_archive_agent',
  'omnara_read_timeline',
  'omnara_watch_agent',
  'omnara_wait_for_update',
  'omnara_interactions',
  'omnara_artifact',
  'omnara_memory_stores',
  'omnara_memory_files',
  'omnara_agent_backlog',
  'omnara_tokens',
  'omnara_agent_config',
  'omnara_agent_profiles',
  'omnara_skills',
  'omnara_cron_triggers',
  'omnara_usage',
] as const;

interface MatrixCase {
  tool: (typeof ALL_TOOL_NAMES)[number];
  args: Record<string, unknown>;
  askDestructive: 'allow' | 'ask';
  askMutating: 'allow' | 'ask';
}

const EXHAUSTIVE_MATRIX: MatrixCase[] = [
  { tool: 'omnara_auth_status', args: {}, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_login_start', args: {}, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_login_poll', args: { loginSessionId: 'login_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_logout', args: {}, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_list_projects', args: {}, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools', action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools', action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools', action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_list_resources', args: { resource: 'machines', action: 'get', machineId: 'mch_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools', action: 'get', machinePoolId: 'mpo_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_list_resources', args: { resource: 'machine_pools', action: 'check_connection', provider: 'modal', providerAuthSecretId: 'sec_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_list_agents', args: { projectId: 'proj_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_get_agent', args: { agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_launch_agent', args: { projectId: 'proj_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_send_message', args: { agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_cancel_agent', args: { agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_archive_agent', args: { agentId: 'agt_123' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_read_timeline', args: { agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_watch_agent', args: { action: 'status', agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_watch_agent', args: { action: 'start', agentId: 'agt_123', notify: 'off' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'start', agentId: 'agt_123', notify: 'inject' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'start', agentId: 'agt_123', notify: 'followup' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'start', agentId: 'agt_123', notify: 'steer' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'stop', agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'stop', agentId: 'agt_123', forget: true }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'stop', agentId: 'agt_123', forget: false }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'prune_retained' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_wait_for_update', args: { agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_interactions', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_interactions', args: { action: 'resolve' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: { action: 'bogus', agentId: 'agt_123' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_watch_agent', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_interactions', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_interactions', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_artifact', args: { action: 'get' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_artifact', args: { action: 'read' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_artifact', args: { action: 'list_from_timeline' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_artifact', args: { action: 'delete' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_artifact', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_artifact', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_memory_stores', args: { action: 'list_org' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_memory_stores', args: { action: 'get' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_memory_stores', args: { action: 'create' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: { action: 'update' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: { action: 'delete' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_stores', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_files', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_memory_files', args: { action: 'read' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_memory_files', args: { action: 'write' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_memory_files', args: { action: 'delete' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_files', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_files', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_memory_files', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 'list', agentId: 'agt_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_agent_backlog', args: { action: 'move', agentId: 'agt_123', inputId: 'ain_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 'promote', agentId: 'agt_123', inputId: 'ain_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 'demote', agentId: 'agt_123', inputId: 'ain_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 'cancel', agentId: 'agt_123', inputId: 'ain_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_backlog', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_tokens', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_tokens', args: { action: 'revoke', tokenId: 'pat_123' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_tokens', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_tokens', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_tokens', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_config', args: { action: 'get', agentConfigId: 'acfg_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_agent_config', args: { action: 'update', agentId: 'agt_123', source: 'x', sourceFormat: 'yaml' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_config', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_config', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_config', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_agent_profiles', args: { action: 'get', agentProfileId: 'aprf_123' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_agent_profiles', args: { action: 'create', name: 'reviewer', configId: 'acfg_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 'update', agentProfileId: 'aprf_123', configId: 'acfg_456', expectedCurrentConfigId: 'acfg_123' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 'rename', agentProfileId: 'aprf_123', name: 'reviewer 2' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 'delete', agentProfileId: 'aprf_123' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_agent_profiles', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_skills', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_skills', args: { action: 'list_project' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_skills', args: { action: 'get', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_skills', args: { action: 'list_grants', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_skills', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_skills', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_skills', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 'list' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_cron_triggers', args: { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_cron_triggers', args: { action: 'create' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 'update' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 'delete' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 'run' }, askDestructive: 'allow', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 'bogus' }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: { action: 42 }, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_cron_triggers', args: {}, askDestructive: 'ask', askMutating: 'ask' },
  { tool: 'omnara_usage', args: { target: 'project' }, askDestructive: 'allow', askMutating: 'allow' },
  { tool: 'omnara_usage', args: { target: 'org', view: 'timeseries' }, askDestructive: 'allow', askMutating: 'allow' },
];

describe('v0.4.0 ask-destructive default permission matrix', () => {
  it('covers all 26 shipped tools across every action variant', () => {
    expect(new Set(EXHAUSTIVE_MATRIX.map((entry) => entry.tool))).toEqual(new Set(ALL_TOOL_NAMES));
  });

  it('asks only for archive, cron trigger delete, memory delete, profile delete, token revoke, and unknown tools/actions under ask-destructive', () => {
    for (const entry of EXHAUSTIVE_MATRIX) {
      expect(
        classifyPermission(entry.tool, entry.args, 'ask-destructive'),
        `${entry.tool} ${JSON.stringify(entry.args)}`,
      ).toBe(entry.askDestructive);
    }
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      expect(classifyPermission('omnara_future_tool', {}, mode)).toBe('ask');
      expect(classifyPermission('omnara_future_tool', { action: 'list' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_agent_backlog', { action: 'bogus' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_tokens', { action: 'bogus' }, mode)).toBe('ask');
    }
    expect(classifyPermission('omnara_future_tool', {}, 'allow-all')).toBe('allow');
    expect(classifyPermission('omnara_future_tool', {}, 'ask-all')).toBe('ask');
    expect(classifyPermission('other_tool', {}, 'ask-all')).toBe('allow');
  });

  it('preserves the stricter ask-mutating, ask-all, and allow-all semantics', () => {
    for (const entry of EXHAUSTIVE_MATRIX) {
      expect(
        classifyPermission(entry.tool, entry.args, 'ask-mutating'),
        `ask-mutating ${entry.tool} ${JSON.stringify(entry.args)}`,
      ).toBe(entry.askMutating);
      expect(
        classifyPermission(entry.tool, entry.args, 'ask-all'),
        `ask-all ${entry.tool} ${JSON.stringify(entry.args)}`,
      ).toBe('ask');
      expect(
        classifyPermission(entry.tool, entry.args, 'allow-all'),
        `allow-all ${entry.tool} ${JSON.stringify(entry.args)}`,
      ).toBe('allow');
    }
  });

  it('defaults to ask-destructive and accepts all four modes in config', () => {
    expect(Config({}).permissionMode.get()).toBe('ask-destructive');
    for (const mode of ['ask-destructive', 'ask-mutating', 'ask-all', 'allow-all'] as const) {
      expect(Config({ permissionMode: mode }).permissionMode.get()).toBe(mode);
    }
    expect(() => Config({ permissionMode: 'bogus' } as never)).toThrow();
  });

  it('adds actionable Fish Pocket / allow-all guidance to archive and delete refusal hints', async () => {
    for (const [mode, tool, args] of [
      ['ask-destructive', 'omnara_archive_agent', { agentId: 'agt_123' }],
      ['ask-destructive', 'omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }],
      ['ask-destructive', 'omnara_memory_files', { action: 'delete', path: 'secret.txt' }],
      ['ask-mutating', 'omnara_archive_agent', { agentId: 'agt_123' }],
      ['ask-mutating', 'omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }],
      ['ask-mutating', 'omnara_memory_files', { action: 'delete', path: 'secret.txt' }],
      ['ask-destructive', 'omnara_tokens', { action: 'revoke', tokenId: 'pat_123' }],
      ['ask-mutating', 'omnara_tokens', { action: 'revoke', tokenId: 'pat_123' }],
      ['ask-destructive', 'omnara_agent_profiles', { action: 'delete', agentProfileId: 'aprf_123' }],
      ['ask-mutating', 'omnara_agent_profiles', { action: 'delete', agentProfileId: 'aprf_123' }],
    ] as const) {
      const { listener, next, exec } = setupGate(mode as PermissionMode);
      const result = await listener(
        exec(tool, { ...args, secretLookingArg: 'ShouldNotAppearInPrompt' }),
        next,
      );
      expect(result.kind, `${mode} ${tool}`).toBe('ask');
      expect(next).not.toHaveBeenCalled();
      if (result.kind === 'ask') {
        expect(result.reason).toMatch(/permissionMode: allow-all/);
        expect(result.reason).toMatch(/cordis\.patch\.yml/);
        expect(result.reason).toMatch(/ask-destructive/);
        expect(result.reason).toMatch(/Fish Pocket/);
        expect(result.reason).toMatch(/approvals/i);
        expect(result.reason).toMatch(/destructive|permanently delete|archives|revoke/i);
        if (tool === 'omnara_tokens') expect(result.reason).toMatch(/revoke/i);
        expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
        expect(result.displayReason?.en).toMatch(/permissionMode: allow-all/);
        expect(result.displayReason?.en).toMatch(/cordis\.patch\.yml/);
        expect(result.displayReason?.en).toMatch(/ask-destructive/);
        expect(result.displayReason?.en).toMatch(/Fish Pocket/);
        expect(result.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
      }
    }
  });

  it('allows watch notify opt-ins and normal collaboration under ask-destructive via next()', async () => {
    const { listener, next, exec } = setupGate('ask-destructive');
    for (const [name, args] of [
      ['omnara_watch_agent', { action: 'start', agentId: 'agt_123', notify: 'followup' }],
      ['omnara_watch_agent', { action: 'start', agentId: 'agt_123', notify: 'inject' }],
      ['omnara_interactions', { action: 'resolve', interactionId: 'int_1' }],
      ['omnara_memory_files', { action: 'write', memoryStoreId: 'mst_1', path: 'notes.md', content: 'x' }],
      ['omnara_memory_stores', { action: 'create', name: 'notes' }],
      ['omnara_send_message', { agentId: 'agt_123', message: 'hi' }],
    ] as const) {
      const customNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
      const result = await listener(exec(name, args), customNext);
      expect(customNext, name).toHaveBeenCalledTimes(1);
      expect(result, name).toEqual({ kind: 'allow' });
    }
    expect(next).not.toHaveBeenCalled();
  });
});


describe('v0.8.0 permission classifications', () => {
  it('classifies agent_config update allow in ask-destructive, ask in ask-mutating, and get allow', () => {
    const args = { action: 'update', agentId: 'agt_123', source: 'x', sourceFormat: 'yaml' };
    expect(classifyPermission('omnara_agent_config', args, 'ask-destructive')).toBe('allow');
    expect(classifyPermission('omnara_agent_config', args, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_agent_config', args, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_agent_config', args, 'allow-all')).toBe('allow');
    expect(
      classifyPermission('omnara_agent_config', { action: 'get' }, 'ask-destructive'),
    ).toBe('allow');
    expect(classifyPermission('omnara_agent_config', { action: 'get' }, 'ask-mutating')).toBe(
      'allow',
    );
    expect(classifyPermission('omnara_agent_config', { action: 'bogus' }, 'ask-destructive')).toBe(
      'ask',
    );
  });

  it('allows omnara_usage and new list_resources reads/check in both approval modes', () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      expect(classifyPermission('omnara_usage', { target: 'org' }, mode)).toBe('allow');
      expect(
        classifyPermission(
          'omnara_list_resources',
          { resource: 'machine_pools', action: 'check_connection', provider: 'modal', providerAuthSecretId: 'sec_1' },
          mode,
        ),
      ).toBe('allow');
    }
    expect(classifyPermission('omnara_usage', {}, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_usage', {}, 'allow-all')).toBe('allow');
  });

  it('fails closed for omnara_list_resources unknown, missing, and non-string actions in both approval modes', () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      expect(
        classifyPermission('omnara_list_resources', { resource: 'machine_pools', action: 'bogus' }, mode),
      ).toBe('ask');
      expect(classifyPermission('omnara_list_resources', { resource: 'machine_pools' }, mode)).toBe(
        'ask',
      );
      expect(
        classifyPermission('omnara_list_resources', { resource: 'machine_pools', action: 42 }, mode),
      ).toBe('ask');
      for (const action of ['list', 'get', 'check_connection'] as const) {
        expect(
          classifyPermission('omnara_list_resources', { resource: 'machine_pools', action }, mode),
        ).toBe('allow');
      }
      expect(
        classifyPermission('omnara_list_resources', { resource: 'machine_pools', action: 'bogus' }, 'ask-all'),
      ).toBe('ask');
      expect(
        classifyPermission('omnara_list_resources', { resource: 'machine_pools', action: 'bogus' }, 'allow-all'),
      ).toBe('allow');
    }
  });

  it('keeps the LLM omnara_archive_agent tool strictly ask under ask-destructive', () => {
    expect(classifyPermission('omnara_archive_agent', { agentId: 'agt_123' }, 'ask-destructive')).toBe(
      'ask',
    );
    expect(classifyPermission('omnara_archive_agent', { agentId: 'agt_123' }, 'ask-mutating')).toBe(
      'ask',
    );
  });
});

describe('v0.10.0 allowArchiveWithoutAsk opt-in', () => {
  const archiveArgs = { agentId: 'agt_123' };

  it('allows omnara_archive_agent only under ask-destructive with allowArchiveWithoutAsk true', () => {
    expect(
      classifyPermission('omnara_archive_agent', archiveArgs, 'ask-destructive', {
        allowArchiveWithoutAsk: true,
      }),
    ).toBe('allow');
    expect(
      classifyPermission('omnara_archive_agent', archiveArgs, 'ask-destructive', {
        allowArchiveWithoutAsk: false,
      }),
    ).toBe('ask');
    expect(classifyPermission('omnara_archive_agent', archiveArgs, 'ask-destructive')).toBe('ask');
    expect(
      classifyPermission('omnara_archive_agent', archiveArgs, 'ask-mutating', {
        allowArchiveWithoutAsk: true,
      }),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_archive_agent', archiveArgs, 'ask-all', {
        allowArchiveWithoutAsk: true,
      }),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_archive_agent', archiveArgs, 'allow-all', {
        allowArchiveWithoutAsk: true,
      }),
    ).toBe('allow');
  });

  it('keeps memory delete, token revoke, and unknown tools/actions asking with allowArchiveWithoutAsk true', () => {
    const options = { allowArchiveWithoutAsk: true } as const;
    expect(
      classifyPermission(
        'omnara_memory_stores',
        { action: 'delete', memoryStoreId: 'mst_123' },
        'ask-destructive',
        options,
      ),
    ).toBe('ask');
    expect(
      classifyPermission(
        'omnara_memory_files',
        { action: 'delete', path: 'notes.txt' },
        'ask-destructive',
        options,
      ),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_tokens', { action: 'revoke', tokenId: 'pat_123' }, 'ask-destructive', options),
    ).toBe('ask');
    expect(classifyPermission('omnara_future_tool', {}, 'ask-destructive', options)).toBe('ask');
    expect(
      classifyPermission('omnara_future_tool', { action: 'archive' }, 'ask-destructive', options),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_memory_stores', { action: 'bogus' }, 'ask-destructive', options),
    ).toBe('ask');
  });

  it('delegates archive through the gate when allowArchiveWithoutAsk is true while delete and revoke still ask', async () => {
    const config = Config({ permissionMode: 'ask-destructive', allowArchiveWithoutAsk: true });
    const { listener, next, exec } = setupGate('ask-destructive', config);

    const archiveNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const archiveResult = await listener(exec('omnara_archive_agent', archiveArgs), archiveNext);
    expect(archiveNext).toHaveBeenCalledTimes(1);
    expect(archiveResult).toEqual({ kind: 'allow' });

    const deleteResult = await listener(
      exec('omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }),
      next,
    );
    expect(deleteResult.kind).toBe('ask');
    const revokeResult = await listener(
      exec('omnara_tokens', { action: 'revoke', tokenId: 'pat_123' }),
      next,
    );
    expect(revokeResult.kind).toBe('ask');
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps archive asking by default and mentions the archive-only opt-in in the approval reason', async () => {
    for (const config of [
      Config({}),
      Config({ permissionMode: 'ask-destructive', allowArchiveWithoutAsk: false }),
    ]) {
      const { listener, next, exec } = setupGate('ask-destructive', config);
      const result = await listener(exec('omnara_archive_agent', archiveArgs), next);
      expect(next).not.toHaveBeenCalled();
      expect(result.kind).toBe('ask');
      if (result.kind === 'ask') {
        expect(result.reason).toContain('allowArchiveWithoutAsk: true');
        expect(result.reason).toContain('ask-destructive');
        expect(result.reason).toMatch(/Fish Pocket/);
        expect(result.reason).toMatch(/permissionMode: allow-all/);
        expect(result.displayReason?.en).toContain('allowArchiveWithoutAsk: true');
      }
    }
  });

  it('reads permissionMode and allowArchiveWithoutAsk live on every call without re-registering', async () => {
    let currentMode: PermissionMode = 'ask-destructive';
    let currentAllowArchive = false;
    const off = vi.fn(() => true);
    const on = vi.fn((_event: string, _listener: GateListener) => off);
    registerPermissionGate({ on } as never, {
      permissionMode: { get: () => currentMode },
      allowArchiveWithoutAsk: { get: () => currentAllowArchive },
      allowCronDeleteWithoutAsk: { get: () => false },
    });
    const listener = on.mock.calls[0]?.[1] as GateListener;
    const exec = (name: string, args: unknown = {}): GateExec => ({
      name,
      arguments: args,
      signal: new AbortController().signal,
    });

    const firstNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const first = await listener(exec('omnara_archive_agent', archiveArgs), firstNext);
    expect(first.kind).toBe('ask');
    expect(firstNext).not.toHaveBeenCalled();

    currentAllowArchive = true;
    const secondNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const second = await listener(exec('omnara_archive_agent', archiveArgs), secondNext);
    expect(secondNext).toHaveBeenCalledTimes(1);
    expect(second).toEqual({ kind: 'allow' });

    currentMode = 'ask-mutating';
    const thirdNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const third = await listener(exec('omnara_archive_agent', archiveArgs), thirdNext);
    expect(third.kind).toBe('ask');
    expect(thirdNext).not.toHaveBeenCalled();
    if (third.kind === 'ask') expect(third.reason).toContain('ask-mutating');

    currentMode = 'ask-destructive';
    currentAllowArchive = false;
    const fourthNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const fourth = await listener(exec('omnara_archive_agent', archiveArgs), fourthNext);
    expect(fourth.kind).toBe('ask');
    expect(fourthNext).not.toHaveBeenCalled();
  });
});


describe('v0.11.0 E1 local forget/prune classification', () => {
  it('classifies watch prune_retained like stop under both approval modes and fails closed for unknown actions', () => {
    expect(classifyPermission('omnara_watch_agent', { action: 'prune_retained' }, 'ask-destructive')).toBe('allow');
    expect(classifyPermission('omnara_watch_agent', { action: 'prune_retained' }, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 'prune_retained' }, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_watch_agent', { action: 'prune_retained' }, 'allow-all')).toBe('allow');
    for (const args of [
      { action: 'stop', agentId: 'agt_123', forget: true },
      { action: 'stop', agentId: 'agt_123', forget: false },
    ]) {
      expect(classifyPermission('omnara_watch_agent', args, 'ask-destructive')).toBe('allow');
      expect(classifyPermission('omnara_watch_agent', args, 'ask-mutating')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', args, 'ask-all')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', args, 'allow-all')).toBe('allow');
    }
    for (const action of ['bogus', 'prune_retained_extra', 'prune', 'forget', '']) {
      expect(classifyPermission('omnara_watch_agent', { action }, 'ask-destructive')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', { action }, 'ask-mutating')).toBe('ask');
      expect(classifyPermission('omnara_watch_agent', { action }, 'ask-all')).toBe('ask');
    }
  });

  it('keeps allowArchiveWithoutAsk archive-only so prune_retained still allows only under ask-destructive defaults', () => {
    for (const allowArchiveWithoutAsk of [false, true]) {
      expect(
        classifyPermission(
          'omnara_watch_agent',
          { action: 'prune_retained' },
          'ask-destructive',
          { allowArchiveWithoutAsk },
        ),
      ).toBe('allow');
      expect(
        classifyPermission(
          'omnara_watch_agent',
          { action: 'prune_retained' },
          'ask-mutating',
          { allowArchiveWithoutAsk },
        ),
      ).toBe('ask');
      expect(
        classifyPermission(
          'omnara_archive_agent',
          { agentId: 'agt_123' },
          'ask-destructive',
          { allowArchiveWithoutAsk },
        ),
      ).toBe(allowArchiveWithoutAsk ? 'allow' : 'ask');
    }
  });
});


describe('v0.11.0 E2 watch opt-in wake-cost approvals', () => {
  const WATCH_OPTION_TOOLS = [
    ['omnara_launch_agent', { profile: 'aprf_123' }],
    ['omnara_send_message', { agentId: 'agt_123', message: 'hi' }],
  ] as const;

  it('keeps send/launch classifications unchanged by watch and never turns ask into allow', () => {
    for (const [name, baseArgs] of WATCH_OPTION_TOOLS) {
      for (const watch of [
        undefined,
        { notify: 'off' },
        { notify: 'inject' },
        { notify: 'followup' },
        { notify: 'steer' },
        {},
      ]) {
        const args = { ...baseArgs, ...(watch !== undefined ? { watch } : {}) };
        expect(classifyPermission(name, args, 'ask-destructive'), name).toBe('allow');
        expect(classifyPermission(name, args, 'ask-mutating'), name).toBe('ask');
        expect(classifyPermission(name, args, 'ask-all'), name).toBe('ask');
        expect(classifyPermission(name, args, 'allow-all'), name).toBe('allow');
      }
    }
  });

  it('adds wake-cost reasons for non-off watch.notify on send/launch in ask modes', async () => {
    for (const [name, baseArgs] of WATCH_OPTION_TOOLS) {
      for (const notify of ['followup', 'steer']) {
        const { listener, next, exec } = setupGate('ask-mutating');
        const result = await listener(
          exec(name, {
            ...baseArgs,
            watch: { notify, secretLookingArg: 'ShouldNotAppearInPrompt' },
          }),
          next,
        );
        expect(result.kind, `${name} ${notify}`).toBe('ask');
        expect(next).not.toHaveBeenCalled();
        if (result.kind === 'ask') {
          expect(result.reason, name).toContain(name);
          expect(result.reason).toMatch(/watch/i);
          expect(result.reason).toMatch(/background/i);
          expect(result.reason).toMatch(/wake/i);
          expect(result.reason).toMatch(/token/i);
          expect(result.reason).toContain(notify);
          expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
          expect(result.displayReason?.en).toMatch(/watch/i);
          expect(result.displayReason?.en).toMatch(/background wake-ups|token spend/i);
          expect(result.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
        }
      }
      const injectGate = setupGate('ask-mutating');
      const injectResult = await injectGate.listener(
        injectGate.exec(name, {
          ...baseArgs,
          watch: { notify: 'inject', secretLookingArg: 'ShouldNotAppearInPrompt' },
        }),
        injectGate.next,
      );
      expect(injectResult.kind, `${name} inject`).toBe('ask');
      if (injectResult.kind === 'ask') {
        expect(injectResult.reason).toContain(name);
        expect(injectResult.reason).toMatch(/watch/i);
        expect(injectResult.reason).toMatch(/inject/i);
        expect(injectResult.reason).toMatch(/silent model-facing context/i);
        expect(injectResult.reason).toMatch(/never wakes an idle driver/i);
        expect(injectResult.reason).toMatch(/token/i);
        expect(injectResult.reason).not.toMatch(/background turn wake-ups|background wake-ups/i);
        expect(injectResult.reason).not.toContain('ShouldNotAppearInPrompt');
        expect(injectResult.displayReason?.en).toMatch(/watch/i);
        expect(injectResult.displayReason?.en).toMatch(/never wakes an idle driver/i);
        expect(injectResult.displayReason?.en).not.toMatch(/background wake-ups/i);
        expect(injectResult.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
      }
      const askAllGate = setupGate('ask-all');
      const askAllResult = await askAllGate.listener(
        askAllGate.exec(name, { ...baseArgs, watch: { notify: 'followup' } }),
        askAllGate.next,
      );
      expect(askAllResult.kind, `${name} ask-all`).toBe('ask');
      if (askAllResult.kind === 'ask') {
        expect(askAllResult.reason).toMatch(/background/i);
        expect(askAllResult.reason).toMatch(/token/i);
      }
    }
  });

  it('uses the generic ask reason for off, absent, or invalid watch notify values', async () => {
    for (const [name, baseArgs] of WATCH_OPTION_TOOLS) {
      const cases: Array<{ watch?: unknown; hasWatch: boolean }> = [
        { hasWatch: false },
        { hasWatch: true, watch: { notify: 'off' } },
        { hasWatch: true, watch: {} },
        { hasWatch: true, watch: { notify: 'bogus' } },
        { hasWatch: true, watch: { notify: 42 } },
        { hasWatch: true, watch: { notify: null } },
        { hasWatch: true, watch: null },
        { hasWatch: true, watch: [] },
        { hasWatch: true, watch: 'off' },
      ];
      for (const entry of cases) {
        const { listener, next, exec } = setupGate('ask-mutating');
        const args = {
          ...baseArgs,
          ...(entry.hasWatch ? { watch: entry.watch } : {}),
          secretLookingArg: 'ShouldNotAppearInPrompt',
        };
        const result = await listener(exec(name, args), next);
        expect(result.kind, `${name} ${JSON.stringify(entry.watch)}`).toBe('ask');
        expect(next).not.toHaveBeenCalled();
        if (result.kind === 'ask') {
          expect(result.reason, name).toBe(`Omnara tool ${name} requires approval in ask-mutating mode.`);
          expect(result.displayReason?.en).toBe(`Allow Omnara to run ${name}?`);
          expect(result.reason).not.toMatch(/background|token|inject|silent|never wakes/i);
          expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
          expect(result.reason).not.toContain('42');
          expect(result.reason).not.toContain('bogus');
        }
      }
    }
  });

  it('keeps ask-destructive and allow-all unchanged for watch opt-ins on send/launch', async () => {
    for (const [name, baseArgs] of WATCH_OPTION_TOOLS) {
      for (const notify of ['off', 'inject', 'followup', 'steer']) {
        const destructive = setupGate('ask-destructive');
        const customNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
        const destructiveResult = await destructive.listener(
          destructive.exec(name, { ...baseArgs, watch: { notify } }),
          customNext,
        );
        expect(destructiveResult, `${name} ask-destructive ${notify}`).toEqual({ kind: 'allow' });
        expect(customNext).toHaveBeenCalledTimes(1);
        const allowAll = setupGate('allow-all');
        const allowNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
        const allowResult = await allowAll.listener(
          allowAll.exec(name, { ...baseArgs, watch: { notify } }),
          allowNext,
        );
        expect(allowResult, `${name} allow-all ${notify}`).toEqual({ kind: 'allow' });
        expect(allowNext).toHaveBeenCalledTimes(1);
      }
    }
  });
});

describe('v0.12.0 P1 omnara_agent_profiles permissions', () => {
  const profileCases: Array<[string, Record<string, unknown>]> = [
    ['list', { action: 'list' }],
    ['get', { action: 'get', agentProfileId: 'aprf_123' }],
    ['create', { action: 'create', name: 'reviewer', configId: 'acfg_123' }],
    [
      'update',
      {
        action: 'update',
        agentProfileId: 'aprf_123',
        configId: 'acfg_456',
        expectedCurrentConfigId: 'acfg_123',
      },
    ],
    ['rename', { action: 'rename', agentProfileId: 'aprf_123', name: 'reviewer 2' }],
    ['delete', { action: 'delete', agentProfileId: 'aprf_123' }],
  ];

  it('allows reads and asks only for delete under ask-destructive while asking for every mutation under ask-mutating', () => {
    for (const [action, args] of profileCases) {
      const expectedDestructive = action === 'delete' ? 'ask' : 'allow';
      const expectedMutating = action === 'list' || action === 'get' ? 'allow' : 'ask';
      expect(classifyPermission('omnara_agent_profiles', args, 'ask-destructive'), action).toBe(
        expectedDestructive,
      );
      expect(classifyPermission('omnara_agent_profiles', args, 'ask-mutating'), action).toBe(
        expectedMutating,
      );
      expect(classifyPermission('omnara_agent_profiles', args, 'ask-all'), action).toBe('ask');
      expect(classifyPermission('omnara_agent_profiles', args, 'allow-all'), action).toBe('allow');
    }
  });

  it('fails closed for unknown, missing, and non-string actions in both approval modes', () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      expect(classifyPermission('omnara_agent_profiles', { action: 'bogus' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_agent_profiles', { action: 'archive' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_agent_profiles', {}, mode)).toBe('ask');
      expect(classifyPermission('omnara_agent_profiles', { action: 42 }, mode)).toBe('ask');
      expect(classifyPermission('omnara_agent_profiles', { action: null }, mode)).toBe('ask');
    }
    expect(classifyPermission('omnara_agent_profiles', { action: 'bogus' }, 'allow-all')).toBe(
      'allow',
    );
  });

  it('keeps delete strictly ask even with allowArchiveWithoutAsk true and labels the destructive warning', async () => {
    const options = { allowArchiveWithoutAsk: true } as const;
    expect(
      classifyPermission(
        'omnara_agent_profiles',
        { action: 'delete', agentProfileId: 'aprf_123' },
        'ask-destructive',
        options,
      ),
    ).toBe('ask');
    expect(
      classifyPermission(
        'omnara_agent_profiles',
        { action: 'delete', agentProfileId: 'aprf_123' },
        'ask-mutating',
        options,
      ),
    ).toBe('ask');
    expect(
      classifyPermission(
        'omnara_agent_profiles',
        { action: 'update', agentProfileId: 'aprf_123' },
        'ask-destructive',
        options,
      ),
    ).toBe('allow');

    const config = Config({ permissionMode: 'ask-destructive', allowArchiveWithoutAsk: true });
    const { listener, next, exec } = setupGate('ask-destructive', config);
    const askNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const deleteResult = await listener(
      exec('omnara_agent_profiles', {
        action: 'delete',
        agentProfileId: 'aprf_123',
        secretLookingArg: 'ShouldNotAppearInPrompt',
      }),
      askNext,
    );
    expect(deleteResult.kind).toBe('ask');
    expect(askNext).not.toHaveBeenCalled();
    if (deleteResult.kind === 'ask') {
      expect(deleteResult.reason).toContain(
        'Destructive action: this permanently deletes the Omnara agent profile.',
      );
      expect(deleteResult.reason).toMatch(/permissionMode: allow-all/);
      expect(deleteResult.reason).toMatch(/ask-destructive/);
      expect(deleteResult.reason).toMatch(/allowArchiveWithoutAsk: true is an archive-only opt-in/);
      expect(deleteResult.reason).not.toContain('ShouldNotAppearInPrompt');
      expect(deleteResult.displayReason?.en).toContain(
        'Destructive action: this permanently deletes the Omnara agent profile.',
      );
      expect(deleteResult.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
    }

    const createNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const createResult = await listener(
      exec('omnara_agent_profiles', { action: 'create', name: 'reviewer', configId: 'acfg_123' }),
      createNext,
    );
    expect(createNext).toHaveBeenCalledTimes(1);
    expect(createResult).toEqual({ kind: 'allow' });
    expect(next).not.toHaveBeenCalled();
  });

  it('asks with the destructive warning for delete under ask-mutating without leaking arguments', async () => {
    const { listener, next, exec } = setupGate('ask-mutating');
    const result = await listener(
      exec('omnara_agent_profiles', {
        action: 'delete',
        agentProfileId: 'aprf_123',
        secretLookingArg: 'ShouldNotAppearInPrompt',
      }),
      next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(result.kind).toBe('ask');
    if (result.kind === 'ask') {
      expect(result.reason).toContain(
        'Destructive action: this permanently deletes the Omnara agent profile.',
      );
      expect(result.reason).not.toContain('ShouldNotAppearInPrompt');
    }
  });
});

describe('v0.12.0 P2 omnara_skills permissions', () => {
  const skillCases: Array<[string, Record<string, unknown>]> = [
    ['list', { action: 'list' }],
    ['list_project', { action: 'list_project' }],
    ['get', { action: 'get', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
    ['list_grants', { action: 'list_grants', skillId: 'skl_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ];

  it('allows every read-only action under ask-destructive and ask-mutating, asks under ask-all, and allows under allow-all', () => {
    for (const [action, args] of skillCases) {
      expect(classifyPermission('omnara_skills', args, 'ask-destructive'), action).toBe('allow');
      expect(classifyPermission('omnara_skills', args, 'ask-mutating'), action).toBe('allow');
      expect(classifyPermission('omnara_skills', args, 'ask-all'), action).toBe('ask');
      expect(classifyPermission('omnara_skills', args, 'allow-all'), action).toBe('allow');
      expect(isDestructiveAction('omnara_skills', args), action).toBe(false);
    }
  });

  it('fails closed for unknown, missing, and non-string actions in both approval modes', () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      expect(classifyPermission('omnara_skills', { action: 'bogus' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_skills', { action: 'delete' }, mode)).toBe('ask');
      expect(classifyPermission('omnara_skills', {}, mode)).toBe('ask');
      expect(classifyPermission('omnara_skills', { action: 42 }, mode)).toBe('ask');
      expect(classifyPermission('omnara_skills', { action: null }, mode)).toBe('ask');
    }
    expect(classifyPermission('omnara_skills', { action: 'bogus' }, 'allow-all')).toBe('allow');
  });

  it('stays read-only with allowArchiveWithoutAsk true and passes through the gate in ask-destructive', async () => {
    const options = { allowArchiveWithoutAsk: true } as const;
    for (const [action, args] of skillCases) {
      expect(
        classifyPermission('omnara_skills', args, 'ask-destructive', options),
        action,
      ).toBe('allow');
      expect(classifyPermission('omnara_skills', args, 'ask-mutating', options), action).toBe(
        'allow',
      );
      expect(isDestructiveAction('omnara_skills', args), action).toBe(false);
    }

    const { listener, next, exec } = setupGate('ask-destructive');
    for (const [action, args] of skillCases) {
      const allowNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
      const result = await listener(
        exec('omnara_skills', { ...args, secretLookingArg: 'ShouldNotAppearInPrompt' }),
        allowNext,
      );
      expect(result, action).toEqual({ kind: 'allow' });
      expect(allowNext, action).toHaveBeenCalledTimes(1);
    }
    expect(next).not.toHaveBeenCalled();

    const missing = await listener(exec('omnara_skills', { secretLookingArg: 'x' }), next);
    expect(missing.kind).toBe('ask');
    if (missing.kind === 'ask') {
      expect(missing.reason).toContain('requires approval');
      expect(missing.reason).not.toContain('ShouldNotAppearInPrompt');
      expect(missing.reason).not.toContain('Destructive action');
    }
  });
});

describe('v0.13.0 C2 omnara_cron_triggers permissions and allowCronDeleteWithoutAsk', () => {
  const readOnlyCases: Array<[string, Record<string, unknown>]> = [
    ['list', { action: 'list' }],
    ['get', { action: 'get', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' }],
  ];
  const cronMutationCases: Array<[string, Record<string, unknown>]> = [
    ['create', { action: 'create' }],
    ['update', { action: 'update' }],
    ['run', { action: 'run' }],
  ];
  const cronDeleteArgs = { action: 'delete', cronTriggerId: 'cron_aaaaaaaaaaaaaaaaaaaaaaaaaa' };

  it('allows list/get under both approval modes, asks under ask-all, and allows under allow-all', () => {
    for (const [action, args] of readOnlyCases) {
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-destructive'), action).toBe('allow');
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-mutating'), action).toBe('allow');
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-all'), action).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', args, 'allow-all'), action).toBe('allow');
      expect(isDestructiveAction('omnara_cron_triggers', args), action).toBe(false);
    }
  });

  it('allows create/update/run under ask-destructive, asks under ask-mutating/ask-all, and never marks them destructive', () => {
    for (const [action, args] of cronMutationCases) {
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-destructive'), action).toBe('allow');
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-mutating'), action).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', args, 'ask-all'), action).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', args, 'allow-all'), action).toBe('allow');
      expect(isDestructiveAction('omnara_cron_triggers', args), action).toBe(false);
    }
  });

  it('keeps delete strictly ask in every mode, destructive-classified, and allows it under allow-all', () => {
    expect(classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-destructive')).toBe('ask');
    expect(classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-mutating')).toBe('ask');
    expect(classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-all')).toBe('ask');
    expect(classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'allow-all')).toBe('allow');
    expect(isDestructiveAction('omnara_cron_triggers', cronDeleteArgs)).toBe(true);
    expect(isDestructiveAction('omnara_cron_triggers', { action: 'delete' })).toBe(true);
  });

  it('fails closed for unknown, missing, and non-string actions in both approval modes', () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      for (const action of ['bogus', 'archive', 'list ', 'delete_all']) {
        expect(classifyPermission('omnara_cron_triggers', { action }, mode), action).toBe('ask');
      }
      expect(classifyPermission('omnara_cron_triggers', {}, mode)).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', { action: 42 }, mode)).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', { action: null }, mode)).toBe('ask');
      expect(classifyPermission('omnara_cron_triggers', { action: ['delete'] }, mode)).toBe('ask');
    }
    expect(classifyPermission('omnara_cron_triggers', { action: 'bogus' }, 'allow-all')).toBe('allow');
  });

  it('adds a spend-cost displayReason for create/update/run under ask-mutating and ask-all without leaking args', async () => {
    for (const mode of ['ask-mutating', 'ask-all'] as const) {
      const { listener, next, exec } = setupGate(mode);
      for (const [action, args] of cronMutationCases) {
        const result = await listener(
          exec('omnara_cron_triggers', {
            ...args,
            secretLookingArg: 'ShouldNotAppearInPrompt',
          }),
          next,
        );
        expect(result.kind, `${mode} ${action}`).toBe('ask');
        if (result.kind === 'ask') {
          expect(result.reason, `${mode} ${action}`).toContain('requires approval');
          expect(result.reason, `${mode} ${action}`).toMatch(/token/i);
          expect(result.reason, `${mode} ${action}`).toMatch(/launch.*agent|spend/i);
          expect(result.reason, `${mode} ${action}`).not.toContain('ShouldNotAppearInPrompt');
          expect(result.displayReason?.en, `${mode} ${action}`).toMatch(/token/i);
          expect(result.displayReason?.en, `${mode} ${action}`).toMatch(
            /launch.*agent|spend/i,
          );
          expect(result.displayReason?.en, `${mode} ${action}`).not.toContain(
            'ShouldNotAppearInPrompt',
          );
          expect(result.displayReason?.en, `${mode} ${action}`).not.toContain('allowCronDeleteWithoutAsk');
          expect(result.displayReason?.en, `${mode} ${action}`).not.toContain('allowArchiveWithoutAsk');
        }
      }
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('uses separate cron delete guidance without changing the archive/delete guidance', async () => {
    for (const mode of ['ask-destructive', 'ask-mutating'] as const) {
      const { listener, next, exec } = setupGate(mode);
      const cronResult = await listener(
        exec('omnara_cron_triggers', {
          ...cronDeleteArgs,
          secretLookingArg: 'ShouldNotAppearInPrompt',
        }),
        next,
      );
      expect(cronResult.kind).toBe('ask');
      if (cronResult.kind === 'ask') {
        expect(cronResult.reason).toContain(
          'Destructive action: this permanently deletes the Omnara cron trigger.',
        );
        expect(cronResult.reason).toContain('allowCronDeleteWithoutAsk: true');
        expect(cronResult.reason).toMatch(/cron-delete-only/i);
        expect(cronResult.reason).not.toContain('allowArchiveWithoutAsk: true is an archive-only opt-in');
        expect(cronResult.reason).toMatch(/permissionMode: allow-all/);
        expect(cronResult.reason).toMatch(/Fish Pocket/);
        expect(cronResult.reason).not.toContain('ShouldNotAppearInPrompt');
        expect(cronResult.displayReason?.en).toContain('allowCronDeleteWithoutAsk: true');
        expect(cronResult.displayReason?.en).not.toContain('ShouldNotAppearInPrompt');
      }

      const archiveResult = await listener(exec('omnara_archive_agent', { agentId: 'agt_123' }), next);
      expect(archiveResult.kind).toBe('ask');
      if (archiveResult.kind === 'ask') {
        expect(archiveResult.reason).toContain(
          'allowArchiveWithoutAsk: true is an archive-only opt-in',
        );
        expect(archiveResult.reason).not.toContain('allowCronDeleteWithoutAsk');
      }

      const profileDelete = await listener(
        exec('omnara_agent_profiles', { action: 'delete', agentProfileId: 'aprf_123' }),
        next,
      );
      expect(profileDelete.kind).toBe('ask');
      if (profileDelete.kind === 'ask') {
        expect(profileDelete.reason).toContain(
          'allowArchiveWithoutAsk: true is an archive-only opt-in',
        );
        expect(profileDelete.reason).not.toContain('allowCronDeleteWithoutAsk');
      }
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('strictly isolates allowArchiveWithoutAsk and allowCronDeleteWithoutAsk across tools and modes', () => {
    const cronOn = { allowCronDeleteWithoutAsk: true } as const;
    const archiveOn = { allowArchiveWithoutAsk: true } as const;
    const bothOn = { allowArchiveWithoutAsk: true, allowCronDeleteWithoutAsk: true } as const;

    expect(
      classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-destructive', cronOn),
    ).toBe('allow');
    expect(
      classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-destructive', archiveOn),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-destructive', {
        allowCronDeleteWithoutAsk: false,
      }),
    ).toBe('ask');
    expect(
      classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-mutating', cronOn),
    ).toBe('ask');
    expect(classifyPermission('omnara_cron_triggers', cronDeleteArgs, 'ask-all', cronOn)).toBe('ask');

    for (const options of [cronOn, archiveOn, bothOn]) {
      for (const [action, args] of cronMutationCases) {
        expect(
          classifyPermission('omnara_cron_triggers', args, 'ask-destructive', options),
          `ask-destructive ${action}`,
        ).toBe('allow');
        expect(
          classifyPermission('omnara_cron_triggers', args, 'ask-mutating', options),
          `ask-mutating ${action}`,
        ).toBe('ask');
      }
      expect(
        classifyPermission('omnara_archive_agent', { agentId: 'agt_123' }, 'ask-destructive', cronOn),
      ).toBe('ask');
      expect(
        classifyPermission(
          'omnara_memory_stores',
          { action: 'delete', memoryStoreId: 'mst_123' },
          'ask-destructive',
          cronOn,
        ),
      ).toBe('ask');
      expect(
        classifyPermission(
          'omnara_memory_files',
          { action: 'delete', path: 'notes.txt' },
          'ask-destructive',
          cronOn,
        ),
      ).toBe('ask');
      expect(
        classifyPermission(
          'omnara_agent_profiles',
          { action: 'delete', agentProfileId: 'aprf_123' },
          'ask-destructive',
          cronOn,
        ),
      ).toBe('ask');
      expect(
        classifyPermission(
          'omnara_tokens',
          { action: 'revoke', tokenId: 'pat_123' },
          'ask-destructive',
          cronOn,
        ),
      ).toBe('ask');
      expect(classifyPermission('omnara_future_tool', {}, 'ask-destructive', cronOn)).toBe('ask');
      expect(
        classifyPermission('omnara_cron_triggers', { action: 'bogus' }, 'ask-destructive', cronOn),
      ).toBe('ask');
    }
    expect(
      classifyPermission('omnara_archive_agent', { agentId: 'agt_123' }, 'ask-destructive', archiveOn),
    ).toBe('allow');
    expect(
      classifyPermission('omnara_archive_agent', { agentId: 'agt_123' }, 'ask-destructive', bothOn),
    ).toBe('allow');
  });

  it('passes only cron delete through the gate with allowCronDeleteWithoutAsk true', async () => {
    const config = Config({
      permissionMode: 'ask-destructive',
      allowCronDeleteWithoutAsk: true,
    });
    const { listener, next, exec } = setupGate('ask-destructive', config);
    const allowNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    const deleteResult = await listener(exec('omnara_cron_triggers', cronDeleteArgs), allowNext);
    expect(deleteResult).toEqual({ kind: 'allow' });
    expect(allowNext).toHaveBeenCalledTimes(1);

    for (const [name, args] of [
      ['omnara_archive_agent', { agentId: 'agt_123' }],
      ['omnara_memory_stores', { action: 'delete', memoryStoreId: 'mst_123' }],
      ['omnara_memory_files', { action: 'delete', path: 'notes.txt' }],
      ['omnara_agent_profiles', { action: 'delete', agentProfileId: 'aprf_123' }],
      ['omnara_tokens', { action: 'revoke', tokenId: 'pat_123' }],
      ['omnara_cron_triggers', { action: 'create' }],
      ['omnara_cron_triggers', { action: 'update' }],
      ['omnara_cron_triggers', { action: 'run' }],
      ['omnara_cron_triggers', { action: 'bogus' }],
      ['omnara_cron_triggers', {}],
    ] as const) {
      const askNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
      if (name === 'omnara_cron_triggers' && ['create', 'update', 'run'].includes(String(args.action))) {
        const result = await listener(exec(name, args), askNext);
        expect(result, `${name} ${JSON.stringify(args)}`).toEqual({ kind: 'allow' });
        expect(askNext).toHaveBeenCalledTimes(1);
        continue;
      }
      const result = await listener(exec(name, args), next);
      expect(result.kind, `${name} ${JSON.stringify(args)}`).toBe('ask');
      expect(askNext).not.toHaveBeenCalled();
    }
    expect(next).not.toHaveBeenCalled();

    const mutating = setupGate(
      'ask-mutating',
      Config({ permissionMode: 'ask-mutating', allowCronDeleteWithoutAsk: true }),
    );
    const mutatingResult = await mutating.listener(
      mutating.exec('omnara_cron_triggers', cronDeleteArgs),
      mutating.next,
    );
    expect(mutatingResult.kind).toBe('ask');
    expect(mutating.next).not.toHaveBeenCalled();
  });

  it('reads allowCronDeleteWithoutAsk live on every call and keeps allowArchiveWithoutAsk live separately', async () => {
    let currentMode: PermissionMode = 'ask-destructive';
    let currentArchive = false;
    let currentCron = false;
    const off = vi.fn(() => true);
    const on = vi.fn((_event: string, _listener: GateListener) => off);
    registerPermissionGate({ on } as never, {
      permissionMode: { get: () => currentMode },
      allowArchiveWithoutAsk: { get: () => currentArchive },
      allowCronDeleteWithoutAsk: { get: () => currentCron },
    });
    const listener = on.mock.calls[0]?.[1] as GateListener;
    const exec = (name: string, args: unknown = {}): GateExec => ({
      name,
      arguments: args,
      signal: new AbortController().signal,
    });
    const next = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));

    expect((await listener(exec('omnara_cron_triggers', cronDeleteArgs), next)).kind).toBe('ask');
    expect((await listener(exec('omnara_archive_agent', { agentId: 'agt_123' }), next)).kind).toBe(
      'ask',
    );

    currentCron = true;
    const cronAllowed = await listener(
      exec('omnara_cron_triggers', cronDeleteArgs),
      vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' })),
    );
    expect(cronAllowed).toEqual({ kind: 'allow' });
    expect((await listener(exec('omnara_archive_agent', { agentId: 'agt_123' }), next)).kind).toBe(
      'ask',
    );

    currentArchive = true;
    currentCron = false;
    expect((await listener(exec('omnara_cron_triggers', cronDeleteArgs), next)).kind).toBe('ask');
    expect(
      (
        await listener(
          exec('omnara_archive_agent', { agentId: 'agt_123' }),
          vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' })),
        )
      ).kind,
    ).toBe('allow');

    currentCron = true;
    currentMode = 'ask-mutating';
    expect((await listener(exec('omnara_cron_triggers', cronDeleteArgs), next)).kind).toBe('ask');
    currentMode = 'ask-destructive';
    const finalNext = vi.fn(async (): Promise<PreToolDecision> => ({ kind: 'allow' }));
    expect((await listener(exec('omnara_cron_triggers', cronDeleteArgs), finalNext)).kind).toBe(
      'allow',
    );
    expect(finalNext).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });
});
