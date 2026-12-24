import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '..');
const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
const locale = JSON.parse(readFileSync(join(repoRoot, 'locale/en.json'), 'utf8')) as {
  meta?: { title?: string; description?: string; detail?: string };
};

// Batch 1–3 (15) + Batch 4 (2) + Batch 4b (2) = 19 of the planned 19 tools.
const SHIPPED_TOOLS = [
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
  'omnara_memory_files',
  'omnara_memory_stores',
  'omnara_read_timeline',
  'omnara_send_message',
  'omnara_wait_for_update',
  'omnara_watch_agent',
] as const;

function readmeRow(name: string): string {
  return (
    readme
      .split(/\r?\n/u)
      .find((line) => line.startsWith(`| \`${name}\` `)) ?? ''
  );
}

describe('docs parity', () => {
  it('keeps two separate README sections for end-user and development install', () => {
    expect(readme).toContain('## Install (use in dsh)');
    expect(readme).toContain('## Development install');
    expect(readme.indexOf('## Install (use in dsh)')).toBeLessThan(
      readme.indexOf('## Development install'),
    );
  });

  it('documents the dsh install, dump-config check, and zero-code MCP alternative', () => {
    expect(readme).toContain('dsh plugin --profile web add');
    expect(readme).toContain('--dump-config');
    expect(readme).toContain('@deepseek-ai/dsh-mcp-client');
    expect(readme).toContain('UNVERIFIED');
  });

  it('states the truthful live implementation status and exact 19-tool table in the README', () => {
    expect(readme).toMatch(/\*\*Status \(live on `main`\):\*\*/);
    expect(readme).toMatch(/Batch 0 .*Batch 1 .*Batch 2 .*Batch 3 .*Batch 4 .*merged on `main`/);
    expect(readme).toMatch(/Batch 4b .*implemented in this PR \(#6\)/);
    expect(readme).toMatch(/Batch 5 .*Batch 6 .*not implemented/i);
    expect(readme).toContain('## Shipped tools (19 of the planned 19)');
    expect(readme).not.toMatch(/Memory tools are not included/i);
    expect(readme).not.toMatch(/Not yet implemented[^\n]*memory stores/i);

    const toolRows = readme
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('| `omnara_'));
    expect(toolRows.length).toBe(SHIPPED_TOOLS.length);
    for (const row of toolRows) {
      expect(row).toMatch(
        /^\| `omnara_[a-z_]+` \| (?:yes|no|list only|reads only) \| (?:allow|ask|list: allow \/ resolve: ask|list\/list_org\/get: allow \/ create\/update\/delete: ask|list\/read: allow \/ write\/delete: ask) \|/,
      );
    }
    const rowNames = toolRows
      .map((line) => /^\| `(omnara_[a-z_]+)`/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined)
      .sort();
    expect(rowNames).toEqual([...SHIPPED_TOOLS]);
    for (const name of SHIPPED_TOOLS) {
      expect(readmeRow(name), `missing README row for ${name}`).not.toBe('');
    }
  });

  it('documents Batch 4 interactions, core artifact, and Batch 4b memory behavior in the README', () => {
    const interactionsRow = readmeRow('omnara_interactions');
    expect(interactionsRow).toMatch(/subagent/i);
    expect(interactionsRow).toMatch(/conflict|already resolved/i);
    expect(interactionsRow).toMatch(/resolve/i);
    const artifactRow = readmeRow('omnara_artifact');
    expect(artifactRow).toMatch(/timeline-derived/i);
    expect(artifactRow).toMatch(/binary/i);
    expect(artifactRow).toMatch(/digest/i);
    expect(artifactRow).toMatch(/no local|zero.*fs|in memory/i);

    const storesRow = readmeRow('omnara_memory_stores');
    expect(storesRow).toMatch(/memory store/i);
    expect(storesRow).toMatch(/list_org/i);
    expect(storesRow).toMatch(/create/i);
    expect(storesRow).toMatch(/update/i);
    expect(storesRow).toMatch(/destructive|permanently/i);
    const filesRow = readmeRow('omnara_memory_files');
    expect(filesRow).toMatch(/UTF-8/i);
    expect(filesRow).toMatch(/MAX_MEMORY_FILE_BYTES|10,485,760|10 MiB/i);
    expect(filesRow).toMatch(/binary/i);
    expect(filesRow).toMatch(/digest/i);
    expect(filesRow).toMatch(/expectedDigest|expected_digest|optimistic/i);
    expect(filesRow).toMatch(/destructive|permanently/i);
    expect(filesRow).toMatch(/no local|zero.*fs|in memory/i);

    expect(readme).toMatch(/MAX_MEMORY_FILE_BYTES/);
    expect(readme).toMatch(/X-Omnara-File-Digest|FILE_DIGEST_HEADER/);
    expect(readme).toMatch(/parseAs|case-insensitive/i);
    for (const name of [
      'omnara_list_projects',
      'omnara_launch_agent',
      'omnara_send_message',
      'omnara_read_timeline',
      'omnara_watch_agent',
      'omnara_wait_for_update',
      'omnara_interactions',
      'omnara_artifact',
      'omnara_memory_stores',
      'omnara_memory_files',
    ]) {
      expect(readme).toContain(name);
    }
  });

  it('keeps locale metadata aligned, advertises all shipped capability areas including memory, and excludes wake-bridge claims', () => {
    expect(locale.meta?.title).toBe('Omnara agents');
    expect(locale.meta?.detail).toBe('docs/DETAIL.md');
    const description = locale.meta?.description ?? '';
    for (const required of [
      'Plugin Manager',
      'omnara_auth_status',
      'omnara_login_start',
      'api.omnara.com',
      'omnara_interactions',
      'omnara_artifact',
      'timeline-derived',
      'omnara_memory_stores',
      'omnara_memory_files',
      'memory store',
      'digest',
      '10 MiB',
    ]) {
      expect(description, `locale must include ${required}`).toContain(required);
    }
    expect(description).toMatch(/never shown|redacted/i);
    expect(description).toMatch(/destructive|permanently/i);
    expect(description).not.toMatch(/memory tools are not included/i);
    expect(description).not.toMatch(/wake bridge|notifyEvents|\bnotify\b|Batch 5|Batch 6/i);

    for (const required of [
      'omnara_read_timeline',
      'omnara_watch_agent',
      'omnara_wait_for_update',
      'timeline',
      'watch',
      'wait',
      'interaction',
      'artifact',
      'memory',
    ]) {
      expect(description.toLowerCase(), `locale must advertise ${required}`).toContain(
        required.toLowerCase(),
      );
    }

    const mentionedToolNames = new Set(description.match(/omnara_[a-z_]+/g) ?? []);
    for (const name of mentionedToolNames) {
      expect(SHIPPED_TOOLS as readonly string[], `unknown tool advertised: ${name}`).toContain(name);
    }
  });

  it('never checks off Batch 5/6 implementation steps while their deliverables are absent', () => {
    const plan = readFileSync(
      join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
      'utf8',
    );
    const batch56 = plan.slice(plan.indexOf('### Batch 5'));
    expect(batch56.length).toBeGreaterThan(0);

    // These deliverables are not implemented in this PR and must stay absent.
    for (const absentPath of [
      'tests/e2e-mock-server.test.ts',
      'tests/secret-leak-fuzz.test.ts',
      'src/wake-bridge.ts',
    ]) {
      expect(existsSync(join(repoRoot, absentPath)), absentPath).toBe(false);
    }

    // No Batch 5/6 implementation step may be checked off while the work is absent.
    expect(batch56).not.toMatch(/^- \[x\] \*\*Step [123]:\*\*/mu);
    expect(batch56).not.toMatch(
      /^- \[x\] \*\*Step [123]:\*\*.*(node:http|secret-leak-fuzz|wake-bridge)/mu,
    );

    // Pin each of the six Batch 5/6 implementation steps as unchecked.
    expect(batch56).toMatch(/^- \[ \] \*\*Step 1:\*\* Write an end-to-end test booting a local `node:http`/mu);
    expect(batch56).toMatch(/^- \[ \] \*\*Step 2:\*\* Write `tests\/secret-leak-fuzz\.test\.ts`/mu);
    expect(batch56).toMatch(/^- \[ \] \*\*Step 3:\*\* Run `npm pack --dry-run`/mu);
    expect(batch56).toMatch(/^- \[ \] \*\*Step 1:\*\* Extend config with `notifyDebounceMs`/mu);
    expect(batch56).toMatch(/^- \[ \] \*\*Step 2:\*\* Write failing `tests\/wake-bridge\.test\.ts`/mu);
    expect(batch56).toMatch(/^- \[ \] \*\*Step 3:\*\* Implement `src\/wake-bridge\.ts`/mu);

    // Batch 4b implementation steps stay checked on this branch.
    const batch4b = plan.slice(plan.indexOf('### Batch 4b'), plan.indexOf('### Batch 5'));
    expect(batch4b).not.toMatch(/^- \[ \] \*\*Step [123]:\*\*/mu);
  });
});
