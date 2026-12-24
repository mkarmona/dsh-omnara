import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '..');
const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
const locale = JSON.parse(readFileSync(join(repoRoot, 'locale/en.json'), 'utf8')) as {
  meta?: { title?: string; description?: string; detail?: string };
};

const SHIPPED_TOOLS = [
  'omnara_archive_agent',
  'omnara_auth_status',
  'omnara_cancel_agent',
  'omnara_get_agent',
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

const UNIMPLEMENTED_TOOLS = [
  'omnara_interactions',
  'omnara_artifact',
  'omnara_memory_stores',
  'omnara_memory_files',
] as const;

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

  it('states the truthful live implementation status and exact shipped tool table in the README', () => {
    expect(readme).toMatch(/\*\*Status \(live on `main`\):\*\*/);
    expect(readme).toMatch(/Batch 0 .*Batch 1 .*Batch 2 .*merged on `main`/);
    expect(readme).toMatch(/Batch 3 .*implemented in this PR \(#4\)/);
    expect(readme).toMatch(/Batch 4 .*not implemented/i);
    expect(readme).toContain('## Shipped tools (15 of the planned 19)');

    const toolRows = readme
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('| `omnara_'));
    expect(toolRows.length).toBe(SHIPPED_TOOLS.length);
    for (const row of toolRows) {
      expect(row).toMatch(/^\| `omnara_[a-z_]+` \| (?:yes|no) \| (?:allow|ask) \|/);
    }
    const rowNames = toolRows
      .map((line) => /^\| `(omnara_[a-z_]+)`/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined)
      .sort();
    expect(rowNames).toEqual([...SHIPPED_TOOLS]);
    for (const name of UNIMPLEMENTED_TOOLS) {
      expect(readme).not.toMatch(new RegExp(`^\\| \`${name}\``, 'm'));
    }
  });

  it('keeps locale metadata aligned and excludes unimplemented capabilities', () => {
    expect(locale.meta?.title).toBe('Omnara agents');
    expect(locale.meta?.detail).toBe('docs/DETAIL.md');
    const description = locale.meta?.description ?? '';
    for (const required of [
      'Plugin Manager',
      'omnara_auth_status',
      'omnara_login_start',
      'api.omnara.com',
    ]) {
      expect(description).toContain(required);
    }
    expect(description).toMatch(/never shown|redacted/i);

    for (const required of [
      'omnara_read_timeline',
      'omnara_watch_agent',
      'omnara_wait_for_update',
      'timeline',
      'watch',
      'wait',
    ]) {
      expect(description, `locale must advertise ${required}`).toContain(required);
    }
    const exclusion = 'Interaction, artifact, and memory tools are not included in this release yet.';
    expect(description).toContain(exclusion);
    for (const capability of ['interaction', 'artifact', 'memory']) {
      const matches =
        description.toLowerCase().match(new RegExp(`\\b${capability}s?\\b`, 'g')) ?? [];
      expect(matches, `${capability} may only appear in the exclusion sentence`).toHaveLength(1);
    }
    for (const name of UNIMPLEMENTED_TOOLS) {
      expect(description).not.toContain(name);
    }
    for (const name of [
      'omnara_list_projects',
      'omnara_launch_agent',
      'omnara_send_message',
      'omnara_read_timeline',
      'omnara_watch_agent',
      'omnara_wait_for_update',
    ]) {
      expect(readme).toContain(name);
    }
  });
});
