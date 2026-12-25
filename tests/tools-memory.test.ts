import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { MAX_MEMORY_FILE_BYTES } from '@omnara/sdk';
import { Config } from '../src/config.js';
import { clearEphemeralSecrets, registerEphemeralSecret } from '../src/redact.js';
import { registerMemoryTools } from '../src/tools/memory.js';
import {
  CREATED,
  ORG_A,
  ORG_B,
  ORG_DEFAULT,
  PAT,
  PAT2,
  PROJ_A,
  PROJ_DEFAULT,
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
import type { HarnessOptions } from './helpers/omnara-tools.js';

const MST_A = 'mst_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const MST_B = 'mst_bbbbbbbbbbbbbbbbbbbbbbbbbb';
const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const DEFAULT_CONFIG = Config({
  defaultOrgId: ORG_DEFAULT,
  defaultProjectId: PROJ_DEFAULT,
});

function createMemoryHarness(options: HarnessOptions = {}) {
  return createHarness(registerMemoryTools, {
    config: DEFAULT_CONFIG,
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

function storeFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: MST_A,
    project_id: PROJ_A,
    name: 'project-notes',
    description: 'Shared project notes',
    agent_access: 'read_write',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

function expectedStore(overrides: Record<string, unknown> = {}) {
  return {
    id: MST_A,
    projectId: PROJ_A,
    name: 'project-notes',
    description: 'Shared project notes',
    agentAccess: 'read_write',
    createdAt: CREATED,
    updatedAt: UPDATED,
    ...overrides,
  };
}

function fileFixture(overrides: Record<string, unknown> = {}) {
  return {
    path: 'notes.txt',
    type: 'file',
    size_bytes: 11,
    modified_at: UPDATED,
    ...overrides,
  };
}

function expectSchemaRejectsExtra(
  tool: ToolDefinition,
  value: unknown,
  extra: Record<string, unknown> = { secret: PAT },
) {
  expect(validateJsonSchemaValue(tool.output.schema, value)).toEqual([]);
  expect(
    validateJsonSchemaValue(tool.output.schema, {
      ...(value as Record<string, unknown>),
      ...extra,
    }),
  ).not.toEqual([]);
}

function deleteResponse(): Response {
  return new Response(null, { status: 204 });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearEphemeralSecrets();
});

describe('memory tools metadata', () => {
  it('registers both memory tools with read-only concurrency, finite timeouts, presenters, and destructive warnings', () => {
    const harness = createMemoryHarness();
    expect(harness.register).toHaveBeenCalledTimes(2);
    expect([...harness.byName.keys()].sort()).toEqual([
      'omnara_memory_files',
      'omnara_memory_stores',
    ]);

    const stores = harness.byName.get('omnara_memory_stores')!;
    const files = harness.byName.get('omnara_memory_files')!;

    expect(stores.isConcurrencySafe?.({ action: 'list' })).toBe(true);
    expect(stores.isConcurrencySafe?.({ action: 'list_org' })).toBe(true);
    expect(stores.isConcurrencySafe?.({ action: 'get', memoryStoreId: MST_A })).toBe(true);
    expect(stores.isConcurrencySafe?.({ action: 'create', name: 'notes' })).toBe(false);
    expect(stores.isConcurrencySafe?.({ action: 'update', memoryStoreId: MST_A })).toBe(false);
    expect(stores.isConcurrencySafe?.({ action: 'delete', memoryStoreId: MST_A })).toBe(false);
    expect(stores.isConcurrencySafe?.({})).toBe(false);

    expect(files.isConcurrencySafe?.({ action: 'list', memoryStoreId: MST_A })).toBe(true);
    expect(files.isConcurrencySafe?.({ action: 'read', memoryStoreId: MST_A, path: 'a' })).toBe(
      true,
    );
    expect(files.isConcurrencySafe?.({ action: 'write', memoryStoreId: MST_A })).toBe(false);
    expect(files.isConcurrencySafe?.({ action: 'delete', memoryStoreId: MST_A })).toBe(false);
    expect(files.isConcurrencySafe?.({})).toBe(false);

    for (const tool of [stores, files]) {
      expect(tool.timeoutMs).toBeGreaterThan(0);
      expect(Number.isFinite(tool.timeoutMs)).toBe(true);
      expect(typeof tool.presentCall).toBe('function');
      expect(typeof tool.presentResult).toBe('function');
      expect(tool.description.length).toBeGreaterThan(20);
      for (const word of [
        'sdk.',
        'listMemoryStores',
        'listOrgMemoryStores',
        'getMemoryStore',
        'createMemoryStore',
        'updateMemoryStore',
        'deleteMemoryStore',
        'listMemoryFiles',
        'downloadMemoryFile',
        'writeMemoryFile',
        'deleteMemoryFile',
      ]) {
        expect(tool.description).not.toContain(word);
      }
    }

    expect(stores.description).toMatch(/destructive/i);
    expect(stores.description).toMatch(/permanently/i);
    expect(stores.description).toMatch(/approval/i);
    expect(stores.description).toMatch(/paginated/i);
    expect(files.description).toMatch(/destructive/i);
    expect(files.description).toMatch(/permanently/i);
    expect(files.description).toMatch(/no local filesystem|in memory/i);
    expect(files.description).toMatch(/10,485,760|10 MiB/i);
    expect(files.description).toMatch(/before any API call/i);
    expect(files.description).toMatch(/preview/i);
    expect(files.description).toMatch(/binary/i);
    expect(files.description).toMatch(/digest/i);
    expect(files.description).toMatch(/approval/i);

    const storeProps =
      (stores.parameters as { properties?: Record<string, { description?: string }> }).properties ??
      {};
    expect(storeProps.action?.description).toMatch(/list_org/);
    expect(storeProps.action?.description).toMatch(/delete/i);
    expect(storeProps.action?.description).toMatch(/requires memoryStoreId/);
    expect(storeProps.action?.description).toMatch(/delete[^;]*requires memoryStoreId/i);
    expect(storeProps.action?.description).toMatch(/requires name/);
    expect(storeProps.action?.description).not.toMatch(/destructive|permanently|approval/i);
    expect(storeProps.memoryStoreId?.description).toMatch(/mst_/);
    expect(storeProps.memoryStoreId?.description).not.toMatch(/required/i);
    expect(storeProps.name?.description).toMatch(/lowercase|hyphen/i);
    expect(storeProps.name?.description).toMatch(/glob|filter/i);
    expect(storeProps.name?.description).not.toMatch(/required/i);
    expect(storeProps.agentAccess?.description).toMatch(/read_write/);
    expect(storeProps.description?.description).not.toMatch(/create|update/i);
    expect(storeProps.cursor?.description).not.toMatch(/list only|list\/list_org only/i);
    expect(storeProps.limit?.description).not.toMatch(/list only|list\/list_org only/i);

    const fileProps =
      (files.parameters as { properties?: Record<string, { description?: string }> }).properties ??
      {};
    expect(fileProps.action?.description).toMatch(/list/i);
    expect(fileProps.action?.description).toMatch(/read/i);
    expect(fileProps.action?.description).toMatch(/requires path/);
    expect(fileProps.action?.description).toMatch(/requires path and content/i);
    expect(fileProps.action?.description).toMatch(/optional expectedDigest/i);
    expect(fileProps.action?.description).toMatch(/delete.*expectedDigest|expectedDigest.*delete/i);
    expect(fileProps.action?.description).not.toMatch(
      /destructive|permanently|approval|10,485,760|10 MiB|preview|binary|UTF-8/i,
    );
    expect(fileProps.memoryStoreId?.description).toMatch(/mst_/);
    expect(fileProps.memoryStoreId?.description).not.toMatch(/required/i);
    expect(fileProps.path?.description).toMatch(/relative/i);
    expect(fileProps.path?.description).toMatch(/directory path filter/i);
    expect(fileProps.path?.description).not.toMatch(/required for/i);
    expect(fileProps.content?.description).toBe('UTF-8 text to write (write only).');
    expect(fileProps.content?.description).not.toMatch(/10,485,760|10 MiB|before any API call/i);
    expect(fileProps.expectedDigest?.description).toMatch(/sha256|SHA-256/i);
    expect(fileProps.expectedDigest?.description).not.toMatch(/required for delete|optional/i);
  });

  it('disposes memory tool registrations in reverse registration order', () => {
    const harness = createMemoryHarness();
    expect(harness.disposers).toHaveLength(2);
    harness.dispose();
    expect(harness.disposers[0]).toHaveBeenCalledTimes(1);
    expect(harness.disposers[1]).toHaveBeenCalledTimes(1);
    expect(harness.disposers[1]!.mock.invocationCallOrder[0]).toBeLessThan(
      harness.disposers[0]!.mock.invocationCallOrder[0]!,
    );
  });
});

describe('memory request validation boundaries', () => {
  it('enforces SDK request-side name, filter, digest, and path limits before credentials or network', async () => {
    const name64 = 'a'.repeat(64);
    const filter200 = 'a'.repeat(200);
    const path1024 = 'a'.repeat(1024);
    const { fetchImpl, spy } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (request.method === 'POST' && pathname.endsWith('/memory-stores')) {
        return jsonResponse(storeFixture({ name: name64 }), 201);
      }
      if (request.method === 'GET' && pathname.endsWith('/memory-stores')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (request.method === 'GET' && pathname.endsWith('/files')) {
        expect(query.get('path')).toBe(path1024);
        return jsonResponse({ data: [], next_cursor: null });
      }
      if (request.method === 'GET' && pathname.endsWith('/file')) {
        expect(query.get('path')).toBe(path1024);
        return new Response('ok', {
          status: 200,
          headers: {
            'content-type': 'text/plain',
            'X-Omnara-File-Digest': DIGEST_A,
          },
        });
      }
      throw new Error(`unexpected request ${request.method} ${pathname}`);
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const stores = harness.byName.get('omnara_memory_stores')!;
    const files = harness.byName.get('omnara_memory_files')!;

    await stores.execute({ action: 'create', name: name64 }, execFor());
    await stores.execute({ action: 'list', name: filter200 }, execFor());
    await files.execute({ action: 'list', memoryStoreId: MST_A, path: path1024 }, execFor());
    await files.execute({ action: 'read', memoryStoreId: MST_A, path: path1024 }, execFor());
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(4);
    expect(spy).toHaveBeenCalledTimes(4);

    const rejections: Array<[ToolDefinition, Record<string, unknown>, RegExp]> = [
      [stores, { action: 'create', name: `${name64}a` }, /at most 64/i],
      [stores, { action: 'list', name: `${filter200}a` }, /at most 200/i],
      [
        files,
        {
          action: 'write',
          memoryStoreId: MST_A,
          path: 'notes.txt',
          content: 'x',
          expectedDigest: 'sha256:abc',
        },
        /sha256|digest/i,
      ],
      [
        files,
        {
          action: 'delete',
          memoryStoreId: MST_A,
          path: 'notes.txt',
          expectedDigest: 'sha256:abc',
        },
        /sha256|digest/i,
      ],
      [
        files,
        {
          action: 'write',
          memoryStoreId: MST_A,
          path: 'notes.txt',
          content: 'x',
          expectedDigest: `sha256:${'A'.repeat(64)}`,
        },
        /sha256|digest/i,
      ],
      [files, { action: 'read', memoryStoreId: MST_A, path: `${path1024}a` }, /1024/],
      [files, { action: 'list', memoryStoreId: MST_A, path: `${path1024}a` }, /1024/],
      [files, { action: 'write', memoryStoreId: MST_A, path: `${path1024}a`, content: 'x' }, /1024/],
      [
        files,
        {
          action: 'delete',
          memoryStoreId: MST_A,
          path: `${path1024}a`,
          expectedDigest: DIGEST_A,
        },
        /1024/,
      ],
    ];
    for (const [tool, args, pattern] of rejections) {
      let caught: unknown;
      try {
        await tool.execute(args as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((caught as Error).message, JSON.stringify(args)).toMatch(pattern);
    }
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(4);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it('enforces UTF-16 request-side limits for astral names, filters, and paths before credentials or network', async () => {
    const emojiFilter100 = '\u{1F600}'.repeat(100);
    const emojiFilter101 = '\u{1F600}'.repeat(101);
    const emojiPath513 = '\u{1F600}'.repeat(513);
    const { fetchImpl, spy } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      if (request.method === 'GET' && pathname.endsWith('/memory-stores')) {
        return jsonResponse({ data: [], next_cursor: null });
      }
      throw new Error(`unexpected request ${request.method} ${pathname}`);
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const stores = harness.byName.get('omnara_memory_stores')!;
    const files = harness.byName.get('omnara_memory_files')!;

    // 100 astral code points are exactly 200 UTF-16 code units, matching SDK `.max(200)`.
    await stores.execute({ action: 'list', name: emojiFilter100 }, execFor());
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);

    const rejections: Array<[ToolDefinition, Record<string, unknown>, RegExp]> = [
      [stores, { action: 'list', name: emojiFilter101 }, /at most 200/i],
      [files, { action: 'read', memoryStoreId: MST_A, path: emojiPath513 }, /1024/],
      [files, { action: 'list', memoryStoreId: MST_A, path: emojiPath513 }, /1024/],
      [files, { action: 'write', memoryStoreId: MST_A, path: emojiPath513, content: 'x' }, /1024/],
      [
        files,
        {
          action: 'delete',
          memoryStoreId: MST_A,
          path: emojiPath513,
          expectedDigest: DIGEST_A,
        },
        /1024/,
      ],
    ];
    for (const [tool, args, pattern] of rejections) {
      let caught: unknown;
      try {
        await tool.execute(args as never, execFor());
      } catch (error) {
        caught = error;
      }
      expect(caught, JSON.stringify(args)).toMatchObject({
        name: 'OmnaraInvalidArgumentError',
        code: 'omnara_invalid_argument',
      });
      expect((caught as Error).message, JSON.stringify(args)).toMatch(pattern);
    }
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('omnara_memory_stores reads', () => {
  it('lists project memory stores with name filter, cursor, limit, and pagination flags', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores`);
      expect(query.get('name')).toBe('proj*');
      expect(query.get('cursor')).toBe('cur_mst');
      expect(query.get('limit')).toBe('25');
      return jsonResponse({ data: [storeFixture()], next_cursor: 'next_mst' });
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      {
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        name: 'proj*',
        cursor: 'cur_mst',
        limit: 25,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      orgId: ORG_A,
      projectId: PROJ_A,
      stores: [expectedStore()],
      nextCursor: 'next_mst',
      truncated: true,
    });
    const stores = result.stores as Array<Record<string, unknown>>;
    expect(Object.keys(stores[0]!)).toEqual([
      'id',
      'projectId',
      'name',
      'description',
      'agentAccess',
      'createdAt',
      'updatedAt',
    ]);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...result,
        stores: [{ ...stores[0]!, secret: PAT }],
      }),
    ).not.toEqual([]);
  });

  it('uses configured defaults and returns false truncated when there is no next cursor', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(pathname).toBe(
        `/v1/orgs/${ORG_DEFAULT}/projects/${PROJ_DEFAULT}/memory-stores`,
      );
      expect(query.toString()).toBe('');
      return jsonResponse({ data: [], next_cursor: null });
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = await tool.execute({ action: 'list' }, execFor());
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      orgId: ORG_DEFAULT,
      projectId: PROJ_DEFAULT,
      stores: [],
      nextCursor: null,
      truncated: false,
    });
    expectSchemaRejectsExtra(tool, result);
  });

  it('lists organization memory stores using sole-organization discovery and no project ID', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      if (pathname === '/v1/me') {
        return jsonResponse(currentUser([{ id: ORG_A, name: 'Alpha Org', role: 'owner' }]));
      }
      expect(request.method).toBe('GET');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/memory-stores`);
      expect(query.get('name')).toBe('notes*');
      expect(query.get('cursor')).toBe('cur_org');
      expect(query.get('limit')).toBe('5');
      return jsonResponse({ data: [storeFixture()], next_cursor: null });
    });
    const harness = createMemoryHarness({
      config: Config({}),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      { action: 'list_org', name: 'notes*', cursor: 'cur_org', limit: 5 },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests.map((request) => pathAndQuery(request).pathname)).toEqual([
      '/v1/me',
      `/v1/orgs/${ORG_A}/memory-stores`,
    ]);
    expect(result).toEqual({
      action: 'list_org',
      orgId: ORG_A,
      stores: [expectedStore()],
      nextCursor: null,
      truncated: false,
    });
    expect('projectId' in result).toBe(false);
    expectSchemaRejectsExtra(tool, result);
  });

  it('redacts echoed secrets and bounds store descriptions and rendered text', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({
        data: [
          storeFixture({
            name: 'secret-store',
            description: `secret ${PAT} ${'d'.repeat(120)}`,
            agent_access: 'read',
            extra_secret: PAT,
          }),
        ],
        next_cursor: null,
        extra_secret: PAT,
      }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 24,
      maxRenderTextChars: 80,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute({ action: 'list' }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    const json = JSON.stringify(result);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain(PAT);
    expect(json).not.toContain('extra_secret');
    expect(result.truncated).toBe(true);

    const rendered = renderText(tool, { action: 'list' }, result, 80);
    expect(rendered.length).toBeLessThanOrEqual(80);
    expect(rendered).not.toContain(PAT);
  });

  it('reads one store and enforces strict output schema branches', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}`,
      );
      return jsonResponse(storeFixture());
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      { action: 'get', orgId: ORG_A, projectId: PROJ_A, memoryStoreId: MST_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'get',
      orgId: ORG_A,
      projectId: PROJ_A,
      store: expectedStore(),
      truncated: false,
    });
    expectSchemaRejectsExtra(tool, result);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...result,
        store: { ...(result.store as Record<string, unknown>), secret: PAT },
      }),
    ).not.toEqual([]);
    const rendered = renderText(tool, { action: 'get' }, result, 4_096);
    expect(rendered).toContain(MST_A);
    expect(rendered).toContain('project-notes');
  });

  it('caps a single store result by maxResponseBytes while keeping strict schema', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        storeFixture({
          description: 'd'.repeat(1_000),
        }),
      ),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 10_000,
      maxResponseBytes: 450,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      { action: 'get', memoryStoreId: MST_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(450);
    expect(result.truncated).toBe(true);
    const store = result.store as { description: string };
    expect(store.description.length).toBeLessThan(1_000);
  });

  it('caps project store lists by maxResponseBytes with a clean cursor and truncation flag', async () => {
    const stores = Array.from({ length: 12 }, (_, index) =>
      storeFixture({
        id: MST_A,
        name: `store-${index}`,
        description: `description-${index}-${'x'.repeat(80)}`,
      }),
    );
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: stores, next_cursor: 'next_page' }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 900,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute({ action: 'list' }, execFor())) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(900);
    expect(result.truncated).toBe(true);
    expect(result.nextCursor).toBeNull();
    const kept = result.stores as unknown[];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(stores.length);
  });
});

describe('omnara_memory_stores mutations', () => {
  it('creates a store with the exact wire body and returns mapped metadata', async () => {
    let seenBody = '';
    const { fetchImpl, requests } = createRecordingFetch(async (request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('POST');
      expect(pathname).toBe(`/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores`);
      expect(query.toString()).toBe('');
      expect(request.headers.get('content-type')).toContain('application/json');
      seenBody = await request.text();
      return jsonResponse(storeFixture({ name: 'new-store', description: 'New store', agent_access: 'read' }), 201);
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      {
        action: 'create',
        orgId: ORG_A,
        projectId: PROJ_A,
        name: 'new-store',
        description: 'New store',
        agentAccess: 'read',
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(JSON.parse(seenBody)).toEqual({
      name: 'new-store',
      description: 'New store',
      agent_access: 'read',
    });
    expect(result).toEqual({
      action: 'create',
      orgId: ORG_A,
      projectId: PROJ_A,
      store: expectedStore({
        name: 'new-store',
        description: 'New store',
        agentAccess: 'read',
      }),
      truncated: false,
    });
    expectSchemaRejectsExtra(tool, result);
  });

  it('creates a store with only the name field and omits optional body keys', async () => {
    let seenBody = '';
    const { fetchImpl } = createRecordingFetch(async (request) => {
      seenBody = await request.text();
      return jsonResponse(storeFixture({ name: 'minimal' }), 201);
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = await tool.execute({ action: 'create', name: 'minimal' }, execFor());
    validateOutput(tool, result);
    expect(JSON.parse(seenBody)).toEqual({ name: 'minimal' });
  });

  it('updates a store with the exact PATCH body and requires at least one change', async () => {
    let seenBody = '';
    const { fetchImpl, requests } = createRecordingFetch(async (request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('PATCH');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}`,
      );
      seenBody = await request.text();
      return jsonResponse(storeFixture({ description: 'Updated', agent_access: 'read' }));
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      {
        action: 'update',
        orgId: ORG_A,
        projectId: PROJ_A,
        memoryStoreId: MST_A,
        description: 'Updated',
        agentAccess: 'read',
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(JSON.parse(seenBody)).toEqual({
      description: 'Updated',
      agent_access: 'read',
    });
    expect(result).toEqual({
      action: 'update',
      orgId: ORG_A,
      projectId: PROJ_A,
      store: expectedStore({ description: 'Updated', agentAccess: 'read' }),
      truncated: false,
    });
    expectSchemaRejectsExtra(tool, result);
  });

  it('deletes a store with a destructive warning in the render and result schema', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname } = pathAndQuery(request);
      expect(request.method).toBe('DELETE');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}`,
      );
      return deleteResponse();
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    const result = (await tool.execute(
      { action: 'delete', orgId: ORG_A, projectId: PROJ_A, memoryStoreId: MST_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'delete',
      orgId: ORG_A,
      projectId: PROJ_A,
      memoryStoreId: MST_A,
      deleted: true,
    });
    expectSchemaRejectsExtra(tool, result);
    const rendered = renderText(tool, { action: 'delete' }, result, 4_096);
    expect(rendered).toMatch(/destructive|permanently/i);
    expect(rendered).toContain(MST_A);
  });
});

describe('omnara_memory_stores validation, errors, and abort', () => {
  it('rejects invalid store actions, ranges, filters, and irrelevant parameters before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null }));
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    for (const args of [
      { action: 'bogus' },
      { action: 42 },
      {},
      { action: 'list', limit: 0 },
      { action: 'list', limit: 101 },
      { action: 'list', cursor: '   ' },
      { action: 'list', cursor: 'x'.repeat(1_025) },
      { action: 'list', name: '   ' },
      { action: 'list', memoryStoreId: MST_A },
      { action: 'list', description: 'nope' },
      { action: 'list_org', projectId: PROJ_A },
      { action: 'list_org', memoryStoreId: MST_A },
      { action: 'get' },
      { action: 'get', memoryStoreId: MST_A, limit: 10 },
      { action: 'get', memoryStoreId: '   ' },
      { action: 'create' },
      { action: 'create', name: '   ' },
      { action: 'create', name: 'Bad Name', agentAccess: 'read' },
      { action: 'create', name: 'bad--name' },
      { action: 'create', name: 'ok', agentAccess: 'write' },
      { action: 'create', name: 'ok', description: 'd'.repeat(1_025) },
      { action: 'create', name: 'ok', memoryStoreId: MST_A },
      { action: 'update', memoryStoreId: MST_A },
      { action: 'update', memoryStoreId: MST_A, name: 'renamed' },
      { action: 'delete' },
      { action: 'delete', memoryStoreId: MST_A, description: 'nope' },
      { action: 'delete', orgId: '   ', memoryStoreId: MST_A },
      { action: 'list', unexpected: 'value' },
    ]) {
      await expect(
        tool.execute(args as never, execFor()),
        JSON.stringify(args),
      ).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('throws typed missing org/project errors and uses org discovery semantics', async () => {
    const multipleOrgs = createRecordingFetch(() =>
      jsonResponse(
        currentUser([
          { id: ORG_A, name: 'Alpha Org', role: 'owner' },
          { id: ORG_B, name: 'Beta Org', role: 'member' },
        ]),
      ),
    );
    const noDefaults = createMemoryHarness({
      config: Config({}),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: multipleOrgs.fetchImpl },
    });
    const listTool = noDefaults.byName.get('omnara_memory_stores')!;
    let caught: unknown;
    try {
      await listTool.execute({ action: 'list' }, execFor());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraMissingIdError', code: 'omnara_missing_org_id' });
    expect((caught as Error).message).toContain(ORG_A);
    expect((caught as Error).message).toContain(ORG_B);
    expect((caught as Error).message).toMatch(/orgId|defaultOrgId/);
    expect((caught as Error).message).not.toContain(PAT);
    expect(multipleOrgs.requests).toHaveLength(1);

    const missingProject = createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null }));
    const harness = createMemoryHarness({
      config: Config({ defaultOrgId: ORG_A }),
      stored: { value: PAT, source: 'env' },
      deps: { fetch: missingProject.fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;
    for (const args of [
      { action: 'list' },
      { action: 'get', memoryStoreId: MST_A },
      { action: 'create', name: 'notes' },
      { action: 'update', memoryStoreId: MST_A, description: 'x' },
      { action: 'delete', memoryStoreId: MST_A },
    ]) {
      let error: unknown;
      try {
        await tool.execute(args as never, execFor());
      } catch (caughtError) {
        error = caughtError;
      }
      expect(error, JSON.stringify(args)).toMatchObject({
        name: 'OmnaraMissingIdError',
        code: 'omnara_missing_project_id',
      });
      expect((error as Error).message).toMatch(/projectId/);
      expect((error as Error).message).toMatch(/defaultProjectId/);
      expect((error as Error).message).toMatch(/omnara_list_projects/);
      expect((error as Error).message).not.toContain(PAT);
    }
    // Each omitted-project action probes visible projects before failing with zero visible.
    expect(missingProject.spy).toHaveBeenCalledTimes(5);
    for (const request of missingProject.requests) {
      expect(pathAndQuery(request).pathname).toBe(`/v1/orgs/${ORG_A}/projects`);
    }
  });

  it('normalizes and redacts API errors with a memory-store conflict hint', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ error: `store missing Bearer ${PAT}`, code: 'not_found' }, 404),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;

    let caught: unknown;
    try {
      await tool.execute(
        { action: 'get', orgId: ORG_A, projectId: PROJ_A, memoryStoreId: MST_A },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 404, code: 'not_found' });
    expect((caught as Error).message).toContain('[REDACTED]');
    expect((caught as Error).message).not.toContain(PAT);

    const conflict = createRecordingFetch(() =>
      jsonResponse({ error: `conflict Bearer ${PAT}`, code: 'conflict' }, 409),
    );
    const conflictHarness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: conflict.fetchImpl },
    });
    let conflictError: unknown;
    try {
      await conflictHarness.byName
        .get('omnara_memory_stores')!
        .execute({ action: 'create', name: 'notes' }, execFor());
    } catch (error) {
      conflictError = error;
    }
    expect(conflictError).toMatchObject({ name: 'OmnaraApiError', status: 409 });
    expect((conflictError as Error).message).toMatch(/memory store/i);
    expect((conflictError as Error).message).not.toMatch(/omnara_get_agent/);
    expect((conflictError as Error).message).not.toContain(PAT);
  });

  it('rejects pre-aborted executions before validation, credentials, or network and forwards in-flight aborts', async () => {
    const actions: Array<Record<string, unknown>> = [
      { action: 'list' },
      { action: 'list_org' },
      { action: 'get', memoryStoreId: MST_A },
      { action: 'create', name: 'notes' },
      { action: 'update', memoryStoreId: MST_A, description: 'x' },
      { action: 'delete', memoryStoreId: MST_A },
    ];
    const { fetchImpl, spy } = createRecordingFetch(() => jsonResponse({ data: [], next_cursor: null }));
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_stores')!;
    const aborted = new AbortController();
    aborted.abort();
    for (const args of [...actions, { action: 'list', limit: 0 }]) {
      await expectAborted(
        tool.execute(args as never, execFor(aborted.signal)),
        `memory store pre-abort ${String(args.action)}`,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();

    for (const args of actions) {
      const controller = new AbortController();
      const { fetchImpl: abortFetch, requests } = createRecordingFetch(
        () =>
          new Promise<Response>((_resolve, reject) => {
            setTimeout(() => controller.abort(), 1);
            const check = () => {
              if (controller.signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
              else setTimeout(check, 1);
            };
            check();
          }),
      );
      const abortHarness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: abortFetch },
      });
      await expectAborted(
        abortHarness.byName
          .get('omnara_memory_stores')!
          .execute(args as never, execFor(controller.signal)),
        `memory store in-flight abort ${String(args.action)}`,
      );
      expect(requests[0]?.signal.aborted, String(args.action)).toBe(true);
    }
  });
});

describe('omnara_memory_files reads', () => {
  it('lists files and directories with path filter, pagination, and mapped metadata', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/files`,
      );
      expect(query.get('path')).toBe('docs');
      expect(query.get('cursor')).toBe('cur_file');
      expect(query.get('limit')).toBe('5');
      return jsonResponse({
        data: [fileFixture(), { path: 'docs/sub', type: 'directory', modified_at: CREATED }],
        next_cursor: 'next_file',
      });
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      {
        action: 'list',
        orgId: ORG_A,
        projectId: PROJ_A,
        memoryStoreId: MST_A,
        path: 'docs',
        cursor: 'cur_file',
        limit: 5,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'list',
      orgId: ORG_A,
      projectId: PROJ_A,
      memoryStoreId: MST_A,
      files: [
        { path: 'notes.txt', type: 'file', sizeBytes: 11, modifiedAt: UPDATED },
        { path: 'docs/sub', type: 'directory', modifiedAt: CREATED },
      ],
      nextCursor: 'next_file',
      truncated: true,
    });
    const files = result.files as Array<Record<string, unknown>>;
    expect(Object.keys(files[0]!)).toEqual(['path', 'type', 'sizeBytes', 'modifiedAt']);
    expect(Object.keys(files[1]!)).toEqual(['path', 'type', 'modifiedAt']);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...result,
        files: [{ ...files[0]!, secret: PAT }],
      }),
    ).not.toEqual([]);
    expectSchemaRejectsExtra(tool, result);
  });

  it('redacts file paths and caps file lists by maxResponseBytes', async () => {
    const files = Array.from({ length: 14 }, (_, index) =>
      fileFixture({
        path: `docs/${index}-${PAT}-notes.txt`,
        size_bytes: index + 1,
      }),
    );
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse({ data: files, next_cursor: 'next_page' }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxResponseBytes: 700,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'list', memoryStoreId: MST_A },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(700);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expect(result).toMatchObject({ truncated: true, nextCursor: null });
    const kept = result.files as unknown[];
    expect(kept.length).toBeLessThan(files.length);
  });

  it('reads bounded UTF-8 text from uppercase text headers with digest metadata', async () => {
    const body = `${'é'.repeat(20)} tail`;
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('GET');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/file`,
      );
      expect(query.get('path')).toBe('notes.txt');
      expect(query.toString()).toBe('path=notes.txt');
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': 'TEXT/PLAIN; CHARSET=UTF-8',
          'X-Omnara-File-Digest': DIGEST_A,
        },
      });
    });
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 21,
      maxRenderTextChars: 260,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({
      action: 'read',
      orgId: ORG_A,
      projectId: PROJ_A,
      memoryStoreId: MST_A,
      path: 'notes.txt',
      binary: false,
      contentType: 'TEXT/PLAIN; CHARSET=UTF-8',
      digest: DIGEST_A,
      sizeBytes: Buffer.byteLength(body, 'utf8'),
      truncated: true,
    });
    const text = result.text as string;
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(21);
    expect(text).not.toContain('\uFFFD');
    expectSchemaRejectsExtra(tool, result);

    const rendered = renderText(
      tool,
      { action: 'read', path: 'notes.txt' },
      result,
      260,
    );
    expect(rendered.length).toBeLessThanOrEqual(260);
    expect(rendered).toContain(DIGEST_A);
    expect(rendered).toMatch(/truncated/i);
  });

  it('previews JSON memory file content as bounded UTF-8 text without object-parser errors', async () => {
    const body = JSON.stringify({ greeting: 'hello', nested: { ok: true } });
    const { fetchImpl } = createRecordingFetch(
      () =>
        new Response(body, {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'X-Omnara-File-Digest': DIGEST_A,
          },
        }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'data.json' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/json; charset=utf-8',
      digest: DIGEST_A,
      text: body,
      truncated: false,
      sizeBytes: Buffer.byteLength(body, 'utf8'),
    });
    expectSchemaRejectsExtra(tool, result);
  });

  it('omits digest when the response header is absent and preserves an empty text preview', async () => {
    for (const body of ['hello', '']) {
      const { fetchImpl } = createRecordingFetch(
        () =>
          new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          }),
      );
      const harness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;

      const result = (await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result).toMatchObject({
        action: 'read',
        binary: false,
        contentType: 'text/plain',
        text: body,
        truncated: false,
        sizeBytes: body.length,
      });
      expect('digest' in result).toBe(false);
    }
  });

  it('returns metadata and digest only for binary content without decoding text', async () => {
    const blobText = vi.spyOn(Blob.prototype, 'text');
    const { fetchImpl } = createRecordingFetch(
      () =>
        new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: {
            'content-type': 'IMAGE/PNG',
            'X-Omnara-File-Digest': DIGEST_B,
          },
        }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'pixel.png' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toEqual({
      action: 'read',
      orgId: ORG_DEFAULT,
      projectId: PROJ_DEFAULT,
      memoryStoreId: MST_A,
      path: 'pixel.png',
      binary: true,
      contentType: 'IMAGE/PNG',
      digest: DIGEST_B,
      sizeBytes: 4,
      truncated: false,
    });
    expect('text' in result).toBe(false);
    expect(blobText).not.toHaveBeenCalled();
    expectSchemaRejectsExtra(tool, result);

    const rendered = renderText(tool, { action: 'read' }, result, 4_096);
    expect(rendered).toMatch(/binary/i);
    expect(rendered).toContain(DIGEST_B);
    expect(rendered).toContain('pixel.png');
  });

  it('treats missing content type as binary metadata and digest only without decoding', async () => {
    const blobText = vi.spyOn(Blob.prototype, 'text');
    const { fetchImpl } = createRecordingFetch(
      () =>
        new Response(new Uint8Array([0x61, 0x62, 0x63]), {
          status: 200,
          headers: { 'X-Omnara-File-Digest': DIGEST_A },
        }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'unknown.bin' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: true,
      digest: DIGEST_A,
      sizeBytes: 3,
      truncated: false,
    });
    expect('contentType' in result).toBe(false);
    expect('text' in result).toBe(false);
    expect(blobText).not.toHaveBeenCalled();
  });

  it('caps the canonical read result by maxResponseBytes and redacts preview secrets', async () => {
    const body = `token is ${PAT} Bearer ${PAT} ${'a'.repeat(5_000)}`;
    const { fetchImpl } = createRecordingFetch(
      () =>
        new Response(body, {
          status: 200,
          headers: {
            'content-type': 'text/plain',
            'X-Omnara-File-Digest': DIGEST_A,
          },
        }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 10_000,
      maxResponseBytes: 600,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(600);
    expect(result).toMatchObject({ action: 'read', binary: false, truncated: true });
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(JSON.stringify(result)).not.toContain(PAT);
    const text = result.text as string;
    expect(text.length).toBeLessThan(body.length);
  });

  it('normalizes redacted missing and oversized content errors', async () => {
    for (const [status, code] of [
      [404, 'not_found'],
      [413, 'request_too_large'],
    ] as const) {
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse({ error: `memory file failed Bearer ${PAT}`, code }, status),
      );
      const harness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;
      let caught: unknown;
      try {
        await tool.execute(
          { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
          execFor(),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught, String(status)).toMatchObject({ name: 'OmnaraApiError', status });
      expect((caught as Error).message).toContain('[REDACTED]');
      expect((caught as Error).message).not.toContain(PAT);
    }
  });

  it('redacts ephemeral secrets that straddle maxEventTextBytes before truncating a preview', async () => {
    const code = 'devcode_boundary_secret_1234567890';
    const unregister = registerEphemeralSecret(code);
    try {
      const body = `${'x'.repeat(30)}${code}${'y'.repeat(30)}`;
      expect(Buffer.byteLength(body, 'utf8')).toBeGreaterThan(40);
      const { fetchImpl, spy } = createRecordingFetch(
        () =>
          new Response(body, {
            status: 200,
            headers: {
              'content-type': 'text/plain',
              'X-Omnara-File-Digest': DIGEST_A,
            },
          }),
      );
      const config = Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventTextBytes: 40,
        maxResponseBytes: 10_000,
      });
      const harness = createMemoryHarness({
        config,
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;

      const result = (await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result).toMatchObject({ action: 'read', binary: false, truncated: true });
      const text = result.text as string;
      expect(text).not.toMatch(/devcode_/);
      expect(text).toContain('[REDACTED]');
      expect(JSON.stringify(result)).not.toContain(code);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('redacts ephemeral secrets before truncating store descriptions', async () => {
    const code = 'devcode_store_secret_9876543210';
    const unregister = registerEphemeralSecret(code);
    try {
      const description = `${'x'.repeat(30)}${code}${'y'.repeat(30)}`;
      const { fetchImpl } = createRecordingFetch(() =>
        jsonResponse({ data: [storeFixture({ description })], next_cursor: null }),
      );
      const config = Config({
        defaultOrgId: ORG_A,
        defaultProjectId: PROJ_A,
        maxEventTextBytes: 40,
        maxResponseBytes: 10_000,
      });
      const harness = createMemoryHarness({
        config,
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_stores')!;

      const result = (await tool.execute({ action: 'list' }, execFor())) as Record<string, unknown>;
      validateOutput(tool, result);
      const stores = result.stores as Array<{ description: string }>;
      expect(stores).toHaveLength(1);
      expect(stores[0]!.description).not.toMatch(/devcode_/);
      expect(stores[0]!.description).toContain('[REDACTED]');
      expect(JSON.stringify(result)).not.toContain(code);
    } finally {
      unregister();
    }
  });

  it('rejects text-like reads whose content cannot be decoded instead of returning binary metadata', async () => {
    vi.spyOn(Blob.prototype, 'text').mockRejectedValueOnce(new Error('boom'));
    const { fetchImpl, spy } = createRecordingFetch(
      () =>
        new Response('hello', {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    let caught: unknown;
    try {
      await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/could not be decoded as UTF-8 text/i);
    expect((caught as Error).message).not.toContain('boom');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid file read arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => new Response('ok'));
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    for (const args of [
      { action: 'read', memoryStoreId: MST_A },
      { action: 'read', memoryStoreId: MST_A, path: '   ' },
      { action: 'read', memoryStoreId: MST_A, path: '/absolute/path' },
      { action: 'read', memoryStoreId: MST_A, path: '../escape.txt' },
      { action: 'read', memoryStoreId: MST_A, path: 'a//b.txt' },
      { action: 'read', memoryStoreId: '   ', path: 'notes.txt' },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt', content: 'nope' },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt', expectedDigest: DIGEST_A },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt', limit: 5 },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt', cursor: 'c' },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt', unexpected: true },
    ]) {
      await expect(
        tool.execute(args as never, execFor()),
        JSON.stringify(args),
      ).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });
});

describe('omnara_memory_files mutations', () => {
  it('writes UTF-8 text in memory with expected_digest and the exact wire request', async () => {
    let bodyText = '';
    let bodyBytes = 0;
    let contentType = '';
    const { fetchImpl, requests } = createRecordingFetch(async (request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('PUT');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/file`,
      );
      expect(query.get('path')).toBe('notes/hello.txt');
      expect(query.get('expected_digest')).toBe(DIGEST_A);
      contentType = request.headers.get('content-type') ?? '';
      const bytes = new Uint8Array(await request.arrayBuffer());
      bodyBytes = bytes.length;
      bodyText = new TextDecoder().decode(bytes);
      return jsonResponse({ path: 'notes/hello.txt', digest: DIGEST_B });
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      {
        action: 'write',
        orgId: ORG_A,
        projectId: PROJ_A,
        memoryStoreId: MST_A,
        path: 'notes/hello.txt',
        content: 'héllo\n',
        expectedDigest: DIGEST_A,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(contentType).toContain('application/octet-stream');
    expect(bodyText).toBe('héllo\n');
    expect(bodyBytes).toBe(Buffer.byteLength('héllo\n', 'utf8'));
    expect(result).toEqual({
      action: 'write',
      orgId: ORG_A,
      projectId: PROJ_A,
      memoryStoreId: MST_A,
      path: 'notes/hello.txt',
      digest: DIGEST_B,
      bytesWritten: Buffer.byteLength('héllo\n', 'utf8'),
    });
    expect(JSON.stringify(result)).not.toContain('héllo');
    expectSchemaRejectsExtra(tool, result);
    const rendered = renderText(tool, { action: 'write' }, result, 4_096);
    expect(rendered).toContain(DIGEST_B);
    expect(rendered).toContain('notes/hello.txt');
    expect(rendered).toMatch(/bytes/i);
    expect(rendered).not.toContain('héllo');
  });

  it('omits expected_digest from the write query when not provided', async () => {
    const { fetchImpl } = createRecordingFetch((request) => {
      const { query } = pathAndQuery(request);
      expect(query.get('expected_digest')).toBeNull();
      return jsonResponse({ path: 'notes.txt', digest: DIGEST_A });
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'plain' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({ action: 'write', digest: DIGEST_A, bytesWritten: 5 });
  });

  it('allows a payload exactly at MAX_MEMORY_FILE_BYTES and refuses one byte over before credentials or network', async () => {
    expect(MAX_MEMORY_FILE_BYTES).toBe(MAX_FILE_BYTES);
    const halfChars = MAX_FILE_BYTES / 2;
    const exact = 'é'.repeat(halfChars);
    const over = `${exact}a`;
    expect(Buffer.byteLength(exact, 'utf8')).toBe(MAX_FILE_BYTES);
    expect(Buffer.byteLength(over, 'utf8')).toBe(MAX_FILE_BYTES + 1);
    expect(over.length).toBeLessThan(MAX_FILE_BYTES);

    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ path: 'big.txt', digest: DIGEST_A }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const allowed = (await tool.execute(
      { action: 'write', memoryStoreId: MST_A, path: 'big.txt', content: exact },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, allowed);
    expect(allowed).toMatchObject({ action: 'write', bytesWritten: MAX_FILE_BYTES });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);

    let caught: unknown;
    try {
      await tool.execute(
        { action: 'write', memoryStoreId: MST_A, path: 'big.txt', content: over },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
    const message = (caught as Error).message;
    expect(message).toMatch(/10,485,760|10485760/);
    expect(message).toMatch(/exceed|limit|shorten|reduce/i);
    expect(message).not.toContain('é');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
  });

  it('rejects whole-string writes above MAX_MEMORY_FILE_BYTES before encoding, credentials, or network', async () => {
    const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode');
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ path: 'big.txt', digest: DIGEST_A }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const oversized = 'a'.repeat(MAX_FILE_BYTES + 1);
    expect(oversized.length).toBeGreaterThan(MAX_FILE_BYTES);

    let caught: unknown;
    try {
      await tool.execute(
        { action: 'write', memoryStoreId: MST_A, path: 'big.txt', content: oversized },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'OmnaraInvalidArgumentError',
      code: 'omnara_invalid_argument',
    });
    const message = (caught as Error).message;
    expect(message).toMatch(new RegExp(`at least ${MAX_FILE_BYTES + 1} UTF-8 bytes`));
    expect(message).toMatch(/10,485,760|10485760/);
    expect(message).toMatch(/exceed|limit|shorten|reduce/i);
    expect(encodeSpy).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('accepts an ASCII payload exactly at MAX_MEMORY_FILE_BYTES through the early pre-check', async () => {
    const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode');
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ path: 'exact.txt', digest: DIGEST_A }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const exact = 'a'.repeat(MAX_FILE_BYTES);
    expect(exact.length).toBe(MAX_FILE_BYTES);

    const result = (await tool.execute(
      { action: 'write', memoryStoreId: MST_A, path: 'exact.txt', content: exact },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'write',
      orgId: ORG_DEFAULT,
      projectId: PROJ_DEFAULT,
      memoryStoreId: MST_A,
      path: 'exact.txt',
      digest: DIGEST_A,
      bytesWritten: MAX_FILE_BYTES,
    });
    expect(encodeSpy.mock.calls.filter(([value]) => value === exact)).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid write arguments before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ path: 'x', digest: DIGEST_A }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    for (const args of [
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt' },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 42 },
      { action: 'write', memoryStoreId: MST_A, content: 'x' },
      { action: 'write', memoryStoreId: MST_A, path: '/abs.txt', content: 'x' },
      { action: 'write', memoryStoreId: MST_A, path: '../x.txt', content: 'x' },
      { action: 'write', memoryStoreId: MST_A, path: 'a//b.txt', content: 'x' },
      { action: 'write', memoryStoreId: '   ', path: 'notes.txt', content: 'x' },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'x', expectedDigest: '   ' },
      {
        action: 'write',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        content: 'x',
        expectedDigest: 'd'.repeat(300),
      },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'x', limit: 5 },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'x', cursor: 'c' },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'x', name: 'nope' },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'x', unexpected: 1 },
    ]) {
      await expect(
        tool.execute(args as never, execFor()),
        JSON.stringify(args),
      ).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('deletes a file only with expectedDigest and renders the destructive warning', async () => {
    const { fetchImpl, requests } = createRecordingFetch((request) => {
      const { pathname, query } = pathAndQuery(request);
      expect(request.method).toBe('DELETE');
      expect(pathname).toBe(
        `/v1/orgs/${ORG_A}/projects/${PROJ_A}/memory-stores/${MST_A}/file`,
      );
      expect(query.get('path')).toBe('notes.txt');
      expect(query.get('expected_digest')).toBe(DIGEST_A);
      return deleteResponse();
    });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    const result = (await tool.execute(
      {
        action: 'delete',
        orgId: ORG_A,
        projectId: PROJ_A,
        memoryStoreId: MST_A,
        path: 'notes.txt',
        expectedDigest: DIGEST_A,
      },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({
      action: 'delete',
      orgId: ORG_A,
      projectId: PROJ_A,
      memoryStoreId: MST_A,
      path: 'notes.txt',
      deleted: true,
    });
    expectSchemaRejectsExtra(tool, result);
    const rendered = renderText(tool, { action: 'delete' }, result, 4_096);
    expect(rendered).toMatch(/destructive|permanently/i);
    expect(rendered).toContain('notes.txt');
  });

  it('rejects destructive delete without expectedDigest or with irrelevant args before credentials or network', async () => {
    const { fetchImpl, spy } = createRecordingFetch(() => deleteResponse());
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    for (const args of [
      { action: 'delete', memoryStoreId: MST_A, path: 'notes.txt' },
      { action: 'delete', memoryStoreId: MST_A, path: 'notes.txt', expectedDigest: '   ' },
      { action: 'delete', memoryStoreId: MST_A, expectedDigest: DIGEST_A },
      { action: 'delete', memoryStoreId: MST_A, path: '../x', expectedDigest: DIGEST_A },
      {
        action: 'delete',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        expectedDigest: DIGEST_A,
        content: 'nope',
      },
      {
        action: 'delete',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        expectedDigest: DIGEST_A,
        limit: 1,
      },
      { action: 'delete', memoryStoreId: MST_A, path: 'notes.txt', expectedDigest: DIGEST_A, unexpected: 1 },
    ]) {
      await expect(
        tool.execute(args as never, execFor()),
        JSON.stringify(args),
      ).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();
  });

  it('normalizes redacted file mutation errors with a digest conflict hint', async () => {
    const { fetchImpl } = createRecordingFetch(() =>
      jsonResponse(
        { error: `digest conflict Bearer ${PAT}`, code: 'file_content_conflict' },
        409,
      ),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;

    let caught: unknown;
    try {
      await tool.execute(
        {
          action: 'delete',
          memoryStoreId: MST_A,
          path: 'notes.txt',
          expectedDigest: DIGEST_A,
        },
        execFor(),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'OmnaraApiError', status: 409 });
    const message = (caught as Error).message;
    expect(message).toMatch(/expectedDigest|digest/i);
    expect(message).toMatch(/omnara_memory_files/);
    expect(message).not.toMatch(/omnara_get_agent/);
    expect(message).not.toContain(PAT);
  });
});

describe('omnara_memory_files credentials and abort', () => {
  it('resolves credentials fresh for every operation', async () => {
    const { fetchImpl, requests } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    await tool.execute({ action: 'list', memoryStoreId: MST_A }, execFor());
    harness.fake.setStored({ value: PAT2, source: 'file' });
    await tool.execute({ action: 'list', memoryStoreId: MST_A }, execFor());

    expect(harness.fake.spies.resolve).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${PAT}`);
    expect(requests[1]?.headers.get('authorization')).toBe(`Bearer ${PAT2}`);
  });

  it('rejects pre-aborted executions before validation, credentials, or network and forwards in-flight aborts', async () => {
    const actions: Array<Record<string, unknown>> = [
      { action: 'list', memoryStoreId: MST_A },
      { action: 'read', memoryStoreId: MST_A, path: 'notes.txt' },
      { action: 'write', memoryStoreId: MST_A, path: 'notes.txt', content: 'hello' },
      {
        action: 'delete',
        memoryStoreId: MST_A,
        path: 'notes.txt',
        expectedDigest: DIGEST_A,
      },
    ];
    const { fetchImpl, spy } = createRecordingFetch(() =>
      jsonResponse({ data: [], next_cursor: null }),
    );
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const aborted = new AbortController();
    aborted.abort();
    for (const args of [...actions, { action: 'write', memoryStoreId: MST_A, path: 'x' }]) {
      await expectAborted(
        tool.execute(args as never, execFor(aborted.signal)),
        `memory file pre-abort ${String(args.action)}`,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(harness.fake.spies.resolve).not.toHaveBeenCalled();

    for (const args of actions) {
      const controller = new AbortController();
      const { fetchImpl: abortFetch, requests } = createRecordingFetch(
        () =>
          new Promise<Response>((_resolve, reject) => {
            setTimeout(() => controller.abort(), 1);
            const check = () => {
              if (controller.signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
              else setTimeout(check, 1);
            };
            check();
          }),
      );
      const abortHarness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: abortFetch },
      });
      await expectAborted(
        abortHarness.byName
          .get('omnara_memory_files')!
          .execute(args as never, execFor(controller.signal)),
        `memory file in-flight abort ${String(args.action)}`,
      );
      expect(requests[0]?.signal.aborted, String(args.action)).toBe(true);
    }
  });
});

describe('v0.4.0 application/octet-stream UTF-8 text extension fallback', () => {
  function readFetch(body: string | Uint8Array, headers: Record<string, string>) {
    return createRecordingFetch(
      () => new Response(body, { status: 200, headers }),
    );
  }

  it('returns a bounded redacted UTF-8 preview with previewFallback for octet-stream .md files', async () => {
    const body = `# Plan\nsecret ${PAT} ${'x'.repeat(120)}`;
    const { fetchImpl } = readFetch(body, {
      'content-type': 'application/octet-stream',
      'X-Omnara-File-Digest': DIGEST_A,
    });
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 64,
      maxRenderTextChars: 2048,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'docs/dsh-omnara-plan.md' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      action: 'read',
      binary: false,
      contentType: 'application/octet-stream',
      previewFallback: 'extension_utf8',
      digest: DIGEST_A,
      truncated: true,
    });
    expect(typeof result.text).toBe('string');
    expect((result.text as string).length).toBeLessThanOrEqual(64);
    expect(result.text).not.toContain(PAT);
    expect(JSON.stringify(result)).not.toContain(PAT);
    expectSchemaRejectsExtra(tool, result);
    expect(
      validateJsonSchemaValue(tool.output.schema, {
        ...result,
        previewFallback: 'bogus_fallback',
      }).length,
    ).toBeGreaterThan(0);

    const rendered = renderText(tool, { action: 'read' }, result, 2048);
    expect(rendered).toMatch(/Text preview \(extension fallback/i);
    expect(rendered).toMatch(/truncated/i);
    expect(rendered).not.toMatch(/Binary content/i);
    expect(rendered).not.toContain(PAT);
  });

  it('falls back for missing/empty content types and uppercase text extensions', async () => {
    for (const [path, headers] of [
      ['notes.md', { 'X-Omnara-File-Digest': DIGEST_A }],
      ['DATA.JSON', { 'content-type': '', 'X-Omnara-File-Digest': DIGEST_A }],
      ['script.PY', { 'content-type': 'application/octet-stream; charset=binary' }],
    ] as const) {
      const { fetchImpl } = readFetch(new TextEncoder().encode('{"ok":true}\nline2'), headers);
      const harness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;
      const result = (await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, path).toMatchObject({
        action: 'read',
        binary: false,
        previewFallback: 'extension_utf8',
        truncated: false,
      });
      expect(result.text, path).toBe('{"ok":true}\nline2');
    }
  });

  it('keeps NUL-byte, invalid-UTF-8, unknown-extension, and other content types metadata-only', async () => {
    const cases: Array<[string, Uint8Array | string, Record<string, string>]> = [
      ['nul.md', new Uint8Array([0x61, 0x00, 0x62]), { 'content-type': 'application/octet-stream' }],
      ['invalid.md', new Uint8Array([0xff, 0xfe, 0xfd]), { 'content-type': 'application/octet-stream' }],
      ['unknown.bin', new TextEncoder().encode('hello'), { 'content-type': 'application/octet-stream' }],
      ['looks-like.md', new TextEncoder().encode('hello'), { 'content-type': 'image/png' }],
    ];
    for (const [path, body, headers] of cases) {
      const blobText = vi.spyOn(Blob.prototype, 'text');
      const { fetchImpl } = readFetch(body, { ...headers, 'X-Omnara-File-Digest': DIGEST_B });
      const harness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;
      const result = (await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, path).toMatchObject({
        action: 'read',
        binary: true,
        digest: DIGEST_B,
        truncated: false,
      });
      expect('text' in result, path).toBe(false);
      expect('previewFallback' in result, path).toBe(false);
      expect(blobText, path).not.toHaveBeenCalled();
      blobText.mockRestore();
    }
  });

  it('keeps normal text previews free of previewFallback', async () => {
    const { fetchImpl } = readFetch('hello', { 'content-type': 'text/plain' });
    const harness = createMemoryHarness({
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'notes.md' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({ binary: false, text: 'hello' });
    expect('previewFallback' in result).toBe(false);
  });
});

describe('v0.4.0 review round 1: fallback redaction/truncation and extension coverage', () => {
  it('redacts secrets before truncating the extension fallback preview', async () => {
    const body = `${'x'.repeat(55)}${PAT}${'y'.repeat(40)}`;
    const { fetchImpl } = createRecordingFetch(
      () =>
        new Response(body, {
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'X-Omnara-File-Digest': DIGEST_A,
          },
        }),
    );
    const config = Config({
      defaultOrgId: ORG_A,
      defaultProjectId: PROJ_A,
      maxEventTextBytes: 64,
      maxRenderTextChars: 2048,
    });
    const harness = createMemoryHarness({
      config,
      stored: { value: PAT, source: 'env' },
      deps: { fetch: fetchImpl },
    });
    const tool = harness.byName.get('omnara_memory_files')!;
    const result = (await tool.execute(
      { action: 'read', memoryStoreId: MST_A, path: 'plan.md' },
      execFor(),
    )) as Record<string, unknown>;
    validateOutput(tool, result);
    expect(result).toMatchObject({
      binary: false,
      previewFallback: 'extension_utf8',
      truncated: true,
      digest: DIGEST_A,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PAT);
    expect(serialized).not.toContain('omnara_pat_v1_');
    expect(serialized).not.toContain('omnara_');
    expect(result.text as string).toContain('[REDACTED');
    expect(Buffer.byteLength(result.text as string, 'utf8')).toBeLessThanOrEqual(64);
    const rendered = renderText(tool, { action: 'read' }, result, 2048);
    expect(rendered).not.toContain(PAT);
    expect(rendered).not.toContain('omnara_pat_v1_');
  });

  it('covers every required text extension (lower/upper) and near-misses', async () => {
    const extensions = [
      '.md', '.txt', '.json', '.yaml', '.yml', '.ts', '.js', '.mjs', '.py',
      '.csv', '.tsv', '.xml', '.toml', '.html', '.css', '.sh', '.sql',
    ];
    for (const extension of extensions) {
      for (const path of [`file${extension}`, `FILE${extension.toUpperCase()}`]) {
        const { fetchImpl } = createRecordingFetch(
          () =>
            new Response('hello', {
              status: 200,
              headers: { 'content-type': 'application/octet-stream' },
            }),
        );
        const harness = createMemoryHarness({
          stored: { value: PAT, source: 'env' },
          deps: { fetch: fetchImpl },
        });
        const tool = harness.byName.get('omnara_memory_files')!;
        const result = (await tool.execute(
          { action: 'read', memoryStoreId: MST_A, path },
          execFor(),
        )) as Record<string, unknown>;
        validateOutput(tool, result);
        expect(result, path).toMatchObject({
          binary: false,
          previewFallback: 'extension_utf8',
          text: 'hello',
        });
      }
    }
    for (const path of ['file.mdx', 'file.md.bak', 'file.tar.gz', 'file']) {
      const { fetchImpl } = createRecordingFetch(
        () =>
          new Response('hello', {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
      );
      const harness = createMemoryHarness({
        stored: { value: PAT, source: 'env' },
        deps: { fetch: fetchImpl },
      });
      const tool = harness.byName.get('omnara_memory_files')!;
      const result = (await tool.execute(
        { action: 'read', memoryStoreId: MST_A, path },
        execFor(),
      )) as Record<string, unknown>;
      validateOutput(tool, result);
      expect(result, path).toMatchObject({ binary: true, truncated: false });
      expect('text' in result, path).toBe(false);
      expect('previewFallback' in result, path).toBe(false);
    }
  });
});
