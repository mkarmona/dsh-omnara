import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACFG as MOCK_CONFIG,
  AGT as MOCK_AGT,
  AIN as MOCK_AIN,
  APRF as MOCK_PROFILE,
  ART as MOCK_ARTIFACT,
  CREATED,
  INT as MOCK_INTERACTION,
  MCH as MOCK_MACHINE,
  MST as MOCK_MST,
  ORG as MOCK_ORG,
  POOL as MOCK_POOL,
  PROJ as MOCK_PROJ,
  TRN as MOCK_TURN,
  UPDATED,
  agentConfigFixture,
  agentFixture,
  agentInputFixture,
  getAgentResponse,
  interactionFixture,
  launchAgentResponse,
  memoryStoreFixture,
  modelOutputEvent,
  projectsPage,
  usageFixture,
} from './helpers/fuzz.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = join(repoRoot, 'scripts/live-smoke.mjs');
const scriptSource = readFileSync(scriptPath, 'utf8');
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
  files?: string[];
};

const SENTINEL_KEY = 'omnara_pat_v1_DryRunSentinel123456';
const PAT_SENTINEL = 'omnara_pat_v1_TokenValueMustNotPrint123';
const FILE_DIGEST = `sha256:${'a'.repeat(64)}`;
const NETWORK_BLOCK_PRELOAD = `import net from 'node:net';
const mark = (kind) => { process.stderr.write('NETWORK_ATTEMPT:' + kind + '\\n'); throw new Error('network blocked: ' + kind); };
globalThis.fetch = (..._args) => mark('fetch');
net.connect = (..._args) => mark('connect');
`;
const NETWORK_BLOCK_IMPORT = `--import=data:text/javascript,${encodeURIComponent(NETWORK_BLOCK_PRELOAD)}`;

function outputThrowImport(pattern: string): string {
  const source = `const orig = process.stdout.write.bind(process.stdout); process.stdout.write = (chunk, ...args) => { if (String(chunk).includes(${JSON.stringify(pattern)})) { throw new Error('simulated EPIPE'); } return orig(chunk, ...args); };`;
  return `--import=data:text/javascript,${encodeURIComponent(source)}`;
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runScript(
  args: string[],
  env: Record<string, string> = {},
  timeoutMs = 5_000,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: repoRoot,
      env: { PATH: process.env.PATH ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`timeout running ${args.join(' ')}: ${stdout} ${stderr}`));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

async function withRequestCounter<T>(
  run: (apiUrl: string, requests: string[]) => Promise<T>,
): Promise<T> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method ?? 'GET'} ${request.url ?? '/'}`);
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end('{"error":"unexpected network call"}');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('failed to bind loopback test server');
  }
  try {
    return await run(`http://127.0.0.1:${address.port}/v1`, requests);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

interface MockRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  url: string;
  bodyText: string;
}

interface MockReply {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
  stream?: { frames: string[] };
}

async function withMockApi<T>(
  handler: (request: MockRequest) => MockReply,
  run: (apiUrl: string, requests: MockRequest[]) => Promise<T>,
): Promise<T> {
  const requests: MockRequest[] = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      raw += chunk;
    });
    request.on('end', () => {
      const parsed = new URL(request.url ?? '/', 'http://127.0.0.1');
      const record: MockRequest = {
        method: request.method ?? 'GET',
        path: parsed.pathname,
        query: parsed.searchParams,
        url: `${parsed.pathname}${parsed.search}`,
        bodyText: raw,
      };
      requests.push(record);
      const reply = handler(record);
      if (reply.stream !== undefined) {
        response.writeHead(reply.status ?? 200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          ...(reply.headers ?? {}),
        });
        for (const frame of reply.stream.frames) response.write(frame);
        response.end();
        return;
      }
      response.writeHead(reply.status ?? 200, {
        'content-type': 'application/json',
        ...(reply.headers ?? {}),
      });
      if (typeof reply.text === 'string') response.end(reply.text);
      else response.end(JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('failed to bind loopback mock server');
  }
  try {
    return await run(`http://127.0.0.1:${address.port}/v1`, requests);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function readOnlyRoutes(request: MockRequest): MockReply | undefined {
  if (request.path === '/v1/me') {
    return {
      status: 200,
      body: {
        user: { id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa', email: '', display_name: 'Smoke' },
        orgs: [
          {
            id: MOCK_ORG,
            name: 'smoke-org',
            role: 'owner',
            created_at: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    };
  }
  if (request.path === `/v1/orgs/${MOCK_ORG}/projects` && request.method === 'GET') {
    return { status: 200, body: projectsPage() };
  }
  if (request.path === `/v1/orgs/${MOCK_ORG}/machine-pools` && request.method === 'GET') {
    return { status: 200, body: { data: [], next_cursor: null } };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agent-profiles` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: { data: [], next_cursor: null } };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: { data: [], next_cursor: null } };
  }
  if (request.path === '/v1/personal-access-tokens' && request.method === 'GET') {
    return {
      status: 200,
      body: {
        data: [
          {
            id: 'pat_aaaaaaaaaaaaaaaaaaaaaaaaaa',
            user_id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
            name: `smoke token ${PAT_SENTINEL}`,
            token_id: 'pat_display_identifier',
            created_at: CREATED,
            last_used_at: null,
            revoked_at: null,
            // Extra unknown field simulating a server echo; must never be printed.
            token: SENTINEL_KEY,
          },
        ],
        next_cursor: null,
      },
    };
  }
  if (request.path === `/v1/orgs/${MOCK_ORG}/usage` && request.method === 'GET') {
    return { status: 200, body: usageFixture() };
  }
  if (request.path === `/v1/orgs/${MOCK_ORG}/usage/timeseries` && request.method === 'GET') {
    return {
      status: 200,
      body: {
        metric: 'sum_tokens',
        interval: 'day',
        timezone: 'UTC',
        bucket_starts: [CREATED],
        until: UPDATED,
        totals: usageFixture().totals,
        active_agents: 0,
        series: [],
      },
    };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/usage` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: usageFixture() };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/interactions` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: { data: [], next_cursor: null } };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/machines/${MOCK_MACHINE}` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: {
        id: MOCK_MACHINE,
        org_id: MOCK_ORG,
        source_kind: 'byo',
        display_name: 'smoke machine',
        description: '',
        provider: 'byo',
        lifecycle_state: 'active',
        connection_state: 'online',
        last_observed_at: UPDATED,
        cwd: '/workspace',
        env: {},
        secret_env: {},
        lifecycle_reason_code: 'none',
        lifecycle_reason_message: '',
        next_reconcile_after: null,
        provision_attempts: 0,
        delete_attempts: 0,
        metadata: {},
        deleted_at: null,
        created_at: CREATED,
        updated_at: UPDATED,
      },
    };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/machine-pools/${MOCK_POOL}` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: {
        id: MOCK_POOL,
        org_id: MOCK_ORG,
        name: 'smoke pool',
        management_kind: 'tenant',
        description: '',
        provider: 'docker',
        default_machine_cpu: null,
        default_machine_memory_mb: null,
        default_machine_env: {},
        default_machine_secret_env: {},
        default_machine_provider_options: {},
        default_cwd: '/workspace',
        provider_config: {},
        runtime_protection_enabled: false,
        max_total_machines: 10,
        max_total_cpu: null,
        max_total_memory_mb: null,
        min_machine_cpu: null,
        min_machine_memory_mb: null,
        max_machine_cpu: null,
        max_machine_memory_mb: null,
        delete_after_idle_minutes: null,
        metadata: {},
        created_at: CREATED,
        updated_at: UPDATED,
      },
    };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/machine-pools/check-connection` &&
    request.method === 'POST'
  ) {
    return { status: 204, text: '' };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agent-configs/${MOCK_CONFIG}` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: agentConfigFixture() };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: { ...getAgentResponse(), agent: { ...agentFixture(), current_config_id: MOCK_CONFIG } },
    };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: {
        data: [modelOutputEvent(2, 'smoke event')],
        has_more: false,
        next_after_sequence: 2,
        next_before_sequence: null,
      },
    };
  }
  if (
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/turns` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: {
        data: [
          {
            id: MOCK_TURN,
            agent_id: MOCK_AGT,
            turn_sequence: 1,
            event_count: 1,
            opening_events: [],
            latest_event: modelOutputEvent(2, 'smoke event'),
            started_at: CREATED,
            updated_at: UPDATED,
          },
        ],
        next_before_turn_sequence: null,
      },
    };
  }
  if (
    request.path ===
      `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/turns/${MOCK_TURN}/trace` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: { resourceSpans: [{ scopeSpans: [{ spans: [{}, {}] }] }] },
    };
  }
  if (
    request.path ===
      `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/backlog` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: { data: [agentInputFixture()], next_cursor: null } };
  }
  if (
    request.path ===
      `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/interactions` &&
    request.method === 'GET'
  ) {
    return { status: 200, body: { data: [], next_cursor: null } };
  }
  if (
    request.path ===
      `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/artifacts/${MOCK_ARTIFACT}` &&
    request.method === 'GET'
  ) {
    return {
      status: 200,
      body: {
        id: MOCK_ARTIFACT,
        org_id: MOCK_ORG,
        project_id: MOCK_PROJ,
        agent_id: MOCK_AGT,
        content_type: 'text/plain',
        filename: 'smoke.txt',
        digest: FILE_DIGEST,
        size_bytes: 5,
        created_at: CREATED,
      },
    };
  }
  return undefined;
}

function mutationRoutes(request: MockRequest): MockReply | undefined {
  const readOnly = readOnlyRoutes(request);
  if (readOnly !== undefined) return readOnly;
  if (
    request.method === 'POST' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents`
  ) {
    return { status: 201, body: launchAgentResponse() };
  }
  if (
    request.method === 'POST' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
  ) {
    return { status: 201, body: { agent_input: agentInputFixture() } };
  }
  if (
    request.method === 'POST' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/archive`
  ) {
    return { status: 200, body: { agent: agentFixture() } };
  }
  if (
    request.method === 'POST' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
  ) {
    return { status: 201, body: memoryStoreFixture() };
  }
  if (
    request.method === 'PATCH' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
  ) {
    return { status: 200, body: memoryStoreFixture() };
  }
  if (
    request.path ===
    `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}/file`
  ) {
    if (request.method === 'GET') {
      return {
        status: 200,
        text: 'éé',
        headers: { 'content-type': 'text/plain', 'X-Omnara-File-Digest': FILE_DIGEST },
      };
    }
    if (request.method === 'DELETE') return { status: 204, text: '' };
    return { status: 200, body: { path: 'live-smoke.txt', digest: FILE_DIGEST } };
  }
  if (
    request.method === 'DELETE' &&
    request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
  ) {
    return { status: 204, text: '' };
  }
  return undefined;
}

describe('manual live-smoke script', () => {
  it('is an ESM script with no hardcoded tokens, no direct network/file I/O, and no side-effect fs calls', () => {
    expect(scriptSource).toContain('#!');
    expect(scriptSource).toContain('createOmnaraClient');
    expect(scriptSource).toContain('bearerToken');
    expect(scriptSource).toContain('OMNARA_API_KEY');
    expect(scriptSource).not.toMatch(/omnara_(?:pat|org)_v1_[A-Za-z0-9._~+=\/%-]+/);
    expect(scriptSource).not.toMatch(/\b(?:api[_-]?key|token|secret)\s*[:=]\s*['"][^'"]{8,}['"]/i);
    expect(scriptSource).not.toMatch(/\bfetch\s*\(/);
    expect(scriptSource).not.toMatch(
      /\bfrom\s+['"](?:node:)?(?:fs|fs\/promises|child_process|http|https|http2|net)['"]/,
    );
    expect(scriptSource).not.toMatch(
      /\bimport\s*\(\s*['"](?:node:)?(?:fs|fs\/promises|child_process|http|https|http2|net)['"]\s*\)/,
    );
    for (const forbidden of [
      'openSync',
      'writeSync',
      'writeFileSync',
      'appendFileSync',
      'rmSync',
      'unlinkSync',
      'readFileSync',
      'mkdirSync',
      'createWriteStream',
      'createReadStream',
      'execFileSync',
      'spawnSync',
      'spawn(',
      'fetch(',
    ]) {
      expect(scriptSource, `script must not contain ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('is excluded from the npm package files whitelist', () => {
    expect(pkg.files ?? []).not.toContain('scripts');
    expect(pkg.files ?? []).not.toContain('scripts/live-smoke.mjs');
    expect(pkg.files ?? []).not.toContain('./scripts');
    expect(pkg.files ?? []).not.toContain('tsconfig.scripts.json');
  });

  it('prints the guided checklist and exits 0 for default, --help, and --dry-run with zero network calls', async () => {
    await withRequestCounter(async (apiUrl, requests) => {
      for (const args of [
        [],
        ['--help'],
        ['--dry-run'],
        ['--dry-run', '--allow-mutations'],
        ['--allow-mutations'],
      ]) {
        const result = await runScript(args, {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          NODE_OPTIONS: NETWORK_BLOCK_IMPORT,
        });
        expect(result.status, args.join(' ')).toBe(0);
        const output = `${result.stdout}\n${result.stderr}`;
        for (const expected of [
          '--help',
          '-h',
          '--dry-run',
          '--live',
          '--allow-mutations',
          'OMNARA_API_KEY',
          'OMNARA_API_URL',
          'OMNARA_ORG_ID',
          'OMNARA_PROJECT_ID',
          'OMNARA_AGENT_ID',
          'OMNARA_ARTIFACT_ID',
          'OMNARA_PROFILE_ID',
          'OMNARA_SMOKE_MESSAGE',
          'OMNARA_TURN_ID',
          'OMNARA_AGENT_CONFIG_ID',
          'OMNARA_MACHINE_ID',
          'OMNARA_MACHINE_POOL_ID',
          'OMNARA_MACHINE_PROVIDER',
          'OMNARA_MACHINE_PROVIDER_SECRET_ID',
          'OMNARA_INTERACTION_ID',
          'OMNARA_INTERACTION_OPTION_INDEX',
          'auth_status',
          'list_projects',
          'list_resources',
          'list_agents',
          'timeline',
          'artifact',
          'timeline_event',
          'timeline_trace',
          'backlog_list',
          'tokens_list',
          'agent_config_get',
          'usage_org',
          'usage_project',
          'usage_timeseries',
          'machine_get',
          'machine_pool_get',
          'machine_pool_check',
          'interactions_project',
          'interactions_agent',
          'sse_probe',
          'stream_deltas: false',
          'launch',
          'send',
          'schedule',
          'schedule_cancel',
          'resolve_interaction',
          'watch',
          'wait',
          'archive',
          'memory_create',
          'memory_write',
          'memory_read',
          'memory_delete',
          'logout',
          'bounded',
          'time-limited',
          'org context via OMNARA_ORG_ID or sole-org inference',
          'cannot be undone',
          'manual-only',
          'no hardcoded tokens',
          'zero network calls',
          'UNVERIFIED',
          'spend model tokens',
          'change account state',
          'archives any agent it launches',
          'try/finally',
          'Ctrl-C',
          'when the API returns a digest',
          'cleanup failures are reported',
          'docs/ci',
          'Never writes local files or credentials',
        ]) {
          expect(output, `${args.join(' ')} must list ${expected}`).toContain(expected);
        }
        expect(output, 'never echo the API key').not.toContain(SENTINEL_KEY);
        expect(output, `${args.join(' ')} must not attempt network`).not.toContain(
          'NETWORK_ATTEMPT',
        );
      }
      expect(requests).toEqual([]);
    });
  });

  it('rejects unknown flags with a nonzero exit and no network call', async () => {
    await withRequestCounter(async (apiUrl, requests) => {
      const result = await runScript(['--bogus'], {
        OMNARA_API_KEY: SENTINEL_KEY,
        OMNARA_API_URL: apiUrl,
      });
      expect(result.status).not.toBe(0);
      const output = `${result.stdout}\n${result.stderr}`;
      expect(output).toMatch(/unknown option/i);
      expect(output).toContain('--help');
      expect(output).not.toContain(SENTINEL_KEY);
      expect(requests).toEqual([]);
    });
  });

  it('fails --live without OMNARA_API_KEY, names the env var, never echoes tokens, and makes no network call', async () => {
    await withRequestCounter(async (apiUrl, requests) => {
      for (const args of [['--live'], ['--live', '--allow-mutations']]) {
        const result = await runScript(args, {
          OMNARA_API_URL: apiUrl,
        });
        expect(result.status, args.join(' ')).not.toBe(0);
        const output = `${result.stdout}\n${result.stderr}`;
        expect(output).toContain('OMNARA_API_KEY');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(output).toMatch(/required/i);
      }
      expect(requests).toEqual([]);
    });
  });

  it('rejects non-loopback plain-http OMNARA_API_URL before creating a client or calling the network', async () => {
    await withRequestCounter(async (_apiUrl, requests) => {
      const result = await runScript(['--live'], {
        OMNARA_API_KEY: SENTINEL_KEY,
        OMNARA_API_URL: 'http://api.omnara.example/v1',
      });
      expect(result.status).not.toBe(0);
      const output = `${result.stdout}\n${result.stderr}`;
      expect(output).toMatch(/https/i);
      expect(output).not.toContain(SENTINEL_KEY);
      expect(requests).toEqual([]);
    });
  });

  it('runs --live read-only checks against a loopback mock and exits 1 on HTTP 401/500 with redacted output and only GET requests', async () => {
    for (const status of [401, 500]) {
      await withMockApi(
        () => ({
          status,
          body: { error: `server failed ${SENTINEL_KEY}`, code: 'internal_error' },
          headers: { 'retry-after': '120' },
        }),
        async (apiUrl, requests) => {
          const result = await runScript(['--live'], {
            OMNARA_API_KEY: SENTINEL_KEY,
            OMNARA_API_URL: apiUrl,
          });
          expect(result.status, `status ${status}`).toBe(1);
          const output = `${result.stdout}\n${result.stderr}`;
          expect(output).toContain('Read-only smoke checks (--live):');
          expect(output).toContain('FAIL auth_status');
          expect(output).toMatch(/Live smoke summary: 0 passed, 2 failed/);
          expect(output).not.toContain(SENTINEL_KEY);
          expect(requests.length).toBeGreaterThan(0);
          expect(requests.every((request) => request.method === 'GET')).toBe(true);
        },
      );
    }
  });

  it('runs --live read-only smoke successfully with only GET requests', async () => {
    await withMockApi(
      (request) => readOnlyRoutes(request) ?? { status: 404, body: { error: 'unexpected' } },
      async (apiUrl, requests) => {
        const result = await runScript(['--live'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_PROFILE_ID: MOCK_PROFILE,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        expect(output).toContain('PASS auth_status');
        expect(output).toContain('PASS list_projects');
        expect(output).toContain('PASS list_resources');
        expect(output).toContain('PASS list_agents');
        expect(output).toContain('PASS tokens_list — 1 personal access token(s) listed');
        expect(output).toContain('token values never printed');
        expect(output).toContain('PASS usage_org — model_calls=3');
        expect(output).toContain('PASS usage_project — model_calls=3');
        expect(output).toContain('PASS usage_timeseries — buckets=1 series=0');
        expect(output).toContain('PASS interactions_project — 0 interaction(s)');
        expect(output).toContain('SKIP timeline_event — set OMNARA_AGENT_ID');
        expect(output).toContain('SKIP timeline_trace — set OMNARA_AGENT_ID');
        expect(output).toContain('SKIP backlog_list — set OMNARA_AGENT_ID');
        expect(output).toContain('SKIP agent_config_get — set OMNARA_AGENT_ID');
        expect(output).toContain('SKIP machine_get');
        expect(output).toContain('SKIP sse_probe — set OMNARA_AGENT_ID');
        expect(output).not.toContain(PAT_SENTINEL);
        expect(output).toMatch(/Live smoke summary: 9 passed, 0 failed/);
        expect(output).not.toContain(SENTINEL_KEY);
        expect(requests.length).toBeGreaterThan(0);
        expect(requests.every((request) => request.method === 'GET')).toBe(true);
      },
    );
  });

  it('issues mutation requests only when --live --allow-mutations is explicitly passed', async () => {
    await withMockApi(
      (request) => mutationRoutes(request) ?? { status: 404, body: { error: 'unexpected' } },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_PROFILE_ID: MOCK_PROFILE,
          OMNARA_SMOKE_MESSAGE: 'smoke ping',
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        for (const step of [
          'PASS auth_status',
          'PASS launch',
          'PASS send',
          'PASS archive',
          'PASS memory_create',
          'PASS memory_update',
          'PASS memory_write',
          'PASS memory_read',
          'PASS memory_delete',
          'PASS memory_delete_store',
        ]) {
          expect(output, `missing ${step}`).toContain(step);
        }
        expect(output).toContain('PASS memory_read — bytes=4');
        expect(output).not.toContain(SENTINEL_KEY);
        const postPaths = requests
          .filter((request) => request.method === 'POST')
          .map((request) => request.path);
        expect(postPaths).toContain(`/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents`);
        expect(postPaths).toContain(`/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`);
        const deletedFile = requests.find(
          (request) =>
            request.method === 'DELETE' &&
            request.path ===
              `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}/file`,
        );
        expect(deletedFile?.query.get('expected_digest')).toBe(FILE_DIGEST);
        expect(
          requests.some(
            (request) =>
              request.method === 'DELETE' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`,
          ),
        ).toBe(true);
      },
    );
  });

  it('redacts SDK validation errors that embed a token sentinel from an invalid /me body', async () => {
    await withMockApi(
      () => ({
        status: 200,
        body: {
          user: {
            id: 'usr_aaaaaaaaaaaaaaaaaaaaaaaaaa',
            email: '',
            display_name: { leaked: SENTINEL_KEY },
          },
          orgs: [],
        },
      }),
      async (apiUrl, requests) => {
        const result = await runScript(['--live'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).toBe(1);
        expect(output).toContain('FAIL auth_status');
        expect(output).toContain('[REDACTED]');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(requests.length).toBeGreaterThan(0);
      },
    );
  });

  it('rejects invalid or credential-bearing OMNARA_API_URL values with specific errors, exit 2, and no network call', async () => {
    await withMockApi(
      () => ({ status: 500, body: { error: 'unexpected' } }),
      async (_apiUrl, requests) => {
        for (const [badUrl, expected] of [
          ['not-a-url', /not a valid URL/i],
          ['https://user:pass@api.omnara.example/v1', /must not embed credentials/i],
          ['http://user:pass@api.omnara.example/v1', /must not embed credentials/i],
          ['ftp://api.omnara.example/v1', /must use https/i],
          ['file:///etc/passwd', /must use https/i],
        ] as const) {
          const result = await runScript(['--live'], {
            OMNARA_API_KEY: SENTINEL_KEY,
            OMNARA_API_URL: badUrl,
            NODE_OPTIONS: NETWORK_BLOCK_IMPORT,
          });
          expect(result.status, badUrl).toBe(2);
          const output = `${result.stdout}\n${result.stderr}`;
          expect(output, badUrl).toMatch(expected);
          expect(output, badUrl).not.toContain(SENTINEL_KEY);
          expect(output, badUrl).not.toContain('NETWORK_ATTEMPT');
        }
        expect(requests).toEqual([]);
      },
    );
  });

  it('archives a launched smoke agent in try/finally even when send fails', async () => {
    await withMockApi(
      (request) => {
        const readOnly = readOnlyRoutes(request);
        if (readOnly !== undefined) return readOnly;
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents`
        ) {
          return { status: 201, body: launchAgentResponse() };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
        ) {
          return {
            status: 500,
            body: { error: 'send failed' },
            headers: { 'retry-after': '120' },
          };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/archive`
        ) {
          return { status: 200, body: { agent: agentFixture() } };
        }
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
        ) {
          return { status: 403, body: { error: 'memory smoke skipped' } };
        }
        return { status: 404, body: { error: `unexpected ${request.method} ${request.path}` } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_PROFILE_ID: MOCK_PROFILE,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain('PASS launch');
        expect(output).toContain('FAIL send');
        expect(output).toContain('PASS archive');
        expect(output).not.toContain(SENTINEL_KEY);
        const inputIndex = requests.findIndex((request) =>
          request.path.endsWith(`/agents/${MOCK_AGT}/inputs`),
        );
        const archiveIndex = requests.findIndex((request) =>
          request.path.endsWith(`/agents/${MOCK_AGT}/archive`),
        );
        expect(inputIndex).toBeGreaterThan(-1);
        expect(archiveIndex).toBeGreaterThan(inputIndex);
        expect(requests[archiveIndex]?.method).toBe('POST');
      },
    );
  });

  it('archives a launched smoke agent in try/finally even when reporting the send failure throws', async () => {
    await withMockApi(
      (request) => {
        const readOnly = readOnlyRoutes(request);
        if (readOnly !== undefined) return readOnly;
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents`
        ) {
          return { status: 201, body: launchAgentResponse() };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
        ) {
          return {
            status: 500,
            body: { error: 'send failed' },
            headers: { 'retry-after': '120' },
          };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/archive`
        ) {
          return { status: 200, body: { agent: agentFixture() } };
        }
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
        ) {
          return { status: 403, body: { error: 'memory smoke skipped' } };
        }
        return { status: 404, body: { error: `unexpected ${request.method} ${request.path}` } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_PROFILE_ID: MOCK_PROFILE,
          NODE_OPTIONS: outputThrowImport('FAIL send'),
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain('PASS launch');
        expect(output).toContain('PASS archive');
        expect(output).toContain('Live smoke failed unexpectedly');
        expect(output).not.toContain(SENTINEL_KEY);
        const inputIndex = requests.findIndex((request) =>
          request.path.endsWith(`/agents/${MOCK_AGT}/inputs`),
        );
        const archiveIndex = requests.findIndex((request) =>
          request.path.endsWith(`/agents/${MOCK_AGT}/archive`),
        );
        expect(inputIndex).toBeGreaterThan(-1);
        expect(archiveIndex).toBeGreaterThan(inputIndex);
      },
    );
  });

  it('deletes the memory store in try/finally even when reporting the memory failure throws', async () => {
    await withMockApi(
      (request) => {
        const readOnly = readOnlyRoutes(request);
        if (readOnly !== undefined) return readOnly;
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
        ) {
          return { status: 201, body: memoryStoreFixture() };
        }
        if (
          request.method === 'PATCH' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return { status: 200, body: memoryStoreFixture() };
        }
        if (
          request.path ===
          `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}/file`
        ) {
          if (request.method === 'GET') {
            return { status: 404, body: { error: 'file missing' } };
          }
          return {
            status: 500,
            body: { error: 'write failed' },
            headers: { 'retry-after': '120' },
          };
        }
        if (
          request.method === 'DELETE' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return { status: 204, text: '' };
        }
        return { status: 404, body: { error: `unexpected ${request.method} ${request.path}` } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          NODE_OPTIONS: outputThrowImport('FAIL memory_write'),
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain('PASS memory_create');
        expect(output).toContain('PASS memory_delete_store');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(
          requests.some(
            (request) =>
              request.method === 'DELETE' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`,
          ),
        ).toBe(true);
      },
    );
  });

  it('still deletes the memory store when reporting a failed file delete throws', async () => {
    await withMockApi(
      (request) => {
        const readOnly = readOnlyRoutes(request);
        if (readOnly !== undefined) return readOnly;
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
        ) {
          return { status: 201, body: memoryStoreFixture() };
        }
        if (
          request.method === 'PATCH' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return { status: 200, body: memoryStoreFixture() };
        }
        if (
          request.path ===
          `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}/file`
        ) {
          if (request.method === 'GET') {
            return {
              status: 200,
              text: 'smoke file',
              headers: { 'content-type': 'text/plain', 'X-Omnara-File-Digest': FILE_DIGEST },
            };
          }
          if (request.method === 'DELETE') {
            return {
              status: 500,
              body: { error: 'file delete failed' },
              headers: { 'retry-after': '120' },
            };
          }
          return { status: 200, body: { path: 'live-smoke.txt', digest: FILE_DIGEST } };
        }
        if (
          request.method === 'DELETE' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return { status: 204, text: '' };
        }
        return { status: 404, body: { error: `unexpected ${request.method} ${request.path}` } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          NODE_OPTIONS: outputThrowImport('FAIL memory_delete'),
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain('PASS memory_write');
        expect(output).toContain('PASS memory_read');
        expect(output).toContain('PASS memory_delete_store');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(
          requests.some(
            (request) =>
              request.method === 'DELETE' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`,
          ),
        ).toBe(true);
      },
    );
  });

  it('deletes the memory store in try/finally when a memory step fails and reports cleanup failures non-fatally', async () => {
    await withMockApi(
      (request) => {
        const readOnly = readOnlyRoutes(request);
        if (readOnly !== undefined) return readOnly;
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores`
        ) {
          return { status: 201, body: memoryStoreFixture() };
        }
        if (
          request.method === 'PATCH' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return { status: 200, body: memoryStoreFixture() };
        }
        if (
          request.path ===
          `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}/file`
        ) {
          if (request.method === 'GET') {
            return { status: 404, body: { error: 'file missing' } };
          }
          return {
            status: 500,
            body: { error: 'write failed' },
            headers: { 'retry-after': '120' },
          };
        }
        if (
          request.method === 'DELETE' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`
        ) {
          return {
            status: 500,
            body: { error: 'delete failed' },
            headers: { 'retry-after': '120' },
          };
        }
        return { status: 404, body: { error: `unexpected ${request.method} ${request.path}` } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain('PASS memory_create');
        expect(output).toContain('FAIL memory_write');
        expect(output).toContain('SKIP memory_delete');
        expect(output).toMatch(/no sha256 digest was returned for live-smoke\.txt/i);
        expect(output).toContain(
          `the file may remain until memory store ${MOCK_MST} is deleted`,
        );
        expect(output).toContain('delete live-smoke.txt manually if it persists');
        expect(output).not.toContain('delete the file and store manually');
        expect(output).toContain('FAIL memory_delete_store');
        expect(output).toContain(`cleanup: delete memory store ${MOCK_MST} manually`);
        expect(output).toMatch(/Live smoke summary:/);
        expect(output).not.toContain(SENTINEL_KEY);
        expect(
          requests.some(
            (request) =>
              request.method === 'DELETE' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/memory-stores/${MOCK_MST}`,
          ),
        ).toBe(true);
      },
    );
  });

  it('runs extended v0.5.0–v0.8.0 read-only checks with token redaction and a bounded SSE probe', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        return readOnlyRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
          OMNARA_ARTIFACT_ID: MOCK_ARTIFACT,
          OMNARA_TURN_ID: MOCK_TURN,
          OMNARA_AGENT_CONFIG_ID: MOCK_CONFIG,
          OMNARA_MACHINE_ID: MOCK_MACHINE,
          OMNARA_MACHINE_POOL_ID: MOCK_POOL,
          OMNARA_MACHINE_PROVIDER: 'docker',
          OMNARA_MACHINE_PROVIDER_SECRET_ID: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        for (const expected of [
          'PASS timeline — 1 event(s)',
          `PASS artifact — artifactId=${MOCK_ARTIFACT}`,
          'PASS timeline_event — event sequence=2 (view: "event")',
          `PASS timeline_trace — turnId=${MOCK_TURN} spans=2 (view: "trace")`,
          'PASS backlog_list — 1 queued input(s)',
          'PASS tokens_list — 1 personal access token(s) listed (metadata/count only; token values never printed)',
          `PASS agent_config_get — agentConfigId=${MOCK_CONFIG}`,
          'PASS usage_org — model_calls=3',
          'PASS usage_project — model_calls=3',
          'PASS usage_timeseries — buckets=1 series=0',
          `PASS machine_get — machineId=${MOCK_MACHINE} lifecycle=active`,
          `PASS machine_pool_get — poolId=${MOCK_POOL} provider=docker`,
          'PASS machine_pool_check — provider=docker connected=true',
          'PASS interactions_project — 0 interaction(s)',
          'PASS interactions_agent — 0 interaction(s)',
          'PASS sse_probe — stream_deltas=false connected=true frames=1',
        ]) {
          expect(output, `missing ${expected}`).toContain(expected);
        }
        expect(output).toMatch(/Live smoke summary: 20 passed, 0 failed/);
        expect(output).not.toContain(SENTINEL_KEY);
        expect(output).not.toContain(PAT_SENTINEL);
        expect(output).not.toContain('pat_display_identifier');
        const postRequests = requests.filter((request) => request.method === 'POST');
        expect(postRequests.map((request) => request.path)).toEqual([
          `/v1/orgs/${MOCK_ORG}/machine-pools/check-connection`,
        ]);
        expect(JSON.parse(postRequests[0]?.bodyText ?? '{}')).toEqual({
          provider: 'docker',
          provider_auth_secret_id: 'sec_aaaaaaaaaaaaaaaaaaaaaaaaaa',
        });
        const streamRequest = requests.find((request) => request.path === streamPath);
        expect(streamRequest?.query.get('stream_deltas')).toBe('false');
        expect(requests.some((request) => request.path.endsWith('/archive'))).toBe(false);
        expect(requests.some((request) => request.path.endsWith('/inputs'))).toBe(false);
      },
    );
  });

  it('guided-skips missing event/turn/config/machine IDs with actionable env hints', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        if (
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events` &&
          request.method === 'GET'
        ) {
          return {
            status: 200,
            body: { data: [], has_more: false, next_after_sequence: 0, next_before_sequence: null },
          };
        }
        if (
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/turns` &&
          request.method === 'GET'
        ) {
          return { status: 200, body: { data: [], next_before_turn_sequence: null } };
        }
        if (
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}` &&
          request.method === 'GET'
        ) {
          return { status: 200, body: getAgentResponse() };
        }
        return readOnlyRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl) => {
        const result = await runScript(['--live'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        for (const expected of [
          'SKIP timeline_event — no saved events available for this agent',
          'SKIP timeline_trace — no turns available for this agent; set OMNARA_TURN_ID to read a turn trace',
          'SKIP agent_config_get — agent has no current_config_id; set OMNARA_AGENT_CONFIG_ID to read a config',
          'SKIP machine_get — set OMNARA_MACHINE_ID to read machine metadata',
          'SKIP machine_pool_get — set OMNARA_MACHINE_POOL_ID to read machine pool metadata',
          'SKIP machine_pool_check — set OMNARA_MACHINE_PROVIDER and OMNARA_MACHINE_PROVIDER_SECRET_ID to run the read-only machine pool connection check',
          'PASS timeline — 0 event(s)',
          'PASS backlog_list',
          'PASS interactions_agent',
          'PASS sse_probe',
        ]) {
          expect(output, `missing ${expected}`).toContain(expected);
        }
        expect(output).not.toContain(SENTINEL_KEY);
      },
    );
  });

  it('does not run schedule/backlog/resolve mutations without --allow-mutations', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        return readOnlyRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
          OMNARA_INTERACTION_ID: MOCK_INTERACTION,
          OMNARA_INTERACTION_OPTION_INDEX: '0',
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        expect(output).not.toContain('PASS schedule');
        expect(output).not.toContain('PASS schedule_cancel');
        expect(output).not.toContain('PASS resolve_interaction');
        expect(output).not.toContain('WARNING: --allow-mutations is enabled.');
        expect(requests.every((request) => request.method === 'GET')).toBe(true);
        expect(requests.some((request) => request.path.endsWith('/inputs'))).toBe(false);
        expect(requests.some((request) => request.path.endsWith('/resolve'))).toBe(false);
        expect(output).not.toContain(SENTINEL_KEY);
      },
    );
  });

  it('runs schedule/cancel backlog and resolve_interaction mutations only under --allow-mutations with try/finally cleanup', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
        ) {
          return {
            status: 201,
            body: {
              agent_input: {
                ...agentInputFixture(),
                id: MOCK_AIN,
                state: 'scheduled',
                scheduled_for: '2026-01-01T01:00:00.000Z',
              },
            },
          };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`
        ) {
          return { status: 200, body: { ok: true } };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/interactions/${MOCK_INTERACTION}/resolve`
        ) {
          return {
            status: 200,
            body: interactionFixture({
              id: MOCK_INTERACTION,
              state: 'resolved',
              resolution: { answers: [{ option_indices: [2] }] },
              resolved_at: UPDATED,
            }),
          };
        }
        return mutationRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
          OMNARA_INTERACTION_ID: MOCK_INTERACTION,
          OMNARA_INTERACTION_OPTION_INDEX: '2',
          OMNARA_SMOKE_MESSAGE: 'scheduled smoke message',
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status, output).toBe(0);
        for (const expected of [
          'WARNING: --allow-mutations is enabled.',
          'creates a scheduled input',
          'OMNARA_INTERACTION_ID',
          'cannot be undone',
          `PASS schedule — inputId=${MOCK_AIN} scheduledFor=`,
          `PASS schedule_cancel — canceled scheduled input ${MOCK_AIN}`,
          `PASS resolve_interaction — interactionId=${MOCK_INTERACTION} state=resolved`,
          'PASS memory_delete_store',
        ]) {
          expect(output, `missing ${expected}`).toContain(expected);
        }
        expect(output).not.toContain(SENTINEL_KEY);
        const inputPost = requests.find(
          (request) =>
            request.method === 'POST' &&
            request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`,
        );
        expect(inputPost).toBeDefined();
        const inputBody = JSON.parse(inputPost?.bodyText ?? '{}') as {
          content_blocks?: Array<{ type?: string; text?: string }>;
          scheduled_for?: string;
        };
        expect(inputBody.content_blocks).toEqual([
          { type: 'text', text: 'scheduled smoke message' },
        ]);
        expect(Number.isNaN(Date.parse(inputBody.scheduled_for ?? ''))).toBe(false);
        expect(Date.parse(inputBody.scheduled_for ?? '')).toBeGreaterThan(Date.now());
        const cancelPost = requests.find(
          (request) =>
            request.method === 'POST' &&
            request.path ===
              `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`,
        );
        expect(cancelPost).toBeDefined();
        const resolvePost = requests.find(
          (request) =>
            request.method === 'POST' &&
            request.path ===
              `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/interactions/${MOCK_INTERACTION}/resolve`,
        );
        expect(resolvePost).toBeDefined();
        expect(JSON.parse(resolvePost?.bodyText ?? '{}')).toEqual({
          answers: [{ option_indices: [2] }],
        });
        const inputIndex = requests.indexOf(inputPost as MockRequest);
        const cancelIndex = requests.indexOf(cancelPost as MockRequest);
        const resolveIndex = requests.indexOf(resolvePost as MockRequest);
        expect(cancelIndex).toBeGreaterThan(inputIndex);
        expect(resolveIndex).toBeGreaterThan(cancelIndex);
      },
    );
  });

  it('reports schedule cleanup failures non-fatally with manual cleanup hints', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
        ) {
          return {
            status: 201,
            body: {
              agent_input: { ...agentInputFixture(), id: MOCK_AIN, state: 'scheduled' },
            },
          };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`
        ) {
          return {
            status: 500,
            body: { error: 'cancel failed' },
            headers: { 'retry-after': '120' },
          };
        }
        return mutationRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain(`PASS schedule — inputId=${MOCK_AIN}`);
        expect(output).toContain('FAIL schedule_cancel —');
        expect(output).toContain('cleanup will retry in finally');
        expect(output).toContain(`FAIL schedule_cleanup —`);
        expect(output).toContain(
          `cleanup: cancel scheduled input ${MOCK_AIN} manually via omnara_agent_backlog action "cancel"`,
        );
        expect(output).toContain('Live smoke summary:');
        expect(output).toContain('PASS memory_delete_store');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(
          requests.filter(
            (request) =>
              request.method === 'POST' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`,
          ),
        ).toHaveLength(2);
      },
    );
  });

  it('runs schedule cleanup in try/finally even when reporting PASS schedule throws', async () => {
    const streamPath = `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/events/stream`;
    await withMockApi(
      (request) => {
        if (request.path === streamPath && request.method === 'GET') {
          return {
            status: 200,
            stream: { frames: [`data: ${JSON.stringify(modelOutputEvent(2, 'stream smoke'))}\n\n`] },
          };
        }
        if (
          request.method === 'POST' &&
          request.path === `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs`
        ) {
          return {
            status: 201,
            body: {
              agent_input: { ...agentInputFixture(), id: MOCK_AIN, state: 'scheduled' },
            },
          };
        }
        if (
          request.method === 'POST' &&
          request.path ===
            `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`
        ) {
          return { status: 200, body: { ok: true } };
        }
        return mutationRoutes(request) ?? { status: 404, body: { error: 'unexpected' } };
      },
      async (apiUrl, requests) => {
        const result = await runScript(['--live', '--allow-mutations'], {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
          OMNARA_ORG_ID: MOCK_ORG,
          OMNARA_PROJECT_ID: MOCK_PROJ,
          OMNARA_AGENT_ID: MOCK_AGT,
          NODE_OPTIONS: outputThrowImport('PASS schedule —'),
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.status).not.toBe(0);
        expect(output).toContain(`PASS schedule_cleanup — cleanup canceled scheduled input ${MOCK_AIN}`);
        expect(output).toContain('Live smoke failed unexpectedly');
        expect(output).not.toContain(SENTINEL_KEY);
        expect(
          requests.some(
            (request) =>
              request.method === 'POST' &&
              request.path ===
                `/v1/orgs/${MOCK_ORG}/projects/${MOCK_PROJ}/agents/${MOCK_AGT}/inputs/${MOCK_AIN}/cancel`,
          ),
        ).toBe(true);
      },
    );
  });

  it('deliberately skips the B4 SDK gate and duplicates no SDK version or artifact endpoints', () => {
    expect(scriptSource).not.toContain('0.1.67');
    expect(scriptSource).not.toContain('B4_MEDIA_REF_GATE');
    expect(scriptSource).not.toContain('listArtifacts');
    expect(scriptSource).not.toContain('uploadArtifact');
    expect(scriptSource).not.toContain('deleteArtifact');
    expect(scriptSource).not.toMatch(/media_ref/);
    expect(scriptSource).toContain('tests/sdk-drift.test.ts');
  });

  it('pins the default API URL and the UNVERIFIED live-API marker', () => {
    expect(scriptSource).toContain('https://api.omnara.com/v1');
    expect(scriptSource).toMatch(/UNVERIFIED/);
  });
});
