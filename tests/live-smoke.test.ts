import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = join(repoRoot, 'scripts/live-smoke.mjs');
const scriptSource = readFileSync(scriptPath, 'utf8');
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
  files?: string[];
};

const SENTINEL_KEY = 'omnara_pat_v1_DryRunSentinel123456';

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

describe('manual live-smoke script', () => {
  it('is an ESM script with no hardcoded tokens, no local file/credential writes, and no fs/child_process imports', () => {
    expect(scriptSource).toContain('#!');
    expect(scriptSource).toContain('createOmnaraClient');
    expect(scriptSource).toContain('bearerToken');
    expect(scriptSource).toContain('OMNARA_API_KEY');
    expect(scriptSource).not.toMatch(/omnara_(?:pat|org)_v1_[A-Za-z0-9._~+=\/%-]+/);
    expect(scriptSource).not.toMatch(/\b(?:api[_-]?key|token|secret)\s*[:=]\s*['"][^'"]{8,}['"]/i);
    expect(scriptSource).not.toMatch(/\bfrom\s+['"](?:node:)?(?:fs|fs\/promises|child_process)['"]/);
    expect(scriptSource).not.toMatch(/\b(?:writeFile|appendFile|mkdir|createWriteStream)\s*\(/);
    expect(scriptSource).toContain('never writes local files or credentials');
    expect(scriptSource).toContain('manual-only');
    expect(scriptSource).toContain('no hardcoded tokens');
    expect(scriptSource).toContain('docs/ci');
  });

  it('is excluded from the npm package files whitelist', () => {
    expect(pkg.files ?? []).not.toContain('scripts');
    expect(pkg.files ?? []).not.toContain('scripts/live-smoke.mjs');
    expect(pkg.files ?? []).not.toContain('./scripts');
  });

  it('prints the guided checklist and exits 0 for default, --help, and --dry-run with zero network calls', async () => {
    await withRequestCounter(async (apiUrl, requests) => {
      for (const args of [[], ['--help'], ['--dry-run'], ['--dry-run', '--allow-mutations']]) {
        const result = await runScript(args, {
          OMNARA_API_KEY: SENTINEL_KEY,
          OMNARA_API_URL: apiUrl,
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
          'auth_status',
          'list_projects',
          'list_resources',
          'list_agents',
          'timeline',
          'artifact',
          'launch',
          'send',
          'watch',
          'wait',
          'archive',
          'memory_create',
          'memory_write',
          'memory_read',
          'memory_delete',
          'logout',
          'manual-only',
          'no hardcoded tokens',
          'zero network calls',
          'UNVERIFIED',
          'spend model tokens',
          'change account state',
          'archives any agent it launches',
        ]) {
          expect(output, `${args.join(' ')} must list ${expected}`).toContain(expected);
        }
        expect(output, 'never echo the API key').not.toContain(SENTINEL_KEY);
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
          OMNARA_TOKEN: SENTINEL_KEY,
          OMNARA_API_PAT: SENTINEL_KEY,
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

  it('marks the live script as UNVERIFIED against the live API and points at the manual safety boundary', () => {
    expect(scriptSource).toMatch(/UNVERIFIED/);
    expect(scriptSource).toContain('OMNARA_API_URL');
    expect(scriptSource).toContain('https://api.omnara.com/v1');
    expect(scriptSource).toMatch(/loopback/i);
    expect(scriptSource).toMatch(/redact/i);
  });
});
