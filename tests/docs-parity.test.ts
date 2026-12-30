import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import semver from 'semver';
import ts from 'typescript';
import { parse as parseYaml } from 'yaml';

const repoRoot = join(import.meta.dirname, '..');
const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
const plan = readFileSync(
  join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
  'utf8',
);
const locale = JSON.parse(readFileSync(join(repoRoot, 'locale/en.json'), 'utf8')) as {
  meta?: { title?: string; description?: string; detail?: string };
};
const EXPECTED_CHARS = 43_452;
const EXPECTED_TOTAL_TOKENS = 10_872;
const EXPECTED_CHARS_LABEL = EXPECTED_CHARS.toLocaleString('en-US');
const EXPECTED_TOKENS_LABEL = EXPECTED_TOTAL_TOKENS.toLocaleString('en-US');

// Batch 1–3 (15) + Batch 4 (2) + Batch 4b (2) + v0.7.0 (2) + v0.8.0 (2) + v0.12.0 P1 (1) + v0.12.0 P2 (1) + v0.13.0 C1 (1) = 26 tools.
const SHIPPED_TOOLS = [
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

const EXPECTED_PERMISSION_CELL: Record<(typeof SHIPPED_TOOLS)[number], string> = {
  omnara_archive_agent: 'ask / ask',
  omnara_artifact: 'allow / allow',
  omnara_auth_status: 'allow / allow',
  omnara_cancel_agent: 'allow / ask',
  omnara_get_agent: 'allow / allow',
  omnara_interactions: 'list: allow / allow; resolve: allow / ask',
  omnara_launch_agent: 'allow / ask',
  omnara_list_agents: 'allow / allow',
  omnara_list_projects: 'allow / allow',
  omnara_list_resources: 'allow / allow',
  omnara_login_poll: 'allow / ask',
  omnara_login_start: 'allow / ask',
  omnara_logout: 'allow / ask',
  omnara_memory_files: 'list/read: allow / allow; write: allow / ask; delete: ask / ask',
  omnara_memory_stores: 'list/list_org/get: allow / allow; create/update: allow / ask; delete: ask / ask',
  omnara_read_timeline: 'allow / allow',
  omnara_send_message: 'allow / ask',
  omnara_wait_for_update: 'allow / allow',
  omnara_watch_agent: 'status: allow / allow; start/stop/prune_retained/notify: allow / ask',
  omnara_agent_backlog: 'list: allow / allow; move/promote/demote/cancel: allow / ask',
  omnara_tokens: 'list: allow / allow; revoke: ask / ask',
  omnara_agent_config: 'get: allow / allow; update: allow / ask',
  omnara_agent_profiles: 'list/get: allow / allow; create/update/rename: allow / ask; delete: ask / ask',
  omnara_skills: 'allow / allow',
  omnara_cron_triggers: 'list/get: allow / allow; create/update/run: allow / ask; delete: ask / ask',
  omnara_usage: 'allow / allow',
};


const CURRENT_DSH_RANGE = '^0.2.2-rc.5 || ^0.3.0-rc.4';
const IMMUTABLE_TAG_SHAS = {
  'v0.11.0': '82a6ef81',
  'v0.10.0': 'a3c74347',
  'v0.9.2': '3280884',
  'v0.9.1': '7f095a2',
  'v0.9.0': '628f271',
  'v0.8.0': '5e4b330',
  'v0.7.0': 'fccf2a7',
  'v0.6.0': '37a7394',
  'v0.5.1': '26e8b90',
  'v0.5.0': 'e9ef0d4',
  'v0.4.0': '1a97fdb',
  'v0.3.0': '1c8ba53',
  'v0.2.2': 'efe0d9f',
  'v0.2.1': 'f3f63a4',
  'v0.2.0': 'a4b76c7',
  'v0.1.0': '4b00de5',
} as const;
const KNOWN_DOC_SHAS = new Set<string>([
  ...Object.values(IMMUTABLE_TAG_SHAS),
  'dcc2a6e',
  'ed8cab3',
  '073d635',
  '8859958',
  'bd88769',
  'a9a755a',
  '628f271',
  '99857af',
  'bd8d0bd',
  '7f095a2',
  '3280884',
  'a3c74347',
  '2d08c33',
  'fac957f',
  '9db3abb',
  '7f86a35',
  '890520f',
  'a8304bf',
  '326be5f',
  '326be5fc441d98c2d03d5395d492b829b16c2ffc',
]);

const B8_GUARDS = {
  toolPurposeMaxChars: 140,
  tableCellMaxChars: 280,
  readmeLineMaxChars: 450,
  proposedPublishSha256: 'b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5',
  publishWorkflowBlobHash: 'f91aa2c73975f804a138adb78c046688f684e0ab',
  oidcPublishingMarker: '# Publish to npm via OIDC trusted publishing',
} as const;
const LIVE_MANUAL_PUBLISH_RUN_ID = '51967483701';
const KNOWN_TAG_OBJECTS = {
  'v0.16.0': '1b5cceeb4ac7cbc76a52064fd87094b19e362f86',
  'v0.15.1': '0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f',
  'v0.15.0': 'fd887e68b27a4ce54637b570319dac2584fa25b3',
  'v0.14.0': 'ed2a2b716e580beaf868f05cb443e61bd055fd23',
  'v0.13.0': 'b8517be0121fb103780f5c7797c4cdb7fef489f1',
  'v0.12.2': '0576559fd902f9924d5ba4febcd2810a4e9ec6f5',
  'v0.12.1': 'afdfb0c44e5260a428b455b2807e832651f57545',
  'v0.12.0': 'bf94398f0e226846d003747e33b0f6115e1ed69c',
  'v0.11.0': 'd3d82ebf883ceca69144a187890451324c6cd4f3',
  'v0.10.0': 'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
  'v0.9.2': '3107978cb24684f2a240122f2330b3968f7a127e',
  'v0.9.1': 'be2af77b6d67c6afd796bc6bdbc996f24e5adce7',
  'v0.9.0': 'bc06ef53e58c8c4528a0e961629936db20652e4b',
  'v0.8.0': 'cbd3c6485711ab2f7ca0af6ef0219b58e2379f15',
  'v0.7.0': 'd10ae15c768e0bab1c14022a972e7b845452547c',
  'v0.6.0': 'dc586fff3ff410853fedd5f9b7fdf265eedd7b6e',
  'v0.5.1': 'ae37d3ec094d9c928bc47dc871a772f7b96868d8',
  'v0.5.0': 'd2bb5675f89d35aea216c02d49ce1fc07b20d2fe',
  'v0.4.0': 'b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2',
  'v0.3.0': '198d1a21b89e66c77c2aeed094f239a0c8dc88f8',
  'v0.2.0': '41e2cda7ce66d9c1dd01f4fc708e76c6e3cb2c4a',
} as const;
const ALLOWED_NON_TAG_40_HEX = new Set<string>([
  'a8304bf459de5d8cb4267f253618bdcb208e2507',
  '890520f245430a78fba70f1b8b14750c2ab9c0e8',
  '7f86a3541d79104e32fbd65101ec41d700dcc4c0',
  '9db3abb400b6b00643cad893f34702d0cf3084a9',
  'fac957f5a54a2ee003ee0afcd526a57d2ac50a3a',
  '2d08c330958cdef7fa1e1dfde6c38d6ba29f8620',
  '157664111feae49880898e7da5073f6f84e4332c',
  '82a6ef814f559cbfedcccd8ffaf2a81d28e402a6',
  'a3c7434704800bec28e2c7c57708caf761b0ed76',
  '7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d',
  '628f2710f7f6bb5da3ba9ef7b57d7e0cc9105602',
  'f91aa2c73975f804a138adb78c046688f684e0ab',
  '3280884fd05fb6aee9ee1480a5832735ecef67d8',
]);

function assertTagObjectPairings(
  label: string,
  text: string,
  expectedTags?: readonly string[],
): void {
  const objectToTag = new Map<string, string>(
    Object.entries(KNOWN_TAG_OBJECTS).map(([tag, objectHash]) => [objectHash, tag]),
  );
  const seenTags = new Set<string>();
  const matches = [...text.matchAll(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gu)];
  for (const match of matches) {
    const objectHash = match[0];
    if (ALLOWED_NON_TAG_40_HEX.has(objectHash)) continue;
    const expectedTag = objectToTag.get(objectHash);
    expect(expectedTag, `${label} unexpected 40-hex hash ${objectHash}`).toBeDefined();
    const start = match.index ?? 0;
    const before = text.slice(Math.max(0, start - 500), start);
    const tagsBefore = [...before.matchAll(/`?(v\d+\.\d+\.\d+)`?/gu)].map(
      (tagMatch) => tagMatch[1],
    );
    const pairedTag = tagsBefore[tagsBefore.length - 1];
    expect(
      pairedTag,
      `${label} tag object ${objectHash} must pair with ${expectedTag}`,
    ).toBe(expectedTag);
    seenTags.add(expectedTag as string);
  }
  expect(seenTags.size, `${label} paired tag-object occurrences`).toBeGreaterThan(0);
  if (expectedTags) {
    expect([...seenTags].sort()).toEqual([...expectedTags].sort());
  }
}


function sentenceCount(text: string): number {
  return (text.match(/[.!?](?:\s|$)/gu) ?? []).length;
}

function logicalLines(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/u)) {
    if (raw.trim() === '') {
      lines.push('');
      continue;
    }
    if (/^\s/u.test(raw) && lines.length > 0 && lines[lines.length - 1] !== '') {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${raw.trim()}`;
    } else {
      lines.push(raw);
    }
  }
  return lines;
}

function assertImmutableTagPins(label: string, text: string): void {
  let pinLines = 0;
  for (const line of logicalLines(text)) {
    const isTagPinLine =
      /\bimmutable\b/i.test(line) ||
      (/\bannotated\b/i.test(line) && !/annotated git tag named `v<version>`/i.test(line));
    if (!isTagPinLine) continue;
    for (const [tag, sha] of Object.entries(IMMUTABLE_TAG_SHAS)) {
      if (!line.includes(tag)) continue;
      expect(line, `${label} immutable line pinning ${tag} must include ${sha}`).toContain(sha);
    }
    for (const match of line.matchAll(/`([0-9a-f]{7})`/gu)) {
      expect(
        [...KNOWN_DOC_SHAS],
        `${label} immutable line contains unexpected SHA ${match[1]}`,
      ).toContain(match[1]);
    }
    pinLines += 1;
  }
  expect(pinLines, `${label} must contain immutable tag pin lines`).toBeGreaterThan(0);
}

function assertDualRangePolicy(
  label: string,
  text: string,
  expectedDualCount?: number,
  options: { allowHistoricalSingleRanges?: boolean } = {},
): void {
  let dualCount = 0;
  for (const line of logicalLines(text)) {
    for (const match of line.matchAll(/`([^`\n]*)`/gu)) {
      const token = match[1] ?? '';
      if (!token.includes('^') || !token.includes('||')) continue;
      const range =
        /(\^[^\s"`]+(?:\s+\|\|\s+\^[^\s"`]+)+)/u.exec(token)?.[1] ?? token;
      expect(range, `${label} dual-range token must equal ${CURRENT_DSH_RANGE}`).toBe(
        CURRENT_DSH_RANGE,
      );
      if (range === CURRENT_DSH_RANGE) dualCount += 1;
    }
    if (!options.allowHistoricalSingleRanges) {
      for (const match of line.matchAll(/`(\^[^`\n]*)`/gu)) {
        const token = match[1] ?? '';
        if (token === CURRENT_DSH_RANGE) continue;
        if (token === '^4.1.0' || token === '^3.19.0') continue;
        if (token === '^0.3.0' && /plain `\^0\.3\.0` range would exclude/.test(line)) continue;
        if (
          token === '^agt_[a-z2-7]{26}$' ||
          token === '^cron_[a-z2-7]{26}$' ||
          token === '^itg_[a-z2-7]{26}$'
        ) continue;
        throw new Error(`${label} contains unexpected/stale caret range token: ${token}`);
      }
      if (line.includes('engines.dsh') && line.includes('^0.3.0-rc.4') && !line.includes('||')) {
        throw new Error(`${label} contains stale single-range engines.dsh claim: ${line}`);
      }
      if (line.includes('engines.dsh') && line.includes('^0.2.2-rc.5') && !line.includes('||')) {
        throw new Error(`${label} contains stale single-range engines.dsh claim: ${line}`);
      }
    }
  }
  expect(dualCount, `${label} current dual-range occurrences`).toBeGreaterThan(0);
  if (expectedDualCount !== undefined) {
    expect(dualCount, `${label} current dual-range occurrence count`).toBe(expectedDualCount);
  }
}

function readmeRow(name: string): string {
  return (
    readme
      .split(/\r?\n/u)
      .find((line) => line.startsWith(`| \`${name}\` `)) ?? ''
  );
}

type ParsedMarkdownTable = {
  header: string[];
  rows: string[][];
  rowLines: string[];
  lineNumber: number;
};

function splitMarkdownTableLine(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  const inner = trimmed.slice(1, -1);
  const cells: string[] = [];
  let current = '';
  let escaped = false;
  for (const ch of inner) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (escaped) return null;
  cells.push(current.trim());
  return cells;
}

function parseMarkdownTables(text: string): ParsedMarkdownTable[] {
  const lines = text.split(/\r?\n/u);
  const tables: ParsedMarkdownTable[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!line.trim().startsWith('|')) continue;
    const blockLines: string[] = [];
    const startLine = i + 1;
    while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
      blockLines.push(lines[i] ?? '');
      i += 1;
    }
    i -= 1;
    if (blockLines.length < 2) {
      throw new Error(`Markdown table at line ${startLine} has no separator row`);
    }
    const header = splitMarkdownTableLine(blockLines[0] ?? '');
    const separator = splitMarkdownTableLine(blockLines[1] ?? '');
    if (!header || !separator) {
      throw new Error(`Markdown table at line ${startLine} has a malformed header or separator`);
    }
    if (!separator.every((cell) => /^:?-{3,}:?$/u.test(cell))) {
      throw new Error(`Markdown table at line ${startLine} has a malformed separator row`);
    }
    const rowLines = blockLines.slice(2);
    const rows = rowLines.map((rowLine) => {
      const cells = splitMarkdownTableLine(rowLine);
      if (!cells) throw new Error(`Markdown table at line ${startLine} has a malformed row`);
      return cells;
    });
    tables.push({ header, rows, rowLines, lineNumber: startLine });
  }
  return tables;
}

function findReadmeTable(header: readonly string[]): ParsedMarkdownTable {
  const matches = parseMarkdownTables(readme).filter(
    (table) =>
      table.header.length === header.length &&
      table.header.every((cell, index) => cell === header[index]),
  );
  expect(matches.length, `README table header ${header.join(' | ')}`).toBe(1);
  return matches[0] as ParsedMarkdownTable;
}

function readmeSection(startHeading: string, endHeading: string): string {
  const start = readme.indexOf(startHeading);
  const end = readme.indexOf(endHeading, start + startHeading.length);
  expect(start, `missing README heading ${startHeading}`).toBeGreaterThan(-1);
  expect(end, `missing README heading ${endHeading} after ${startHeading}`).toBeGreaterThan(start);
  return readme.slice(start, end);
}

function unquoteCell(cell: string): string {
  return cell.replace(/^`|`$/gu, '').trim();
}

function readmeToolDetail(name: string): string {
  const heading = `#### \`${name}\``;
  const start = readme.indexOf(heading);
  if (start === -1) return '';
  const next = readme.indexOf('\n#### ', start + heading.length);
  const end = next === -1 ? readme.indexOf('\n### ', start + heading.length) : next;
  return readme.slice(start, end === -1 ? undefined : end);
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
    const installSection = readme.slice(
      readme.indexOf('## Install (use in dsh)'),
      readme.indexOf('## Development install'),
    );
    expect(installSection).toMatch(/\*\*v0\.17\.0\*\*[^\n]*current release/i);
    expect(installSection).not.toMatch(/\*\*v0\.16\.0\*\*[^\n]*current release/i);
    expect(installSection).not.toMatch(/\*\*v0\.15\.1\*\*[^\n]*current release/i);
    expect(installSection).not.toMatch(/\*\*v0\.15\.0\*\*[^\n]*current release/i);
    expect(installSection).not.toMatch(/\*\*v0\.14\.0\*\*[^\n]*current release/i);
    expect(installSection).toContain(
      '`v0.9.2` is tagged on `main` at `3280884` and published to npm via maintainer-dispatched OIDC trusted publishing (`npm install dsh-omnara@0.9.2`; `0.16.0` is npm latest), with no GitHub Release',
    );
    expect(installSection).toContain(
      '`v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release)',
    );
    expect(installSection).toContain('`v0.9.0` is released/tagged at `628f271` with GitHub Release `v0.9.0`');
    expect(installSection).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` and unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.15.1` is tagged on `main` at `a8304bf` and is unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.15.0` is tagged on `main` at `890520f` and is unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.16.0` is tagged on `main` at `326be5f` and was published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (no assets)');
    expect(installSection).not.toContain('`0.15.1` has not been published to npm');
    expect(installSection).not.toContain('`0.14.0` has not been published to npm');
    expect(installSection).toContain('`v0.13.0` is tagged on `main` at `9db3abb` and is unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.12.2` is tagged on `main` at `fac957f` and is unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`v0.14.0` is tagged on `main` at `7f86a35` and is unpublished on npm at PR time (no GitHub Release)');
    expect(installSection).toContain('`0.17.0` has not been published to npm at PR time — install `0.17.0` from git or a local checkout/tarball, or `npm install dsh-omnara@0.16.0` (npm latest)');
    expect(installSection).toContain('`v0.12.1` is tagged on `main` at `2d08c33` and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets)');
    expect(installSection).toContain('`v0.12.0` is tagged on `main` at `15766411` and was published to npm 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release)');
    expect(installSection).toContain('# git spec (supported; 0.16.0 is npm latest, v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.17.0 unpublished)');
    expect(installSection).toContain('# npm install (0.16.0 published via maintainer-dispatched OIDC; v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.17.0 unpublished)');
    expect(installSection).toContain('\nnpm install dsh-omnara@0.16.0\n');
    expect(installSection).not.toContain('`npm install dsh-omnara@0.9.2` / latest');
    expect(installSection).not.toMatch(/`npm install dsh-omnara@0\.9\.\d+`\s*\/\s*latest/u);
    expect(installSection).not.toContain('`0.15.0` has not been published to npm');
    expect(installSection).not.toContain('`0.11.0` has not been published to npm');
    expect(installSection).not.toContain('`0.10.0` has not been published to npm');
    expect(installSection).not.toContain('`0.9.2` has not been published to npm');
    expect(installSection).toContain(
      '`v0.9.0` was published manually to npm by the maintainer via `Publish to npm` run `51967483701` with GitHub Release `v0.9.0`',
    );
    expect(installSection).not.toContain('unpublished, no GitHub Release');
    expect(installSection).not.toContain('0.9.1` has not been published');
    expect(installSection).not.toContain('0.9.2` has not been published');
    expect(installSection).not.toContain('not yet published to npm');
    expect(installSection).toContain('annotated tag `v0.7.0` at `fccf2a7`');
    expect(installSection).toContain('annotated tag `v0.6.0` at `37a7394`');
    expect(installSection).toContain('annotated tag `v0.5.1` at `26e8b90`');
    expect(installSection).toContain('annotated tag `v0.5.0` at `e9ef0d4`');
    expect(installSection).toContain('annotated tag `v0.4.0` at `1a97fdb`');
    expect(installSection).toContain('annotated tag `v0.3.0` at `1c8ba53`');
    expect(installSection).toContain('annotated tag `v0.2.2` at `efe0d9f`');
    expect(installSection).toContain('annotated tag `v0.2.1` at `f3f63a4`');
    expect(installSection).toContain('annotated tag `v0.2.0` at `a4b76c7`');
    expect(installSection).toContain('`v0.1.0` remains an immutable earlier tag at `4b00de5`');
    expect(installSection).toContain('As of v0.2.1, git and local installs ship the built `dist/` output');
    expect(installSection).toMatch(/no npm or build step/i);
    expect(installSection).toMatch(/hosts that have `pnpm` and `node` but no `npm`/i);
    expect(installSection).toContain('published manually to npm by the maintainer');
    expect(installSection).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(installSection).toContain(
      'supports the dsh `0.2.2-rc.5` and `0.3.0` lines through `engines.dsh` (`^0.2.2-rc.5 || ^0.3.0-rc.4`) and host peer ranges (`@deepseek-ai/dsh-*` `^0.2.2-rc.5 || ^0.3.0-rc.4`, `@deepseek-ai/cordis` `^4.1.0`, `@deepseek-ai/schemastery` `^3.19.0`)',
    );
    expect(installSection).toContain(
      'The range accepts `0.2.2-rc.5`/`0.2.2`/later `0.2.x` and `0.3.0-rc.4`/`0.3.0-rc.5`/`0.3.0`/later `0.3.x` (semver-verified in tests).',
    );
    for (const required of [
      '**Actual verification:** isolated install/typecheck/test runs against `dsh-*@0.2.2-rc.5` (cordis 4.1.0/schemastery 3.19.0; earlier evidence) and `dsh-*@0.3.0-rc.5` (cordis 4.2.1/schemastery 3.20.1; new B1 evidence)',
      'pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned) `rc25` (`0.2.2-rc.5`, cordis 4.1.0, schemastery 3.19.0)',
      '`rc30` (`0.3.0-rc.5`, cordis 4.2.1, schemastery 3.20.1)',
      'and `rc4` (`0.3.0-rc.4`, cordis 4.2.1, schemastery 3.20.1), all peer-clean',
      'the maintainer installed/loaded v0.2.2 on dsh 0.2.2-rc.5',
      'read-only probe against `dsh-*@0.4.0-alpha.2` is recorded as UNVERIFIED/not supported',
      '`@deepseek-ai/cordis` `~4.2.2-alpha.4` and `@deepseek-ai/schemastery` `~3.20.2-alpha.4`',
      '`engines.dsh` and peers are NOT widened to `0.4.x`',
    ]) {
      expect(installSection, `README compatibility note must mention ${required}`).toContain(required);
    }
    expect(installSection).toMatch(/Development pins stay on the tested `0\.3\.0-rc\.5` line/i);
    expect(installSection).not.toMatch(/Development pins stay on the tested `0\.3\.0-rc\.4`/i);
    expect(installSection).not.toMatch(/verified with `0\.(?:2|3)/i);
    expect(installSection).not.toMatch(/0\.2\.2-rc\.6|0\.2\.3|0\.3\.1/);
    for (const version of ['0.2.2-rc.5', '0.2.2', '0.3.0-rc.4', '0.3.0-rc.5', '0.3.0']) {
      expect(
        semver.satisfies(version, CURRENT_DSH_RANGE),
        `README compatibility note lists accepted version ${version}`,
      ).toBe(true);
    }
    expect(installSection).toMatch(/remaining live Omnara API\/SSE endpoint behavior[^\n]*UNVERIFIED/i);
    expect(installSection).not.toMatch(/first release \(\*\*v0\.1\.0\*\*\)/i);
    expect(installSection).not.toMatch(/first release/i);
    expect(installSection).not.toMatch(/created immediately after this release PR merges/i);
  });

  it('states the truthful live implementation status and exact 26-tool table in the README', () => {
    expect(readme).toMatch(
      /^\*\*Version:\*\* v0\.17\.0 — current release on this branch; the annotated `v0\.17\.0` tag is applied on the release commit on `main` post-merge\.$/m,
    );
    expect(readme).toContain(
      'Previous release `v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets);',
    );
    expect(readme).toContain(
      'Previous release `v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      '`v0.12.1` is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`; published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files, GitHub Release `v0.12.1` with no assets);',
    );
    expect(readme).toContain(
      '`v0.12.0` is tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`; published to npm 2026-12-27T19:59:41Z, gitHead `15766411`, 163 files, no GitHub Release);',
    );
    expect(readme).toContain(
      '`v0.11.0` is tagged on `main` at `82a6ef81` (annotated tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`; unpublished on npm at PR time);',
    );
    expect(readme).toContain(
      '`v0.10.0` is tagged on `main` at `a3c74347` (annotated tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`; unpublished on npm at PR time);',
    );
    expect(readme).toContain(
      '`v0.9.2` is tagged on `main` at `3280884` (annotated tag object `3107978cb24684f2a240122f2330b3968f7a127e`); `v0.9.1` is tagged on `main` at `7f095a2` (annotated tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`),',
    );
    expect(readme).toContain(
      '`v0.9.0` at `628f271` (tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`), `v0.8.0` at `5e4b330`, and earlier immutable tags remain intact.',
    );
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.8\.0 — current release/);
    expect(readme).not.toMatch(/`v0\.9\.0` tag is created on `main` at merge/);
    expect(readme).not.toMatch(/older @v4/i);
    expect(readme).toMatch(/\*\*Status \(live on `main`\):\*\*/);
    expect(readme).toMatch(/all planned v0\.1\.0 batches \(0–6\) and v0\.2\.0 batches \(7–9\) are complete/);
    expect(readme).toContain('published manually to npm by the maintainer');
    expect(readme).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    const releaseTable = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']);
    expect(releaseTable.rows).toHaveLength(25);
    expect(readme).toContain('PR #11–#13');
    expect(readme).toMatch(/\*\*v0\.17\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.16\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.15\.1\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.15\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.14\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.13\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.12\.2\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.12\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.11\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.10\.0\*\* is the current release/);
    expect(readme).toContain(
      '**v0.8.0** was released/tagged on `main` at squash merge `5e4b330` (tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`; PR #27)',
    );
    expect(readme).toMatch(/\*\*v0\.7\.0\*\* was released\/tagged on `main` at squash merge `fccf2a7`/);
    expect(readme).toMatch(
      /\*\*v0\.7\.0\*\* at `fccf2a7`, \*\*v0\.6\.0\*\* at `37a7394`, \*\*v0\.5\.1\*\* at `26e8b90`, \*\*v0\.5\.0\*\* at `e9ef0d4`, \*\*v0\.4\.0\*\* at `1a97fdb`, \*\*v0\.3\.0\*\* at `1c8ba53`, \*\*v0\.2\.2\*\* at `efe0d9f`, \*\*v0\.2\.1\*\* at `f3f63a4`, \*\*v0\.2\.0\*\* at `a4b76c7`, and \*\*v0\.1\.0\*\* at `4b00de5` remain immutable earlier tags/,
    );
    expect(readme).not.toMatch(/v0\.2\.0 is in development/i);
    expect(readme).not.toMatch(/not yet released or tagged/i);
    expect(readme).not.toMatch(/implemented in (?:this PR|PR #8|PR #12)/i);
    expect(readme).not.toMatch(/Batch 6 .*not implemented/i);
    expect(readme).not.toMatch(/Not yet implemented[^\n]*wake bridge/i);
    expect(readme).toContain('## Shipped tools (26 of the planned 26)');
    expect(readme).not.toMatch(/Memory tools are not included/i);
    expect(readme).not.toMatch(/Not yet implemented[^\n]*memory stores/i);

    const shippedSection = readme.slice(
      readme.indexOf('## Shipped tools'),
      readme.indexOf('## First-turn prompt token estimate'),
    );
    const toolRows = shippedSection
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('| `omnara_'));
    expect(toolRows.length).toBe(SHIPPED_TOOLS.length);
    const toolTable = findReadmeTable([
      'Tool',
      'Read-only',
      'ask-destructive / ask-mutating',
      'Purpose',
    ]);
    expect(toolTable.rows).toHaveLength(26);
    expect(readme).toContain(
      `All ${toolTable.rows.length} tools are registered; the permission column shows \`ask-destructive\` / \`ask-mutating\` (the full matrix is below), and detailed behavior follows in [Tool details](#tool-details).`,
    );
    for (const row of toolRows) {
      expect(row).toMatch(
        /^\| `omnara_[a-z_]+` \| (?:yes|no|list only|reads only|status only) \| [^|]+ \|/,
      );
      expect(row).toMatch(/\| (?:allow \/ allow|allow \/ ask|ask \/ ask|list: allow \/ allow; resolve: allow \/ ask|list\/list_org\/get: allow \/ allow; create\/update: allow \/ ask; delete: ask \/ ask|list\/read: allow \/ allow; write: allow \/ ask; delete: ask \/ ask|status: allow \/ allow; start\/stop\/prune_retained\/notify: allow \/ ask|list: allow \/ allow; move\/promote\/demote\/cancel: allow \/ ask|list: allow \/ allow; revoke: ask \/ ask|get: allow \/ allow; update: allow \/ ask|list\/get: allow \/ allow; create\/update\/rename: allow \/ ask; delete: ask \/ ask|list\/get: allow \/ allow; create\/update\/run: allow \/ ask; delete: ask \/ ask) \|/);
    }
    const rowNames = toolRows
      .map((line) => /^\| `(omnara_[a-z_]+)`/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined)
      .sort();
    expect(rowNames).toEqual([...SHIPPED_TOOLS]);
    for (const name of SHIPPED_TOOLS) {
      const row = readmeRow(name);
      expect(row, `missing README row for ${name}`).not.toBe('');
      const cells = row.split('|').map((cell) => cell.trim());
      expect(cells[1], `${name} name cell`).toBe(`\`${name}\``);
      expect(cells[3], `${name} permission cell`).toBe(EXPECTED_PERMISSION_CELL[name]);
    }
    expect(readmeRow('omnara_watch_agent')).toContain(
      '| status: allow / allow; start/stop/prune_retained/notify: allow / ask |',
    );
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/notify/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/notifyEvents/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/default/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/latest saved-event sequence/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/never replays historical events/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/explicit value to override/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/includeIntermediateToolUse/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/tool_use/i);
    expect(readmeToolDetail('omnara_watch_agent')).not.toMatch(/retained cursor\/ring/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/tool_result_failed/);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/default notify wakes only on terminal `model_output` answers/i);
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/streamDeltas: false/);
    expect(readmeToolDetail('omnara_agent_backlog')).toMatch(/move/);
    expect(readmeToolDetail('omnara_agent_backlog')).toMatch(/promote/);
    expect(readmeToolDetail('omnara_agent_backlog')).toMatch(/cancelOpenInteractions/);
    expect(readmeToolDetail('omnara_agent_backlog')).toMatch(/maxResponseBytes|truncated/);
    expect(readmeToolDetail('omnara_tokens')).toMatch(/never read or returned|non-secret/i);
    expect(readmeToolDetail('omnara_tokens')).toMatch(/tokenId/);
    expect(readmeToolDetail('omnara_tokens')).toMatch(/revoke/i);
    expect(readmeToolDetail('omnara_tokens')).toMatch(/irreversible|destructive/i);
    expect(readmeToolDetail('omnara_watch_agent')).toContain(
      '`notifyEvents`, and `includeIntermediateToolUse` opt into the [reactive wake bridge](#opt-in-reactive-wake-bridge)',
    );
    expect(readmeToolDetail('omnara_watch_agent')).toMatch(/2 \* maxActiveStreams/);
    expect(readme).toMatch(/budget_too_small/);
    expect(readme).toMatch(/~480 bytes/);
    expect(readme).toMatch(/MAX_ERROR_TEXT_CHARS/);
    expect(readmeToolDetail('omnara_wait_for_update')).toContain(
      'default and maximum `defaultWaitTimeoutMs`, 30,000 ms by default; host ceiling 120,000 ms',
    );
  });

  it('documents Batch 4 interactions, core artifact, and Batch 4b memory behavior in the README', () => {
    const interactionsRow = readmeToolDetail('omnara_interactions');
    expect(interactionsRow).toMatch(/subagent/i);
    expect(interactionsRow).toMatch(/conflict|already resolved/i);
    expect(interactionsRow).toMatch(/resolve/i);
    const artifactRow = readmeToolDetail('omnara_artifact');
    expect(artifactRow).toMatch(/timeline-derived/i);
    expect(artifactRow).toMatch(/binary/i);
    expect(artifactRow).toMatch(/digest/i);
    expect(artifactRow).toMatch(/no local|zero.*fs|in memory/i);
    expect(artifactRow).toMatch(/application\/json/);
    expect(artifactRow).toMatch(/\+json/);
    expect(artifactRow).toMatch(/redact(?:ed|ion)/i);
    expect(artifactRow).toMatch(/truncated: true/);
    expect(readme).toMatch(/parseAs: 'blob'|always requested as a Blob/);
    expect(readme).toMatch(/no SDK blocker remains/i);
    expect(readme).not.toMatch(
      /application\/json`\/`\+json` artifact content is explicitly normalized to a redacted error/i,
    );

    const storesRow = readmeToolDetail('omnara_memory_stores');
    expect(storesRow).toMatch(/memory store/i);
    expect(storesRow).toMatch(/list_org/i);
    expect(storesRow).toMatch(/create/i);
    expect(storesRow).toMatch(/update/i);
    expect(storesRow).toMatch(/destructive|permanently/i);
    const filesRow = readmeToolDetail('omnara_memory_files');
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

  it('keeps locale metadata concise (<=300 chars, <=2 sentences) and aligned with package.json', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      description?: string;
    };
    expect(locale.meta?.title).toBe('Omnara agents');
    expect(locale.meta?.detail).toBe('docs/DETAIL.md');
    const description = locale.meta?.description ?? '';
    expect(description.length).toBeGreaterThan(80);
    expect(description.length, 'en locale description is pinned at 272 chars').toBe(272);
    expect(description.length, 'locale description must stay <= 300 chars').toBeLessThanOrEqual(300);
    expect(sentenceCount(description), 'locale description must be <= 2 sentences').toBeLessThanOrEqual(2);
    expect(description).toContain('Omnara');
    expect(description).toMatch(/DeepSeek Harness|dsh/);
    expect(description).toContain('OAuth device login');
    expect(description).toContain('ask-destructive');
    expect(description).toMatch(/archive/i);
    expect(description).toMatch(/delete/i);
    expect(description).toBe(pkg.description);
    expect(description).not.toMatch(/Batch 5|Batch 6/i);
    expect(description).not.toMatch(/sends? (?:push|APNs) notifications?/i);
    expect(description).not.toMatch(/\.\.\.|…/);
    const mentionedToolNames = new Set(description.match(/omnara_[a-z_]+/g) ?? []);
    for (const name of mentionedToolNames) {
      expect(SHIPPED_TOOLS as readonly string[], `unknown tool advertised: ${name}`).toContain(name);
    }
  });

  it('records the Batch 5 token measurement and verification honesty in the README', () => {
    expect(readme).toContain('## First-turn prompt token estimate (26 tools)');
    expect(readme).toMatch(/projectToolSchema/);
    expect(readme).toMatch(/chars\s*\/\s*4/);
    expect(readme).toContain('lowering totals from 36,578/9,154 to 32,077/8,027');
    expect(plan).toContain('22,251');
    expect(plan).toContain('5,571');
    const logStart = plan.indexOf('### Batch 5 — PR #7');
    const logEnd = plan.indexOf('### Batch 6 (v2) — PR #8', logStart);
    expect(logStart, 'Batch 5 log heading').toBeGreaterThan(0);
    expect(logEnd, 'Batch 6 log heading').toBeGreaterThan(logStart);
    const batch5Log = plan.slice(logStart, logEnd);
    const reviewMatch =
      /Round 1 UI\/UX review fixes \(controller-dispatched review at exact SHA `([0-9a-f]{7,40})`/.exec(
        batch5Log,
      );
    expect(reviewMatch, 'plan must record the UI/UX review SHA').not.toBeNull();
    const reviewedSha = reviewMatch?.[1];
    expect(reviewedSha).toBeDefined();
    expect(reviewedSha).toMatch(/^[0-9a-f]{7,40}$/);
    expect(
      readme.match(new RegExp(`completed at SHA \`${reviewedSha ?? ''}\``, 'g'))?.length ?? 0,
    ).toBeGreaterThanOrEqual(2);
    expect(readme).not.toMatch(/UI\/UX expert review is pending/i);
    expect(readme).not.toContain('review is pending the controller-dispatched subagent');
    expect(readme).toMatch(/U1[–-]U7 applied/i);
    expect(readme).toMatch(/rendered Plugin Manager UI\/icon\/detail\/tool cards remain UNVERIFIED/i);
    expect(readme).toMatch(/live `dsh` host|living dsh host|live dsh host/i);
    expect(readme).toMatch(/live Omnara API/i);
    expect(readme).toMatch(/real (?:provider )?tokenizer/i);
    expect(readme).toMatch(/mobile layout|light\/dark themes|accessibility/i);
    expect(readme).toMatch(/no browser was launched/i);
    expect(readme).toMatch(/no `HOME` was changed/i);
    expect(readme).toMatch(/no browser profile was inspected/i);
    expect(readme).toMatch(/no SVG was extracted/i);
    expect(readme).toContain('maintainer-installed `.github/workflows/ci.yml` and `.github/workflows/release.yml`');
    expect(readme).toMatch(/672\/673/);
    expect(readme).toContain(
      `and first-turn tool prompt tokens move to ${EXPECTED_CHARS_LABEL} chars / ${EXPECTED_TOKENS_LABEL} estimated tokens.`,
    );
    expect(readme).toContain(
      `(still 26 tools; ${EXPECTED_CHARS_LABEL} serialized chars / ${EXPECTED_TOKENS_LABEL} estimated tokens)`,
    );
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toMatch(/First release \(v0\.1\.0\)/);
    expect(knownLimits).toContain('published manually to npm by the maintainer');
    expect(knownLimits).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readme).toMatch(/organization API keys work as bearer credentials/i);
    expect(readme).toMatch(/self-hosted Omnara deployment/i);
  });

  it('checks off all Batch 5/6 steps including Step 4 and pins merged completion state', () => {
    // Batch 5 and Batch 6 deliverables exist on this branch.
    expect(existsSync(join(repoRoot, 'tests/e2e-mock-server.test.ts'))).toBe(true);
    expect(existsSync(join(repoRoot, 'tests/secret-leak-fuzz.test.ts'))).toBe(true);
    expect(existsSync(join(repoRoot, 'src/wake-bridge.ts'))).toBe(true);
    expect(existsSync(join(repoRoot, 'tests/wake-bridge.test.ts'))).toBe(true);

    const batch5 = plan.slice(plan.indexOf('### Batch 5'), plan.indexOf('### Batch 6'));
    expect(batch5.length).toBeGreaterThan(0);
    expect(batch5).toMatch(
      /^- \[x\] \*\*Step 1:\*\* Write an end-to-end test booting a local `node:http`/mu,
    );
    expect(batch5).toMatch(/^- \[x\] \*\*Step 2:\*\* Write `tests\/secret-leak-fuzz\.test\.ts`/mu);
    expect(batch5).toMatch(/^- \[x\] \*\*Step 3:\*\* Run `npm pack --dry-run`/mu);
    expect(batch5).toMatch(/^- \[x\] \*\*Step 4:\*\* Full `npm run verify`/mu);
    const batch5LogStart = plan.indexOf('### Batch 5 — PR #7');
    const batch6LogStart = plan.indexOf('### Batch 6 (v2) — PR #8');
    expect(batch5LogStart).toBeGreaterThan(0);
    expect(batch6LogStart).toBeGreaterThan(batch5LogStart);
    expect(plan.slice(batch5LogStart, batch6LogStart)).not.toMatch(/exact-SHA review pending/i);

    const batch6 = plan.slice(plan.indexOf('### Batch 6'));
    expect(batch6.length).toBeGreaterThan(0);
    expect(batch6).toMatch(/^- \[x\] \*\*Step 1:\*\* Extend config with `notifyDebounceMs`/mu);
    expect(batch6).toMatch(/^- \[x\] \*\*Step 2:\*\* Write failing `tests\/wake-bridge\.test\.ts`/mu);
    expect(batch6).toMatch(/^- \[x\] \*\*Step 3:\*\* Implement `src\/wake-bridge\.ts`/mu);
    expect(batch6).toMatch(/^- \[x\] \*\*Step 4:\*\* Docs parity/mu);
    expect(batch6).toMatch(/### Batch 6 \(v2\) — PR #8/);
    expect(plan.slice(batch6LogStart)).not.toMatch(/exact-SHA review pending/i);
    expect(plan).toMatch(/### Batch 5 — PR #7 \(branch `batch-5\/e2e`; merged on `main`\)/);
    expect(plan).toMatch(/### Batch 6 \(v2\) — PR #8 \(branch `batch-6\/wake-bridge`; merged on `main`\)/);
    expect(plan).toMatch(/### Batch 4 — PR #5 \(branch `batch-4\/interactions-artifacts`; merged on `main`\)/);
    expect(plan).toMatch(/### Batch 4b — PR #6 \(branch `batch-4b\/memory`; merged on `main`\)/);
    expect(plan).toMatch(/\*\*Review completed \/ deferred \(merged on `main` in PR #5\):\*\*/);
    expect(plan).toMatch(/\*\*Review completed \/ deferred \(merged on `main` in PR #6\):\*\*/);
    expect(plan).not.toMatch(/exact-SHA (?:fresh )?review pending/i);

    // Batch 4b implementation steps stay checked on this branch.
    const batch4b = plan.slice(plan.indexOf('### Batch 4b'), plan.indexOf('### Batch 5'));
    expect(batch4b).not.toMatch(/^- \[ \] \*\*Step [123]:\*\*/mu);
  });

  it('documents the opt-in wake bridge, its config keys, safety limits, and honest iOS R3 boundary', () => {
    expect(readme).toContain('## Opt-in reactive wake bridge');
    const section = readme.slice(
      readme.indexOf('## Opt-in reactive wake bridge'),
      readme.indexOf('## Install (use in dsh)'),
    );
    expect(section.length).toBeGreaterThan(0);
    const lowerSection = section.toLowerCase();
    for (const expected of [
      'agent.inject',
      'agent.followup',
      'agent.steer',
      'exec.agent',
      'UNTRUSTED EXTERNAL DATA',
      'afterSequence',
      'omnara_read_timeline',
      'maxRenderTextChars',
      'model_output_delta',
      'max_tokens',
      'tool_use',
      'end_turn',
      'refusal',
      'content_filter',
      'includeintermediatetooluse',
      'acknowledgedsequence',
      'before_sequence',
      'tool_result',
      'heartbeat',
      'agent_input',
      'context_checkpoint',
      'notifyDebounceMs',
      'maxAutoWakesPerHour',
      '512',
      'auto-pause',
      'agent/disposed',
      'omnara_logout',
      'fiber',
      'daemon',
      'webhook',
      'Apple APNs push',
      'iPhone',
      'resume',
      'UNVERIFIED',
    ]) {
      expect(lowerSection, `wake section must document ${expected}`).toContain(
        expected.toLowerCase(),
      );
    }
    expect(section).toMatch(/defaults? to `off`/i);
    expect(section).toMatch(/in-process `dsh` Host agent loop/i);
    expect(section).toMatch(/`?inject`? queues silent model-facing context/i);
    expect(section).toMatch(/never wakes an idle driver/i);
    expect(section).toMatch(/followup`?\/`?steer.*background|background.*followup`?\/`?steer/is);
    expect(readme).toMatch(/`?inject`? queues silent model-facing context/i);
    expect(readme).toMatch(/never wakes an idle driver/i);
    expect(section).toMatch(/no .*daemon.*no .*webhook.*no .*Apple APNs push/is);
    expect(section).toMatch(/suspended iPhone is not woken directly/i);
    expect(section).toMatch(/no new tool added by Batch 6/i);
    expect(section).toMatch(/v0\.9\.0 ships 23 tools/i);
    expect(section).toMatch(/tool_result_failed/);
    expect(section).toMatch(/failed.*denied.*canceled/);
    expect(readme).toMatch(/\| `notifyDebounceMs` \| `1500` \|/);
    expect(readme).toMatch(/\| `maxAutoWakesPerHour` \| `30` \|/);
    expect(readme).toMatch(/followup.*steer.*authorize.*background turn wake-ups|background turn wake-ups.*followup.*steer/is);
    const bullet = (start: string, end: string): string => {
      const from = section.indexOf(start);
      const to = section.indexOf(end, from);
      expect(from, `missing ${start}`).toBeGreaterThan(-1);
      expect(to, `missing ${end}`).toBeGreaterThan(from);
      return section.slice(from, to);
    };
    const wakeMessage = bullet('- **Wake message:**', '- **Event filter');
    const debounce = bullet('- **Debounce:**', '- **Rate cap');
    const dedupe = bullet('- **Dedupe:**', '- **Lifecycle disarm:**');
    expect(wakeMessage).toContain('MAX_PENDING_SIGNALS');
    expect(wakeMessage).toMatch(/\b64\b/);
    expect(wakeMessage).toContain('hidden events not shown');
    expect(wakeMessage).toContain('Events: <total> (<shown> shown)');
    expect(wakeMessage).toContain('MAX_WAKE_SNIPPET_CHARS');
    expect(wakeMessage).toMatch(/clamped to `MAX_WAKE_SNIPPET_CHARS` \(200 characters\)/);
    expect(wakeMessage).toMatch(/not in the timeline/i);
    expect(wakeMessage).toContain('omnara_interactions');
    expect(debounce).toContain('Events: N (M shown)');
    expect(debounce).toMatch(/hidden-events cursor line/);
    expect(dedupe).toMatch(/pending cap.*dedupe map/i);
    expect(section).toContain('Watch baseline (no historical replay)');
    expect(section).not.toMatch(/resume from the retained cursor\/ring/);
    expect(section).toContain('acknowledgedSequence = max(current, N)');
    expect(section).toContain(
      'drops **only queued durable signals whose exact sequence was delivered in that call**',
    );
    expect(section).toContain(
      "Future durable signals at or below the arm's historical `baselineSequence` are dropped before dedupe, rate-limit, or wake evaluation",
    );
    expect(section).toContain(
      'Watch `status`/`wait` JSON exposes `wake.baselineSequence`, `wake.acknowledgedSequence`, and `wake.includeIntermediateToolUse` when active.',
    );
    expect(section).toContain(
      'carries retained buffered undelivered events for wait continuity (no wait gap)',
    );
    expect(section).toContain(
      'clamps `lastSavedSequence` to `max(resolved baseline, retained ring max)`',
    );
    expect(section).toContain(
      'an explicit `afterSequence` sets `explicitAfterSequence`, starts clean, discards the retained ring',
    );
    expect(section).toContain(
      'carried with bounded FIFO eviction across pause rearm',
    );
    expect(section).toContain('read in signal suppression, not write-only');
    expect(readme).not.toContain('at or below `acknowledgedSequence`');
    expect(readme).not.toContain('drops queued durable signals at or below');
    expect(section).not.toContain('Future durable signals at or below `acknowledgedSequence`');
    expect(section).toContain(
      "On a paused rearm, omitted `notifyEvents` or `includeIntermediateToolUse` preserve the active arm's narrowed events and opt-in",
    );
    expect(readme).toContain('`tests/wake-bridge.test.ts` (direct API/lifecycle, 34)');
    expect(readme).toContain(
      '`tests/wake-bridge-tool.test.ts` (watch/wait mapping/filter/debounce/rate-cap/dedupe/tagging/bounds/disarm/missing-agent/schemas/StreamHub producer, 62)',
    );
    expect(readme).toContain('`tests/wake-bridge-apply.test.ts` (apply `agent/disposed` adapter, 1)');
    expect(readme).toContain('`tests/permissions.test.ts` (notify gating)');
  });

  it('pins README version, changelog/versioning/staged-CI pointers, and v0.2.2 release wording', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(readme).toMatch(
      /^\*\*Version:\*\* v0\.17\.0 — current release on this branch; the annotated `v0\.17\.0` tag is applied on the release commit on `main` post-merge\.$/m,
    );
    expect(readme).toContain(
      'Previous release `v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets);',
    );
    expect(readme).toContain(
      'Previous release `v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.14.0` is tagged on `main` at `7f86a35` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      'Previous release `v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`; unpublished on npm at PR time with no GitHub Release);',
    );
    expect(readme).toContain(
      '`v0.12.1` is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`; published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files, GitHub Release `v0.12.1` with no assets);',
    );
    expect(readme).toContain(
      '`v0.12.0` is tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`; published to npm 2026-12-27T19:59:41Z, gitHead `15766411`, 163 files, no GitHub Release);',
    );
    expect(readme).toContain(
      '`v0.11.0` is tagged on `main` at `82a6ef81` (annotated tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`; unpublished on npm at PR time);',
    );
    expect(readme).toContain(
      '`v0.10.0` is tagged on `main` at `a3c74347` (annotated tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`; unpublished on npm at PR time);',
    );
    expect(readme).toContain(
      '`v0.9.2` is tagged on `main` at `3280884` (annotated tag object `3107978cb24684f2a240122f2330b3968f7a127e`); `v0.9.1` is tagged on `main` at `7f095a2` (annotated tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`),',
    );
    expect(readme).toMatch(/`v0\.8\.0` (?:is tagged )?at `5e4b330`/);
    expect(readme).not.toContain('tag is created on `main` at merge');
    expect(readme).toMatch(/\*\*Version:\*\* v0\.17\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.16\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.15\.1 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.15\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.14\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.13\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.12\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.11\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.10\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.9\.2 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.12\.2 — current release \(tagged on `main`\)/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.8\.0 — current release/);
    expect(readme).toContain('[`CHANGELOG.md`](CHANGELOG.md)');
    expect(readme).toContain('[`VERSIONING.md`](VERSIONING.md)');
    expect(readme).toContain('[`docs/ci/README.md`](docs/ci/README.md)');
    expect(readme).toMatch(/\[Unreleased\]/);
    expect(readme).toMatch(/reserved for future/i);
    expect(readme).toMatch(/staged (?:CI\/release(?:\/publish)? )?workflow templates/i);
    expect(readme).toMatch(/all planned v0\.1\.0 batches \(0–6\) and v0\.2\.0 batches \(7–9\) are complete/);
    expect(readme).toMatch(/`v0\.1\.0` remains an immutable earlier tag at `4b00de5`/);
    expect(readme).toContain('annotated tag `v0.2.1` at `f3f63a4`');
    expect(readme).toMatch(/v0\.2\.1` remains an immutable earlier release/);
    expect(readme).toContain('annotated tag `v0.2.0` at `a4b76c7`');
    expect(readme).toMatch(/v0\.2\.0` remains an immutable earlier release/);
    expect(readme).toContain('annotated tag `v0.2.2` at `efe0d9f`');
    expect(readme).toContain('annotated tag `v0.7.0` at `fccf2a7`');
    expect(readme).toContain('annotated tag `v0.6.0` at `37a7394`');
    expect(readme).toContain('annotated tag `v0.5.1` at `26e8b90`');
    expect(readme).toContain('annotated tag `v0.5.0` at `e9ef0d4`');
    expect(readme).toContain('annotated tag `v0.4.0` at `1a97fdb`');
    expect(readme).toContain('annotated tag `v0.3.0` at `1c8ba53`');
    const rows = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows;
    const highlight = (version: string): string =>
      rows.find((row) => row[0]?.replace(/`/gu, '') === version)?.[2] ?? '';
    expect(highlight('v0.2.1')).toMatch(/git-hosted installs without `npm`/);
    expect(highlight('v0.2.2')).toMatch(/Compatibility patch for dsh|Compatibility patch/);
    expect(highlight('v0.3.0')).toMatch(/UX minor/);
    expect(highlight('v0.4.0')).toMatch(/Fish Pocket UX/);
    expect(highlight('v0.5.0')).toMatch(/Reasoning separation/);
    expect(highlight('v0.5.1')).toMatch(/Node-24 action majors/);
    expect(highlight('v0.6.0')).toMatch(/Wake stop-reason/);
    expect(highlight('v0.7.0')).toMatch(/Backlog\/tokens/);
    expect(highlight('v0.8.0')).toMatch(/config\/usage\/trace\/slash-commands minor release/);
    expect(highlight('v0.9.0')).toMatch(/Minor release: B1/);
    expect(highlight('v0.17.0')).toMatch(/Current minor release/);
    expect(highlight('v0.16.0')).toMatch(/Previous minor release/);
    expect(highlight('v0.15.1')).toMatch(/Previous patch release/);
    expect(highlight('v0.15.0')).toMatch(/Previous minor release/);
    expect(highlight('v0.14.0')).toMatch(/Previous minor release/);
    expect(highlight('v0.13.0')).toMatch(/Previous minor release/);
    expect(highlight('v0.12.2')).toMatch(/Previous patch release/);
    expect(highlight('v0.12.0')).toMatch(/Previous release/);
    expect(highlight('v0.11.0')).toMatch(/Previous minor release/);
    expect(highlight('v0.10.0')).toMatch(/allowArchiveWithoutAsk/);
    expect(highlight('v0.9.2')).toMatch(/Previous patch release/);
    expect(highlight('v0.9.1')).toMatch(/Patch release: three dogfooding bug fixes/);
    expect(readme).toMatch(/\*\*v0\.17\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.16\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.15\.1\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.15\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.14\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.13\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.12\.2\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.12\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.11\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.10\.0\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.9\.2\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.9\.1\*\* is the current release/);
    expect(readme).not.toMatch(/\*\*v0\.9\.0\*\* is the current release/);
    expect(readme).toMatch(/\*\*v0\.8\.0\*\* was released\/tagged on `main` at squash merge `5e4b330`/);
    expect(readme).toMatch(/\*\*v0\.7\.0\*\* was released\/tagged on `main` at squash merge `fccf2a7`/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.1\.0/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.2\.0/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.2\.1/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.2\.2/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.3\.0/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.4\.0/);
    expect(readme).not.toMatch(/v0\.2\.0 is in development/i);
    expect(readme).not.toMatch(/not yet released or tagged/i);
  });

  it('keeps package-lock.json version, engines, peers, meta, and dev pins in sync with package.json', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
      engines?: Record<string, string>;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
      devDependencies?: Record<string, string>;
    };
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<
        string,
        {
          version?: string;
          engines?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          peerDependencies?: Record<string, string>;
          peerDependenciesMeta?: Record<string, { optional?: boolean }>;
        }
      >;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe(pkg.version);
    const root = lock.packages?.[''] ?? {};
    expect(root.version).toBe(pkg.version);

    const expectedPeers = {
      '@deepseek-ai/cordis': '^4.1.0',
      '@deepseek-ai/dsh-agent': '^0.2.2-rc.5 || ^0.3.0-rc.4',
      '@deepseek-ai/dsh-commands': '^0.2.2-rc.5 || ^0.3.0-rc.4',
      '@deepseek-ai/dsh-credentials': '^0.2.2-rc.5 || ^0.3.0-rc.4',
      '@deepseek-ai/dsh-llm': '^0.2.2-rc.5 || ^0.3.0-rc.4',
      '@deepseek-ai/dsh-tools': '^0.2.2-rc.5 || ^0.3.0-rc.4',
      '@deepseek-ai/schemastery': '^3.19.0',
    };
    expect(pkg.peerDependencies).toEqual(expectedPeers);
    expect(root.peerDependencies).toEqual(expectedPeers);
    const expectedPeerMeta = { '@deepseek-ai/dsh-commands': { optional: true } };
    expect(pkg.peerDependenciesMeta).toEqual(expectedPeerMeta);
    expect(root.peerDependenciesMeta).toEqual(expectedPeerMeta);
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(root.engines).toEqual(pkg.engines);
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(root.dependencies).toEqual(pkg.dependencies);

    const expectedDevPins = {
      '@deepseek-ai/cordis': '~4.2.1',
      '@deepseek-ai/dsh-agent': '0.3.0-rc.5',
      '@deepseek-ai/dsh-commands': '0.3.0-rc.5',
      '@deepseek-ai/dsh-credentials': '0.3.0-rc.5',
      '@deepseek-ai/dsh-llm': '0.3.0-rc.5',
      '@deepseek-ai/dsh-tools': '0.3.0-rc.5',
      '@deepseek-ai/schemastery': '~3.20.1',
    };
    for (const [name, pin] of Object.entries(expectedDevPins)) {
      expect(pkg.devDependencies?.[name], `${name} dev pin`).toBe(pin);
      expect(root.devDependencies?.[name], `${name} lock dev pin`).toBe(pin);
    }
    expect(root.devDependencies).toEqual(pkg.devDependencies);
    expect(root.peerDependencies?.['@deepseek-ai/dsh-commands']).toBe('^0.2.2-rc.5 || ^0.3.0-rc.4');
    expect(root.peerDependenciesMeta?.['@deepseek-ai/dsh-commands']?.optional).toBe(true);
    expect(lock.packages?.['node_modules/@deepseek-ai/dsh-commands']?.version).toBe('0.3.0-rc.5');
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      if (!key.startsWith('node_modules/@deepseek-ai/dsh-')) continue;
      expect(entry.version, `${key} lock version stays on 0.3.0-rc.5`).toBe('0.3.0-rc.5');
      expect(JSON.stringify(entry), `${key} lock entry must not drift back to rc.4`).not.toContain(
        '"version": "0.3.0-rc.4"',
      );
    }
    expect(lock.packages?.['node_modules/@deepseek-ai/cordis']?.version).toBe('4.2.1');
    expect(lock.packages?.['node_modules/@deepseek-ai/schemastery']?.version).toBe('3.20.1');
  });

  it('declares top-level icon, standard metadata, optional commands peer, and dual-line host peer ranges', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      icon?: string;
      exports?: Record<string, unknown>;
      repository?: unknown;
      homepage?: string;
      bugs?: unknown;
      keywords?: unknown;
      engines?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.icon).toBe('icon.svg');
    expect(pkg.exports?.['./icon']).toBe('./icon.svg');
    expect(existsSync(join(repoRoot, 'icon.svg'))).toBe(true);
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/mkarmona/dsh-omnara.git',
    });
    expect(pkg.homepage).toBe('https://github.com/mkarmona/dsh-omnara#readme');
    expect(pkg.bugs).toEqual({ url: 'https://github.com/mkarmona/dsh-omnara/issues' });
    expect(pkg.keywords).toEqual([
      'deepseek-harness',
      'dsh',
      'cordis',
      'plugin',
      'omnara',
      'agents',
    ]);
    for (const name of [
      '@deepseek-ai/dsh-agent',
      '@deepseek-ai/dsh-commands',
      '@deepseek-ai/dsh-credentials',
      '@deepseek-ai/dsh-llm',
      '@deepseek-ai/dsh-tools',
    ]) {
      expect(pkg.peerDependencies?.[name], `${name} peer range`).toBe(
        '^0.2.2-rc.5 || ^0.3.0-rc.4',
      );
      expect(pkg.devDependencies?.[name], `${name} dev pin stays exact`).toBe('0.3.0-rc.5');
    }
    expect(pkg.peerDependencies?.['@deepseek-ai/cordis']).toBe('^4.1.0');
    expect(pkg.peerDependencies?.['@deepseek-ai/schemastery']).toBe('^3.19.0');
    expect(pkg.devDependencies?.['@deepseek-ai/cordis']).toBe('~4.2.1');
    expect(pkg.devDependencies?.['@deepseek-ai/schemastery']).toBe('~3.20.1');
    expect(pkg.peerDependenciesMeta?.['@deepseek-ai/dsh-commands']?.optional).toBe(true);
    expect(pkg.engines?.dsh).toBe('^0.2.2-rc.5 || ^0.3.0-rc.4');
  });

  it('records the released 0.17.0, 0.16.0, 0.15.1, 0.15.0, 0.14.0, 0.13.0, 0.12.2, 0.12.0, 0.11.0, 0.10.0, 0.9.2, 0.9.1, 0.9.0, 0.8.0, 0.7.0, 0.6.0, 0.5.1, 0.5.0, 0.4.0, 0.3.0, 0.2.2, 0.2.1, 0.2.0, and 0.1.0 entries in CHANGELOG.md', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('# Changelog');
    expect(changelog).toMatch(/Keep a Changelog/);
    expect(changelog).toContain('## [Unreleased]');
    const releasedHeading = /^## \[([0-9]+\.[0-9]+\.[0-9]+)\] - (\d{4}-\d{2}-\d{2})$/gm;
    const released = [...changelog.matchAll(releasedHeading)];
    expect(released.length).toBe(25);
    expect(released.map((match) => match[1])).toEqual([
      '0.17.0',
      '0.16.0',
      '0.15.1',
      '0.15.0',
      '0.14.0',
      '0.13.0',
      '0.12.2',
      '0.12.1',
      '0.12.0',
      '0.11.0',
      '0.10.0',
      '0.9.2',
      '0.9.1',
      '0.9.0',
      '0.8.0',
      '0.7.0',
      '0.6.0',
      '0.5.1',
      '0.5.0',
      '0.4.0',
      '0.3.0',
      '0.2.2',
      '0.2.1',
      '0.2.0',
      '0.1.0',
    ]);
    expect(released.map((match) => match[2])).toEqual([
      '2026-12-30',
      '2026-12-30',
      '2026-12-29',
      '2026-12-29',
      '2026-12-29',
      '2026-12-29',
      '2026-12-29',
      '2026-12-27',
      '2026-12-27',
      '2026-12-27',
      '2026-12-27',
      '2026-12-26',
      '2026-12-26',
      '2026-12-26',
      '2026-12-26',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
      '2026-12-25',
    ]);
    expect(released[0]?.[1]).toBe(pkg.version);
    const unreleasedStart = changelog.indexOf('## [Unreleased]');
    const v0170Start = changelog.indexOf('## [0.17.0]');
    const v0160Start = changelog.indexOf('## [0.16.0]');
    const v0151Start = changelog.indexOf('## [0.15.1]');
    const v0150Start = changelog.indexOf('## [0.15.0]');
    const v0140Start = changelog.indexOf('## [0.14.0]');
    const v0130Start = changelog.indexOf('## [0.13.0]');
    const v0122Start = changelog.indexOf('## [0.12.2]');
    const v0121Start = changelog.indexOf('## [0.12.1]');
    const v0120Start = changelog.indexOf('## [0.12.0]');
    const v0110Start = changelog.indexOf('## [0.11.0]');
    const v0100Start = changelog.indexOf('## [0.10.0]');
    const v092Start = changelog.indexOf('## [0.9.2]');
    const v091Start = changelog.indexOf('## [0.9.1]');
    const v090Start = changelog.indexOf('## [0.9.0]');
    const v080Start = changelog.indexOf('## [0.8.0]');
    const v070Start = changelog.indexOf('## [0.7.0]');
    const v060Start = changelog.indexOf('## [0.6.0]');
    const v051Start = changelog.indexOf('## [0.5.1]');
    const v050Start = changelog.indexOf('## [0.5.0]');
    const v040Start = changelog.indexOf('## [0.4.0]');
    const v030Start = changelog.indexOf('## [0.3.0]');
    const v022Start = changelog.indexOf('## [0.2.2]');
    const v021Start = changelog.indexOf('## [0.2.1]');
    const v020Start = changelog.indexOf('## [0.2.0]');
    const v010Start = changelog.indexOf('## [0.1.0]');
    expect(unreleasedStart).toBeGreaterThan(0);
    expect(v0170Start).toBeGreaterThan(unreleasedStart);
    expect(v0160Start).toBeGreaterThan(v0170Start);
    expect(v0151Start).toBeGreaterThan(v0160Start);
    expect(v0150Start).toBeGreaterThan(v0151Start);
    expect(v0140Start).toBeGreaterThan(v0150Start);
    expect(v0130Start).toBeGreaterThan(v0140Start);
    expect(v0122Start).toBeGreaterThan(v0130Start);
    expect(v0121Start).toBeGreaterThan(v0122Start);
    expect(v0120Start).toBeGreaterThan(v0121Start);
    expect(v0110Start).toBeGreaterThan(v0120Start);
    expect(v0100Start).toBeGreaterThan(v0110Start);
    expect(v092Start).toBeGreaterThan(v0100Start);
    expect(v091Start).toBeGreaterThan(v092Start);
    expect(v090Start).toBeGreaterThan(v091Start);
    expect(v080Start).toBeGreaterThan(v090Start);
    expect(v070Start).toBeGreaterThan(v080Start);
    expect(v060Start).toBeGreaterThan(v070Start);
    expect(v051Start).toBeGreaterThan(v060Start);
    expect(v050Start).toBeGreaterThan(v051Start);
    expect(v040Start).toBeGreaterThan(v050Start);
    expect(v030Start).toBeGreaterThan(v040Start);
    expect(v022Start).toBeGreaterThan(v030Start);
    expect(v021Start).toBeGreaterThan(v022Start);
    expect(v020Start).toBeGreaterThan(v021Start);
    expect(v010Start).toBeGreaterThan(v020Start);

    const unreleased = changelog.slice(unreleasedStart, v0170Start);
    expect(unreleased).toMatch(/future/i);
    expect(unreleased).toMatch(/v0\.17\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.16\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.15\.1[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.15\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.14\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.13\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.12\.2[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.12\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.11\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.10\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.9\.2[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.9\.1[^\n]*current release/);
    expect(unreleased).not.toMatch(/v0\.9\.0[^\n]*current release/);
    expect(unreleased).not.toMatch(/Batch [789]/);
    expect(unreleased).not.toMatch(/^## \[0\.5\.0\]/m);
    expect(unreleased).not.toMatch(/^## \[0\.4\.0\]/m);
    expect(unreleased).not.toMatch(/^## \[0\.3\.0\]/m);
    expect(unreleased).not.toMatch(/^## \[0\.2\.2\]/m);
    expect(unreleased).not.toMatch(/^## \[0\.2\.1\]/m);
    expect(unreleased).not.toMatch(/^## \[0\.2\.0\]/m);

    const v0170 = changelog.slice(v0170Start, v0160Start);
    expect(
      v0170.split('43,452 serialized chars / 10,872 estimated tokens').length - 1,
      '0.17.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    expect(
      v0170.split('43,368 serialized chars / 10,851 estimated tokens').length - 1,
      '0.17.0 entry does not cite the old token sentence as a repeated pin',
    ).toBe(0);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md):27 pre-1.0 rules',
      '0.5.0` precedent',
      'this is **`0.17.0`**',
      'wire behavior',
      '`include_archived: true`',
      'activityState',
      '470 → 491',
      '43,368 → 43,452',
      '26 tools',
      'rendered output',
      'archivedAt',
      '43,452 serialized chars / 10,872 estimated tokens',
      '4,031',
      '`dsh-omnara-0.17.0.tgz`',
      'README metric at this v0.17.0 bump: `240,889 chars / 1,383 lines`',
      'full suite **1337 tests across 37 files**',
      'manual proofs run at release time; not test-pinned',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '46 unchecked / 0 checked',
      'UNVERIFIED',
    ]) {
      expect(v0170, `0.17.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0170).toMatch(/### Fixed/);
    expect(v0170).toMatch(/### Changed/);
    expect(v0170).toMatch(/### Verification/);
    expect(v0170).not.toContain('this is **`0.16.2`**');
    expect(v0170).not.toContain('this is **`1.0.0`**');

    const v0160 = changelog.slice(v0160Start, v0151Start);
    expect(
      v0160.split('43,368 serialized chars / 10,851 estimated tokens').length - 1,
      '0.16.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    expect(
      v0160.split('42,894 serialized chars / 10,733 estimated tokens').length - 1,
      '0.16.0 entry states the v0.15.1 token baseline exactly once',
    ).toBe(1);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.16.0`**',
      '26 → 26 tools',
      'view: \'messages\'',
      'eventKinds',
      'contains',
      '1–200',
      'already-redacted projected `event.text`',
      'only when `includeReasoning: true`',
      'single-request fast path',
      '42,894 serialized chars / 10,733 estimated tokens',
      '43,368 serialized chars / 10,851 estimated tokens',
      '10,851 estimated tokens',
      '4,031 chars',
      '`dsh-omnara-0.16.0.tgz`',
      'README metric at this v0.16.0 bump: `237,141 chars / 1,369 lines`',
      'full suite **1333 tests across 37 files**',
      'manual proofs run at release time; not test-pinned',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0160, `0.16.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0160).toMatch(/### Added/);
    expect(v0160).toMatch(/### Changed/);
    expect(v0160).toMatch(/### Verification/);
    expect(v0160).not.toContain('this is **`0.15.2`**');
    expect(v0160).not.toContain('this is **`1.0.0`**');

    const v0151 = changelog.slice(v0151Start, v0150Start);
    expect(
      v0151.split('42,894 serialized chars / 10,733 estimated tokens').length - 1,
      '0.15.1 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.15.1`**',
      '26 → 26 tools',
      'zero runtime/behaviour change',
      '42,894 serialized chars / 10,733 estimated tokens',
      '4,031 chars',
      '`dsh-omnara-0.15.1.tgz`',
      'README metric at this v0.15.1 bump: `231,928 chars / 1,347 lines`',
      'full suite **1243 tests across 36 files**',
      'manual proofs run at release time; not test-pinned',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0151, `0.15.1 entry must mention ${required}`).toContain(required);
    }
    expect(v0151).toMatch(/### Fixed/);
    expect(v0151).toMatch(/### Changed/);
    expect(v0151).toMatch(/### Verification/);
    expect(v0151).not.toContain('this is **`0.16.0`**');
    expect(v0151).not.toContain('still **25 tools**');

    const v0150 = changelog.slice(v0150Start, v0140Start);
    expect(
      v0150.split('42,775 serialized chars / 10,703 estimated tokens').length - 1,
      '0.15.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.15.0`**',
      '26 → 26 tools',
      '5 Core + 7 Advanced = 12 controls',
      'Option A',
      '42,775 serialized chars / 10,703 estimated tokens',
      '4,031 chars',
      'dsh-omnara-0.15.0.tgz',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0150, `0.15.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0150).toMatch(/### Added/);
    expect(v0150).toMatch(/### Changed/);
    expect(v0150).toMatch(/### Verification/);
    expect(v0150).not.toContain('this is **`0.14.1`**');
    expect(v0150).not.toContain('still **25 tools**');

    const v0140 = changelog.slice(v0140Start, v0130Start);
    expect(
      v0140.split('42,775 serialized chars / 10,703 estimated tokens').length - 1,
      '0.14.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      '26 → 26 tools',
      'type: \'integration\'',
      'narrow captain-approved boundary override for integration-target cron writes',
      'sliceCharsSafe',
      'setOwn',
      '42,775 serialized chars / 10,703 estimated tokens',
      'full suite **1230 tests across 36 files**',
      'dsh-omnara-0.14.0.tgz',
      'README metric at this v0.14.0 bump: `222,925 chars / 1,311 lines`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0140, `0.14.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0140).toMatch(/### Added/);
    expect(v0140).toMatch(/### Fixed/);
    expect(v0140).toMatch(/### Changed/);
    expect(v0140).toMatch(/### Verification/);
    expect(v0140).toContain('this is **`0.14.0`**');
    expect(v0140).not.toContain('this is **`0.13.1`**');
    expect(v0140).not.toContain('still **25 tools**');

    const v0130 = changelog.slice(v0130Start, v0122Start);
    expect(
      v0130.split('42,712 serialized chars / 10,687 estimated tokens').length - 1,
      '0.13.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release',
      'VERSIONING.md',
      '0.12.3',
      '1.0.0',
      'one new tool',
      'omnara_cron_triggers',
      'list`, `get`, `create`, `update`, `delete`, `run`',
      '25 → 26 tools',
      'narrow captain-approved boundary override for project-scoped `cron-triggers`',
      'allowCronDeleteWithoutAsk',
      '5 Core + 5 Advanced = 10',
      'CRON_DELETE_APPROVALS_GUIDANCE',
      'DESTRUCTIVE_APPROVALS_GUIDANCE',
      'allowArchiveWithoutAsk',
      'messageTemplateTruncated`/`settingsTruncated',
      'failureReport` and `lastRun` stay separate fields',
      'maxResponseBytes',
      'trimToBudget',
      'Idempotency-Key',
      'Retry key:',
      'agentIdKind',
      '42,712 serialized chars / 10,687 estimated tokens',
      '9 families',
      'Cron triggers',
      'description 170 chars / 1 sentence',
      '4,031 chars / 65-char headroom',
      '272/272',
      '0.12.2` → `0.13.0`',
      'README metric at this v0.13.0 bump: `215,688 chars / 1,285 lines`',
      'full suite **1214 tests across 36 files**',
      '167 files',
      'dsh-omnara-0.13.0.tgz',
      '156 tracked LF files',
      'fac957f',
      '0576559f',
      'no `v0.13.0` tag on this branch',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0130, `0.13.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0130).toMatch(/### Added/);
    expect(v0130).toMatch(/### Changed/);
    expect(v0130).toMatch(/### Verification/);
    expect(v0130).toContain('this is **`0.13.0`**');
    expect(v0130).not.toContain('this is **`0.12.3`**');
    expect(v0130).not.toContain('not yet published to npm');
    expect(v0130).not.toContain('still **25 tools**');
    expect(v0130).not.toContain('1.0.0` is released');

    const v0122 = changelog.slice(v0122Start, v0121Start);
    for (const required of [
      'Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'still **25 tools**',
      '40,241 serialized chars / 10,069 estimated tokens',
      'full suite **1166 tests across 35 files**',
      '163 files',
      'dsh-omnara-0.12.2.tgz',
      '152 tracked LF files',
      'README metric at this v0.12.2 bump: `202,263 chars / 1,225 lines`',
      '0.12.1` → `0.12.2`',
    ]) {
      expect(v0122, `0.12.2 entry must mention ${required}`).toContain(required);
    }
    expect(v0122).toContain('this is **`0.12.2`**');

    const v0121 = changelog.slice(v0121Start, v0120Start);
    for (const required of [
      '0.12.1',
      'VERSIONING.md',
      'Patch release',
      '0.13.0',
      '1.0.0',
      'plugins.bundle.config',
      'Plugins → dsh-omnara',
      'plugins.row.config',
      'dsh-omnara#dsh-omnara',
      'BundleConfigPage',
      'RowConfigPage',
      'ctx.configForms.get(\'dsh-omnara\')',
      'unsubscribes on unmount',
      "never calling the shared controller's `.dispose()`",
      'on unmount it only invokes the subscription disposer returned by `subscribe`, a function or `{ dispose() }` object',
      'dsh.client.immediately',
      'dsh-client-modules@0.3.0-rc.5',
      'script isolation',
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-settings',
      '@deepseek-ai/dsh-client-ui-plugin-manager',
      'dsh-client-ui-settings-shell@0.2.2-rc.5',
      'Module `inject` adds `configForms`',
      'schemaDecodeFailed',
      'namespaceMismatch',
      'en`/`es`/`zh`',
      '25 tools',
      '272/272',
      '4,031 chars / 65-char headroom',
      '40,241 serialized chars / 10,069 estimated tokens',
      '0.12.0` → `0.12.1`',
      'package.json',
      'package-lock.json',
      'README metric at this v0.12.1 bump:',
      'full suite **1152 tests across 35 files**',
      '163 files',
      'dsh-omnara-0.12.1.tgz',
      '152 tracked LF files',
      '15766411',
      'bf94398f',
      '2026-12-27T19:59:41Z',
      'latest',
      'no GitHub Release',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]',
      'dist-tags.latest = "0.12.0"',
      '0.10.0` and `0.11.0` remain unpublished',
      'GitHub Releases exist only for `v0.9.0`',
      'no `v0.12.1` tag on this branch',
      'post-merge',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(v0121, `0.12.1 entry must mention ${required}`).toContain(required);
    }
    expect(v0121).toMatch(/### Fixed/);
    expect(v0121).toMatch(/### Changed/);
    expect(v0121).toMatch(/### Verification/);
    expect(v0121).not.toContain('this is **`0.13.0`**');
    expect(v0121).not.toContain('this is **`1.0.0`**');
    expect(v0121).not.toContain('not yet published to npm');

    const v0120 = changelog.slice(v0120Start, v0110Start);
    for (const required of [
      '0.12.0',
      'VERSIONING.md',
      'Minor release',
      '0.11.1',
      '1.0.0',
      'two new tools',
      'omnara_agent_profiles',
      'createAgentConfig',
      'omnara_skills',
      '23 → 25 tools',
      'narrow admin-boundary override',
      'org/RBAC/billing/budgets/cron/webhooks/integrations',
      'model-providers/MCP/OTel/secrets/`omnara_tool_calls` remain permanently out of scope',
      '`list`, `get`, `create`,',
      '`update`, `rename`, and `delete`',
      'configId',
      'configSource',
      'no `budgets` ever sent',
      'Idempotency-Key` is sent only',
      'createAgentProfile',
      'partial failure',
      'reuse `configId "<id>"`',
      'expectedCurrentConfigId',
      '409` conflict hints plus `currentDigest`/`issues`',
      '422` field diagnostics',
      'strictly\n  `ask` in both approval modes',
      'never loosened by `allowArchiveWithoutAsk: true`',
      'list`/`get` allow/allow/ask/allow',
      'rename` allow/ask/ask/allow',
      'delete` ask/ask/ask/allow',
      'usage` is omitted',
      'omnara_usage` target `agent_profile`',
      'AgentConfigDefinition.agents',
      'all_project_agents?',
      'agent_ids?',
      'agent_profile_ids?',
      'passed\n  verbatim',
      'never silently injects `all_project_agents: true`',
      "new profile's `config.agents`",
      "calling peer's `config.agents`",
      'direct\n  `omnara_send_message` works with user credentials',
      'read-only skills surface',
      'ownerKind` → `owner_kind`',
      'ownerProjectId` → `owner_project_id`',
      'availability` `direct`/`grant`',
      'no `owner_project_id`',
      'maxEventTextBytes',
      'skillMdTruncated',
      'filesTruncated',
      'zero filesystem reads and no',
      'archive-byte fetch',
      'grant + target project mapping',
      'skill CRUD and grant mutations are deferred out of scope',
      '272/272',
      '9 `.volatile()` live config fields',
      'allowArchiveWithoutAsk',
      'user-only config boundary',
      '40,241 serialized chars / 10,069 estimated tokens',
      'Profiles & skills',
      '1,303',
      'Projects & agents',
      '3,999',
      '4,031 chars / 65-char headroom',
      'detailed views max line 96',
      '0.11.0` → `0.12.0`',
      'README metric at this v0.12.0 bump:',
      '1106 tests across 35 files',
      '**1110 tests across 35 files** after the final partial-failure error-bound fix',
      '1110/1110 tests across 35 files',
      'dec157b9',
      '4 partial-failure error-bound tests',
      '9568a6cb3afdb19e964ec3b1583afefa4a13c307',
      '163 files',
      'dsh-omnara-0.12.0.tgz',
      '152 tracked LF files',
      '82a6ef81',
      'd3d82ebf',
      '82a6ef814f559cbfedcccd8ffaf2a81d28e402a6',
      'unpublished on\n  npm at PR time',
      'a3c74347',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      'dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published',
      '2026-12-26T21:46:19Z',
      '2026-12-26T18:53:03Z',
      '51967483701',
      'latest` remains `0.9.2`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      '0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR',
      'GitHub Releases exist only for `v0.9.0`',
      'no `v0.12.0`\n  tag on this release branch',
      'post-merge',
      'zero `.github/**` edits',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '1.0.0` still waits',
      'UNVERIFIED',
    ]) {
      expect(v0120, `0.12.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0120).toMatch(/### Added/);
    expect(v0120).toMatch(/### Changed/);
    expect(v0120).toMatch(/### Release facts/);
    expect(v0120).toMatch(/### Verification/);
    expect(v0120).toContain('this is **`0.12.0`**');
    expect(v0120).not.toContain('this is **`0.11.1`**');
    expect(v0120).not.toContain('not yet published to npm');

    const v0110 = changelog.slice(v0110Start, v0100Start);
    for (const required of [
      '0.11.0',
      'VERSIONING.md',
      'Minor release',
      '0.10.1',
      '1.0.0',
      'unwatch <agentId> [--forget]',
      'watches [--prune]',
      'forget?: boolean',
      'prune_retained',
      '`allow` under `ask-destructive`',
      '`ask` under `ask-mutating`/`ask-all`',
      'omnara_send_message',
      'omnara_launch_agent',
      'omitted = no watch',
      'never defaults `notify`',
      'watchSkipped',
      'max_active_streams',
      'no_agent_context',
      'watch_error',
      'latest saved-event sequence',
      'no replay',
      'watchArmedNotify',
      'already-active',
      'includeSubagents',
      'parentAgentId',
      'no new',
      '23 tools',
      '272/272',
      '9\n`.volatile()`',
      'allowArchiveWithoutAsk',
      'user-only',
      'local retained',
      'server history is untouched',
      'active and live errored',
      'never call `cancelAgent`',
      'future\n  implicit-baseline watch starts from the latest saved event',
      '35,030',
      '8,766',
      'forgetRetainedWatch',
      'pruneRetainedWatches',
      'a3c7434704800bec28e2c7c57708caf761b0ed76',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      'unpublished on npm at PR time',
      'dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published',
      '2026-12-26T21:46:19Z',
      '2026-12-26T18:53:03Z',
      '51967483701',
      'latest` remains `0.9.2`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      'GitHub Releases exist only for `v0.9.0`',
      'no `v0.11.0` tag on this release branch',
      'post-merge',
      'unpublished with no\n  GitHub Release at PR time',
      '`workflow_dispatch`-only',
      'zero `.github/**` edits',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '1.0.0` still waits',
      '1064 tests across 33 files',
      'suite **1064 tests',
      '163eba282cf03b1fa74333b37d5d5d19c96fa174',
      '155 files',
      'dsh-omnara-0.11.0.tgz',
      '144 tracked LF files',
      '4,031 chars / 65-char headroom',
      'detailed views max line 96',
      'UNVERIFIED',
    ]) {
      expect(v0110, `0.11.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0110).toMatch(/### Added/);
    expect(v0110).toMatch(/### Changed/);
    expect(v0110).toMatch(/### Release facts/);
    expect(v0110).toMatch(/### Verification/);
    expect(v0110).toContain('this is **`0.11.0`**');
    expect(v0110).not.toContain('this is **`0.10.1`**');
    expect(v0110).not.toContain('not yet published to npm');

    const v0100 = changelog.slice(v0100Start, v092Start);
    for (const required of [
      '0.10.0',
      'VERSIONING.md',
      'Minor release',
      'allowArchiveWithoutAsk',
      'default `false`',
      'archive-only',
      'ask-destructive',
      'ask-mutating',
      'ask-all',
      'memory delete',
      'token revoke',
      'unknown/unlisted tools remain `ask`',
      'one-way',
      'no unarchive API',
      'user-only',
      'no LLM tool or `/omnara` command flips',
      '.volatile()',
      'allowArchiveWithoutAsk',
      'permissionMode',
      'defaultOrgId',
      'defaultProjectId',
      'streamDeltas',
      'maxEventsPerRead',
      'defaultWaitTimeoutMs',
      'notifyDebounceMs',
      'maxAutoWakesPerHour',
      'permissions.ts',
      'tool-helpers.ts',
      'commands.ts',
      'stream-hub.ts',
      'wake-bridge.ts',
      'tools/{watch,timeline,artifacts}.ts',
      '.get()',
      'plain-value-safe',
      '12 patch-only fields',
      'readOptionalString',
      'never forwards `orgID: ""`',
      'dist/ui/client.js',
      'classic script',
      './client',
      'platform: "web"',
      'immediately: true',
      '@deepseek-ai/dsh-client-ui-plugin-manager',
      'plugins.row.config',
      'dsh-omnara#dsh-omnara',
      'en`/`es`/`zh',
      '5 Core',
      '4 Advanced',
      'role="switch"',
      'aria-checked',
      '<select>',
      'inline range validation',
      'Save',
      'Reset to default',
      '{ op: "set", path: [field], value }',
      'including `0`',
      '{ op: "unset", path: [field] }',
      'never `null`/`""`',
      'absent `form`',
      'loading`/`unavailable',
      'writable: false',
      'stale-`revision` refusal',
      'transport-failure',
      '--dsw-alias-*',
      '390px/coarse-pointer',
      'zero new runtime dependencies',
      'moduleDetection: "legacy"',
      '`dist/client.js` remains the Host',
      'rendered live Configure UI remains **UNVERIFIED**',
      '/omnara archive',
      '4,031 chars / 65-char headroom / longest line 93 / detailed views max',
      'line 96',
      '4,096',
      '21 config keys',
      '4-level scope precedence',
      '155-file pack',
      'no new tools',
      'still 23',
      'wire-protocol changes',
      '32,077',
      '8,027',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '1.0.0',
      'blocked on `@omnara/sdk@0.1.67`',
      '0.10.0` is unpublished to npm',
      'no `.github/**` edits',
      'workflow_dispatch',
      'OIDC trusted publishing',
      'no repository secret',
      'Branch live record: **1018 tests across 33 files** at B3 head',
      'full suite **1018 tests across 33 files**',
      '24a782a2',
      '155',
      'dsh-omnara-0.10.0.tgz',
      '144 tracked LF files',
      '3280884fd05fb6aee9ee1480a5832735ecef67d8',
      '3107978cb24684f2a240122f2330b3968f7a127e',
      '2026-12-26T21:46:19Z',
      '151 files',
      'gitHead `3280884`',
      'no GitHub Release',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      'dist-tags.latest = "0.9.2"',
      'GitHub Releases exist only for `v0.9.0`',
      '51967483701',
      'pre-#38 workflow',
      '0.0.0-stage',
      'earlier releases remain unpublished',
      'The v0.10.0 release branch created no tag of its own',
      'immutable annotated `v0.10.0` tag was applied on the release commit on `main` post-merge (commit `a3c74347`, tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`)',
      'no npm publish or GitHub Release has been created for `0.10.0`',
      'PR #38 (`bd8d0bd`)',
      'UNVERIFIED',
    ]) {
      expect(v0100, `0.10.0 entry must mention ${required}`).toContain(required);
    }
    expect(v0100).toMatch(/### Added/);
    expect(v0100).toMatch(/### Changed/);
    expect(v0100).toMatch(/### Verification/);
    expect(v0100).toContain('this is **`0.10.0`**');
    expect(v0100).not.toContain('this is **`0.9.3`**');
    expect(v0100).not.toContain('not yet published to npm');
    expect(v0100).not.toContain('Only `dsh-omnara@0.9.0` was published');
    expect(v0100).not.toContain('earlier releases remain unpublished and `0.9.2`');

    const v092 = changelog.slice(v092Start, v091Start);
    for (const required of [
      '0.9.2',
      'VERSIONING.md',
      'patch',
      'retained',
      'not_started',
      'stopped',
      'StreamHub.status',
      'Omnara watches (<N active, <M retained>):',
      'Omnara watches (0 active, 1 retained, 1 errored):',
      '`/omnara watches` active/retained/errored grouping/summary',
      'Retained snapshots (no open stream or auto-wake):',
      'Errored watches (no open stream; last stream errored):',
      'stopped snapshot retained; no open stream or auto-wake',
      '!active && connectionState === \'stopped\'',
      'connection: error',
      'no schema widening',
      '4,028',
      '68-char headroom',
      'no new tools',
      'permission classification changes',
      'wire-protocol changes',
      'blocked on `@omnara/sdk@0.1.67`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'npm view @omnara/sdk version',
      'suite **970 tests across 31 files**.',
      'full suite **970 tests across 31 files**',
      '151 files',
      'dsh-omnara-0.9.2.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      '7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d',
      'be2af77b6d67c6afd796bc6bdbc996f24e5adce7',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'docs/LIVE-CHECKLIST.md',
      'README.md',
      '51967483701',
      'pre-#38 workflow',
      '0.0.0-stage',
      'placeholder stub',
      'earlier releases remain unpublished',
      'GitHub Release `v0.9.0` exists',
      'PR #38 (`bd8d0bd`)',
      'OIDC trusted publishing',
      'no repository secret',
      'workflow_dispatch',
      '`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing',
      'with no GitHub Release',
      '`dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run `51967483701`',
      'registry versions are `["0.0.0-stage","0.9.0","0.9.1"]` with `dist-tags.latest = "0.9.1"`',
      '0.9.2` has not been published to npm at PR time',
      'no `v0.9.2` tag on this release branch',
      'no npm publish or GitHub Release has been created for `0.9.2`',
      'v0.9.1` (`7f095a2`, tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`)',
      'v0.9.0` (`628f271`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`)',
      'pnpm-without-npm',
      'Plugin Manager UI',
      'translated es/zh Plugin Manager UI',
      'rendered `/omnara watches`/command cards',
      'UNVERIFIED',
    ]) {
      expect(v092, `0.9.2 entry must mention ${required}`).toContain(required);
    }
    expect(v092).toMatch(/### Fixed/);
    expect(v092).toMatch(/### Changed/);
    expect(v092).toMatch(/### Verification/);
    expect(v092).not.toContain('not yet published to npm');
    expect(v092).not.toContain('the `v0.9.2` tag is not on this release branch');
    expect(v092).not.toContain('no `v0.9.1` tag');
    expect(v092).not.toContain('Only `dsh-omnara@0.9.0` was published');
    expect(v092).not.toContain('`0.9.1` has not been published');
    expect(v092).not.toContain('earlier releases remain unpublished and `0.9.1`');

    const v091 = changelog.slice(v091Start, v090Start);
    for (const required of [
      '0.9.1',
      'VERSIONING.md',
      'patch',
      'pendingInteraction',
      'Open interaction pending: check interactions or agent state before assuming',
      'awaitingToolCalls',
      'openInteractions',
      'model_output',
      'tool_result',
      'tool_call_update',
      'stop',
      'agent-scope',
      'omnara_interactions',
      'permission classification changes',
      'wire-protocol changes',
      'stream_error',
      'Agent event stream stalled',
      'recoverable',
      'buffered',
      'afterSequence',
      'catch-up hint',
      'reconnectEpoch',
      'pendingRevision',
      'tool_call_id',
      'awaitingToolCalls',
      'expectedRevision: null',
      'notifyDebounceMs',
      'needsAuthoritativeRefresh',
      'lastError',
      'trimSnippetToBoundary',
      'MAX_WAKE_SNIPPET_CHARS',
      '…',
      'UNTRUSTED',
      'CJK',
      'blocked on `@omnara/sdk@0.1.67`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'npm view @omnara/sdk version',
      'suite **963 tests across 31 files**.',
      'full suite **963 tests across 31 files**',
      '151 files',
      'dsh-omnara-0.9.1.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      'fbe6cb73fd54a74c2d04cb8b2ee5f063a025dff5',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'no new tools',
      'docs/LIVE-CHECKLIST.md',
      'README.md',
      '51967483701',
      'pre-#38 workflow',
      '0.0.0-stage',
      'placeholder stub',
      'earlier releases remain unpublished',
      'GitHub Release `v0.9.0` exists',
      'PR #38 (`bd8d0bd`)',
      'OIDC trusted publishing',
      'no repository secret',
      'workflow_dispatch',
      'no `v0.9.1` tag on this release branch',
      'no npm publish or GitHub Release had been created for',
      'at release time',
      'npm state at v0.9.1 release time:',
      '`dsh-omnara@0.9.1` itself was later published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release',
      '(see the `[0.9.2]` entry)',
      'v0.9.0` (`628f271`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`)',
      'pnpm-without-npm',
      'Plugin Manager UI',
      'translated es/zh Plugin Manager UI',
      'rendered command cards',
      'UNVERIFIED',
    ]) {
      expect(v091, `0.9.1 entry must mention ${required}`).toContain(required);
    }
    expect(v091).toMatch(/### Fixed/);
    expect(v091).toMatch(/### Changed/);
    expect(v091).toMatch(/### Verification/);
    expect(v091).not.toContain('not yet published to npm');
    expect(v091).not.toContain('no npm publish and no GitHub Release');
    expect(v091).not.toContain('the `v0.9.1` tag is not on this release branch');
    expect(v091).not.toContain('Live npm truth: only `dsh-omnara@0.9.0` was published');
    expect(v091).not.toContain('and `0.9.1` has not been published');

    const v090 = changelog.slice(v090Start, v080Start);
    for (const required of [
      '0.9.0',
      'VERSIONING.md',
      '0.8.1',
      'minor',
      'B1',
      'B2a',
      'B2b',
      'B3',
      'B4',
      'B5',
      'B6',
      'B7',
      'blocked on `@omnara/sdk@0.1.67`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'media_ref',
      'artifactIds',
      'omnara_artifact',
      'getArtifact',
      'getArtifactContent',
      '32,077',
      '8,027',
      '36,578',
      '9,154',
      '0.3.0-rc.5',
      'OMNARA_SUBCOMMANDS',
      '/omnara agents',
      '/omnara unwatch',
      '/omnara interactions',
      'service.stopWatch',
      'cancelAgent',
      'locale/es.json',
      'locale/zh.json',
      'Agentes de Omnara',
      'Omnara 智能体',
      'zh-CN',
      'en`/`es`/`zh`',
      '272',
      'docs/LIVE-CHECKLIST.md',
      'B4_MEDIA_REF_GATE',
      'npm view @omnara/sdk version',
      '0.1.67',
      '907 tests across 31 files',
      '151 files',
      'dsh-omnara-0.9.0.tgz',
      '140 tracked LF files',
      'pnpm-without-npm',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'a9a755a',
      'publish.yml',
      'workflow_dispatch',
      'v0.8.0',
      '5e4b330',
      'remain immutable',
      'fccf2a7',
      'Post-release addendum (2026-12-26):',
      'published to npm manually by the maintainer',
      'pre-#38 workflow',
      'PR #38 (`bd8d0bd`)',
      'OIDC trusted publishing',
      'no repository secret',
      'GitHub Release',
      '0.0.0-stage',
      'placeholder stub',
      'earlier releases remain unpublished',
      'maintainer sign-off',
      'Plugin Manager UI',
      'translated Plugin Manager UI',
      'rendered command cards',
      'UNVERIFIED',
    ]) {
      expect(v090, `0.9.0 entry must mention ${required}`).toContain(required);
    }
    expect(v090).toMatch(/### Added/);
    expect(v090).toMatch(/### Changed/);
    expect(v090).toMatch(/### Fixed/);
    expect(v090).toMatch(/### Verification/);
    expect(v090).not.toContain('translated Plugin Manager UI and rendered command cards included');
    expect(v090).not.toContain('every gate still unchecked), translated Plugin Manager UI');
    expect(v090).toContain('single version bump');
    expect(v090).toContain('no dependency/engines/peers/dev-pin drift');
    const v090Normalized = v090.replace(/\s+/gu, ' ');
    expect(v090).toContain('Post-release addendum (2026-12-26):');
    expect(v090Normalized).toContain(
      'The annotated `v0.9.0` tag (object `bc06ef53e58c8c4528a0e961629936db20652e4b`) was created on `main` at `628f271`',
    );
    expect(v090Normalized).toContain('GitHub Release `v0.9.0` was created (immutable)');
    expect(v090Normalized).toContain(
      '`dsh-omnara@0.9.0` was published to npm manually by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow (`workflow_dispatch`, `environment: npm`, secret name `DSH_OMNARA_NPMJS` only; never any secret value)',
    );
    expect(v090Normalized).toContain(
      'PR #38 (`bd8d0bd`) later switched `publish.yml` to OIDC trusted publishing (no `registry-url`, no `NODE_AUTH_TOKEN` env, no repository secret)',
    );
    expect(v090Normalized).toContain('earlier releases remain unpublished');
    expect(v090).toContain('0.0.0-stage');
    expect(v090Normalized).not.toContain(
      'not published to npm (npm publish remains manual pending explicit maintainer sign-off, and no GitHub Release is created)',
    );
    expect(v090Normalized).not.toMatch(/the `v0\.9\.0` tag is not on this release branch/);
    expect(v090).not.toContain('no npm publish and no GitHub Release');
    expect(v090).not.toContain('no npm publish/GitHub Release');
    expect(v090).not.toContain('no `v0.9.0` tag on this branch');
    expect(v090).not.toContain('v0.9.1');
    expect(v090).not.toContain('1.0.0 is released');

    const v080 = changelog.slice(v080Start, v070Start);
    for (const required of [
      '0.8.0',
      'VERSIONING.md',
      '0.7.1',
      'minor',
      'omnara_agent_config',
      'getAgentConfig',
      'updateAgentConfig',
      'expectedCurrentConfigId',
      'expected_current_config_id',
      'currentDigest',
      'issues',
      '409',
      '422',
      'omnara_launch_agent',
      'configSource',
      'config_source',
      'source_format',
      'tools',
      'budgets',
      'amount_usd',
      'initialInput',
      'initial_input',
      'content_blocks',
      'TextContentBlock',
      'omnara_usage',
      'getOrgUsageTimeseries',
      'getProjectUsage',
      'getAgentProfileUsage',
      'getAgentUsage',
      'getOrgUsage',
      'view: "trace"',
      'getTurnTrace',
      'traceVariant',
      'OtelTrace',
      'includeUsage',
      'includeAncestors',
      'statsSince',
      'checkMachinePoolConnection',
      'includeSubagents',
      'media_ref',
      'artifactIds',
      'CreateAgentInputContentBlock',
      '/omnara agents',
      '/omnara archive',
      'agt_[a-z2-7]{26}',
      'zero model tokens',
      'omnara_archive_agent` tool remains strictly `ask`',
      '27,061',
      '6,774',
      '36,578',
      '9,154',
      '478/1,909',
      '755/3,020',
      '140 tracked LF files',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      '272',
      'maintainer sign-off',
      'UNVERIFIED',
      'fccf2a7',
      'd10ae15c768e0bab1c14022a972e7b845452547c',
    ]) {
      expect(v080, `0.8.0 entry must mention ${required}`).toContain(required);
    }
    expect(v080).toMatch(/### Added/);
    expect(v080).toMatch(/### Changed/);
    expect(v080).toMatch(/### Fixed/);
    expect(v080).toMatch(/### Verification/);
    expect(v080).toMatch(/36,578\s+serialized chars → 9,154\s+estimated tokens/);
    const v080Flat = v080.replace(/\s+/gu, ' ');
    expect(v080Flat).toContain(
      'from **27,061 serialized chars → 6,774 estimated tokens** to **36,578 serialized chars → 9,154 estimated tokens**',
    );
    expect(v080).toContain(
      '**Total: 36,578 serialized chars → 9,154 estimated tokens**',
    );

    const v070 = changelog.slice(v070Start, v060Start);
    for (const required of [
      '0.7.0',
      'VERSIONING.md',
      '0.6.1',
      'minor',
      'omnara_agent_backlog',
      'listQueuedBacklogInputs',
      'moveQueuedBacklogInput',
      'promoteQueuedInputToSteering',
      'demoteSteeringInputToQueued',
      'cancelQueuedBacklogInput',
      'move',
      'promote',
      'demote',
      'cancel',
      'position',
      'anchorInputId',
      'cancelOpenInteractions',
      'omnara_tokens',
      'listPersonalAccessTokens',
      'revokePersonalAccessToken',
      'tokenId',
      'revoke',
      'zero token',
      'scheduledFor',
      'scheduled_for',
      'cancel_open_interactions',
      '90 days',
      'steering',
      'streamDeltas',
      'stream_deltas',
      'maxResponseBytes',
      'turn_error',
      'tool_result_failed',
      'failed',
      'denied',
      'canceled',
      'default `notifyEvents`',
      'model_output',
      'interaction',
      'stream_error',
      'UNTRUSTED EXTERNAL DATA: OMNARA WAKE',
      'includeIntermediateToolUse',
      'fail-closed',
      'unknown',
      'ask-destructive',
      'ask-mutating',
      'ask-all',
      'allow-all',
      'omnara_tokens(action: "revoke")',
      'ApiError',
      'issues',
      'currentDigest',
      'retryAfterMs',
      'AgentConfigErrorIssue',
      '20 entries',
      '256',
      '512',
      'redacted',
      'sdk-drift',
      '0.1.67',
      'createCustomToolWorker',
      'omnara_tool_calls',
      'out of scope',
      '23,187',
      '5,805',
      '23,187',
      '5,805',
      '26,997',
      '6,758',
      '27,061',
      '6,774',
      '539',
      '207',
      '440',
      '771',
      '3,082',
      '746',
      '1,504',
      '137 files',
      'dsh-omnara-0.7.0.tgz',
      '128 tracked LF files',
      '775 tests across 29 files',
      'pnpm-without-npm',
      'peer-clean',
      '272',
      'maintainer sign-off',
      'UNVERIFIED',
      '37a7394',
      'dc586fff3ff410853fedd5f9b7fdf265eedd7b6e',
    ]) {
      expect(v070, `0.7.0 entry must mention ${required}`).toContain(required);
    }
    expect(v070).toMatch(/### Added/);
    expect(v070).toMatch(/### Changed/);
    expect(v070.match(/^### Fixed$/gm) ?? []).toHaveLength(1);
    expect(v070).toContain('### Removed\n');
    expect(v070).toContain('PR #26 fresh review round-1 fixes');
    expect(v070).toContain('PR #26 scoped re-review round-2 fixes');
    expect(v070).toContain('`src/permissions.ts` is clean under `tsc --noEmit --noUnusedLocals --noUnusedParameters`');
    expect(v070).not.toMatch(/typecheck\s+with `noUnusedLocals`\/`noUnusedParameters` clean/i);
    // Round-3: the round-2 bullet must state the exact pinned cross-action matrix (no overclaim).
    const v070Flat = v070.replace(/\s+/gu, ' ');
    expect(v070Flat).toContain(
      'cross-action `omnara_agent_backlog` rejection messages are now message-pinned in `tests/tools-agent-backlog.test.ts` (`inputId` on list, `position` on list/promote/demote/cancel, `anchorInputId` on list/promote/demote plus the move anchor rules, `cancelOpenInteractions` on list/move/demote/cancel, `cursor` on move/promote/demote, `limit` on move/promote/cancel plus the list range check, missing/whitespace `inputId`, whitespace `agentId`, and schema/bogus-action cases)',
    );
    expect(v070Flat).not.toContain('`position`/`anchorInputId`');
    expect(v070Flat).not.toContain('`cursor`/`limit`');
    expect(v070Flat).not.toContain('`anchorInputId` on list/demote/cancel');
    expect(v070Flat).not.toContain('move/promote/demote/cancel');
    // Round-4: no misquoted README version line and no understated inputId action set.
    expect(v070Flat).not.toContain('current release (tagged on main)');
    expect(v070Flat).not.toContain('move/promote-only');
    expect(v070Flat).toContain(
      'state that `v0.7.0` is the current release whose tag is created on `main` at merge (not created on this branch)',
    );
    expect(v070Flat).toContain(
      'now rejects `inputId` (supported only by `move`/`promote`/`demote`/`cancel`) with accurate action-set error messages for every cross-action argument',
    );
    expect(v070).toMatch(/### Verification/);
    expect(v070).toMatch(/27,061\s+serialized chars → 6,774\s+estimated tokens/);
    expect(v070).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v060 = changelog.slice(v060Start, v051Start);
    for (const required of [
      '0.6.0',
      'VERSIONING.md',
      '0.5.2',
      'includeIntermediateToolUse',
      'tool_use',
      'max_tokens',
      'end_turn',
      'refusal',
      'content_filter',
      'error',
      'UNTRUSTED EXTERNAL DATA: OMNARA WAKE',
      'acknowledgedSequence',
      'acknowledgeSavedEvents',
      'before_sequence: 0',
      'limit: 1',
      'listEvents',
      'afterSequence',
      'omnara_read_timeline',
      'omnara_wait_for_update',
      'Fish Pocket',
      '#2122',
      '#2125',
      '22,759',
      '5,698',
      '23,187',
      '5,805',
      '686',
      '2,744',
      '1,419',
      '272',
      '129 files',
      'dsh-omnara-0.6.0.tgz',
      '120 tracked LF files',
      'pnpm-without-npm',
      '747 tests across 26 files',
      'exact delivered set',
      'baselineSequence',
      'explicitAfterSequence',
      'retained buffered undelivered events',
      'paused rearm preserves',
      'maintainer sign-off',
      'UNVERIFIED',
      'dc586fff3ff410853fedd5f9b7fdf265eedd7b6e',
      '37a7394',
    ]) {
      expect(v060, `0.6.0 entry must mention ${required}`).toContain(required);
    }
    expect(v060).toMatch(/### Added/);
    expect(v060).toMatch(/### Changed/);
    expect(changelog).not.toMatch(/`?v0\.6\.0`? tag remains[\s\n]+pending/);
    expect(v060).toMatch(/### Fixed/);
    expect(v060).toMatch(/### Verification/);
    expect(v060).toMatch(/23,187\s+serialized chars → 5,805 estimated tokens/);
    expect(v060).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v051 = changelog.slice(v051Start, v050Start);
    for (const required of [
      '0.5.1',
      'VERSIONING.md',
      'Node 20',
      'Node-24',
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/upload-artifact@v7',
      'pnpm/action-setup@v6',
      'docs/ci/proposed-ci.yml',
      'docs/ci/proposed-release.yml',
      'docs/ci/README.md',
      'maintainer-installed',
      'older @v4',
      'cp docs/ci/proposed-ci.yml .github/workflows/ci.yml',
      'cp docs/ci/proposed-release.yml .github/workflows/release.yml',
      'git diff --exit-code',
      'pnpm-without-npm',
      'pnpm peers check',
      'tag/version guard',
      '129 files',
      'dsh-omnara-0.5.1.tgz',
      '120 tracked',
      '22,759',
      '5,698',
      '272',
      'maintainer sign-off',
    ]) {
      expect(v051, `0.5.1 entry must mention ${required}`).toContain(required);
    }
    expect(v051).toMatch(/### Fixed/);
    expect(v051).toMatch(/### Changed/);
    expect(v051).toMatch(/\d+ tests across 26 files/i);
    expect(v051).toMatch(/22,759\s+serialized chars → 5,698 estimated tokens/);
    expect(v051).not.toMatch(/verified with `0\.(?:2|3)/i);
    expect(v051).not.toMatch(/first release \(\*\*v0\.1\.0\*\*\)/i);

    const v050 = changelog.slice(v050Start, v040Start);
    for (const required of [
      '0.5.0',
      'VERSIONING.md',
      '0.4.1',
      'reasoning',
      '400',
      'view: "event"',
      'sequence',
      'includeReasoning',
      'Read full event with omnara_read_timeline(view: "event", sequence: <N>)',
      'maxEventsPerRead',
      '500',
      '30,000',
      'omittedContext',
      'omittedQuestions',
      'omittedOptions',
      'omittedAnswers',
      '(N more ... omitted)',
      'omnara_watch_agent',
      'do not sleep/poll with bash',
      'Fish Pocket',
      '22,251',
      '5,571',
      '22,759',
      '5,698',
      '129 files',
      'dsh-omnara-0.5.0.tgz',
      '120 tracked',
      '1a97fdb',
      'b6ee3d44',
      '1c8ba53',
      'efe0d9f',
      'f3f63a4',
      'a4b76c7',
      '4b00de5',
      'pnpm-without-npm',
      'peer-clean',
      'UNVERIFIED',
      'maintainer sign-off',
      'Review round 2 backward-cursor and render honesty fixes',
      'Review round 3 render honesty, CI-template, and live-CI fixes',
      'No events fit within maxResponseBytes; raise maxResponseBytes to read them.',
      'Event content truncated to fit the per-event or response byte limit.',
      '8859958',
      '672/673',
      'git diff --exit-code',
      'pnpm peers check',
      'tag/version guard',
    ]) {
      expect(v050, `0.5.0 entry must mention ${required}`).toContain(required);
    }
    expect(v050).toMatch(/714 tests across 26 files/i);
    expect(v050).toMatch(/### Added/);
    expect(v050).toMatch(/### Changed/);
    expect(v050).toMatch(/### Fixed/);
    expect(v050).toMatch(/### Verification/);
    expect(v050).toMatch(/22,759\s+serialized chars → 5,698 estimated tokens/);
    expect(v050).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v040 = changelog.slice(v040Start, v030Start);
    for (const required of [
      '0.4.0',
      'VERSIONING.md',
      '0.3.1',
      'previewFallback',
      'extension_utf8',
      'scope',
      'session',
      'ask-destructive',
      'omnara_archive_agent',
      'omnara_memory_stores',
      'omnara_memory_files',
      'Fish Pocket',
      'permissionMode: allow-all',
      'cordis.patch.yml',
      'sole persistent config',
      'No Omnara project ID was provided',
      '22,251',
      '5,571',
      '3,092',
      '272',
      '139',
      '129 files',
      'dsh-omnara-0.4.0.tgz',
      '120 tracked',
      '1c8ba53',
      'efe0d9f',
      'f3f63a4',
      'a4b76c7',
      '4b00de5',
      'maintainer sign-off',
      'pnpm-without-npm',
      'v0.3.0',
      'release notes remain intact',
    ]) {
      expect(v040, `0.4.0 entry must mention ${required}`).toContain(required);
    }
    expect(v040).toMatch(/### Added/);
    expect(v040).toMatch(/### Changed/);
    expect(v040).toMatch(/### Fixed/);
    expect(v040).toMatch(/### Verification/);
    expect(v040).toMatch(/default `permissionMode` changed `\?ask-mutating\?`|from `ask-mutating`|new default `permissionMode: ask-destructive`/i);
    expect(v040).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v030 = changelog.slice(v030Start, v022Start);
    for (const required of [
      '0.3.0',
      'VERSIONING.md',
      'pendingLogins',
      'omnara_auth_status',
      'output.schema',
      'minor',
      '0.2.3',
      '/omnara poll',
      'loginSessionId',
      'permissionMode: allow-all',
      'OMNARA_TOKEN',
      'ctx.credentials',
      'DeviceLoginStore.listPending',
      'OmnaraService.listPendingLogins',
      'access_denied',
      'expired_token',
      'login_poll_in_flight',
      'single-flight',
      'efe0d9f',
      'f3f63a4',
      'a4b76c7',
      '4b00de5',
      'maintainer sign-off',
      '129 files',
      'dsh-omnara-0.3.0.tgz',
      '20,929',
      '5,239',
      'release notes below are unchanged',
      'pnpm-without-npm',
      'mobile-friendly bare URI lines',
      'Fish Pocket',
    ]) {
      expect(v030, `0.3.0 entry must mention ${required}`).toContain(required);
    }
    expect(v030).toMatch(/Minor UX release/i);
    expect(v030).toMatch(/`ask` auto-denied/i);
    expect(v030).toMatch(/standalone `omnara` CLI login is not read by `dsh-omnara`/i);
    expect(v030).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v022 = changelog.slice(v022Start, v021Start);
    for (const required of [
      'v0.2.2',
      '0.2.2-rc.5',
      '^0.2.2-rc.5 || ^0.3.0-rc.4',
      'engines.dsh',
      '^4.1.0',
      '^3.19.0',
      'peer',
      'Development pins',
      '0.3.0-rc.4',
      'typecheck',
      '529 tests across 24 files',
      'pnpm peers check',
      'peer-clean',
      'pnpm',
      'maintainer sign-off',
      '129 files',
      'dsh-omnara-0.2.2.tgz',
      '20,929',
      '5,239',
      'release notes below are unchanged',
    ]) {
      expect(v022, `0.2.2 entry must mention ${required}`).toContain(required);
    }
    expect(v022).toContain('f3f63a4');
    expect(v022).toContain('a4b76c7');
    expect(v022).toContain('4b00de5');
    expect(v022).toContain(
      'widen `engines.dsh` to the dual prerelease-aware range `^0.2.2-rc.5 || ^0.3.0-rc.4`',
    );
    expect(v022).toContain('`@deepseek-ai/cordis` `^4.1.0`');
    expect(v022).toContain('`@deepseek-ai/schemastery` `^3.19.0`');
    expect(v022).toContain(
      '`engines.dsh` `^0.2.2-rc.5 || ^0.3.0-rc.4` accepts `0.2.2-rc.5`/`0.2.2`/later `0.2.x` and `0.3.0-rc.4`/`0.3.0-rc.5`/`0.3.0`/later `0.3.x`; runtime verification was an isolated `0.2.2-rc.5` install plus the `0.3.0-rc.4` dev-pin/pnpm gate (live host activation remains UNVERIFIED).',
    );
    expect(v022).not.toMatch(/verified with `0\.(?:2|3)/i);

    const v021 = changelog.slice(v021Start, v020Start);
    for (const required of [
      'v0.2.1',
      'npm: command not found',
      'ERR_PNPM_PREPARE_PACKAGE',
      'dist/',
      'prepack',
      'prepare',
      'postinstall',
      'preinstall',
      'tests/dist-freshness.test.ts',
      'git ls-files dist',
      'HEAD:dist',
      'pnpm',
      'icon.svg',
      'repository',
      'peerDependenciesMeta',
      '^0.3.0-rc.4',
      'maintainer sign-off',
      '129 files',
      'dsh-omnara-0.2.1.tgz',
      '20,929',
      '5,239',
      'release notes below are unchanged',
    ]) {
      expect(v021, `0.2.1 entry must mention ${required}`).toContain(required);
    }

    const v020 = changelog.slice(v020Start, v010Start);
    for (const required of [
      'Batch 7 (PR #11',
      'VERSIONING.md',
      'docs/ci/',
      'Batch 8 (PR #12',
      'JSON artifact preview',
      'scripts/live-smoke.mjs',
      'no SDK blocker',
      'manual-only',
      'Batch 9 (PR #13',
      '/omnara',
      '@deepseek-ai/dsh-commands@0.3.0-rc.4',
      'maintainer sign-off',
      '129',
      '20,929',
      '5,239',
    ]) {
      expect(v020, `0.2.0 entry must mention ${required}`).toContain(required);
    }
    expect(v020).not.toMatch(/v0\.2\.0 (?:is )?in development/i);

    const releasedNotes = changelog.slice(v010Start);
    for (const required of [
      '19 typed tools',
      'RFC 8628 OAuth device login',
      'ctx.credentials',
      'permission gate',
      'StreamHub',
      'timeline',
      'watch',
      'wait',
      'interactions',
      'artifact',
      'memory',
      'presenter',
      'wake bridge',
      'fuzz',
      '20,929',
      '5,239',
      '480 tests',
      '124',
      '4b00de5',
      'PR #1',
      'PR #10',
      'v0.1.0',
    ]) {
      expect(releasedNotes, `0.1.0 entry must mention ${required}`).toContain(required);
    }
  });

  it('pins no install-time lifecycle scripts, committed dist freshness checks, v0.2.1 git-install notes, and the plan patch log', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    for (const hook of ['prepack', 'prepare', 'postinstall', 'preinstall']) {
      expect(
        pkg.scripts?.[hook],
        `package.json must not define the ${hook} lifecycle script`,
      ).toBeUndefined();
    }
    expect(pkg.scripts?.build).toBe('tsc -p tsconfig.build.json');
    expect(
      pkg.scripts?.pretest,
      'package.json must not define pretest (it mutated committed dist on every npm test)',
    ).toBeUndefined();
    const verifyScript = pkg.scripts?.verify ?? '';
    expect(verifyScript).toContain('npm run build');
    expect(verifyScript).toContain('npm pack --dry-run');
    expect(
      verifyScript.indexOf('npm run build'),
      'verify must build before running tests so rm -rf dist && npm run verify works without pretest',
    ).toBeLessThan(verifyScript.indexOf('npm test'));
    expect(existsSync(join(repoRoot, 'tests/dist-freshness.test.ts'))).toBe(true);
    expect(existsSync(join(repoRoot, '.gitattributes'))).toBe(true);
    const gitattributes = readFileSync(join(repoRoot, '.gitattributes'), 'utf8');
    expect(gitattributes).toMatch(/^\* text=auto eol=lf$/m);
    expect(gitattributes).toMatch(/^dist\/\*\* text eol=lf$/m);
    expect(gitattributes).toMatch(/^\*\.js\.map binary$/m);
    const buildTsconfig = JSON.parse(
      readFileSync(join(repoRoot, 'tsconfig.build.json'), 'utf8'),
    ) as { compilerOptions?: { newLine?: string } };
    expect(buildTsconfig.compilerOptions?.newLine).toBe('lf');
    const gitignore = readFileSync(join(repoRoot, '.gitignore'), 'utf8');
    expect(gitignore, '.gitignore must not ignore dist/').not.toMatch(/^\s*dist\/?\s*$/m);
    expect(gitignore).toMatch(/^\.dist-check\*\/$/m);
    expect(gitignore).toMatch(/^node_modules\/$/m);
    expect(gitignore).toMatch(/^coverage\/$/m);
    expect(gitignore).toMatch(/^\*\.tgz$/m);
    const devSection = readme.slice(
      readme.indexOf('## Development install'),
      readme.indexOf('## Manual live-smoke script'),
    );
    expect(devSection).toContain('tests/dist-freshness.test.ts');
    expect(devSection).toContain('tsc -p tsconfig.build.json --outDir .dist-check-${process.pid}');
    expect(devSection).toContain('git ls-files dist');
    expect(devSection).toContain('HEAD:dist');
    expect(devSection).toMatch(/no npm\/build step/i);
    expect(devSection).toMatch(/commit `dist\/` with the source change/i);
    expect(devSection).toContain('does not rebuild or mutate committed `dist/`');
    expect(devSection).not.toMatch(/pretest/i);
    expect(devSection).toMatch(/LF line endings/i);
    expect(devSection).toMatch(
      /skip gracefully only when git is unavailable, the directory is not a git repository, or a vendored\/extracted copy has no `\.git` of its own/i,
    );
    expect(devSection).toMatch(/sits inside a parent repository/i);
    expect(devSection).toMatch(/other git errors fail loudly/i);
    const freshness = readFileSync(join(repoRoot, 'tests/dist-freshness.test.ts'), 'utf8');
    expect(freshness).toContain("'tsconfig.build.json'");
    expect(freshness).toContain("'--outDir'");

    const v021LogStart = plan.indexOf('### v0.2.1 Patch Release — ');
    expect(v021LogStart).toBeGreaterThan(plan.indexOf('### Batch 9 — PR #13'));
    const v021Log = plan.slice(v021LogStart);
    expect(v021Log).toContain('fix/v0.2.1-git-install');
    expect(v021Log).toContain('Root cause');
    expect(v021Log).toContain('npm: command not found');
    expect(v021Log).toContain('ERR_PNPM_PREPARE_PACKAGE');
    expect(v021Log).toContain('ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED');
    expect(v021Log).toContain('dist/');
    expect(v021Log).toContain('prepack');
    expect(v021Log).toContain('tests/dist-freshness.test.ts');
    expect(v021Log).toContain('574 tests across 26 files');
    expect(v021Log).toContain('Review round 1 fixes');
    expect(v021Log).toContain('Review round 1 verification & probes');
    expect(v021Log).toContain('Review round 2 fix (Q6');
    expect(v021Log).toContain('dubious ownership');
    expect(v021Log).toContain('7/7 killed');
    expect(v021Log).toContain('14/14 killed');
    expect(v021Log).toContain('dsh-omnara-0.2.1.tgz');
    expect(v021Log).toContain('129 files');
    expect(v021Log).toContain('20,929');
    expect(v021Log).toContain('5,239');
    expect(v021Log).toMatch(/probes/i);
    expect(v021Log).toContain('14/14 killed');
    expect(v021Log).toContain('4b00de5');
    expect(v021Log).toContain('a4b76c7');
    expect(v021Log).toMatch(/tag pending controller/i);
    expect(v021Log).toMatch(/npm publish[^\n]*manual[^\n]*maintainer sign-off/i);
    expect(v021Log).toMatch(/after-fix proof/i);
  });

  it('keeps the VERSIONING.md policy: immutable tags, engines.dsh rule, 1.0.0 gate, npm sign-off, staged CI', () => {
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    const normalizedVersioning = versioning.replace(/\s+/gu, ' ');
    expect(versioning).toContain('Semantic Versioning');
    expect(versioning).toMatch(/pre-1\.0/i);
    expect(versioning).toMatch(/immutable/i);
    expect(versioning).toMatch(/annotated tag/i);
    expect(versioning).toContain('v0.1.0');
    expect(versioning).toContain('4b00de5');
    expect(versioning).toMatch(/never (?:moved|deleted|re-?tagged|rewritten)/i);
    expect(versioning).toContain('engines.dsh');
    expect(versioning).toContain('^0.2.2-rc.5 || ^0.3.0-rc.4');
    expect(versioning).toContain('0.2.2-rc.5');
    expect(versioning).toMatch(/peerDependencies/);
    expect(versioning).toMatch(/devDependencies/);
    expect(versioning).toMatch(/prerelease/i);
    expect(versioning).toMatch(/lower bound/i);
    expect(versioning).toMatch(/1\.0\.0/);
    expect(versioning).toMatch(/live `dsh` host install/i);
    expect(versioning).toMatch(/live Omnara API/i);
    expect(versioning).toMatch(/OAuth/);
    expect(versioning).toMatch(/SSE/);
    expect(versioning).toMatch(/real iPhone/i);
    expect(versioning).toMatch(/explicit maintainer sign-off/i);
    expect(versioning).toMatch(/npm publish/);
    expect(versioning).toMatch(/npm run verify/);
    expect(versioning).toMatch(/`files`/);
    expect(versioning).toMatch(/workflows/);
    expect(versioning).toMatch(/docs\/ci\//);
    expect(versioning).toContain('No `.github/` edits');
    expect(versioning).toMatch(/maintainer-installed/i);
    expect(versioning).toContain('8859958');
    expect(versioning).toContain('e9ef0d4');
    expect(versioning).toMatch(/v0\.5\.1|Node[- ]24 action majors|Node 20 deprecation/);
    expect(versioning).toMatch(/byte-identical/i);
    expect(normalizedVersioning).toContain(
      '**byte-identical** to `docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml` (`git diff --exit-code`; see `docs/ci/README.md` for the reference/copy templates)',
    );
    expect(normalizedVersioning).not.toMatch(
      /\*\*byte-identical\*\* to[^)]*`docs\/ci\/README\.md`[^)]*;\s*`git diff --exit-code`/i,
    );
    expect(versioning).not.toMatch(/older `?@v4`?/i);
    expect(versioning).not.toMatch(/warnings remain until|keep producing Node 20 deprecation warnings/i);
    expect(versioning).toContain('triggers `release.yml` packaging only; there is');
    expect(versioning).toContain('no publish step, and npm publish remains a manual maintainer action');
    expect(versioning).not.toMatch(/triggers?[^\n]*release\.yml[^\n]*publish/i);
  });

  it('stages upgraded least-privilege CI/release templates under docs/ci and validates all YAMLs', () => {
    const ciYamlPath = join(repoRoot, 'docs/ci/proposed-ci.yml');
    const releaseYamlPath = join(repoRoot, 'docs/ci/proposed-release.yml');
    const ciDocsPath = join(repoRoot, 'docs/ci/README.md');
    expect(existsSync(ciYamlPath)).toBe(true);
    expect(existsSync(releaseYamlPath)).toBe(true);
    expect(existsSync(ciDocsPath)).toBe(true);
    const ciYaml = readFileSync(ciYamlPath, 'utf8');
    const releaseYaml = readFileSync(releaseYamlPath, 'utf8');
    const ciDocs = readFileSync(ciDocsPath, 'utf8');

    type WorkflowStep = {
      name?: string;
      run?: string;
      uses?: string;
      shell?: string;
      with?: Record<string, unknown>;
    };
    type WorkflowJob = {
      name?: string;
      runsOn?: string;
      strategy?: { matrix?: { node?: Array<number | string> } };
      defaults?: { run?: { 'working-directory'?: string } };
      steps?: WorkflowStep[];
    };
    type Workflow = {
      name?: string;
      on?: {
        push?: { branches?: string[]; tags?: string[] };
        pull_request?: unknown;
        workflow_dispatch?: unknown;
      };
      permissions?: Record<string, string>;
      concurrency?: { 'cancel-in-progress'?: boolean };
      jobs?: Record<string, WorkflowJob>;
    };

    // Parse every YAML in the repo that CI/plugin validation depends on.
    for (const [label, file] of [
      ['cordis patch', 'cordis.patch.yml'],
      ['proposed CI template', 'docs/ci/proposed-ci.yml'],
      ['proposed release template', 'docs/ci/proposed-release.yml'],
    ] as const) {
      expect(() => parseYaml(readFileSync(join(repoRoot, file), 'utf8')), `${label} must parse`).not.toThrow();
    }
    // Maintainer-installed workflows may exist on main; parse them without requiring equality to docs/ci.
    const workflowDir = join(repoRoot, '.github/workflows');
    const installedWorkflowFiles = existsSync(workflowDir)
      ? readdirSync(workflowDir)
          .filter((name) => /\.ya?ml$/iu.test(String(name)))
          .map(String)
          .sort()
      : [];
    for (const file of installedWorkflowFiles) {
      const text = readFileSync(join(workflowDir, file), 'utf8');
      expect(() => parseYaml(text), `.github/workflows/${file} must parse`).not.toThrow();
      const parsed = parseYaml(text) as Workflow;
      expect(parsed.name, `.github/workflows/${file} must have a workflow name`).toBeTruthy();
      expect(
        Object.keys(parsed.jobs ?? {}).length,
        `.github/workflows/${file} must define jobs`,
      ).toBeGreaterThan(0);
    }
    // Installed workflows are byte-identical to the docs/ci reference templates.
    const installedCi = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const installedRelease = readFileSync(join(repoRoot, '.github/workflows/release.yml'), 'utf8');
    expect(installedCi, '.github/workflows/ci.yml byte-identical to docs/ci/proposed-ci.yml').toBe(ciYaml);
    expect(
      installedRelease,
      '.github/workflows/release.yml byte-identical to docs/ci/proposed-release.yml',
    ).toBe(releaseYaml);
    const publishYamlPath = join(repoRoot, '.github/workflows/publish.yml');
    expect(existsSync(publishYamlPath), '.github/workflows/publish.yml must exist').toBe(true);
    const publishYaml = readFileSync(publishYamlPath, 'utf8');
    const publishWorkflow = parseYaml(publishYaml) as Workflow;
    expect(publishWorkflow.name).toBe('Publish to npm');
    expect(publishWorkflow.on?.workflow_dispatch).toBeDefined();
    expect(publishWorkflow.on?.push).toBeUndefined();
    expect(publishWorkflow.on?.pull_request).toBeUndefined();
    expect(publishYaml, 'publish.yml must stay manual workflow_dispatch only').not.toMatch(/^\s*push:\s*$/m);
    expect(publishYaml, 'publish.yml must not auto-run on tags').not.toMatch(/^\s*tags:\s*$/m);
    expect(
      publishWorkflow.jobs?.publish?.steps?.some(
        (step) => typeof step.run === 'string' && step.run.includes('npm publish --access public --provenance'),
      ),
      'publish.yml keeps the explicit manual publish command',
    ).toBe(true);
    for (const [label, text] of [
      ['installed CI workflow', installedCi],
      ['installed release workflow', installedRelease],
    ] as const) {
      expect(text, `${label} must use Node-24 action majors`).toMatch(/actions\/checkout@v7/);
      expect(text, `${label} must not use deprecated Node-20 action majors`).not.toMatch(
        /actions\/(?:checkout|setup-node)@v[1-6]\b|actions\/upload-artifact@v[1-5]\b|pnpm\/action-setup@v[1-5]\b/,
      );
      expect(text, `${label} must not pin Node-20 action majors`).not.toMatch(
        /(?:actions\/(?:checkout|setup-node)|actions\/upload-artifact|pnpm\/action-setup)@v4\b/,
      );
    }

    const ci = parseYaml(ciYaml) as Workflow;
    expect(ci.name).toBe('CI');
    expect(ci.on?.push?.branches).toEqual(['main']);
    expect(ci.on?.pull_request).toBeDefined();
    expect(ci.permissions).toEqual({ contents: 'read' });
    expect(ci.concurrency?.['cancel-in-progress']).toBe(true);
    expect(Object.keys(ci.jobs ?? {}).sort()).toEqual(['pnpm-without-npm', 'verify']);
    const verifyJob = ci.jobs?.verify;
    const matrixNodes = (verifyJob?.strategy?.matrix?.node ?? []).map(String).sort();
    expect(matrixNodes).toEqual(['22', '24']);
    expect(verifyJob?.defaults?.run?.['working-directory']).toMatch(
      /^(?:\.|\$\{\{\s*github\.workspace\s*\}\})$/,
    );
    const verifySteps = verifyJob?.steps ?? [];
    const verifyRuns = verifySteps
      .map((step) => step.run)
      .filter((run): run is string => typeof run === 'string');
    expect(verifyRuns).toContain('npm ci');
    expect(verifyRuns).toContain('npm run verify');
    expect(verifyRuns).toContain('git diff --exit-code');
    const verifyRunIndex = verifyRuns.indexOf('npm run verify');
    const verifyDiffIndex = verifyRuns.indexOf('git diff --exit-code');
    expect(verifyDiffIndex).toBeGreaterThan(verifyRunIndex);
    expect(
      verifySteps.some((step) => step.name === 'Ensure committed dist and lockfile are fresh'),
    ).toBe(true);

    const pnpmJob = ci.jobs?.['pnpm-without-npm'];
    expect(pnpmJob?.defaults?.run?.['working-directory']).toMatch(
      /^(?:\.|\$\{\{\s*github\.workspace\s*\}\})$/,
    );
    expect(
      pnpmJob?.steps?.some((step) => (step.uses ?? '').startsWith('actions/checkout@')),
    ).toBe(true);
    const pnpmSetup = pnpmJob?.steps?.find((step) =>
      (step.uses ?? '').startsWith('pnpm/action-setup@'),
    );
    expect(pnpmSetup, 'pnpm/action-setup step').toBeDefined();
    expect(pnpmSetup?.uses).toBe('pnpm/action-setup@v6');
    expect(String(pnpmSetup?.with?.version)).toBe('12.30.1');
    const verifyCheckout = verifySteps.find((step) =>
      (step.uses ?? '').startsWith('actions/checkout@'),
    );
    expect(verifyCheckout?.uses).toBe('actions/checkout@v7');
    const verifySetupNode = verifySteps.find((step) =>
      (step.uses ?? '').startsWith('actions/setup-node@'),
    );
    expect(verifySetupNode?.uses).toBe('actions/setup-node@v7');
    expect(verifySetupNode?.with?.['node-version']).toBe('${{ matrix.node }}');
    expect(verifySetupNode?.with?.cache).toBe('npm');
    const pnpmSetupNode = pnpmJob?.steps?.find((step) =>
      (step.uses ?? '').startsWith('actions/setup-node@'),
    );
    expect(pnpmSetupNode?.uses).toBe('actions/setup-node@v7');
    expect(String(pnpmSetupNode?.with?.['node-version'])).toBe('22');
    const smokeStep = pnpmJob?.steps?.find(
      (step) => typeof step.run === 'string' && step.run.includes('pnpm peers check'),
    );
    expect(smokeStep, 'pnpm-without-npm smoke step').toBeDefined();
    expect(smokeStep?.shell).toBe('bash');
    const smokeRun = smokeStep?.run ?? '';
    for (const required of [
      'RUNNER_TEMP',
      'command -v npm',
      'ln -sf "$(command -v node)"',
      'ln -sf "$(command -v pnpm)"',
      'export PATH=',
      'pnpm pack --pack-destination',
      "import('dsh-omnara')",
      "['Config','apply','inject','name']",
      'pnpm peers check',
      '@deepseek-ai/cordis@4.1.0',
      '@deepseek-ai/schemastery@3.19.0',
      '@deepseek-ai/dsh-agent@0.2.2-rc.5',
      '@deepseek-ai/dsh-commands@0.2.2-rc.5',
      '@deepseek-ai/dsh-credentials@0.2.2-rc.5',
      '@deepseek-ai/dsh-llm@0.2.2-rc.5',
      '@deepseek-ai/dsh-tools@0.2.2-rc.5',
      '@deepseek-ai/cordis@4.2.1',
      '@deepseek-ai/schemastery@3.20.1',
      '@deepseek-ai/dsh-agent@0.3.0-rc.4',
      '@deepseek-ai/dsh-commands@0.3.0-rc.4',
      '@deepseek-ai/dsh-credentials@0.3.0-rc.4',
      '@deepseek-ai/dsh-llm@0.3.0-rc.4',
      '@deepseek-ai/dsh-tools@0.3.0-rc.4',
    ]) {
      expect(smokeRun, `CI pnpm smoke step must include ${required}`).toContain(required);
    }
    expect(smokeRun).toMatch(/consumer-rc5/);
    expect(smokeRun).toMatch(/consumer-rc4/);

    const release = parseYaml(releaseYaml) as Workflow;
    expect(release.on?.workflow_dispatch).toBeDefined();
    expect(release.on?.push?.tags).toEqual(['v*']);
    expect(release.permissions).toEqual({ contents: 'read' });
    const releaseSteps = Object.values(release.jobs ?? {}).flatMap((job) => job.steps ?? []);
    const releaseRuns = releaseSteps
      .map((step) => step.run)
      .filter((run): run is string => typeof run === 'string');
    expect(releaseRuns).toContain('npm ci');
    expect(releaseRuns).toContain('npm run verify');
    expect(releaseRuns).toContain('git diff --exit-code');
    expect(releaseRuns).toContain('npm pack');
    expect(releaseRuns).not.toContain('npm pack --dry-run');
    expect(releaseYaml).not.toMatch(/^\s*run:\s*npm pack --dry-run\s*$/m);
    const releaseVerifyIndex = releaseRuns.indexOf('npm run verify');
    expect(releaseRuns.indexOf('git diff --exit-code')).toBeGreaterThan(releaseVerifyIndex);
    const tagGuardStep = releaseSteps.find(
      (step) => typeof step.run === 'string' && step.run.includes("require('./package.json').version"),
    );
    expect(tagGuardStep, 'release tag/version guard step').toBeDefined();
    const tagGuardRun = tagGuardStep?.run ?? '';
    for (const required of [
      'GITHUB_REF_TYPE',
      'GITHUB_REF_NAME',
      "require('./package.json').version",
      'exit 1',
    ]) {
      expect(tagGuardRun, `release tag guard must include ${required}`).toContain(required);
    }
    expect(tagGuardStep?.name).toMatch(/tag matches package\.json version/i);
    const releaseStepsIndex = releaseSteps.indexOf(tagGuardStep as WorkflowStep);
    const releaseVerifyStepIndex = releaseSteps.findIndex((step) => step.run === 'npm run verify');
    expect(releaseStepsIndex).toBeGreaterThanOrEqual(0);
    expect(releaseStepsIndex).toBeLessThan(releaseVerifyStepIndex);
    const releaseActionUses = releaseSteps
      .map((step) => step.uses)
      .filter((uses): uses is string => typeof uses === 'string')
      .sort();
    expect(releaseActionUses).toEqual([
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/upload-artifact@v7',
    ]);
    const releaseSetupNode = releaseSteps.find(
      (step) => step.uses === 'actions/setup-node@v7',
    );
    expect(String(releaseSetupNode?.with?.['node-version'])).toBe('22');
    expect(releaseSetupNode?.with?.cache).toBe('npm');
    const uploadStep = releaseSteps.find(
      (step) => step.uses === 'actions/upload-artifact@v7',
    );
    expect(uploadStep?.with).toEqual({
      name: 'dsh-omnara-tarball',
      path: '*.tgz',
      'if-no-files-found': 'error',
      'retention-days': 7,
    });
    const ciActionUses = Object.values(ci.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.uses)
      .filter((uses): uses is string => typeof uses === 'string')
      .sort();
    expect(ciActionUses).toEqual([
      'actions/checkout@v7',
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/setup-node@v7',
      'pnpm/action-setup@v6',
    ]);
    for (const [label, text] of [
      ['proposed CI template', ciYaml],
      ['proposed release template', releaseYaml],
    ] as const) {
      expect(text, `${label} must not use deprecated Node-20 action majors`).not.toMatch(
        /actions\/(?:checkout|setup-node)@v[1-6]\b|actions\/upload-artifact@v[1-5]\b|pnpm\/action-setup@v[1-5]\b/,
      );
      expect(text, `${label} must not pin Node-20 action majors`).not.toMatch(
        /(?:actions\/(?:checkout|setup-node)|actions\/upload-artifact|pnpm\/action-setup)@v4\b/,
      );
    }
    expect(releaseYaml).not.toMatch(/npm\s+publish/i);
    expect(releaseYaml).not.toMatch(/NODE_AUTH_TOKEN|NPM_TOKEN|NPM_CONFIG_REGISTRY|registry-url/i);

    expect(ciDocs).toContain('`workflows` permission');
    expect(ciDocs).toContain('mkdir -p .github/workflows');
    expect(ciDocs).toContain('cp docs/ci/proposed-ci.yml .github/workflows/ci.yml');
    expect(ciDocs).toContain('cp docs/ci/proposed-release.yml .github/workflows/release.yml');
    expect(ciDocs).toMatch(/maintainer-installed/i);
    expect(ciDocs).toContain('.github/workflows/ci.yml');
    expect(ciDocs).toContain('.github/workflows/release.yml');
    expect(ciDocs).toContain('073d635');
    expect(ciDocs).toContain('8859958');
    expect(ciDocs).toMatch(/git diff --exit-code/);
    expect(ciDocs).toMatch(/pnpm-without-npm|pnpm without npm/i);
    expect(ciDocs).toMatch(/pnpm peers check/);
    expect(ciDocs).toMatch(/0\.2\.2-rc\.5/);
    expect(ciDocs).toMatch(/0\.3\.0-rc\.4/);
    expect(ciDocs).toMatch(/tag(?:-| )match|matches package\.json version/i);
    expect(ciDocs).toMatch(/duplicate.*pack dry-run.*removed|pack dry-run.*removed/i);
    expect(ciDocs).toMatch(/Node(?:\.js)? 22/);
    expect(ciDocs).toMatch(/Node(?:\.js)? 24/);
    expect(ciDocs).toMatch(/Node[- ]24 action majors/i);
    expect(ciDocs).toContain('Node 20 deprecation');
    expect(ciDocs).toContain('actions/checkout@v7');
    expect(ciDocs).toContain('actions/setup-node@v7');
    expect(ciDocs).toContain('actions/upload-artifact@v7');
    expect(ciDocs).toContain('pnpm/action-setup@v6');
    expect(ciDocs).toMatch(/byte-identical/i);
    expect(ciDocs).toMatch(/are \*\*byte-identical\*\* to\s+`docs\/ci\/proposed-ci\.yml` and\s+`docs\/ci\/proposed-release\.yml`/);
    expect(ciDocs).not.toMatch(/may differ/i);
    expect(ciDocs).toMatch(/resolved\/gone|are resolved/i);
    expect(ciDocs).not.toMatch(/older @v4|older `?@v4/i);
    expect(ciDocs).not.toMatch(/warnings remain until/i);
    expect(ciDocs).toContain('cp docs/ci/proposed-ci.yml .github/workflows/ci.yml');
    expect(ciDocs).toContain('cp docs/ci/proposed-release.yml .github/workflows/release.yml');
    expect(ciDocs).toMatch(/npm run verify/);
    expect(ciDocs).toMatch(/repo-only|not packed/i);
    expect(ciDocs).not.toMatch(/after a maintainer refreshes them/i);
    expect(ciDocs).toMatch(/runs the installed\s+workflows on `main` as-is/i);

    for (const [label, text] of [
      ['ci template', ciYaml],
      ['release template', releaseYaml],
      ['ci docs', ciDocs],
    ] as const) {
      expect(text, `${label} must not wire the manual live-smoke script`).not.toMatch(/live-smoke/i);
      expect(text, `${label} must not invoke live smoke`).not.toMatch(
        /--live|--allow-mutations|OMNARA_API_KEY/,
      );
    }
    // README truthfully documents byte-identical installed workflows, Node-24 action majors, and copy commands.
    const ciKnownLimitStart = readme.indexOf('### CI, release, and publish workflows');
    expect(ciKnownLimitStart).toBeGreaterThan(0);
    const ciKnownLimitEnd = readme.indexOf('\n### ', ciKnownLimitStart + 5);
    const ciKnownLimit = readme.slice(
      ciKnownLimitStart,
      ciKnownLimitEnd === -1 ? undefined : ciKnownLimitEnd,
    );
    for (const required of [
      'Node 20 deprecation',
      'resolved/gone',
      'Node-24 action majors',
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/upload-artifact@v7',
      'pnpm/action-setup@v6',
      'maintainer-installed',
      'byte-identical',
      'consumer-rc5',
      'consumer-rc4',
      '0.2.2-rc.5',
      '0.3.0-rc.4',
      'release tag/version guard',
      'duplicate `Pack dry-run` removed',
      'contents: read',
      'cp docs/ci/proposed-ci.yml .github/workflows/ci.yml',
      'cp docs/ci/proposed-release.yml .github/workflows/release.yml',
      'reference/copy templates',
    ]) {
      expect(ciKnownLimit, `README CI known-limits note must mention ${required}`).toContain(
        required,
      );
    }
    expect(ciKnownLimit).toMatch(/are \*\*byte-identical\*\* to `docs\/ci\/proposed-ci\.yml` and `docs\/ci\/proposed-release\.yml`/);
    expect(ciKnownLimit, 'README must not claim older @v4 installed workflows').not.toMatch(/older @v4/i);
    expect(ciKnownLimit, 'README must not claim warnings remain until copying').not.toMatch(
      /warnings remain until/i,
    );

    // Validate inline shell syntax when bash is available (ubuntu CI and local Linux).
    if (spawnSync('bash', ['-c', 'exit 0']).status === 0) {
      for (const [label, script] of [
        ['CI pnpm smoke step', smokeRun],
        ['release tag guard step', tagGuardRun],
      ] as const) {
        const checked = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
        expect(checked.status, `${label} bash -n: ${checked.stderr ?? ''}`).toBe(0);
      }
    }
  });

  it('pins Node-24 action majors, byte-identical installed workflows, and copy-ready commands', () => {
    const ciYaml = readFileSync(join(repoRoot, 'docs/ci/proposed-ci.yml'), 'utf8');
    const releaseYaml = readFileSync(join(repoRoot, 'docs/ci/proposed-release.yml'), 'utf8');
    const installedCi = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const installedRelease = readFileSync(join(repoRoot, '.github/workflows/release.yml'), 'utf8');
    expect(installedCi).toBe(ciYaml);
    expect(installedRelease).toBe(releaseYaml);
    for (const required of [
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/upload-artifact@v7',
      'pnpm/action-setup@v6',
    ]) {
      if (required === 'actions/upload-artifact@v7') {
        expect(releaseYaml).toContain(required);
        expect(installedRelease).toContain(required);
      } else if (required === 'pnpm/action-setup@v6') {
        expect(ciYaml).toContain(required);
        expect(installedCi).toContain(required);
      } else {
        expect(ciYaml).toContain(required);
        expect(releaseYaml).toContain(required);
        expect(installedCi).toContain(required);
        expect(installedRelease).toContain(required);
      }
    }
    for (const [label, text] of [
      ['docs/ci/proposed-ci.yml', ciYaml],
      ['docs/ci/proposed-release.yml', releaseYaml],
      ['.github/workflows/ci.yml', installedCi],
      ['.github/workflows/release.yml', installedRelease],
    ] as const) {
      expect(text, `${label} must not use Node-20 action majors`).not.toMatch(
        /actions\/(?:checkout|setup-node)@v[1-6]\b|actions\/upload-artifact@v[1-5]\b|pnpm\/action-setup@v[1-5]\b/,
      );
      expect(() => parseYaml(text), `${label} must parse`).not.toThrow();
    }
    const ciDocs = readFileSync(join(repoRoot, 'docs/ci/README.md'), 'utf8');
    for (const [label, text] of [
      ['docs/ci/README.md', ciDocs],
      ['README.md', readme],
    ] as const) {
      for (const required of [
        'Node-24 action majors',
        'Node 20 deprecation',
        'byte-identical',
        'actions/checkout@v7',
        'actions/setup-node@v7',
        'actions/upload-artifact@v7',
        'pnpm/action-setup@v6',
        'cp docs/ci/proposed-ci.yml .github/workflows/ci.yml',
        'cp docs/ci/proposed-release.yml .github/workflows/release.yml',
      ]) {
        expect(text, `${label} must mention ${required}`).toContain(required);
      }
      expect(text, `${label} must not claim older @v4 installed workflows`).not.toMatch(
        /older @v4|older `?@v4/i,
      );
      expect(text, `${label} must not claim tag is created on main at merge`).not.toMatch(
        /v0\.8\.0` tag is created on `main` at merge/,
      );
    }
  });

  it('documents the v0.2.0 Batch 7–9 roadmap, merged Batch 7–9 completion, and the applied v0.2.0 tag in the plan', () => {
    expect(existsSync(join(repoRoot, 'VERSIONING.md'))).toBe(true);
    expect(existsSync(join(repoRoot, 'CHANGELOG.md'))).toBe(true);
    expect(existsSync(join(repoRoot, 'docs/ci/proposed-ci.yml'))).toBe(true);
    expect(existsSync(join(repoRoot, 'docs/ci/proposed-release.yml'))).toBe(true);
    expect(existsSync(join(repoRoot, 'docs/ci/README.md'))).toBe(true);

    const roadmapStart = plan.indexOf('## v0.2.0 Roadmap');
    expect(roadmapStart, 'v0.2.0 roadmap heading').toBeGreaterThan(0);
    const roadmapEnd = plan.indexOf('## Verified Deltas');
    expect(roadmapEnd).toBeGreaterThan(roadmapStart);
    const roadmap = plan.slice(roadmapStart, roadmapEnd);
    expect(roadmap).toMatch(/^\| \*\*Batch 7\*\* \| `PR-11` \|/m);
    expect(roadmap).toMatch(/^\| \*\*Batch 8\*\* \| `PR-12` \|/m);
    expect(roadmap).toMatch(/^\| \*\*Batch 9\*\* \| `PR-13` \|/m);
    expect(roadmap).toContain('scripts/live-smoke.mjs');
    expect(roadmap).toMatch(/manual-only/i);
    expect(roadmap).toMatch(/no CI/i);
    expect(roadmap).toMatch(/no hardcoded tokens/i);
    expect(roadmap).toContain('@deepseek-ai/dsh-commands@0.3.0-rc.4');
    expect(roadmap).toMatch(/maintainer sign-off/i);
    expect(roadmap).toMatch(/immutable/i);
    expect(roadmap).toContain('4b00de5');
    expect(roadmap).toMatch(/single version bump/i);
    expect(roadmap).toMatch(/1\.0\.0/);
    expect(roadmap).toMatch(/live `dsh` host install/i);
    expect(roadmap).toContain('applied on `main` at `a4b76c7`');
    expect(roadmap).toContain('41e2cda7ce66d9c1dd01f4fc708e76c6e3cb2c4a');

    expect(roadmap).toMatch(
      /^\| \*\*Batch 7\*\* \| `PR-11` \|[^\n]*\| \*\*merged on `main` in PR #11\*\* \|$/m,
    );
    expect(roadmap).toMatch(
      /^\| \*\*Batch 8\*\* \| `PR-12` \|[^\n]*\| \*\*merged on `main` in PR #12\*\* \|$/m,
    );
    expect(roadmap).toMatch(
      /^\| \*\*Batch 9\*\* \| `PR-13` \|[^\n]*\| \*\*merged on `main` in PR #13 \(`a4b76c7`\); tagged `v0\.2\.0`\*\* \|$/m,
    );

    const batch7 = plan.slice(plan.indexOf('### Batch 7 — '), plan.indexOf('### Batch 8 — '));
    expect(batch7.length).toBeGreaterThan(0);
    expect(batch7).toMatch(/^- \[x\] \*\*Step 1:\*\*/mu);
    expect(batch7).toMatch(/^- \[x\] \*\*Step 2:\*\*/mu);
    expect(batch7).toMatch(/^- \[x\] \*\*Step 3:\*\*/mu);
    expect(batch7).toMatch(/^- \[x\] \*\*Step 4:\*\*/mu);
    expect(batch7).not.toMatch(/^- \[ \] \*\*Step [1234]:\*\*/mu);
    expect(batch7).toContain('merged on `main` in PR #11');
    expect(batch7).toContain('dcc2a6e');

    const batch8 = plan.slice(plan.indexOf('### Batch 8 — '), plan.indexOf('### Batch 9 — '));
    expect(batch8.length).toBeGreaterThan(0);
    expect(batch8).toMatch(
      /^### Batch 8 — JSON Artifact Previews & Manual Live-Smoke Script \(`PR-12`\) — merged on `main` in PR #12 \(`ed8cab3`\)/m,
    );
    expect(batch8).toMatch(/^- \[x\] \*\*Step 1:\*\*/mu);
    expect(batch8).toMatch(/^- \[x\] \*\*Step 2:\*\*/mu);
    expect(batch8).toMatch(/^- \[x\] \*\*Step 3:\*\*/mu);
    expect(batch8).not.toMatch(/^- \[ \] \*\*Step [123]:\*\*/mu);
    expect(batch8).toContain('parseAs');
    expect(batch8).toContain('rejectJsonError');
    expect(batch8).toContain('isJsonContentType');
    expect(batch8).toMatch(/no surviving SDK blocker|no SDK blocker/i);
    expect(batch8).toContain('scripts/live-smoke.mjs');
    expect(batch8).toMatch(/manual-only/i);
    expect(batch8).toMatch(/no hardcoded tokens/i);
    expect(batch8).toContain('tests/live-smoke.test.ts');
    expect(batch8).toContain('merged on `main` in PR #12');
    expect(batch8).toContain('ed8cab3');

    const batch9 = plan.slice(plan.indexOf('### Batch 9 — '), roadmapEnd);
    expect(batch9.length).toBeGreaterThan(0);
    expect(batch9).toMatch(
      /^### Batch 9 — Optional `\/omnara` Command & v0\.2\.0 Release \(`PR-13`\) — merged on `main` in PR #13 \(`a4b76c7`\); tagged `v0\.2\.0`/m,
    );
    expect(batch9).toMatch(/^- \[x\] \*\*Step 1:\*\*/mu);
    expect(batch9).toMatch(/^- \[x\] \*\*Step 2:\*\*/mu);
    expect(batch9).toMatch(/^- \[x\] \*\*Step 3:\*\*/mu);
    expect(batch9).not.toMatch(/^- \[ \] \*\*Step [123]:\*\*/mu);
    expect(batch9).toContain('src/commands.ts');
    expect(batch9).toContain('tests/commands.test.ts');
    expect(batch9).toContain('@deepseek-ai/dsh-commands@0.3.0-rc.4');
    expect(batch9).toContain("ctx.inject(['commands']");
    expect(batch9).toContain('ctx.commands.register');
    expect(batch9).toContain('service.listWatches()');
    expect(batch9).toContain('/omnara');
    expect(batch9).toContain('a4b76c7');
    expect(batch9).toContain('41e2cda7ce66d9c1dd01f4fc708e76c6e3cb2c4a');
    expect(batch9).toMatch(/npm publish remains manual pending explicit maintainer sign-off/i);
    expect(batch9).toMatch(/post-merge annotated tag `v0\.2\.0` applied on `main`/i);

    const logStart = plan.indexOf('### Batch 7 — PR #11');
    expect(logStart).toBeGreaterThan(plan.indexOf('### Final residuals'));
    const batch7Log = plan.slice(logStart);
    expect(batch7Log).toContain('batch-7/versioning-ci');
    expect(batch7Log).toContain('VERSIONING.md');
    expect(batch7Log).toContain('CHANGELOG.md');
    expect(batch7Log).toMatch(/docs\/ci\/proposed-ci\.yml/);
    expect(batch7Log).toMatch(/docs\/ci\/proposed-release\.yml/);
    expect(batch7Log).toMatch(/probes/i);
    expect(batch7Log).toMatch(/\d+ tests? across 23 files/);
    expect(batch7Log).toMatch(/125 files/);
    expect(batch7Log).toContain('dcc2a6e');
    expect(batch7Log).not.toMatch(/exact-SHA review pending/i);
    expect(batch7Log).toMatch(/Batch 8/);
    expect(batch7Log).toMatch(/Batch 9/);

    const batch8LogStart = plan.indexOf('### Batch 8 — PR #12');
    expect(batch8LogStart).toBeGreaterThan(logStart);
    const batch8Log = plan.slice(batch8LogStart);
    expect(batch8Log).toContain('batch-8/json-artifacts-smoke');
    expect(batch8Log).toContain('parseAs');
    expect(batch8Log).toContain('rejectJsonError');
    expect(batch8Log).toContain('isJsonContentType');
    expect(batch8Log).toMatch(/no SDK blocker/i);
    expect(batch8Log).toContain('scripts/live-smoke.mjs');
    expect(batch8Log).toContain('tests/live-smoke.test.ts');
    expect(batch8Log).toMatch(/probes/i);
    expect(batch8Log).toMatch(/\d+ tests? across \d+ files/);
    expect(batch8Log).toMatch(/125 files/);
    expect(batch8Log).toContain('20,929');
    expect(batch8Log).toContain('5,239');
    expect(batch8Log).toContain('ed8cab3');
    expect(batch8Log).toMatch(/merged on `main` in `ed8cab3`/);
    expect(batch8Log).not.toMatch(/exact-SHA (?:fresh )?review pending/i);
    expect(plan).toMatch(
      /### Batch 8 — PR #12 \(branch `batch-8\/json-artifacts-smoke`; merged on `main` in `ed8cab3`\)/,
    );
    const batch9LogStart = plan.indexOf('### Batch 9 — PR #13');
    expect(batch9LogStart).toBeGreaterThan(batch8LogStart);
    const batch9Log = plan.slice(batch9LogStart);
    expect(batch9Log).toContain('batch-9/omnara-command-release');
    expect(batch9Log).toContain('@deepseek-ai/dsh-commands@0.3.0-rc.4');
    expect(batch9Log).toMatch(/ctx\.inject\(\['commands'\]/);
    expect(batch9Log).toMatch(/ctx\.commands\.register/);
    expect(batch9Log).toMatch(/probes/i);
    expect(batch9Log).toMatch(/\d+ tests? across \d+ files/);
    expect(batch9Log).toContain('129 files');
    expect(batch9Log).toContain('20,929');
    expect(batch9Log).toContain('5,239');
    expect(batch9Log).toContain('a4b76c7');
    expect(batch9Log).toContain('41e2cda7ce66d9c1dd01f4fc708e76c6e3cb2c4a');
    expect(batch9Log).toMatch(/tagged `v0\.2\.0`/);
    expect(batch9Log).toMatch(/npm publish[^\n]*manual[^\n]*maintainer sign-off/i);
    expect(batch9Log).not.toMatch(/exact-SHA (?:fresh )?review pending/i);
    expect(plan).toMatch(
      /### Batch 9 — PR #13 \(branch `batch-9\/omnara-command-release`; merged on `main` in `a4b76c7`; tagged `v0\.2\.0`\)/,
    );
  });

  it('rejects stale post-release pending wording in README.md and the plan', () => {
    const staleReleaseWording = [
      /review\/merge pending/i,
      /review and merge pending/i,
      /tag creation is post-merge and pending/i,
      /tag creation (?:is )?pending/i,
      /after this release PR merges/i,
      /created immediately after this release PR merges/i,
      /is implemented in PR #1[123]\b/i,
      /implemented in PR #13/i,
    ];
    for (const pattern of staleReleaseWording) {
      expect(readme, `README.md must not contain stale release wording ${pattern}`).not.toMatch(
        pattern,
      );
      expect(plan, `plan must not contain stale release wording ${pattern}`).not.toMatch(pattern);
    }
  });


  it('documents bounded redacted JSON artifact previews in the README and plan rulings', () => {
    const artifactRow = readmeToolDetail('omnara_artifact');
    expect(artifactRow).toMatch(/application\/json/);
    expect(artifactRow).toMatch(/\+json/);
    expect(artifactRow).toMatch(/redact(?:ed|ion)/i);
    expect(artifactRow).toMatch(/maxEventTextBytes/);
    expect(artifactRow).toMatch(/maxResponseBytes/);
    expect(artifactRow).toMatch(/truncated: true/);
    expect(artifactRow).toMatch(/digest/i);
    expect(artifactRow).toMatch(/no local|zero.*fs/i);
    expect(readme).toMatch(/parseAs: 'blob'/);
    expect(readme).toMatch(/redacted before truncation/i);
    expect(readme).toMatch(/metadata or header-only/i);
    expect(readme).toMatch(/strict output schema unchanged/i);
    expect(readme).toMatch(/no SDK blocker remains/i);
    expect(readme).not.toMatch(/not previewed|explicitly normalized to a redacted error/i);
    const batch8 = plan.slice(plan.indexOf('### Batch 8 — '), plan.indexOf('### Batch 9 — '));
    expect(batch8).toMatch(/application\/json/);
    expect(batch8).toMatch(/\+json/);
    expect(batch8).toContain("parseAs: 'blob'");
    expect(batch8).toMatch(/redacted before truncation/i);
    expect(batch8).toMatch(/metadata or header-only/i);
    expect(batch8).toMatch(/strict output schema unchanged/i);
    expect(batch8).toMatch(/zero local filesystem I\/O/i);
    expect(batch8).toMatch(/binary\/unknown content/i);
  });

  it('documents v0.7.0 backlog/tokens, wake rename/opt-in, fail-closed permissions, ApiError fields, streamDeltas, SDK drift, and out-of-scope boundary', () => {
    expect(readmeRow('omnara_agent_backlog')).toContain('allow / ask');
    expect(readmeRow('omnara_tokens')).toContain('revoke: ask / ask');
    expect(readme).toContain('| `streamDeltas` | `false` |');
    expect(readme).toMatch(/stream_deltas: false/);
    expect(readme).toMatch(/streamDeltas: false/);
    expect(readme).toMatch(/tool_result_failed/);
    expect(readme).toMatch(/turn_error.*tool_result_failed|tool_result_failed.*turn_error/);
    expect(readme).toMatch(/default `notifyEvents`|defaults to `model_output`, `interaction`, and `stream_error`/i);
    expect(readme).toMatch(/failed.*denied.*canceled/);
    expect(readme).toMatch(/fails closed to `ask` for unknown\/unlisted `omnara_\*` tools or actions/);
    expect(readme).toMatch(/omnara_tokens\(action: "revoke"\)/);
    expect(readme).toContain('`OmnaraApiError` also preserves SDK `ApiError.issues`');
    expect(readme).toMatch(/OmnaraApiError.*issues/is);
    expect(readme).toContain('`currentDigest` (redacted, bounded to 256 chars), and `retryAfterMs`');
    expect(readme).toMatch(/issues.*path.*message.*line.*column/is);
    expect(readme).toContain('**SDK drift guard** (`tests/sdk-drift.test.ts`)');
    expect(readme).toMatch(/0\.1\.67/);
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain('`omnara_tool_calls`');
    expect(knownLimits).toContain('`createCustomToolWorker`');
    expect(knownLimits).toMatch(/Out of scope by maintainer decision/i);
    expect(knownLimits).toContain('narrow captain-approved boundary override for project-scoped `cron-triggers` only (`v0.13.0`)');
    expect(knownLimits).toMatch(/Live Omnara backlog\/token\/scheduling endpoints remain UNVERIFIED/);
    expect(readme).toContain('strict `notifyEvents` schema enum rejects it with an invalid-arguments error listing the allowed `tool_result_failed` value');
    expect(readme).toContain('parameter description notes that the former `turn_error` value was renamed to `tool_result_failed`');
    expect(readme).not.toMatch(/rejected with a clear allowed-list error\b/i);
    expect(readme).toContain('released/tagged on `main` at squash merge `5e4b330`');
    expect(readme).toContain('cross-action arguments (including `inputId` on `list`) are rejected');
    expect(plan).toMatch(/\*\*Permanently out of scope \(maintainer decision\):\*\* `omnara_tool_calls` \/ `createCustomToolWorker`/);
    expect(plan).toContain('Permanently out of scope');
    expect(plan).toContain('Recorded in README and this plan');
  });

  it('documents the manual live-smoke script as manual-only, unpacked, not CI-wired, and free of hardcoded tokens', () => {
    expect(readme).toContain('## Manual live-smoke script (maintainers, opt-in)');
    const section = readme.slice(
      readme.indexOf('## Manual live-smoke script (maintainers, opt-in)'),
      readme.indexOf('## Known limits and unverified items'),
    );
    expect(section).toContain('scripts/live-smoke.mjs');
    expect(section).toMatch(/manual-only/i);
    expect(section).toMatch(/no hardcoded tokens/i);
    expect(section).toMatch(/not wired into `docs\/ci`|no CI workflow/i);
    expect(section).toMatch(/excluded from the npm package/i);
    expect(section).toContain('OMNARA_API_KEY');
    expect(section).toContain('OMNARA_API_URL');
    expect(section).toContain('https://api.omnara.com/v1');
    expect(section).toContain('OMNARA_ORG_ID');
    expect(section).toContain('OMNARA_PROJECT_ID');
    expect(section).toContain('OMNARA_AGENT_ID');
    expect(section).toContain('OMNARA_ARTIFACT_ID');
    expect(section).toContain('OMNARA_PROFILE_ID');
    expect(section).toContain('--help');
    expect(section).toContain('--dry-run');
    expect(section).toContain('--live');
    expect(section).toContain('--allow-mutations');
    expect(section).toMatch(/zero network calls/i);
    expect(section).toMatch(/spend model tokens/i);
    expect(section).toMatch(/change account state/i);
    expect(section).toMatch(/archives any agent it launches/i);
    expect(section).toContain('try/finally');
    expect(section).not.toContain('in `finally` blocks');
    expect(section).toMatch(/when the API returns a digest/i);
    expect(section).toMatch(/cleanup failures are reported/i);
    expect(section).toMatch(/Ctrl-C\/interrupt may still bypass cleanup/i);
    expect(section).toMatch(/UNVERIFIED/i);
    expect(section).toContain('tests/live-smoke.test.ts');
    expect(section).toContain('docs/LIVE-CHECKLIST.md');
    expect(section).toContain('!docs/LIVE-CHECKLIST.md');
    expect(section).toContain('v0.5.0–v0.8.0');
    for (const token of [
      'listPersonalAccessTokens',
      'getAgentConfig',
      'getOrgUsage',
      'getProjectUsage',
      'getOrgUsageTimeseries',
      'getMachine',
      'getMachinePool',
      'checkMachinePoolConnection',
      'listAgentInteractions',
      'listProjectInteractions',
      'stream_deltas: false',
      'OMNARA_TURN_ID',
    ]) {
      expect(section, `README live-smoke section must mention ${token}`).toContain(token);
    }
    expect(section).toMatch(/still UNVERIFIED against the live API|UNVERIFIED against the live/i);
    expect(section).toMatch(/the script has \*\*not\*\* been verified against the live Omnara API/i);
    expect(section).toContain('`getMachine` via `OMNARA_MACHINE_ID`');
    expect(section).toContain('`getMachinePool` via `OMNARA_MACHINE_POOL_ID`');
    expect(section).toContain(
      '`checkMachinePoolConnection` (read-only POST; requires org context via `OMNARA_ORG_ID` or sole-org inference, `OMNARA_MACHINE_PROVIDER`, and `OMNARA_MACHINE_PROVIDER_SECRET_ID`)',
    );
    expect(section).not.toContain('`checkMachinePoolConnection` (requires `OMNARA_MACHINE_ID`');
    expect(section).toContain('tsconfig.scripts.json');
    expect(section).toMatch(/checkJs/i);
    expect(existsSync(join(repoRoot, 'scripts/live-smoke.mjs'))).toBe(true);
    expect(existsSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'))).toBe(true);
    expect(existsSync(join(repoRoot, 'tsconfig.scripts.json'))).toBe(true);
    expect(existsSync(join(repoRoot, 'tests/live-smoke.test.ts'))).toBe(true);
    expect(readme).toMatch(/Manual live-smoke script is UNVERIFIED against the live API/i);
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain('docs/LIVE-CHECKLIST.md');
    expect(knownLimits).toMatch(/171 files[^\n]*docs\/LIVE-CHECKLIST\.md/);
    expect(knownLimits).toMatch(/docs\/LIVE-CHECKLIST\.md[^\n]*excluded/i);
    const ciYaml = readFileSync(join(repoRoot, 'docs/ci/proposed-ci.yml'), 'utf8');
    const releaseYaml = readFileSync(join(repoRoot, 'docs/ci/proposed-release.yml'), 'utf8');
    expect(ciYaml).not.toMatch(/live-smoke|scripts\//i);
    expect(releaseYaml).not.toMatch(/live-smoke|scripts\//i);
  });

  it('documents the repo-only v1.0.0 live checklist with one SDK gate pointer and no duplicated blocker pins', () => {
    const checklistPath = join(repoRoot, 'docs/LIVE-CHECKLIST.md');
    expect(existsSync(checklistPath)).toBe(true);
    const checklist = readFileSync(checklistPath, 'utf8');
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      files?: string[];
    };
    expect(pkg.files, 'files excludes the maintainer checklist').toContain(
      '!docs/LIVE-CHECKLIST.md',
    );

    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const packed = spawnSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(packed.status, packed.stderr).toBe(0);
    const parsed = JSON.parse(packed.stdout) as Array<{ files?: Array<{ path: string }> }>;
    const packedPaths = (parsed[0]?.files ?? []).map((file) => file.path);
    expect(packedPaths.length).toBe(171);
    expect(packedPaths).not.toContain('docs/LIVE-CHECKLIST.md');
    expect(packedPaths.some((packedPath) => packedPath.startsWith('scripts/'))).toBe(false);
    expect(packedPaths).toContain('docs/DETAIL.md');
    expect(packedPaths).toContain('docs/preview.svg');
    expect(packedPaths).toContain('CHANGELOG.md');
    for (const localeFile of ['locale/en.json', 'locale/es.json', 'locale/zh.json']) {
      expect(packedPaths).toContain(localeFile);
    }

    expect(checklist).toContain('# Live Verification Checklist (v1.0.0 sign-off)');
    expect(checklist).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.9.0.tgz');
    expect(checklist).toContain('Status: **UNVERIFIED**');
    expect(checklist).toContain('All gates remain UNVERIFIED until signed off.');
    expect(checklist, 'checklist must keep the per-step machine env split').toContain(
      '`getMachine` uses `OMNARA_MACHINE_ID`, `getMachinePool` uses `OMNARA_MACHINE_POOL_ID`, and `machine_pool_check` uses org context plus `OMNARA_MACHINE_PROVIDER` + `OMNARA_MACHINE_PROVIDER_SECRET_ID`',
    );
    expect(
      checklist,
      'checklist must not require machine/pool IDs for machine_pool_check',
    ).not.toMatch(/machine_pool_check`? (?:requires|uses) `OMNARA_MACHINE_ID`/i);
    for (const required of [
      'live `dsh` host install',
      '`dsh --profile web --dump-config`',
      'Plugin Manager UI/icon/detail',
      'rendered tool/command cards',
      '`/omnara` commands',
      'live Omnara API',
      'OAuth device login',
      'SSE timeline/watch/wake',
      'v0.3–v0.8 endpoints: poll/pending, scopes/use/projects, event/reasoning, config/trace/usage/machine-pool/interactions/archive/backlog/tokens/scheduling',
      'real iPhone',
      'Fish Pocket',
      'layout',
      'linkify',
      'wake',
      'no fs/child_process',
      'suspended/resumed',
      'tokenizer',
      '43,452',
      '10,872',
      'CI/pnpm peer',
      'pnpm peers check',
      'No peer dependency issues found',
      'npm publish',
      'manual sign-off',
      'scripts/live-smoke.mjs --dry-run',
      'scripts/live-smoke.mjs --live',
      'scripts/live-smoke.mjs --live --allow-mutations',
      'Evidence to capture',
      'Procedure / commands',
    ]) {
      expect(checklist, `LIVE-CHECKLIST must mention ${required}`).toContain(required);
    }
    const unchecked = checklist.match(/^\s*- \[ \]/gm) ?? [];
    expect(unchecked.length, 'checklist gates must be unchecked until signed off').toBeGreaterThanOrEqual(20);
    expect(checklist, 'no checklist item may be pre-checked').not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklist).not.toMatch(/live checks? (?:are|have been) (?:now )?(?:complete|done|verified)/i);

    const pointerLines = checklist
      .split(/\r?\n/u)
      .filter((line) => line.includes('tests/sdk-drift.test.ts') && line.includes('B4_MEDIA_REF_GATE'));
    expect(checklist, 'LIVE-CHECKLIST current verify step must pin packed file count').toContain(
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
    );
    expect(checklist, 'LIVE-CHECKLIST release-gate step must pin packed file count').toContain(
      'inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`',
    );
    expect(checklist).toContain(
      'dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz',
    );
    expect(checklist).not.toContain('dsh-omnara-0.12.0.tgz');
    for (const required of [
      '- [ ] Gate 1 v0.12.0 `omnara_agent_profiles` (`list`/`get`/`create` with `configId` or `configSource` 2-step compile/`update` with `expectedCurrentConfigId` + 409 conflict/`rename`/`delete` permanent destructive ask even when `allowArchiveWithoutAsk: true`; no `budgets`; `AgentConfigDefinition.agents` peer messaging preserved verbatim, never silently widened; partial-failure created-config reuse guidance) UNVERIFIED',
      '- [ ] Gate 1 v0.12.0 read-only `omnara_skills` (`list`/`list_project` direct+grant availability/`get` bounded/redacted `skill_md` + files cap/`list_grants`, zero fs/archive fetch) UNVERIFIED',
      'Gate 1 v0.12.0 narrow captain-approved admin-boundary override recorded',
      'profiles CRUD + `createAgentConfig` prerequisite + read-only skills only; other admin surfaces remain out of scope',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.12.0 must contain ${required}`).toContain(required);
    }
    expect(checklist).not.toContain('dsh-omnara-0.10.0.tgz');
    for (const required of [
      '- [ ] Gate 1 v0.12.1 `plugins.bundle.config` inline Configure section on `Plugins → dsh-omnara` (9 controls: 5 Core + 4 Advanced; Save/Reset persist `{ op: \'set\'|\'unset\' }` to `cordis.patch.yml`; `dsh-omnara` namespace; `en`/`es`/`zh` copy) UNVERIFIED',
      '- [ ] Gate 1 v0.12.1 row-detail `plugins.row.config` page reached via the clickable row title / `›` chevron under Parts (no separate labeled "Configure" button; same 9 controls) UNVERIFIED',
      '- [ ] Gate 1 v0.12.1 honest `namespaceMismatch` / `schemaDecodeFailed` diagnostics rendered instead of a silent mismatch or endless "Loading configuration" spinner (`omnara`-matching candidate names only, localized `en`/`es`/`zh`) UNVERIFIED',
      '- [ ] Gate 1 v0.12.1 bundle loads through the `dsh-client-modules` combo route (`/plugins/??...dsh-omnara/client.js...&rev=...`), not a direct `/dist/ui/client.js` request, and `dsh.client` carries no `immediately` flag UNVERIFIED',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.12.1 must contain ${required}`).toContain(required);
    }
    expect(pointerLines, 'exactly one SDK gate pointer line').toHaveLength(1);
    expect(pointerLines[0]).toMatch(/single source of truth/i);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g)?.length ?? 0).toBe(1);
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g)?.length ?? 0).toBe(1);
    expect(
      checklist,
      'LIVE-CHECKLIST must pin the live dsh-web Plugin Manager Configure page item as unchecked UNVERIFIED',
    ).toContain(
      '- [ ] Gate 1 live `dsh-web` Plugin Manager Configure page (9 controls: 5 Core + collapsible 4 Advanced; `en`/`es`/`zh` copy; `allowArchiveWithoutAsk`/`permissionMode` switches/select work and persist to `cordis.patch.yml`; clearing `defaultOrgId`/`defaultProjectId` emits `op: \'unset\'` and auto-select applies; 390px/coarse-pointer layout; stale-revision conflict/read-only/absent-form guidance; `dist/ui/client.js` is web-only and `dist/client.js` remains the Host client) UNVERIFIED',
    );
    expect(checklist).toContain(
      'Confirm the three installed workflows are byte-identical to their templates: `ci.yml` ↔ `docs/ci/proposed-ci.yml`, `release.yml` ↔ `docs/ci/proposed-release.yml`, and `publish.yml` ↔ `docs/ci/proposed-publish.yml`',
    );
    expect(checklist).not.toContain(
      'Confirm installed `.github/workflows/ci.yml` and `.github/workflows/release.yml` are byte-identical to `docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml`',
    );
    expect(checklist, 'do not duplicate the SDK version in LIVE-CHECKLIST').not.toContain('0.1.67');
    expect(checklist).not.toMatch(/@omnara\/sdk@/i);
    const checklistWithoutGateName = checklist.replaceAll('B4_MEDIA_REF_GATE', '');
    expect(
      checklistWithoutGateName,
      'do not duplicate SDK blocker capability details in LIVE-CHECKLIST',
    ).not.toMatch(/media_ref|artifact_id|listArtifacts|uploadArtifact|deleteArtifact|blocked on @omnara/);
    for (const required of [
      'Gate 1 v0.11.0 local retained cleanup',
      '`/omnara unwatch <agentId> --forget`',
      '`/omnara watches --prune`',
      '`omnara_watch_agent` `stop` `forget: true`',
      "`action: 'prune_retained'`",
      'active/errored untouched',
      'server history untouched',
      'future implicit-baseline watch starts from latest',
      'Gate 1 v0.11.0 opt-in `watch` on `omnara_send_message`/`omnara_launch_agent`',
      'passive/followup/inject/steer',
      'omitted = no watch',
      '`watchSkipped` failure isolation',
      'max_active_streams',
      'no_agent_context',
      'watch_error',
      'baseline latest saved sequence/no replay',
      'already-active untouched with `watchArmedNotify`',
      'Gate 1 v0.11.0 `omnara_list_agents` `parentAgentId` + `includeSubagents: true` no-op',
      '`false`/other filters rejected',
      'wire query cursor/limit only',
      'v0.9.0 release surface',
      '/omnara help [command]',
      '/omnara agents --subagents --archived --state <running|idle|waiting_on_interaction|archived> --name <glob> --cursor <c>',
      '/omnara interactions',
      '/omnara unwatch',
      'es/zh Plugin Manager metadata fallback',
      'v0.9.1 wake/pending fixes',
      'v0.9.2 retained-snapshot status',
      'v0.9.2 retained snapshot `connectionState: "stopped"` (not `not_started`) and `/omnara watches` active/retained/errored grouping',
      'buffered-tail hint',
      'pending warning clears with zero open interactions',
      'publish.yml',
      'workflow_dispatch',
      'manual-only',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.9.0 coverage must mention ${required}`).toContain(required);
    }
    expect(checklist, 'old invalid agents flag example must stay removed').not.toContain(
      '/omnara agents --subagents --archived --state --name --cursor',
    );
  });

  it('pins the single-source B4_MEDIA_REF_GATE constant and status line in tests/sdk-drift.test.ts', () => {
    const sdkDrift = readFileSync(join(repoRoot, 'tests/sdk-drift.test.ts'), 'utf8');
    expect(sdkDrift).toContain('export const B4_MEDIA_REF_GATE');
    expect(sdkDrift).toMatch(
      /B4 media_ref gate: blocked on @omnara\/sdk@0\.1\.67 \(missing media_ref, list\/upload\/delete artifact endpoints\)/,
    );
    expect(sdkDrift).toContain('console.info(B4_MEDIA_REF_GATE.statusLine)');
    expect(sdkDrift).toContain('export function assertB4MediaRefGate');
    expect(sdkDrift).toContain('export function readCreateInputContentBlockSource');
    for (const token of [
      'CreateAgentInputContentBlock',
      'listArtifacts',
      'uploadArtifact',
      'deleteArtifact',
      'missingInputCapabilities',
      'version moved to',
      'could not verify',
    ]) {
      expect(sdkDrift, `sdk-drift test must pin ${token}`).toContain(token);
    }
  });

  it('records the completed v0.1.0 and v0.2.0 batches and reserves [Unreleased] for future work', () => {
    const readmeLinesForStatus = readme.split(/\r?\n/u);
    const statusStart = readmeLinesForStatus.findIndex((line) =>
      line.startsWith('**Status (live on `main`):**'),
    );
    expect(statusStart, 'status line must exist').toBeGreaterThan(-1);
    const statusLine = [readmeLinesForStatus[statusStart] ?? ''];
    for (let i = statusStart + 1; i < readmeLinesForStatus.length; i += 1) {
      const next = readmeLinesForStatus[i] ?? '';
      if (next.trim() === '' || next.startsWith('**') || next.startsWith('- ')) break;
      statusLine.push(next);
    }
    const statusBlock = statusLine.join(' ');
    expect(statusBlock, 'status line must exist').not.toBe('');
    expect(statusBlock).toContain('all planned v0.1.0 batches (0–6) and v0.2.0 batches (7–9) are complete');
    expect(statusBlock).toContain('**v0.17.0** is the current release');
    expect(statusBlock).not.toContain('**v0.16.0** is the current release');
    expect(statusBlock).not.toContain('**v0.15.1** is the current release');
    expect(statusBlock).not.toContain('**v0.15.0** is the current release');
    expect(statusBlock).not.toContain('**v0.14.0** is the current release');
    expect(statusBlock).not.toContain('**v0.13.0** is the current release');
    expect(statusBlock).not.toContain('**v0.12.2** is the current release');
    expect(statusBlock).not.toContain('**v0.12.0** is the current release');
    expect(statusBlock).not.toContain('**v0.11.0** is the current release');
    expect(statusBlock).not.toContain('**v0.10.0** is the current release');
    expect(statusBlock).toContain('`v0.16.0` tagged `326be5f` is the previous release and npm `latest` (published 2026-12-30T06:18:20Z, gitHead `326be5f`, 171 files; GitHub Release `v0.16.0`, 2026-12-30, no assets)');
    expect(statusBlock).toContain('`v0.15.1` tagged `a8304bf` is also unpublished on npm at PR time (no GitHub Release)');
    expect(statusBlock).toContain('`v0.15.0` tagged `890520f` is also unpublished on npm at PR time (no GitHub Release)');
    expect(statusBlock).toContain('`v0.14.0` tagged `7f86a35` is also unpublished on npm at PR time (no GitHub Release)');
    expect(statusBlock).toContain('`v0.13.0` tagged `9db3abb` is also unpublished on npm at PR time (no GitHub Release)');
    expect(statusBlock).toContain('`v0.12.2` tagged `fac957f` is also unpublished on npm at PR time (no GitHub Release)');
    expect(statusBlock).toContain('`v0.12.1` tagged `2d08c33` was published 2026-12-28T08:56:30Z and was npm `latest` before `0.16.0` (GitHub Release `v0.12.1`)');
    expect(statusBlock).toContain('`v0.12.0` tagged `15766411` was published to npm 2026-12-27T19:59:41Z (no GitHub Release)');
    expect(statusBlock).toContain('`v0.11.0` tagged `82a6ef81`');
    expect(statusBlock).toContain('`v0.10.0` tagged `a3c74347` also remain unpublished on npm at PR time');
    expect(statusBlock).not.toContain('**v0.9.2** is the current release');
    expect(statusBlock).not.toContain('**v0.9.1** is the current release');
    expect(statusBlock).not.toContain('**v0.9.0** is the current release');
    expect(statusBlock).toContain('`v0.9.1` is tagged at `7f095a2`');
    expect(statusBlock).toContain('`v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release)');
    expect(statusBlock).toContain('`v0.9.2` tagged `3280884` published via OIDC (no GitHub Release)');
    expect(statusBlock).not.toContain('`0.9.2` has not been published');
    expect(statusBlock).toContain('`v0.9.0` remains released/tagged on `main` at `628f271`');
    expect(statusBlock).not.toContain('at or below `acknowledgedSequence`');
    const releaseRows = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows;
    const v020 = releaseRows.find((row) => row[0]?.includes('v0.2.0'))?.[2] ?? '';
    expect(v020).toContain('/omnara');
    expect(v020).toContain('PR #11–#13');
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('a4b76c7');
    expect(readme).toContain(
      '**v0.7.0** at `fccf2a7`, **v0.6.0** at `37a7394`, **v0.5.1** at `26e8b90`, **v0.5.0** at `e9ef0d4`, **v0.4.0** at `1a97fdb`, **v0.3.0** at `1c8ba53`, **v0.2.2** at `efe0d9f`, **v0.2.1** at `f3f63a4`, **v0.2.0** at `a4b76c7`, and **v0.1.0** at `4b00de5` remain immutable earlier tags',
    );
    expect(readme).toContain('permissionMode: ask-destructive');
    expect(readme).toContain('previewFallback');
    expect(readme).toMatch(/v0\.2\.1` \| `v0\.2\.1` @ `f3f63a4` \| Patch: git-hosted installs without `npm`/);
    expect(readme).toMatch(/v0\.2\.2` \| `v0\.2\.2` @ `efe0d9f` \| Compatibility patch/);
    expect(readme).not.toMatch(/v0\.2\.0 is in development/i);
    expect(readme).not.toMatch(/not yet released or tagged/i);
    expect(readme).toMatch(/\[Unreleased\]/);
    expect(readme).toMatch(/\[Unreleased\][^\n]*reserved for future|reserved for future work/i);
  });

  it('documents the optional UI-only /omnara command, its subcommands, graceful absence, and unverified live UI', () => {
    expect(existsSync(join(repoRoot, 'src/commands.ts'))).toBe(true);
    expect(existsSync(join(repoRoot, 'tests/commands.test.ts'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.peerDependencies?.['@deepseek-ai/dsh-commands']).toBe(
      '^0.2.2-rc.5 || ^0.3.0-rc.4',
    );
    expect(pkg.peerDependenciesMeta?.['@deepseek-ai/dsh-commands']?.optional).toBe(true);
    expect(pkg.devDependencies?.['@deepseek-ai/dsh-commands']).toBe('0.3.0-rc.5');
    const heading = '## `/omnara` command (optional, UI-only)';
    expect(readme).toContain(heading);
    const section = readme.slice(
      readme.indexOf(heading),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    expect(section).toContain('@deepseek-ai/dsh-commands');
    expect(section).toContain('ctx.commands');
    expect(section).toMatch(/optional/i);
    expect(section).toMatch(/headless|ACP/i);
    expect(section).toMatch(/skip registration gracefully/i);
    expect(section).toMatch(/UI command plane|UI-only/i);
    expect(section).toMatch(/never reaches the model/i);
    expect(section).toMatch(/zero model tokens/i);
    expect(section).toMatch(/26 tools/i);
    expect(section).toContain(
      `measured at ${EXPECTED_CHARS_LABEL} serialized chars / ${EXPECTED_TOKENS_LABEL} estimated tokens`,
    );
    expect(section).toContain('/omnara agents');
    expect(section).toContain('/omnara archive <agentId>');
    expect(section).toMatch(/zero fs I\/O/i);
    expect(section).toContain('command/run');
    expect(section).toContain('command/done');
    expect(section).toContain('/omnara');
    expect(section).toContain('/omnara help');
    expect(section).toContain('/omnara status');
    expect(section).toContain('/omnara login');
    expect(section).toMatch(/\[Approve Omnara login\]\(<verificationUriComplete>\)/);
    expect(section).toMatch(/no trailing punctuation after `\)`/i);
    expect(section).toMatch(/bare `verificationUriComplete` URL on the next line/i);
    expect(section).toMatch(/`verificationUri` appears bare on its own line/i);
    expect(section).toMatch(/`userCode` appears alone on its own line/i);
    expect(section).toMatch(/remaining live mobile\/linkify checks remain UNVERIFIED/i);
    expect(section).toMatch(/Fish Pocket/i);
    expect(section).toContain('/omnara poll [loginSessionId]');
    expect(section).toContain('/omnara projects');
    expect(section).toContain('/omnara use <projectId> [orgId]');
    expect(section).toContain('/omnara use clear');
    expect(section).toMatch(/Scope: org <id\|unset> \(source: <source>\), project <id\|unset> \(source: <source>\)/);
    expect(section).toMatch(/clears the in-memory session scope/i);
    expect(section).toContain('/omnara logout');
    expect(section).toContain('/omnara watches');
    expect(section).toContain('omnara_login_poll');
    expect(section).toContain('pendingLogins');
    expect(section).toContain('DeviceLoginStore.listPending()');
    expect(section).toContain('OmnaraService.listPendingLogins()');
    expect(section).toMatch(/expiresAt/);
    expect(section).toMatch(/auto-selects the sole active pending login/i);
    expect(section).toMatch(/never guesses/i);
    expect(section).toMatch(/lists every opaque `loginSessionId`/i);
    expect(section).toMatch(/service\.pollLogin/);
    expect(section).toMatch(/single-flight/i);
    expect(section).toMatch(/login_poll_in_flight/);
    expect(section).toMatch(/access_denied/);
    expect(section).toMatch(/expired_token/);
    expect(section).toMatch(/never prints the PAT or `deviceCode`/i);
    expect(section).toContain('/omnara login` → `/omnara poll');
    expect(section).toMatch(/`ask` auto-denied/i);
    expect(section).toMatch(/permissionMode: allow-all` is \*\*not\*\* needed for login/i);
    expect(section).toMatch(/Sign-in help:` footer is shown only when unauthenticated\/error/i);
    expect(section).toContain('/omnara login` → approve in browser → `/omnara poll`');
    expect(section).toMatch(/standalone `omnara` CLI login is not read by `dsh-omnara`/i);
    expect(section).toMatch(/reads only `ctx\.credentials`/i);
    expect(section).toMatch(/never prints the device code or token/i);
    expect(section).toMatch(/opens no browser/i);
    expect(section).toMatch(/abort signal/i);
    expect(section).toMatch(/bounded redacted text/i);
    expect(section).toMatch(/UNVERIFIED/i);
    expect(section).toMatch(/zero fs I\/O|zero fs/i);
    expect(section).toMatch(/zero ask-gate calls/i);
    expect(section).toMatch(/zero model tokens/i);
    // The command must not masquerade as a model tool in the README tool table.
    expect(readmeRow('omnara')).toBe('');
    expect(readme.match(/\| `omnara_/g)?.length ?? 0).toBeGreaterThanOrEqual(21);
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toMatch(/Optional `\/omnara` command UI is only partially live-verified/);
    expect(knownLimits).toMatch(/live `dsh` command discovery\/rendering/);
    expect(knownLimits).toMatch(/129 files/);
  });


  it('records the v0.2.2 compatibility patch log, current/previous tag pins, and dual-range policy', () => {
    const v022LogStart = plan.indexOf('### v0.2.2 Patch Release — ');
    expect(v022LogStart).toBeGreaterThan(plan.indexOf('### v0.2.1 Patch Release — '));
    const v030LogStart = plan.indexOf('### v0.3.0 Minor Release — ');
    expect(v030LogStart).toBeGreaterThan(v022LogStart);
    const v022Log = plan.slice(v022LogStart, v030LogStart);
    expect(v022Log).toContain('fix/v0.2.2-dsh-0.2.2-compat');
    expect(v022Log).toContain('Root cause');
    expect(v022Log).toContain('Plugin dsh-omnara@0.2.1 is incompatible with dsh 0.2.2-rc.5');
    expect(v022Log).toContain('^0.2.2-rc.5 || ^0.3.0-rc.4');
    expect(v022Log).toContain('@deepseek-ai/cordis@4.1.0');
    expect(v022Log).toContain('@deepseek-ai/schemastery@3.19.0');
    expect(v022Log).toContain('0.2.2-rc.5');
    expect(v022Log).toContain('529 tests across 24 files');
    expect(v022Log).toContain('575 tests across 26 files');
    expect(v022Log).toContain('pnpm peers check');
    expect(v022Log).toMatch(/pnpm-without-npm/i);
    expect(v022Log).toContain('dsh-omnara-0.2.2.tgz');
    expect(v022Log).toContain('129 files');
    expect(v022Log).toContain('20,929');
    expect(v022Log).toContain('5,239');
    expect(v022Log).toMatch(/probes/i);
    expect(v022Log).toContain('f3f63a4');
    expect(v022Log).toContain('a4b76c7');
    expect(v022Log).toContain('4b00de5');
    expect(v022Log).toMatch(/tag pending controller/i);
    expect(v022Log).toMatch(/npm publish[^\n]*manual[^\n]*maintainer sign-off/i);
    expect(v022Log).toContain('Round 1 code-quality review fixes');
    expect(v022Log).toContain('577 tests across 26 files');
    expect(v022Log).toContain('Q1');
    expect(v022Log).toContain('Q2');
    expect(v022Log).toContain('Round 2 spec-review fix (S1)');
    expect(v022Log).toContain('semver range membership');

    const roadmap = plan.slice(plan.indexOf('## v0.2.0 Roadmap'), plan.indexOf('## Verified Deltas'));
    expect(roadmap).toContain('**v0.12.0** is the current release');
    expect(roadmap).not.toContain('**v0.11.0** is the current release');
    expect(roadmap).not.toContain('**v0.10.0** is the current release');
    expect(roadmap).not.toContain('**v0.9.2** is the current release');
    expect(roadmap).not.toContain('**v0.9.1** is the current release');
    expect(roadmap).toContain('**v0.9.1** is tagged on `main` at `7f095a2`');
    expect(roadmap).toContain('**v0.9.0** is released/tagged on `main` at `628f2710f7f6bb5da3ba9ef7b57d7e0cc9105602`');
    expect(roadmap).not.toContain('**v0.9.0** is the current release');
    expect(roadmap).toContain('**v0.8.0** was released/tagged on `main` at squash merge `5e4b3302377a6b8a066c0deea0cd3d5f5e6e4fe1`');
    expect(roadmap).toContain('**v0.7.0** was released/tagged on `main` at squash merge `fccf2a7da94173267ce37f5b1dfff238f26f45ae`');
    expect(roadmap).toContain('**v0.6.0** was released/tagged on `main` at squash merge `37a7394d60b9bf423dd526a2dc0ccb6a21e2c7d6`');
    expect(roadmap).toContain('dc586fff3ff410853fedd5f9b7fdf265eedd7b6e');
    expect(roadmap).toContain(
      '**v0.5.1** was released/tagged on `main` at merge `26e8b902360153cb6975389c2204c091a9cc7556`',
    );
    expect(roadmap).toContain('ae37d3ec094d9c928bc47dc871a772f7b96868d8');
    expect(roadmap).toContain(
      '**v0.5.0** was released/tagged on `main` at merge `e9ef0d412ea548cb4eb37f8cb8572e46cd5e0af7`',
    );
    expect(roadmap).toContain('d2bb5675f89d35aea216c02d49ce1fc07b20d2fe');
    expect(roadmap).toContain('**v0.4.0** was released/tagged on `main` at merge `1a97fdb6f65c29dde20655bdd73979b51e610a28`');
    expect(roadmap).toMatch(/squash/i);
    expect(roadmap).toContain('**v0.3.0** was released/tagged on `main` at merge `1c8ba5328d2e3eceffd89da3f72754a150d6ff57`');
    expect(roadmap).toContain('198d1a21b89e66c77c2aeed094f239a0c8dc88f8');
    expect(roadmap).toMatch(
      /\*\*v0\.4\.0\*\* was released\/tagged on `main` at merge `1a97fdb6f65c29dde20655bdd73979b51e610a28`[^\n]*\*\*v0\.3\.0\*\* was released\/tagged on `main` at merge `1c8ba5328d2e3eceffd89da3f72754a150d6ff57`[^\n]*\*\*v0\.2\.2\*\* at `efe0d9f`, \*\*v0\.2\.1\*\* at `f3f63a4`, \*\*v0\.2\.0\*\* at `a4b76c7`, and \*\*v0\.1\.0\*\* at `4b00de5` remain immutable earlier tags/,
    );
    expect(roadmap).toMatch(/^\| \*\*Batch 9\*\* .*merged on `main` in PR #13 \(`a4b76c7`\); tagged `v0\.2\.0`\*\* \|$/m);

    expect(readme).toMatch(/dsh compatibility \(v0\.17\.0\)/i);
    expect(readme).not.toMatch(/dsh compatibility \(v0\.16\.0\)/i);
    expect(readme).not.toMatch(/dsh compatibility \(v0\.15\.1\)/i);
    expect(readme).not.toMatch(/dsh compatibility \(v0\.15\.0\)/i);
    expect(readme).not.toMatch(/dsh compatibility \(v0\.14\.0\)/i);
    expect(readme).toMatch(/semver-verified in tests/i);
    expect(readme).toContain('**Actual verification:**');
    expect(readme).toMatch(/peer-clean/i);
    expect(readme).toMatch(/remaining live Omnara API\/SSE endpoint behavior[^\n]*UNVERIFIED/i);
    expect(readme).not.toMatch(/verified with `0\.(?:2|3)/i);

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(versioning).toContain('^0.2.2-rc.5 || ^0.3.0-rc.4');
    expect(versioning).toMatch(/dual/i);
    expect(versioning).toMatch(/peerDependencies/);
    expect(versioning).toMatch(/devDependencies/);
    expect(versioning).toContain('0.3.0-rc.4');
    expect(versioning).toContain('^4.1.0');
    expect(versioning).toContain('^3.19.0');
    expect(versioning).toContain('f3f63a4');
    expect(versioning).toContain('efe0d9f');
    expect(versioning).toContain('1a97fdb');
    assertTagObjectPairings('VERSIONING.md', versioning);
    expect(versioning).toMatch(/\(range\s+membership; not a claim of runtime verification\)/);
    expect(versioning).toMatch(/isolated install\/typecheck\/test run/i);
    expect(versioning).toMatch(/dev-pin\/pnpm gate/i);
    expect(versioning).not.toMatch(/verified with `0\.(?:2|3)/i);
  });

  it('records the v0.3.0 minor release log, version ruling, /omnara poll, pendingLogins, hints, and tags', () => {
    const v030Start = plan.indexOf('### v0.3.0 Minor Release — ');
    expect(v030Start).toBeGreaterThan(plan.indexOf('### v0.2.2 Patch Release — '));
    const v030 = plan.slice(v030Start);
    expect(v030).toContain('feat/v0.3.0-omnara-poll');
    expect(v030).toContain('VERSIONING.md');
    expect(v030).toContain('Minor (`0.y.0`)');
    expect(v030).toContain('tool inputs/outputs');
    expect(v030).toContain('0.3.0');
    expect(v030).toContain('0.2.3');
    expect(v030).toContain('/omnara poll [loginSessionId]');
    expect(v030).toContain('pendingLogins');
    expect(v030).toContain('output.schema');
    expect(v030).toContain('DeviceLoginStore.listPending()');
    expect(v030).toContain('OmnaraService.listPendingLogins()');
    expect(v030).toMatch(/never guesses/i);
    expect(v030).toContain('access_denied');
    expect(v030).toContain('expired_token');
    expect(v030).toContain('login_poll_in_flight');
    expect(v030).toMatch(/`ask` auto-denied/i);
    expect(v030).toContain('permissionMode: allow-all');
    expect(v030).toContain('ctx.credentials');
    expect(v030).toContain('standalone');
    expect(v030).toContain('20,929');
    expect(v030).toContain('5,239');
    expect(v030).toContain('129 files');
    expect(v030).toContain('dsh-omnara-0.3.0.tgz');
    expect(v030).toContain('120 tracked LF files');
    expect(v030).toMatch(/probes/i);
    expect(v030).toContain('28/28 killed');
    expect(v030).toContain('220/220 green');
    expect(v030).toContain('No peer dependency issues found');
    expect(v030).toContain('4b00de5');
    expect(v030).toContain('a4b76c7');
    expect(v030).toContain('f3f63a4');
    expect(v030).toContain('efe0d9f');
    expect(v030).toContain('released and tagged on `main` at merge `1c8ba5328d2e3eceffd89da3f72754a150d6ff57`');
    expect(v030).toContain('198d1a21b89e66c77c2aeed094f239a0c8dc88f8');
    expect(v030).toMatch(/npm publish[^\n]*manual[^\n]*maintainer sign-off/i);
    expect(v030).not.toMatch(/__[A-Z_]+__/);
    expect(readme).toContain('pendingLogins');
    expect(readme).toMatch(/\/omnara poll \[loginSessionId\]/);
    expect(readme).toMatch(/standalone `omnara` CLI login is not read by `dsh-omnara`/i);
    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    expect(commandsSrc).toContain(
      "const COMMAND_INPUT_HINT = OMNARA_SUBCOMMANDS.map((spec) => spec.usage).join(' | ');",
    );
    expect(commandsSrc).toContain("name: 'poll'");
    expect(commandsSrc).toContain('service.pollLogin');
    expect(commandsSrc).toContain('service.listPendingLogins()');
    const authToolsSrc = readFileSync(join(repoRoot, 'src/tools/auth.ts'), 'utf8');
    expect(authToolsSrc).toContain('pendingLogins');
    expect(authToolsSrc).toContain('additionalProperties: false');
    expect(authToolsSrc).toContain('formatLoginPollText');
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(versioning).toContain('`v0.2.2` stays at `efe0d9f`');
    expect(versioning).toMatch(/0\.3\.0.*minor.*not `0\.2\.3`/s);
    expect(versioning).toContain('pre-1.0 policy is unchanged');
    expect(authToolsSrc).toContain('SIGN_IN_HELP_LINE');
    expect(authToolsSrc).toContain('ask-destructive mode allows login tools');
    expect(authToolsSrc).toContain('if (!value.authenticated)');
  });

  it('keeps live-host verification wording truthful and free of stale blanket UNVERIFIED claims', () => {
    expect(readme).not.toMatch(/live `dsh` host activation remains UNVERIFIED/i);
    expect(readme).not.toContain('No real Omnara API or live `dsh` host has been verified');
    expect(readme).not.toMatch(/live `dsh` host installation\/activation,\s*live Omnara API/);
    expect(readme).not.toMatch(/^\*\*UNVERIFIED:\*\* live `dsh plugin add`/m);
    expect(readme).toContain('**UNVERIFIED in this development environment:**');
    expect(readme).toContain(
      "the maintainer's separate live 0.2.2-rc.5 install/login start and Fish Pocket v0.3.0 login→poll/notes store read/live pan timeline read are recorded under Known limits",
    );
    expect(readme).toContain(
      "No further real Omnara API behavior beyond the maintainer-observed Fish Pocket v0.3.0 login→poll, notes store read, and live pan timeline read has been verified here; the remaining full live host UI/command rendering and other mobile/device/iPhone/UI checks remain UNVERIFIED.",
    );
    expect(readme).toContain(
      "the remaining live `dsh` host flow beyond the maintainer's v0.2.2 install/login start and Fish Pocket v0.3.0 login→poll/notes store read/live pan timeline read (Plugin Manager UI/icon/detail, rendered `/omnara projects`/`use`/`poll` cards), remaining live Omnara API/OAuth/SSE endpoint behavior, and real provider tokenizer counts are not visually or live verified.",
    );
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(versioning).not.toMatch(/live `dsh` host activation remains UNVERIFIED/i);
    const normalizedVersioning = versioning.replace(/\s+/gu, ' ');
    expect(normalizedVersioning).toMatch(/maintainer's live `dsh` 0\.2\.2-rc\.5 install\/activation/i);
    expect(normalizedVersioning).toMatch(/remaining full live host verification/i);
    const authToolsSrc = readFileSync(join(repoRoot, 'src/tools/auth.ts'), 'utf8');
    expect(authToolsSrc).toContain('OMNARA_TOKEN');
    expect(authToolsSrc).not.toContain('permissionMode: allow-all');
    expect(authToolsSrc).toContain('/omnara login → approve in browser → /omnara poll');
    expect(authToolsSrc).toContain('Secondary fallback: set OMNARA_TOKEN in dsh credentials');
    expect(authToolsSrc).toMatch(/if \(!value\.authenticated\) \{\s*lines\.push\(SIGN_IN_HELP_LINE\);/);
  });

  it('guards the Fish Pocket mobile-linkify UNVERIFIED qualifier in CHANGELOG, README, and plan', () => {
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v030 = changelog.slice(
      changelog.indexOf('## [0.3.0]'),
      changelog.indexOf('## [0.2.2]'),
    );
    const readmeKnownLimits = readme.slice(
      readme.indexOf('## Known limits and unverified items'),
    );
    const round2Start = plan.indexOf('- **Fix round 2 (');
    expect(round2Start, 'plan v0.3.0 round-2 bullet must exist').toBeGreaterThan(0);
    const round3Start = plan.indexOf('- **Fix round 3 (', round2Start);
    const round2 = plan.slice(round2Start, round3Start > round2Start ? round3Start : undefined);

    const overclaimPatterns = [
      /(?:all\s+)?(?:other\s+)?mobile\/device\/iPhone\/UI\s+checks\s+(?:are|is|have been)\s+(?:now\s+)?verified/i,
      /all\s+(?:mobile|device|iPhone|UI)[^.\n]*\s+(?:are|is|have been)\s+(?:now\s+)?verified/i,
      /(?:other\s+)?mobile\/device\/iPhone\/UI\s+checks\s+(?:are|is)\s+now\s+verified/i,
      /(?:mobile|device|iPhone|UI)\s+checks\s+(?:are|is)\s+(?:now\s+)?verified/i,
    ];
    for (const [label, section] of [
      ['CHANGELOG 0.3.0', v030],
      ['README known limits', readmeKnownLimits],
      ['plan round-2 bullet', round2],
    ] as const) {
      expect(section, `${label} must mention Fish Pocket`).toMatch(/Fish Pocket/i);
      expect(
        section,
        `${label} must keep the other mobile/device/iPhone/UI UNVERIFIED qualifier`,
      ).toMatch(/other mobile\/device\/iPhone\/UI checks remain UNVERIFIED/i);
      for (const pattern of overclaimPatterns) {
        expect(section, `${label} must not overclaim mobile/device/iPhone/UI verification`).not.toMatch(
          pattern,
        );
      }
    }
  });

  it('pins immutable tags and the dual engines range occurrence-by-occurrence in current-release docs', () => {
    assertImmutableTagPins('README.md', readme);
    assertDualRangePolicy('README.md', readme, 5);

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    assertImmutableTagPins('VERSIONING.md', versioning);
    assertDualRangePolicy('VERSIONING.md', versioning, 3);

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const currentChangelog = changelog.slice(
      changelog.indexOf('## [Unreleased]'),
      changelog.indexOf('## [0.2.2]'),
    );
    assertDualRangePolicy('CHANGELOG.md current entries', currentChangelog, 1, {
      allowHistoricalSingleRanges: true,
    });

    const v022LogStart = plan.indexOf('### v0.2.2 Patch Release — ');
    expect(v022LogStart).toBeGreaterThan(plan.indexOf('### v0.2.1 Patch Release — '));
    const v030LogSliceStart = plan.indexOf('### v0.3.0 Minor Release — ');
    expect(v030LogSliceStart).toBeGreaterThan(v022LogStart);
    const v022Log = plan.slice(v022LogStart, v030LogSliceStart);
    assertDualRangePolicy('v0.2.2 plan log', v022Log, undefined, {
      allowHistoricalSingleRanges: true,
    });

    expect(`${readme}\n${currentChangelog}`).not.toMatch(/verified with `0\.(?:2|3)/i);
  });

  it('executes the VERSIONING engines.dsh accept/reject list against package.json engines.dsh', () => {
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      engines?: Record<string, string>;
    };
    const engineRange = pkg.engines?.dsh;
    expect(engineRange).toBe(CURRENT_DSH_RANGE);

    const normalized = versioning.replace(/\s+/gu, ' ');
    expect(normalized).toContain('(range membership; not a claim of runtime verification)');
    const match = /The current dual range `([^`]+)` accepts (.+?), and rejects (.+?)\. A plain/u.exec(
      normalized,
    );
    expect(match, 'VERSIONING accept/reject sentence must exist').not.toBeNull();
    if (match === null) return;
    const statedRange = match[1] as string;
    const acceptsClause = match[2] as string;
    const rejectsClause = match[3] as string;
    expect(statedRange).toBe(engineRange);

    const versionsIn = (clause: string): string[] =>
      [...clause.matchAll(/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/gu)].map(
        (m) => m[1] as string,
      );
    const accepts = versionsIn(acceptsClause);
    const rejects = versionsIn(rejectsClause);
    expect(accepts).toEqual([
      '0.2.2-rc.5',
      '0.2.2-rc.6',
      '0.2.2',
      '0.2.3',
      '0.3.0-rc.4',
      '0.3.0-rc.5',
      '0.3.0',
      '0.3.1',
    ]);
    expect(rejects).toEqual([
      '0.2.0',
      '0.2.1',
      '0.2.2-rc.4',
      '0.3.0-rc.3',
      '0.4.0-alpha.1',
      '0.4.0',
    ]);
    for (const version of accepts) {
      expect(semver.satisfies(version, engineRange as string), `accepts ${version}`).toBe(true);
    }
    for (const version of rejects) {
      expect(semver.satisfies(version, engineRange as string), `rejects ${version}`).toBe(false);
    }
  });
  it('documents v0.4.0 scope, fallback, permission default, concise copy, linkify, and footer behavior', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
      description?: string;
    };
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
    };
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');

    // README copy-paste cordis.patch.yml snippet, scope precedence, sole config file, fallback, permission default.
    for (const snippet of [
      'defaultOrgId: org_xxx',
      'defaultProjectId: proj_xxx',
      'permissionMode: ask-destructive',
      '# permissionMode: allow-all # temporarily, only if you need archive/delete without approvals',
      'sole persistent config file',
      'zero `node:fs`',
      'no `~/.omnara-dsh.json`',
    ]) {
      expect(readme, `README must include ${snippet}`).toContain(snippet);
    }
    expect(readme).toContain('**Scope precedence:** explicit tool arg > `/omnara use <projectId> [orgId]` in-memory session default > `cordis.patch.yml` / `dsh-web` Configure page (`defaultOrgId` / `defaultProjectId`) > auto-selected sole visible org AND sole visible project.');
    expect(readme).toMatch(/multiple visible orgs\/projects fail with an actionable list of every visible `\{ id, name \}`/i);
    expect(readme).toMatch(/Org-key credentials cannot discover organizations via `\/me`/i);
    expect(readme).toContain('`/omnara use <projectId> [orgId]` / `/omnara use clear`');
    expect(readme).toMatch(/in-memory\*\* `OmnaraService` session default/);
    expect(readme).toMatch(/cleared on `\/omnara logout`, `\/omnara use clear`, or plugin dispose/);
    expect(readme).toMatch(/The `Sign-in help:` footer is shown only when unauthenticated\/error and hidden when already authenticated/);
    expect(readme).toContain('`previewFallback: "extension_utf8"`');
    expect(readme).toMatch(/zero NUL bytes and valid strict UTF-8|NUL-free valid UTF-8/i);
    expect(readme).toContain('Text preview (extension fallback)');
    expect(readme).toContain('| Tool | Read-only | ask-destructive / ask-mutating | Purpose |');
    expect(readme).toMatch(/\| `permissionMode` \| `ask-destructive` \|/);
    expect(readme).toContain('`ask-destructive`, `ask-mutating`, `ask-all`, or `allow-all`');
    expect(readme).toMatch(/approvals-disabled chat apps such as Fish Pocket/);
    expect(readme).toMatch(/permissionMode: allow-all` is \*\*not\*\* needed for login/);
    expect(readme).toContain('[Approve Omnara login](<verificationUriComplete>)');
    expect(readme).toMatch(/no trailing punctuation after `\)`/);
    expect(readme).toMatch(/bare `verificationUriComplete` URL on the next line/);
    expect(readme).toMatch(/remaining live mobile\/linkify checks remain UNVERIFIED/);
    expect(readme).toMatch(/\/omnara login` → approve in browser → `\/omnara poll`/);

    // Plan stale v0.3.0 pending wording cleaned and v0.4.0 log present.
    expect(plan).not.toContain('(branch `feat/v0.3.0-omnara-poll`; tag pending controller)');
    expect(plan).not.toContain('post-merge `v0.3.0` tag pending controller');
    expect(plan).not.toContain('`v0.3.0` tag pending controller post-merge');
    expect(plan).toContain('`1c8ba5328d2e3eceffd89da3f72754a150d6ff57`');
    expect(plan).toContain('198d1a21b89e66c77c2aeed094f239a0c8dc88f8');
    expect(plan).toContain('1a97fdb6f65c29dde20655bdd73979b51e610a28');
    expect(plan).toContain('b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2');
    expect(plan).not.toContain('v0.4.0` tag pending controller post-merge');
    expect(plan).not.toContain('v0.4.0 tag pending controller post-merge');
    expect(plan).not.toContain('v0.5.0` tag pending controller post-merge');
    expect(plan).not.toContain('v0.5.0 tag pending controller post-merge');
    const v040Start = plan.indexOf('### v0.4.0 Minor Release — ');
    expect(v040Start).toBeGreaterThan(plan.indexOf('### v0.3.0 Minor Release — '));
    const v040 = plan.slice(v040Start, plan.indexOf('### v0.5.0 Minor Release — '));
    for (const required of [
      'feat/v0.4.0-fish-pocket-ux',
      'VERSIONING.md',
      'Minor (`0.y.0`)',
      'previewFallback',
      'extension_utf8',
      'scope',
      'session',
      'ask-destructive',
      'omnara_archive_agent',
      'Fish Pocket',
      'permissionMode: allow-all',
      'cordis.patch.yml',
      '22,251',
      '5,571',
      'dsh-omnara-0.4.0.tgz',
      '129 files',
      '120 tracked LF files',
      'Approve Omnara login',
      'Sign-in help',
      '1c8ba53',
      '198d1a21b89e66c77c2aeed094f239a0c8dc88f8',
      'released/tagged on `main` at merge `1a97fdb6f65c29dde20655bdd73979b51e610a28`',
      'b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2',
      'maintainer sign-off',
    ]) {
      expect(v040, `v0.4.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v040).toMatch(/probes/i);
    expect(v040).not.toMatch(/__[A-Z_]+__/);

    const v050LogStart = plan.indexOf('### v0.5.0 Minor Release — ');
    expect(v050LogStart).toBeGreaterThan(v040Start);
    const v051LogStart = plan.indexOf('### v0.5.1 Patch Release — ');
    expect(v051LogStart).toBeGreaterThan(v050LogStart);
    const v050Log = plan.slice(v050LogStart, v051LogStart);
    for (const required of [
      'feat/v0.5.0-readable-events',
      '1a97fdb6f65c29dde20655bdd73979b51e610a28',
      'VERSIONING.md',
      'Minor (`0.y.0`)',
      '0.5.0',
      '0.4.1',
      'Root cause',
      'projectBlocks',
      'RENDER_EVENT_PREVIEW_CHARS = 400',
      'view: "event"',
      'sequence',
      'includeReasoning',
      'reasoning',
      'Read full event with omnara_read_timeline(view: "event", sequence: <N>)',
      'maxEventsPerRead',
      '500',
      '30,000',
      'omittedContext',
      'omittedQuestions',
      'omittedOptions',
      'omittedAnswers',
      'do not sleep/poll with bash',
      '22,251',
      '5,571',
      '22,759',
      '5,698',
      'dsh-omnara-0.5.0.tgz',
      '129 files',
      '120 tracked LF files',
      'pnpm-without-npm',
      'peer-clean',
      'maintainer sign-off',
      'probes',
      'v0.4.0` at `1a97fdb',
      'b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2',
      'released/tagged on `main` at merge `e9ef0d412ea548cb4eb37f8cb8572e46cd5e0af7`',
      'd2bb5675f89d35aea216c02d49ce1fc07b20d2fe',
      'PR #19',
      'squash',
    ]) {
      expect(v050Log, `v0.5.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v050Log).toContain('Review round 1 fixes');
    expect(v050Log).toContain('RETAINED_EVENT_CAP = 200');
    expect(v050Log).toContain('Review round 1 fixes');
    expect(v050Log).toContain('RETAINED_EVENT_CAP = 200');
    expect(v050Log).toContain('Review round 2 fixes');
    expect(v050Log).toContain('Review round 3 fixes');
    expect(v050Log).toContain('714 across 26 files');
    expect(v050Log).toContain('No events fit within maxResponseBytes; raise maxResponseBytes to read them.');
    expect(v050Log).toContain(
      'Event content truncated to fit the per-event or response byte limit.',
    );
    expect(v050Log).toContain('8859958');
    expect(v050Log).toContain('672/673');
    expect(v050Log).toContain('git diff --exit-code');
    expect(v050Log).toContain('pnpm peers check');
    expect(v050Log).toContain('tag-match guard');
    expect(v050Log).not.toMatch(/__[A-Z_]+__/);

    const v060LogStart = plan.indexOf('### v0.6.0 Minor Release — ');
    expect(v060LogStart).toBeGreaterThan(v051LogStart);
    const v051Log = plan.slice(v051LogStart, v060LogStart);
    for (const required of [
      'fix/v0.5.1-node24-actions',
      'e9ef0d412ea548cb4eb37f8cb8572e46cd5e0af7',
      'd2bb5675f89d35aea216c02d49ce1fc07b20d2fe',
      '0.5.1',
      'Node 20',
      'Node-24',
      'actions/checkout@v7',
      'actions/setup-node@v7',
      'actions/upload-artifact@v7',
      'pnpm/action-setup@v6',
      'docs/ci/proposed-ci.yml',
      'docs/ci/proposed-release.yml',
      'docs/ci/README.md',
      'dsh-omnara-0.5.1.tgz',
      '129 files',
      '120 tracked LF files',
      '22,759',
      '5,698',
      '272',
      'probes',
      'v0.5.1',
      'maintainer sign-off',
      'VERSIONING.md',
      'git diff --exit-code',
      'bash -n',
      'prepack',
      'so it is **`0.5.1`** (not `0.6.0`) and the patch ruling is unchanged',
      'released/tagged on `main` at merge `26e8b902360153cb6975389c2204c091a9cc7556`',
      'tag object `ae37d3ec094d9c928bc47dc871a772f7b96868d8`',
      'PR #22',
      'PR #24',
      'PR #23',
    ]) {
      expect(v051Log, `v0.5.1 plan log must mention ${required}`).toContain(required);
    }
    expect(v051Log).not.toContain('v0.5.1 tag pending controller');
    expect(v051Log).toMatch(/\d+\/\d+ killed, 0 survivors/);
    expect(v051Log).toMatch(/\d+ tests across 26 files/i);
    expect(v051Log).not.toMatch(/__[A-Z_]+__/);

    const v070LogStart = plan.indexOf('### v0.7.0 Minor Release — ');
    expect(v070LogStart).toBeGreaterThan(v060LogStart);
    const v060Log = plan.slice(v060LogStart, v070LogStart);
    for (const required of [
      'feat/v0.6.0-wake-filter-ack',
      '26e8b902360153cb6975389c2204c091a9cc7556',
      'VERSIONING.md',
      '0.6.0',
      '0.5.2',
      'minor',
      'includeIntermediateToolUse',
      'Root cause',
      'Fish Pocket',
      '#2122',
      '#2125',
      'stop_reason',
      'end_turn',
      'refusal',
      'content_filter',
      'tool_use',
      'max_tokens',
      'before_sequence: 0',
      'limit: 1',
      'acknowledgedSequence',
      'acknowledgeSavedEvents',
      'omnara_read_timeline',
      'omnara_wait_for_update',
      '22,759',
      '5,698',
      '23,187',
      '5,805',
      'dsh-omnara-0.6.0.tgz',
      '129 files',
      '120 tracked LF files',
      'pnpm-without-npm',
      'peer-clean',
      'maintainer sign-off',
      'probes',
      'ae37d3ec094d9c928bc47dc871a772f7b96868d8',
      'v0.5.1` at `26e8b90`',
    ]) {
      expect(v060Log, `v0.6.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v060Log).toMatch(/\d+\/\d+ killed, 0 survivors/);
    expect(v060Log).toMatch(/747 tests across 26 files/i);
    expect(v060Log).toContain('PR #25 scoped re-review round 2 fixes');
    expect(v060Log).toContain('clamps `lastSavedSequence`');
    expect(v060Log).toContain('`delivered` set is functional');
    expect(v060Log).toContain('PR #25 fresh review round 1 fixes');
    expect(v060Log).toContain('explicitAfterSequence');
    expect(v060Log).toContain('baselineSequence');
    expect(v060Log).not.toMatch(/__[A-Z_]+__/);
    expect(v060Log).not.toContain('HEAD_SHA');
    expect(v060Log).not.toContain('PROBE_RESULT');
    expect(v060Log).not.toContain('drops queued durable signals `sequence <= acknowledgedSequence`');
    expect(v060Log).not.toContain('drops future durable signals at or below the watermark');
    expect(v060Log).not.toContain('suppress pending/replayed <= ack');
    expect(v060Log).toContain('37a7394d60b9bf423dd526a2dc0ccb6a21e2c7d6');
    expect(v060Log).toContain('dc586fff3ff410853fedd5f9b7fdf265eedd7b6e');
    expect(v060Log).toContain('`v0.6.0` was released/tagged on `main` at squash merge `37a7394d60b9bf423dd526a2dc0ccb6a21e2c7d6`');
    expect(v060Log).not.toContain('v0.6.0 tag pending controller post-merge');
    expect(v060Log).not.toContain('no `v0.6.0` tag created on this branch');

    const v070Log = plan.slice(v070LogStart);
    for (const required of [
      'feat/v0.7.0-core-collab',
      '37a7394d60b9bf423dd526a2dc0ccb6a21e2c7d6',
      'dc586fff3ff410853fedd5f9b7fdf265eedd7b6e',
      'PR #25',
      'VERSIONING.md',
      '0.7.0',
      '0.6.1',
      'minor',
      'omnara_agent_backlog',
      'listQueuedBacklogInputs',
      'moveQueuedBacklogInput',
      'promoteQueuedInputToSteering',
      'demoteSteeringInputToQueued',
      'cancelQueuedBacklogInput',
      'omnara_tokens',
      'listPersonalAccessTokens',
      'revokePersonalAccessToken',
      'scheduledFor',
      'scheduled_for',
      'cancelOpenInteractions',
      'cancel_open_interactions',
      '90 days',
      'streamDeltas',
      'stream_deltas',
      'stream_deltas: false',
      'turn_error',
      'tool_result_failed',
      'failed',
      'denied',
      'canceled',
      'DEFAULT_NOTIFY_EVENTS',
      'UNTRUSTED EXTERNAL DATA: OMNARA WAKE',
      'includeIntermediateToolUse',
      'fail-closed',
      'unknown',
      'ask-destructive',
      'ask-mutating',
      'ask-all',
      'allow-all',
      'ApiError',
      'issues',
      'currentDigest',
      'retryAfterMs',
      'AgentConfigErrorIssue',
      'redacted',
      'sdk-drift',
      '0.1.67',
      'createCustomToolWorker',
      'omnara_tool_calls',
      'out of scope',
      '26,997',
      '6,758',
      '27,061',
      '6,774',
      '23,187',
      '5,805',
      '771',
      '1,504',
      'dsh-omnara-0.7.0.tgz',
      '137 files',
      '128 tracked LF files',
      '775 tests across 29 files',
      'pnpm-without-npm',
      'peer-clean',
      'maintainer sign-off',
      'probes',
      'v0.6.0` at `37a7394`',
    ]) {
      expect(v070Log, `v0.7.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v070Log).toMatch(/\d+\/\d+ killed, 0 survivors/);
    expect(v070Log).not.toMatch(/__[A-Z_]+__/);
    expect(v070Log).not.toMatch(/PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);

    // CHANGELOG changed default + new features + linkify/footer + concise descriptions.
    const v040Changelog = changelog.slice(changelog.indexOf('## [0.4.0]'), changelog.indexOf('## [0.3.0]'));
    for (const required of [
      '### Added',
      '### Changed',
      '### Fixed',
      '### Verification',
      'ask-destructive',
      'ask-mutating',
      'ask-all',
      'allow-all',
      'Fish Pocket',
      'never silently bypass',
      'normal collaboration runs smoothly',
      'omnara_archive_agent',
      'omnara_memory_stores',
      'omnara_memory_files',
      'previewFallback',
      'extension_utf8',
      'previewFallback: "extension_utf8"',
      'scope',
      'session',
      '272',
      '3,092',
      '139',
      '22,251',
      '5,571',
      'Approve Omnara login',
      'Sign-in help:',
      'authenticated === false',
      'plain-text fallback',
      'secondary fallback',
      'VERSIONING.md',
      '0.3.1',
      '1c8ba53',
      '198d1a21',
    ]) {
      expect(v040Changelog, `CHANGELOG 0.4.0 must mention ${required}`).toContain(required);
    }
    expect(v040Changelog).toMatch(/changed `?ask-mutating`?.*`ask-destructive`|new default `permissionMode: ask-destructive`|default = `ask-destructive`|default `ask-destructive`/i);
    expect(v040Changelog).toContain("- **New default `permissionMode: ask-destructive`:** default `permissionMode` changed `'ask-mutating'` → `'ask-destructive'`");
    expect(v040Changelog).toMatch(/remaining live mobile\/linkify\/UI checks remain UNVERIFIED/i);

    // VERSIONING policy additions.
    for (const required of [
      '0.4.0',
      '0.3.1',
      'previewFallback',
      'auto-selection',
      'ask-destructive',
      'v0.3.0` stays at `1c8ba53',
      '198d1a21b89e66c77c2aeed094f239a0c8dc88f8',
      '0.5.0',
      '0.4.1',
      'view: "event"',
      'includeReasoning',
      'v0.4.0` stays at `1a97fdb',
      'b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2',
      'v0.5.0` stays at `e9ef0d4',
      'd2bb5675f89d35aea216c02d49ce1fc07b20d2fe',
      'v0.5.1` stays at `26e8b90',
      'ae37d3ec094d9c928bc47dc871a772f7b96868d8',
      'Likewise `0.6.0` is a **minor** release (not `0.5.2`)',
      'includeIntermediateToolUse',
      'acknowledgedSequence',
      'v0.6.0` stays at `37a7394',
      'dc586fff3ff410853fedd5f9b7fdf265eedd7b6e',
      'Likewise `0.7.0` is a **minor** release (not `0.6.1`)',
      'omnara_agent_backlog',
      'omnara_tokens',
      'scheduledFor',
      'streamDeltas',
      'tool_result_failed',
      'fail closed',
    ]) {
      expect(versioning, `VERSIONING must mention ${required}`).toContain(required);
    }
    expect(versioning).toContain('Likewise `0.4.0` is a **minor** release (not `0.3.1`) because it adds new command');
    expect(versioning).toContain('Likewise `0.5.0` is a **minor** release (not `0.4.1`)');
    expect(versioning).toContain('Likewise `0.5.1` is a **patch** release (not `0.6.0`)');
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toMatch(/Fish Pocket iPhone session \(dsh 0\.2\.2-rc\.5, v0\.3\.0\) logged in cleanly via `\/omnara login` → `\/omnara poll`, read the `notes` memory store, and read the live `pan` timeline/);
    expect(knownLimits).toMatch(/Other live Omnara API\/SSE endpoints[^\n]*remain UNVERIFIED/i);
    expect(knownLimits).toContain('Fish Pocket v0.5.0 wake-bridge live observation (fixed in v0.6.0)');
    expect(knownLimits).toMatch(/event `#2122`/);
    expect(knownLimits).toMatch(/stale duplicate wakes for already-read events `#2122` and `#2125`/);
    expect(knownLimits).toContain('v0.6.0');
    expect(knownLimits).toContain('`v0.5.1` remains an immutable annotated earlier tag at `26e8b90`');
    expect(knownLimits).toMatch(/remaining live rendering\/API\/iPhone checks, and real provider tokenizer counts remain UNVERIFIED/);

    // v0.5.0 README pins: reasoning separation, view event, full single-event reads, limits audit, UX nudge.
    expect(readme).toContain('Reasoning (internal scratchpad):');
    expect(readme).toContain('view: "event"');
    expect(readme).toContain('includeReasoning');
    expect(readme).toContain('Read full event with omnara_read_timeline(view: "event", sequence: <N>)');
    expect(readme).toContain('Hard max `500`');
    expect(readme).toContain('30,000 ms');
    expect(readme).toContain('65,536 B');
    expect(readme).toContain('omittedContext');
    expect(readme).toContain('omittedQuestions');
    expect(readme).toContain('omittedOptions');
    expect(readme).toContain('omittedAnswers');
    expect(readme).toContain('(N more ... omitted)');
    expect(readme).toContain('do not sleep/poll with bash');
    expect(readme).toContain('omnara_watch_agent(action: "start", agentId: "<id>", notify: "followup")');
    expect(readme).toContain('Fish Pocket v0.4.0 reasoning-crowding live observation (fixed in v0.5.0)');
    expect(readme).toContain('RETAINED_EVENT_CAP');
    expect(readme).toContain('min(maxEventsPerRead, 200)');
    expect(plan).toContain('23,187');
    expect(plan).toContain('5,805');
    expect(readme).toContain(
      'No events fit within maxResponseBytes; raise maxResponseBytes to read them.',
    );
    expect(readme).toContain(
      'Event content truncated to fit the per-event or response byte limit.',
    );

    // Source pins for footer visibility and linkify copy.
    const authToolsSrc = readFileSync(join(repoRoot, 'src/tools/auth.ts'), 'utf8');
    expect(authToolsSrc).toContain('[Approve Omnara login](${markdownApprovalTarget(completeUri)})');
    expect(authToolsSrc).toMatch(/if \(!value\.authenticated\) \{\s*lines\.push\(SIGN_IN_HELP_LINE\);/);
    expect(authToolsSrc).toContain('Sign-in help: /omnara login → approve in browser → /omnara poll');
    expect(authToolsSrc).toContain('Secondary fallback: set OMNARA_TOKEN in dsh credentials');
    expect(authToolsSrc).not.toContain('permissionMode: allow-all');
    expect(readFileSync(join(repoRoot, 'src/client.ts'), 'utf8')).not.toContain('permissionMode: allow-all');
    expect(readFileSync(join(repoRoot, 'src/tools/binary-preview.ts'), 'utf8')).toContain("strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true })");
    expect(readFileSync(join(repoRoot, 'src/tools/binary-preview.ts'), 'utf8')).toContain('TEXT_PREVIEW_FALLBACK');
    const permissionsSrc = readFileSync(join(repoRoot, 'src/permissions.ts'), 'utf8');
    expect(permissionsSrc).toContain("mode === 'ask-destructive'");
    expect(permissionsSrc).toContain("permissionMode: allow-all in cordis.patch.yml");
    expect(permissionsSrc).toContain('Fish Pocket');
    // Review round 1 pins: safeApprovalUri, bounded scan/hasMore, copy precedence, linkify wording.
    expect(authToolsSrc).toContain('safeApprovalUri');
    expect(authToolsSrc).toContain('markdownApprovalTarget');
    expect(authToolsSrc).toContain("parsed.protocol !== 'https:'");
    expect(authToolsSrc).toContain("replace(/\\(/gu, '%28')");
    expect(authToolsSrc).toContain('Approval link unavailable');
    expect(authToolsSrc).not.toContain('`[Approve Omnara login](${value.verificationUriComplete})`');
    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    expect(commandsSrc).toContain('listed.hasMore');
    expect(commandsSrc).toContain('bounded scan truncated');
    expect(commandsSrc).toContain('Organization project listing failed for:');
    expect(commandsSrc).toContain('Bounded project scan truncated for:');
    expect(commandsSrc).toContain('Only the first ${scan.length} of ${visibleOrgs.length} organizations were checked to stay bounded.');
    const projectsSrc = readFileSync(join(repoRoot, 'src/tools/projects.ts'), 'utf8');
    expect(projectsSrc).toContain('Overrides /omnara use session default and defaultOrgId');
    expect(projectsSrc).toContain('Overrides /omnara use session default and defaultProjectId');
    expect(readme).toContain('(that bare URL still did not linkify)');
    expect(readme).toContain('Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line');
    expect(knownLimits).toContain('(that bare URL still did not linkify)');
    expect(knownLimits).toContain('Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line');
    expect(v040Changelog).toContain('safeApprovalUri');
    expect(v040Changelog).toContain('hasMore');
    expect(v040Changelog).not.toContain('failedOrgs');
    expect(v040Changelog).toContain('Organization project listing failed for: <orgIds>.');
    expect(v040Changelog).toContain('Bounded project scan truncated for: ...');
    expect(v040Changelog).toContain('Only the first N of M organizations were checked to stay bounded.');
    expect(v040Changelog).toContain('22,251');
    expect(v040Changelog).toContain('5,571');
    expect(v040Changelog).toContain('Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line');
    expect(v040).toContain('safeApprovalUri');
    expect(v040).toContain('hasMore');
    expect(v040).not.toContain('failedOrgs');
    expect(v040).toContain('Organization project listing failed for: <orgIds>.');
    expect(v040).toContain('Bounded project scan truncated for: ...');
    expect(v040).toContain('Only the first N of M organizations were checked to stay bounded.');
    expect(v040).toContain('22,251');
    expect(v040).toContain('5,571');
    expect(authToolsSrc).toContain('safeUserCode');
    expect(authToolsSrc).toContain('Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.');
    expect(authToolsSrc).toContain('u009f');
    expect(authToolsSrc).toContain('u00a0');
    expect(authToolsSrc).toContain('u2028');
    expect(authToolsSrc).toContain('u2029');
    expect(authToolsSrc).toContain('ufeff');
    const authSrc = readFileSync(join(repoRoot, 'src/auth.ts'), 'utf8');
    expect(authSrc).toContain('export function safeUserCode');
    expect(authSrc).toContain('const SAFE_USER_CODE_PATTERN = /^[A-Za-z0-9-]+$/u');
    expect(authSrc).toContain("safeUserCode(started.userCode) ?? ''");
    expect(readme).toContain('C0/C1 controls, Unicode line separators, non-breaking spaces, and BOM');
    expect(readme).toContain('trimmed 1–64 character `[A-Za-z0-9-]` code');
    expect(changelog).not.toContain('failedOrgs');
    expect(plan).not.toContain('failedOrgs');
    expect(v040Changelog).toContain('safeUserCode');
    expect(v040Changelog).toContain('Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.');
    expect(v040Changelog).toContain('U+2028/U+2029');
    expect(v040Changelog).toContain('U+00A0');
    expect(v040Changelog).toContain('U+FEFF');
    expect(v040).toContain('safeUserCode');
    expect(v040).toContain('U+2028/U+2029');
    expect(pkg.description).toBe(locale.meta?.description);
    expect((pkg.description ?? '').length).toBeLessThanOrEqual(300);
    expect(sentenceCount(pkg.description ?? '')).toBeLessThanOrEqual(2);
  });

  it('documents v0.8.0 config/usage/trace/slash additions, permissions matrix, media_ref SDK limitation, and out-of-scope boundary', () => {
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(readme).toMatch(/\*\*Version:\*\* v0\.17\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.16\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.15\.1 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.15\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.14\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.13\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.12\.0 — current release/);
    expect(readme).not.toMatch(/\*\*Version:\*\* v0\.9\.2 — current release/);
    expect(readme).toContain('## Shipped tools (26 of the planned 26)');
    expect(readme).toContain('**v0.8.0** was released/tagged on `main` at squash merge `5e4b330` (tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`; PR #27)');
    expect(readme).not.toContain('`v0.9.0` tag is created on `main` at merge');
    expect(readme).toContain('annotated tag `v0.7.0` at `fccf2a7`');
    expect(readme).toContain('`v0.8.0` packs 149 files');
    expect(readme).toContain('`v0.9.0` packs 151 files');
    expect(readme).toContain('### Exhaustive permission matrix (26 tools/actions × 4 modes)');
    const matrixStart = readme.indexOf('### Exhaustive permission matrix');
    const matrixEnd = readme.indexOf('## `/omnara` command');
    const matrix = readme.slice(matrixStart, matrixEnd);
    for (const row of [
      '`omnara_auth_status`',
      '`omnara_agent_config` get',
      '`omnara_agent_config` update',
      '`omnara_usage` report/timeseries',
      '`omnara_list_resources` list',
      '`omnara_list_resources` get (machines/machine_pools)',
      '`omnara_list_resources` check_connection (machine_pools)',
      '`omnara_archive_agent`',
      '`omnara_memory_stores` delete',
      '`omnara_memory_files` delete',
      '`omnara_tokens` revoke',
      '`omnara_skills` list/list_project/get/list_grants',
      'Unknown/unlisted `omnara_*` tool or action',
      'Non-Omnara tool',
    ]) {
      expect(matrix, `permission matrix row ${row}`).toContain(`| ${row} |`);
    }
    expect(matrix).toMatch(/\| `omnara_agent_config` get \| allow \| allow \| ask \| allow \|/);
    expect(matrix).toMatch(/\| `omnara_agent_config` update \| allow \| ask \| ask \| allow \|/);
    expect(matrix).toMatch(/\| `omnara_usage` report\/timeseries \| allow \| allow \| ask \| allow \|/);
    expect(matrix).toMatch(/\| `omnara_archive_agent` \| ask \| ask \| ask \| allow \|/);
    expect(matrix).toMatch(/\| `omnara_skills` list\/list_project\/get\/list_grants \| allow \| allow \| ask \| allow \|/);
    expect(matrix).toMatch(/\| Unknown\/unlisted `omnara_\*` tool or action \| ask \| ask \| ask \| allow \|/);
    expect(readme).toContain('**Artifact/media forwarding SDK limitation (verified in `@omnara/sdk@0.1.67`):**');
    expect(readme).toContain('`CreateAgentInputContentBlock` as `text | media` only (no `media_ref`/`artifact_id`)');
    expect(readme).toContain('`AgentLaunchInitialInput.content_blocks` is `TextContentBlock[]` only');
    expect(readme).toMatch(/adds \*\*no\*\* `artifactIds`\/`media_ref` forwarding/i);
    expect(readme).toContain('does **not** substitute inline base64 media');
    expect(readme).toContain('`omnara_artifact` remains honest about the SDK surface');
    expect(readme).toMatch(/`0\.1\.67` exposes only `getArtifact` and `getArtifactContent` \(no global artifact list\/upload\/delete\)/);
    expect(readme).toContain('**Agent config (`omnara_agent_config`):**');
    expect(readme).toContain('**Launch config, tools, budgets, and initial input (`omnara_launch_agent`):**');
    expect(readme).toContain('**Usage (`omnara_usage`):**');
    expect(readme).toContain('**List, get, resource, and interaction additions:**');
    expect(readme).toContain('`statsSince` → `stats_since`');
    expect(readme).toContain('`checkMachinePoolConnection`');
    expect(readme).toContain('`getTurnTrace`');
    expect(readme).toContain('`includeSubagents` (default `true` for backwards compatibility');
    expect(readme).toContain('`/omnara agents`');
    expect(readme).toContain('`/omnara archive <agentId>`');
    expect(readme).toContain('^agt_[a-z2-7]{26}$');
    expect(readme).toContain('LLM `omnara_archive_agent` tool remains strictly `ask`');
    expect(readme).toContain('v0.8.0 config, usage, trace, and slash-command tests (UNVERIFIED live)');
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain('Out of scope by maintainer decision');
    expect(knownLimits).toContain('narrow captain-approved boundary override for project-scoped `cron-triggers` only (`v0.13.0`)');
    expect(knownLimits).toContain('`media_ref`/`artifactIds` forwarding is additionally SDK-limited');
    expect(knownLimits).toContain('`omnara_artifact` only exposes `getArtifact` + `getArtifactContent`');
    expect(knownLimits).toContain('v0.8.0 config, usage, trace, and slash-command tests (UNVERIFIED live)');

    const v080 = changelog.slice(changelog.indexOf('## [0.8.0]'), changelog.indexOf('## [0.7.0]'));
    expect(v080).toContain('full suite **836 tests across 31 files**');
    expect(v080).toContain('`tests/tools-agent-config.test.ts` 11');
    expect(v080).toContain('`tests/tools-usage.test.ts` 10');
    expect(v080).not.toContain('832 tests');
    expect(v080).not.toContain('833 tests');
    expect(v080).toContain('verified `@omnara/sdk@0.1.67` limitation');
    expect(v080).toContain('does not add `artifactIds`/`media_ref` forwarding');
    expect(v080).toContain('does not substitute inline base64 media');
    expect(v080).toContain('`omnara_artifact` keeps the explicit honesty note');
    expect(v080).toContain('### Verification');
    expect(versioning).toContain('Likewise `0.8.0` is a **minor** release (not `0.7.1`)');
    expect(versioning).toContain('`v0.7.0` stays at `fccf2a7`');
    expect(versioning).toContain('media_ref');
    expect(versioning).toContain('/omnara agents');
    expect(versioning).toContain('/omnara archive <agentId>');

    const v080LogStart = plan.indexOf('### v0.8.0 Minor Release — ');
    const b1LogStart = plan.indexOf('### v0.9.0 Batch B1 — ');
    expect(v080LogStart, 'v0.8.0 plan log heading').toBeGreaterThan(0);
    expect(b1LogStart, 'v0.9.0 B1 plan log heading').toBeGreaterThan(v080LogStart);
    const v080Log = plan.slice(v080LogStart, b1LogStart);
    expect(v080Log).toContain('full suite **836 tests across 31 files**');
    expect(v080Log).toContain('### v0.8.0 Minor Release — Launch/config, agent config, usage, trace, inspection additions, and slash commands (branch `feat/v0.8.0-config-usage`; released/tagged on `main` at squash merge `5e4b3302377a6b8a066c0deea0cd3d5f5e6e4fe1`, tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`, PR #27)');
    expect(v080Log).not.toMatch(/v0\.8\.0 tag created on `main` at merge/i);
    expect(v080Log).not.toMatch(/`v0\.8\.0` tag is created on `main` at merge/i);
    expect(v080Log).not.toMatch(/older @v4/i);
    expect(v080Log).toContain('released/tagged on `main` at squash merge `5e4b3302377a6b8a066c0deea0cd3d5f5e6e4fe1`');
    expect(v080Log).toContain('tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`');
    expect(v080Log).toContain('PR #27');
    expect(v080Log).toContain('51884459688');
    expect(v080Log).toContain('51884510671');
    expect(v080Log).not.toContain('832 tests');
    for (const required of [
      'feat/v0.8.0-config-usage',
      'fccf2a7da94173267ce37f5b1dfff238f26f45ae',
      'd10ae15c768e0bab1c14022a972e7b845452547c',
      '0.8.0',
      '0.7.1',
      'VERSIONING.md',
      'CreateAgentRequest',
      'config_source',
      'UpdateAgentConfigRequest',
      'expected_current_config_id',
      'UpdateAgentConfigResponse',
      'getAgentConfig',
      'updateAgentConfig',
      'currentDigest',
      'issues',
      'getTurnTrace',
      'OtelTrace',
      'getOrgUsageTimeseries',
      'getProjectUsage',
      'getAgentProfileUsage',
      'getAgentUsage',
      'getOrgUsage',
      'include_usage',
      'include_ancestors',
      'stats_since',
      'getMachine',
      'getMachinePool',
      'checkMachinePoolConnection',
      'include_subagents',
      '/omnara agents',
      '/omnara archive <agentId>',
      'agt_[a-z2-7]{26}',
      'media_ref',
      'artifactIds',
      'CreateAgentInputContentBlock',
      'TextContentBlock',
      'out of scope',
      '27,061',
      '6,774',
      '36,578',
      '9,154',
      '140 tracked LF files',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      'pnpm-without-npm',
      'peer-clean',
      'maintainer sign-off',
      'probes',
      'v0.7.0` at `fccf2a7`',
    ]) {
      expect(v080Log, `v0.8.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v080Log).toMatch(/\d+\/\d+ killed, 0 survivors/);
    expect(v080Log).not.toMatch(/__[A-Z_]+__/);
    expect(v080Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
    expect(plan).toContain('**v0.12.0** is the current release');
    expect(plan).not.toContain('**v0.11.0** is the current release');
    expect(plan).toContain('**v0.8.0** was released/tagged on `main` at squash merge `5e4b3302377a6b8a066c0deea0cd3d5f5e6e4fe1`');
    expect(plan).toContain('**v0.7.0** was released/tagged on `main` at squash merge `fccf2a7da94173267ce37f5b1dfff238f26f45ae`');
    expect(plan).not.toContain('v0.7.0 tag pending controller post-merge');
    const b3LogStart = plan.indexOf('### v0.9.0 Batch B3 — ');
    expect(b3LogStart, 'v0.9.0 B3 plan log heading').toBeGreaterThan(b1LogStart);
    const b1Log = plan.slice(b1LogStart, b3LogStart);
    for (const required of [
      'feat/v0.9.0-b1-housekeeping',
      '5e4b3302377a6b8a066c0deea0cd3d5f5e6e4fe1',
      'cbd3c6485711ab2f7ca0af6ef0219b58e2379f15',
      '0.3.0-rc.5',
      '0.4.0-alpha.2',
      'rc25',
      'rc30',
      '32,077',
      '8,027',
      'byte-identical',
      'Node-24 action majors',
      'B1→B3→B2a',
      'B2b held Q1',
      'B5',
      'no version bump',
      'UNVERIFIED',
    ]) {
      expect(b1Log, `v0.9.0 B1 plan log must mention ${required}`).toContain(required);
    }
    expect(b1Log).toMatch(/\d+\/\d+ killed, 0 survivors/);
    expect(b1Log).not.toMatch(/__[A-Z_]+__/);
    expect(plan).not.toMatch(/`v0\.8\.0` tag is created on `main` at merge/);
    expect(b1Log).not.toMatch(/older @v4/i);
    expect(v080Log).not.toMatch(/older @v4/i);
    expect(plan).not.toMatch(/v0\.9\.0.*tag created/i);
    const b3Log = plan.slice(b3LogStart);
    for (const required of [
      'feat/v0.9.0-b3-live-checklist',
      '5217ce116efeda67c059d7ccb2e40519ab48ad37',
      'B4_MEDIA_REF_GATE',
      'docs/LIVE-CHECKLIST.md',
      '!docs/LIVE-CHECKLIST.md',
      'scripts/live-smoke.mjs',
      'timeline_event',
      'timeline_trace',
      'sse_probe',
      'tokens_list',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      'B1 done → B3 → B2a → B2b → B7 → B6 → B5',
      'B4 blocked',
      'no version bump',
      'npm view @omnara/sdk version',
      'UNVERIFIED',
      'killed, 0 survivors',
    ]) {
      expect(b3Log, `v0.9.0 B3 plan log must mention ${required}`).toContain(required);
    }
    expect(b3Log).not.toMatch(/__[A-Z_]+__/);
    expect(b3Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
    expect(b3Log).not.toMatch(/older @v4/i);
    expect(b3Log).toContain('full suite **848 tests across 31 files**');
  });

  it('documents v0.9.0 Batch B2a /omnara agents flags, parser metadata, README copy, and plan log', () => {
    const readmeSection = readme.slice(
      readme.indexOf('## `/omnara` command (optional, UI-only)'),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    for (const required of [
      '/omnara agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]',
      '`--subagents` → `include_subagents: true`',
      '`--archived` → `include_archived: true`',
      '`--state <running|idle|waiting_on_interaction|archived>` → `activity_state`',
      '`--state archived` includes archived rows even without `--archived`',
      'single-token case-insensitive glob',
      'no quote parsing',
      '`*` matches zero or more',
      '`?` matches one',
      '`\\` escapes',
      'bounded ≤ 256 chars',
      'opaque `cursor`',
      '≤ 512 chars',
      'separate tokens',
      '`--state idle`, not `--state=idle`',
      'without any network or credential call',
      'never echoed',
      '`limit: 50`',
      '`include_subagents: false`',
      '`include_archived: false`',
      '`include_archived: true` with `activity_state: archived`',
      'no reliance on the SDK',
      '`--archived` with other states keeps `include_archived: true`',
      'defensive client-side filter also drops rows whose defined `activity.state` differs',
      'drops archived rows for non-archived states unless `--archived` was passed',
      'keeping rows with unknown activity',
      'next page: /omnara agents [--subagents] [--archived] [--state <state>] [--name <glob>] --cursor <nextCursor>',
      'deterministic order (`--subagents`, `--archived`, `--state`, `--name`)',
      'the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.',
      'the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.',
      'whitespace, quotes, control characters, a leading `--`, or >512 chars',
      'never a copyable `--cursor` command',
      'zero fs I/O, zero timers, zero ask-gate calls, and zero model tokens',
      'rendered command cards remain UNVERIFIED',
      '/omnara agents --state idle --name builder*',
      '/omnara agents --cursor <nextCursor>',
    ]) {
      expect(readmeSection, `README /omnara section must contain ${required}`).toContain(required);
    }
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.2'))?.[2]).toContain('Previous patch release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.17.0'))?.[2]).toContain('Current minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.16.0'))?.[2]).toContain('Previous minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.15.1'))?.[2]).toContain('Previous patch release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.15.0'))?.[2]).toContain('Previous minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.14.0'))?.[2]).toContain('Previous minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.13.0'))?.[2]).toContain('Previous minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.12.2'))?.[2]).toContain('Previous patch release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.12.1'))?.[2]).toContain('Previous patch release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.12.0'))?.[2]).toContain('Previous release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.11.0'))?.[2]).toContain('Previous minor release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.10.0'))?.[2]).toContain('allowArchiveWithoutAsk');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.1'))?.[2]).toContain('Patch release');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B2a');
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain('v0.9.0 B2a `/omnara agents` flags (UNVERIFIED live)');
    expect(knownLimits).toContain('include_archived: true');
    expect(knownLimits).toContain('defensive `--state`/archived client filtering (unknown activity kept; archived rows kept with `--archived` and a matching state)');
    expect(knownLimits).toContain('redacted/invalid-cursor non-copyable notes');
    expect(knownLimits).toContain('archived rows kept with `--archived` and a matching state');
    expect(knownLimits).toContain('zero fs/timers/ask-gate/model-token usage');
    expect(knownLimits).toContain('rendered `/omnara agents` cards remain UNVERIFIED');

    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    for (const required of [
      'export const OMNARA_AGENTS_STATE_VALUES = [',
      "'running'",
      "'idle'",
      "'waiting_on_interaction'",
      "'archived'",
      'export const OMNARA_AGENTS_PARAMS = [',
      'export const OMNARA_AGENTS_COMMAND = {',
      'export function parseAgentsArgs(',
      'export function buildAgentsListQuery(',
      'export function formatAgentsNextPageHint(',
      'export function isValidAgentsCursor(',
      "!value.startsWith('--') &&",
      'not -- prefixed',
      'include_subagents: args.subagents',
      "include_archived: args.archived || args.state === 'archived'",
      'activity_state: args.state',
      'name: args.name',
      'cursor: args.cursor',
      'rowActivityState !== undefined && rowActivityState !== requestedState',
      "requestedState !== 'archived' && !options.archived && agent.state === 'archived'",
      'const nextCursorRedacted = rawNextCursor !== null && nextCursor !== rawNextCursor',
      'rawNextCursor !== null && !nextCursorRedacted && isValidAgentsCursor(rawNextCursor)',
      'More agents available (showing ${shown.length} max ${COMMAND_AGENTS_LIMIT}); the next_cursor was redacted',
      'the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.',
      'Redacted or invalid/unusable next_cursor',
      'Duplicate /omnara agents flag',
      'malformed values are not echoed',
      'next page: ${formatAgentsNextPageHint(options, nextCursor)}',
      'the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.',
      'include_archived: true with activity_state=archived',
      '--state archived includes archived rows even without --archived',
      'single-token case-insensitive glob',
      '--state idle, not --state=idle',
      'rejected without a network call',
    ]) {
      expect(commandsSrc, `commands.ts must contain ${required}`).toContain(required);
    }

    const b2aLogStart = plan.indexOf('### v0.9.0 Batch B2a — ');
    expect(b2aLogStart, 'v0.9.0 B2a plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B3 — '),
    );
    const b2aLog = plan.slice(b2aLogStart);
    expect(plan, 'plan preserves escaped glob-escape record').toContain('(`*`, `?`, `\\` escapes passed verbatim');
    expect(plan, 'plan must not contain the unescaped glob-escape record').not.toContain('(`*`, `?`, `` escapes passed verbatim');
    expect(plan, 'plan preserves escaped backticks in historical records').toContain('stays unchanged; README states `**Version:** v0.2.0 — current release (tagged on \\`main\\`).`');
    expect(plan).toContain('`merged on \\`main\\`` and their review bullets are `**Review completed / deferred (merged on \\`main\\` in PR #5/#6):**`');
    expect(plan).toContain('`**Version:** v0.1.0 — first release (tagged on \\`main\\`).` line');
    expect(plan).toContain('(`^| **Batch 7** | \\`PR-11\\` |`');
    expect(plan).toContain('README `**Version:** v0.2.0 — current release (tagged on \\`main\\`).`, Batches 7/8 merged on `main`');
    for (const required of [
      'feat/v0.9.0-b2a-agents-flags',
      '550c50eeccfbc7816eb25735884da52a2e56dce6',
      'B2a only, no version bump',
      '0.8.0',
      'OMNARA_AGENTS_PARAMS',
      'parseAgentsArgs',
      'buildAgentsListQuery',
      '--subagents',
      '--archived',
      '--state',
      '--name',
      '--cursor',
      'include_subagents: true',
      'include_archived: true',
      'activity_state',
      'single-token case-insensitive glob',
      '`--state archived` includes archived rows even without `--archived`',
      '/omnara agents --cursor <nextCursor>',
      'without network',
      'duplicate',
      'no quote parsing',
      'zero model tokens',
      'zero ask',
      '32,077',
      '8,027',
      '272/272',
      '140 tracked LF files',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      'full suite **867 tests across 31 files**',
      'B1 done → B3 → B2a → B2b → B7 → B6 → B5',
      'B4 blocked',
      'npm view @omnara/sdk version',
      '0.1.67',
      'UNVERIFIED',
      'killed, 0 survivors',
      'protected diff vs `550c50e`',
      'Round-1 review fixes',
      'db9ce74ba1e8bedf8e931cbbb441d858177086dd',
      'carries active flags',
      'redacted and cannot be reused',
      'defensive',
      'unknown activity',
      '10/10 killed, 0 survivors',
      '865 tests',
      'Round-2 review fixes',
      'e38f5b3485867cebb7a02448cfe084bd2fce2e01',
      'isValidAgentsCursor',
      'invalid or unusable',
      'showing N max 50',
      'unless `--archived` was passed',
      '6/6 killed, 0 survivors',
      '866 tests',
      'Round-3 review fixes',
      'b2227fa2c6908572bf5f7f49f9904fe995279cb7',
      '--cur-weird',
      '-cur-ok',
      'a leading `--`',
      '2/2 killed, 0 survivors',
      '867 tests',
    ]) {
      expect(b2aLog, `v0.9.0 B2a plan log must mention ${required}`).toContain(required);
    }
    expect(b2aLog).not.toMatch(/__[A-Z_]+__/);
    expect(b2aLog).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
    expect(b2aLog).not.toMatch(/older @v4/i);
  });

  it('documents v0.9.0 Batch B2b /omnara interactions and unwatch, host-side honesty, README copy, and plan log', () => {
    const readmeSection = readme.slice(
      readme.indexOf('## `/omnara` command (optional, UI-only)'),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    for (const required of [
      'interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]',
      'unwatch <agentId>',
      'host-side SSE watch / auto-wake',
      'agent execution on Omnara continues unaffected.',
      'No active host-side watch for <agentId>.',
      'omnara_watch_agent(action: "start")',
      'never calls `cancelAgent`',
      'no server-side watch/unwatch endpoint',
      'default `open`',
      'defensive client-side open filter',
      'project interactions endpoint has no state filter and returns open interactions only',
      'resolved/canceled are agent-scope only',
      'rejected pre-network',
      'No open interactions on this page; more pages remain — continue with the next page hint above.',
      'No open interactions on this page; more pages may remain — see the cursor note above.',
      'More interactions available on later pages; next page: /omnara interactions --state open --cursor <nextCursor>',
      'No open interactions found.',
      'include_subagents: true',
      'limit: 50',
      '`state` always sent',
      '`--state open`, not `--state=open`',
      'without any network or credential call',
      'the next_cursor was redacted and cannot be reused; use omnara_interactions with a cursor for the next page.',
      'the next_cursor is invalid or unusable and cannot be reused; use omnara_interactions with a cursor for the next page.',
      '`- <interactionId> agent <agentId> [<state>] <kind>: <summary>`',
      '/omnara interactions <agentId> --state resolved',
      '/omnara interactions <agentId> --state canceled --cursor <nextCursor>',
      '/omnara unwatch <agentId>',
      'Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.',
      'wakeWasArmed',
      'zero fs I/O, zero timers, zero ask-gate calls, and zero model tokens',
    ]) {
      expect(readmeSection, `README /omnara section must contain ${required}`).toContain(required);
    }
    expect(readmeSection).not.toContain('/omnara interactions --state resolved');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B2b');
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain(
      'v0.9.0 B2b `/omnara interactions` and `/omnara unwatch` commands (UNVERIFIED live)',
    );
    expect(knownLimits).toContain("agent scope always sends `state: 'open'`/`resolved`/`canceled`");
    expect(knownLimits).toContain('`include_subagents: true`');
    expect(knownLimits).toContain('project scope lists open interactions only');
    expect(knownLimits).toContain('project-scope `--state resolved|canceled` rejection pre-network');
    expect(knownLimits).toContain('resolved/canceled are agent-scope only');
    expect(knownLimits).toContain('No open interactions on this page; more pages remain — continue with the next page hint above.');
    expect(knownLimits).toContain('More interactions available on later pages; next page:');
    expect(knownLimits).toContain('never contradictory `showing 0 max 50`');
    expect(knownLimits).toContain('wakeWasArmed');
    expect(knownLimits).toContain('Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.');
    expect(knownLimits).toContain('repeated unwatch idempotency');
    expect(knownLimits).toContain('zero `cancelAgent`/server-side watch endpoint calls');
    expect(knownLimits).toContain('`agent execution on Omnara continues unaffected.`');
    expect(knownLimits).toContain('rendered `/omnara interactions`/`unwatch` cards');

    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    for (const required of [
      'export const OMNARA_INTERACTIONS_STATE_VALUES = [',
      "'open'",
      "'resolved'",
      "'canceled'",
      'export const OMNARA_INTERACTIONS_DEFAULT_STATE',
      'export const OMNARA_INTERACTIONS_PARAMS = [',
      'export const OMNARA_INTERACTIONS_COMMAND = {',
      'export function parseInteractionsArgs(',
      'export function buildAgentInteractionsQuery(',
      'export function buildProjectInteractionsQuery(',
      'export function formatInteractionsNextPageHint(',
      'state: args.state',
      'include_subagents: true',
      'limit: COMMAND_INTERACTIONS_LIMIT',
      'OMNARA_INTERACTIONS_DEFAULT_STATE',
      "name: 'interactions'",
      "name: 'unwatch'",
      'service.stopWatch',
      'host-side SSE watch / auto-wake',
      'agent execution on Omnara continues unaffected.',
      'No active host-side watch for',
      'malformed values are not echoed',
      'the next_cursor was redacted and cannot be reused',
      'the next_cursor is invalid or unusable and cannot be reused',
      'separate tokens (--state open, not --state=open)',
      'rejected without a network call',
      'needs an agentId: the project interactions endpoint has no state filter and returns open interactions only',
      'Pass an agent ID like /omnara interactions agt_... --state',
      'More interactions available on later pages; next page:',
      'No ${options.state} interactions on this page; more pages remain — continue with the next page hint above.',
      'No ${options.state} interactions on this page; more pages may remain — see the cursor note above.',
      'More interactions may be available on later pages; the next_cursor was redacted and cannot be reused;',
      'Stopped the host-side SSE watch and disarmed the auto-wake for',
      'usage: \'unwatch <agentId> [--forget]\'',
    ]) {
      expect(commandsSrc, `commands.ts must contain ${required}`).toContain(required);
    }
    expect(commandsSrc).not.toContain('cancelAgent');
    const serviceSrc = readFileSync(join(repoRoot, 'src/service.ts'), 'utf8');
    for (const required of [
      'export interface HostWatchStopResult',
      'watchStopped: boolean',
      'wakeDisarmed: boolean',
      'this.streamHub.stopWatch(agentId)',
      "const wakeWasArmed = this.wakeBridge.status(agentId).mode !== 'off';",
      'if (wakeWasArmed) {',
      "if (this.wakeBridge.status(agentId).mode !== 'off')",
      'this.wakeBridge.disarm(agentId)',
    ]) {
      expect(serviceSrc, `service.ts must contain ${required}`).toContain(required);
    }
    expect(serviceSrc.indexOf('const wakeWasArmed')).toBeGreaterThan(0);
    expect(serviceSrc.indexOf('const wakeWasArmed')).toBeLessThan(
      serviceSrc.indexOf('this.streamHub.stopWatch(agentId)'),
    );
    expect(serviceSrc).not.toContain('cancelAgent');

    const b2bLogStart = plan.indexOf('### v0.9.0 Batch B2b — ');
    expect(b2bLogStart, 'v0.9.0 B2b plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B2a — '),
    );
    const b2bLog = plan.slice(b2bLogStart);
    for (const required of [
      'feat/v0.9.0-b2b-commands',
      'b621c589c34c3f7366aa1b67907558ccf61ab41a',
      'B2b only, no version bump',
      '0.8.0',
      'B1 done → B3 done → B2a done → B2b → B7 → B6 → B5',
      'B4 blocked',
      'HostWatchStopResult',
      'watchStopped',
      'wakeDisarmed',
      'this.streamHub.stopWatch(agentId)',
      "if (this.wakeBridge.status(agentId).mode !== 'off')",
      'this.wakeBridge.disarm(agentId)',
      'agent execution on Omnara continues unaffected.',
      'No active host-side watch for <agentId>.',
      'never calls `cancelAgent`',
      'no server-side watch/unwatch endpoint',
      'default **`open`**',
      "state: 'open'",
      'include_subagents: true',
      'limit: 50',
      'client-side',
      'next page: /omnara interactions [agentId] --state <state> --cursor <nextCursor>',
      'the next_cursor was redacted and cannot be reused;',
      'the next_cursor is invalid or unusable and cannot be reused;',
      'zero fs/timers/ask-gate/model tokens',
      'zero model tokens',
      'zero ask',
      '147 tests',
      '+24',
      '35 tests',
      '+1',
      '892 tests across 31 files',
      '140 tracked LF files',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      '32,077',
      '8,027',
      '272/272',
      'protected diff vs `b621c58`',
      'npm view @omnara/sdk version',
      '0.1.67',
      '25/25 killed, 0 survivors',
      'Round-1 review fixes',
      'd4c5a808c5caeabf1175c0a0cd3afa1b49865eda',
      'project-scope non-open',
      'the project interactions endpoint has no state filter and returns open interactions only',
      'resolved/canceled are agent-scope only',
      'rejected pre-network',
      'No open interactions on this page; more pages remain — continue with the next page hint above.',
      'No open interactions on this page; more pages may remain — see the cursor note above.',
      'More interactions available on later pages; next page:',
      'showing 0 max 50',
      'wakeWasArmed',
      'const wakeWasArmed',
      'Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.',
      'watchStopped: true, wakeDisarmed: true',
      'watchStopped: false, wakeDisarmed: true',
      'repeated unwatch idempotent',
      'No active host-side watch for <agentId>.',
      '11/11 killed, 0 survivors',
      'project-scope `--state resolved`/`--state canceled` pre-network',
      'UNVERIFIED',
    ]) {
      expect(b2bLog, `v0.9.0 B2b plan log must mention ${required}`).toContain(required);
    }
    expect(b2bLog).not.toMatch(/__[A-Z_]+__/);
    expect(b2bLog).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
  });

  it('documents v0.9.0 Batch B7 declarative /omnara registry and /omnara help [command], README copy, and plan log', () => {
    const readmeSection = readme.slice(
      readme.indexOf('## `/omnara` command (optional, UI-only)'),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    for (const required of [
      'OMNARA_SUBCOMMANDS',
      '/omnara help <command>',
      'help | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents | archive <agentId> | interactions | watches [--prune] | unwatch <agentId> [--forget] | logout',
      'English-only in v0.9.0',
      'zero ANSI',
      'phone-friendly short lines',
      'no wide ASCII tables',
      'zero model tokens',
      'zero network',
      'zero credential reads',
      'zero fs/timers',
      'params with types/enums/defaults',
      'honesty notes',
      'compact budget-safe non-echoing error',
      'safe headroom and never truncate',
      'full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars',
      'omnara_watch_agent(action: "start")',
      'Errored watches (no open stream; last stream errored):',
      ', <E> errored',
      'labels `active`/`retained`/`errored`',
      'connection: error',
      'Retained snapshots (no open stream or auto-wake):',
      'active, retained stopped, and errored',
      'last-stream-errored headings',
    ]) {
      expect(readmeSection, `README /omnara section must contain ${required}`).toContain(required);
    }
    expect(readmeSection).toContain('/omnara help agents');
    expect(readmeSection).toContain('/omnara help interactions');
    expect(readmeSection).toContain('/omnara help unwatch');
    expect(readmeSection).not.toMatch(/\/omnara watch\b/u);
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B7');
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    for (const required of [
      'v0.9.0 B7 declarative `/omnara` subcommand registry and `/omnara help [command]` (UNVERIFIED live)',
      'OMNARA_SUBCOMMANDS',
      '12 specs',
      'name',
      'usage',
      'summary',
      'params',
      'note',
      'handler',
      'COMMAND_INPUT_HINT',
      'renderOmnaraHelp',
      'renderOmnaraSubcommandHelp',
      'English-only in v0.9.0',
      'no ANSI',
      'phone-friendly short lines',
      'Full help and every detailed view stay below the default 4,096-char render budget with headroom and never truncate',
      'full help 4,031 chars with 65-char headroom; longest rendered line 93 chars; detailed views max line 96 chars',
      'unwatch labels its example outputs with lead-ins',
      'archive keeps the temporary allow-all workaround plus enable-approvals/cordis.patch.yml/revert framing',
      'use marks `projectId` required and shows `Pass either` guidance',
      'status summary includes pending logins',
      '35,030/8,766 unchanged',
      'omnara_watch_agent(action: "start")',
      'omnara_archive_agent',
      'strictly `ask`',
      'resolved/canceled agent-scope only',
      'rendered `/omnara` help/commands',
    ]) {
      expect(knownLimits, `Known limits must contain ${required}`).toContain(required);
    }
    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    for (const required of [
      'export type OmnaraSubcommandParamKind',
      'export interface OmnaraSubcommandParamSpec {',
      'export interface OmnaraSubcommandSpec {',
      'export const OMNARA_SUBCOMMANDS: readonly OmnaraSubcommandSpec[] = [',
      "name: 'help'",
      "name: 'status'",
      "name: 'login'",
      "name: 'poll'",
      "name: 'projects'",
      "name: 'use'",
      "name: 'agents'",
      "name: 'archive'",
      "name: 'interactions'",
      "name: 'watches'",
      "name: 'unwatch'",
      "name: 'logout'",
      'export function renderOmnaraHelp(',
      'export function renderOmnaraSubcommandHelp(',
      'export const OMNARA_COMMAND_USAGE = renderOmnaraHelp(OMNARA_SUBCOMMANDS);',
      "const COMMAND_INPUT_HINT = OMNARA_SUBCOMMANDS.map((spec) => spec.usage).join(' | ');",
      'OMNARA_SUBCOMMANDS.find(',
      'spec.handler(',
      'handleHelpCommand',
      'params: agentsParamSpecs()',
      '...interactionsParamSpecs()',
      'Unknown /omnara help topic.',
      'Valid subcommands:',
      'Unknown /omnara subcommand.\\nValid subcommands:',
      'Run /omnara help for usage or /omnara help <command> for details.',
      'Show Omnara credential, sign-in status, active scope, and pending logins.',
      'Pass either /omnara use <projectId> [orgId] or /omnara use clear.',
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
      'is a temporary workaround only — revert it right after archive/delete.',
      'When the watch and wake were both armed it prints:',
      'With nothing active it prints "No active host-side watch for <agentId>."',
      'Agent scope sends include_subagents: true; client-side filters; limit 50.',
      'Scope: explicit arg > /omnara use session > config > sole visible org/project.',
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
    ]) {
      expect(commandsSrc, `commands.ts must contain ${required}`).toContain(required);
    }
    expect(commandsSrc).not.toContain("if (subcommand ===");
    expect(commandsSrc).not.toContain('cancelAgent');
    expect(commandsSrc).not.toContain('watch [');
    expect(commandsSrc).toContain('host-side SSE watch / auto-wake only');
    expect(commandsSrc).toContain('omnara_watch_agent(action: "start")');
    expect(commandsSrc).toContain('omnara_archive_agent asks by default; allowArchiveWithoutAsk: true');
    expect(commandsSrc).not.toContain('omnara_archive_agent stays strictly ask');
    expect(commandsSrc).toContain('resolved/canceled are agent-scope only');
    const plan = readFileSync(
      join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
      'utf8',
    );
    const b7LogStart = plan.indexOf('### v0.9.0 Batch B7 — ');
    expect(b7LogStart, 'v0.9.0 B7 plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B2b — '),
    );
    const b7Log = plan.slice(b7LogStart);
    for (const required of [
      'feat/v0.9.0-b7-subcommand-registry',
      'd720b35799b94f0bff28c5dba62b33d5dfccd1c8',
      'B7 only, no version bump',
      '0.8.0',
      'B1+B3+B2a+B2b done → B7 → B6 → B5',
      'B4 blocked',
      'OMNARA_SUBCOMMANDS',
      'OmnaraSubcommandSpec',
      'name',
      'usage',
      'summary',
      'params',
      'note',
      'handler',
      'renderOmnaraHelp',
      'renderOmnaraSubcommandHelp',
      'COMMAND_INPUT_HINT',
      'COMMAND_DESCRIPTION',
      'English-only in v0.9.0',
      'no ANSI',
      'no wide multi-column ASCII table',
      'longest rendered line 91 ≤ 96 chars',
      '4,021 chars with 75-char headroom under the 4,096-char default budget',
      '4,096',
      'zero model tokens',
      'zero network',
      'cancelAgent',
      'omnara_watch_agent(action: "start")',
      'omnara_archive_agent',
      'strictly `ask`',
      'resolved/canceled agent-scope only',
      '156 tests',
      '+9',
      '36 tests',
      '+1',
      '902 tests across 31 files',
      '140 tracked LF files',
      '149 files',
      'dsh-omnara-0.8.0.tgz',
      '32,077',
      '8,027',
      '272/272',
      'protected diff vs `d720b35`',
      'npm view @omnara/sdk version',
      '0.1.67',
      '22/22 killed, 0 survivors',
      'Round-1 review fixes',
      '23/23 killed, 0 survivors',
      '4,021 chars',
      '75-char headroom',
      'longest rendered line 91',
      'Round-2 review fixes',
      'client-side filters',
      'sole visible org/project.',
      'Prefer enabling approvals; allow-all in cordis.patch.yml',
      'Pass either /omnara use <projectId> [orgId] or /omnara use clear.',
      'Show Omnara credential, sign-in status, active scope, and pending logins.',
      'UNVERIFIED',
    ]) {
      expect(b7Log, `v0.9.0 B7 plan log must mention ${required}`).toContain(required);
    }
    expect(b7Log).not.toMatch(/__[A-Z_]+__/);
    expect(b7Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
    expect(b7Log).toContain(
      'unknown top-level subcommand returns a compact non-echoing',
    );
    expect(b7Log).not.toContain(
      'unknown top-level subcommand keeps the non-echoing',
    );
  });


  it('documents v0.9.0 Batch B6 localized es/zh Plugin Manager metadata, English fallback, README copy, and plan log', () => {
    const localeDir = join(repoRoot, 'locale');
    expect(
      readdirSync(localeDir)
        .filter((name) => name.endsWith('.json'))
        .sort(),
    ).toEqual(['en.json', 'es.json', 'zh.json']);
    expect(existsSync(join(repoRoot, 'locale/zh-CN.json'))).toBe(false);

    const localeSection = readme.slice(
      readme.indexOf('### Localization (Plugin Manager metadata)'),
      readme.indexOf('## Auth and permissions'),
    );
    expect(localeSection, 'README localization section must exist').not.toBe('');
    for (const required of [
      '`locale/en.json`',
      '`locale/es.json`',
      '`locale/zh.json`',
      'en`/`es`/`zh`',
      'zh-CN',
      'Agentes de Omnara',
      'Omnara 智能体',
      'Plugin Manager metadata only',
      'meta.title',
      'meta.description',
      'meta.detail',
      'omitted',
      'fallback',
      'docs/DETAIL.md',
      'docs/preview.svg',
      'English-only in v0.9.0',
      '272/272',
      'UNVERIFIED',
    ]) {
      expect(localeSection, `README localization section must contain ${required}`).toContain(
        required,
      );
    }
    expect(readme).toMatch(
      /v0\.9\.0 Batch B6 adds `locale\/es\.json` \(Spanish[^)]*\) and `locale\/zh\.json` \(Simplified Chinese/,
    );
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    for (const required of [
      'v0.9.0 B6 localized Plugin Manager metadata (UNVERIFIED live)',
      'locale/es.json',
      'locale/zh.json',
      'Plugin Manager metadata only',
      'meta.detail',
      'docs/DETAIL.md',
      'en`/`es`/`zh`',
      'no `zh-CN`',
      'English-only in v0.9.0',
      '149 → 151 files',
      'rendered Plugin Manager UI translations',
      'UNVERIFIED',
    ]) {
      expect(knownLimits, `Known limits must contain ${required}`).toContain(required);
    }
    expect(localeSection).toMatch(/Rendered Plugin Manager UI translations[^\n]*UNVERIFIED/u);
    expect(knownLimits).toMatch(/rendered Plugin Manager UI translations[^\n]*UNVERIFIED/iu);
    expect(readme).toContain('171 files: runtime/metadata');
    expect(readme).toContain('`v0.8.0` packs 149 files');

    const planStart = plan.indexOf('### v0.9.0 Batch B6 — ');
    expect(planStart, 'v0.9.0 B6 plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B7 — '),
    );
    const b6Log = plan.slice(planStart);
    for (const required of [
      'feat/v0.9.0-b6-locales',
      '6939b7a94d0418c8bf76c53da471b6eab308ae08',
      'B6 only, no version bump',
      '0.8.0',
      'locale/es.json',
      'locale/zh.json',
      'Agentes de Omnara',
      'Omnara 智能体',
      'meta.title',
      'meta.description',
      'meta.detail',
      'docs/DETAIL.md',
      'zh-CN',
      'fallback',
      'English-only in v0.9.0',
      '149 → 151 files',
      'dsh-omnara-0.8.0.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      'B1+B3+B2a+B2b+B7 done → B6 → B5',
      'B4 blocked',
      'npm view @omnara/sdk version',
      '0.1.67',
      'protected diff vs `6939b7a`',
      'killed, 0 survivors',
      'UNVERIFIED',
    ]) {
      expect(b6Log, `v0.9.0 B6 plan log must mention ${required}`).toContain(required);
    }
    expect(b6Log).toContain('`locale/en.json` was already packed at 149');
    expect(b6Log).not.toContain('149 → 151 files with');
    expect(b6Log).not.toMatch(/__[A-Z_]+__/);
    expect(b6Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);

    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.9.2] - 2026-12-26');
    expect(changelog).toContain('## [0.9.1] - 2026-12-26');
    expect(changelog).toContain('## [0.9.0] - 2026-12-26');
    expect(changelog).toContain('## [0.9.0] - 2026-12-26\n\nFinal pre-1.0 release consolidation');

    const b5LogStart = plan.indexOf('### v0.9.0 Batch B5 — ');
    expect(b5LogStart, 'v0.9.0 B5 plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B6 — '),
    );
    const b5Log = plan.slice(b5LogStart);
    for (const required of [
      'feat/v0.9.0-b5-release',
      'bd887699f2adbfe84b997d1e8cb40da039ad1f34',
      'single `0.8.0` → `0.9.0` version bump',
      'package.json',
      'package-lock.json',
      'CHANGELOG.md',
      'VERSIONING.md',
      'README.md',
      'docs/LIVE-CHECKLIST.md',
      'tests/scaffold.test.ts',
      'tests/docs-parity.test.ts',
      'B1',
      'B3',
      'B2a',
      'B2b',
      'B7',
      'B6',
      'B4 blocked',
      'npm view @omnara/sdk version',
      '0.1.67',
      'npx vitest run tests/sdk-drift.test.ts',
      '6 passed',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'B4_MEDIA_REF_GATE',
      '/tmp/nonpm-bin',
      'command -v npm',
      'command -v tsc',
      'NOT FOUND',
      'node v24.24.0',
      'pnpm 12.30.1',
      'pnpm add /tmp/',
      '+ dsh-omnara 0.9.0',
      'lifecycle []',
      '["Config","apply","inject","name"]',
      "import.meta.resolve('dsh-omnara')",
      'dist/index.js',
      'rc25',
      'rc30',
      'rc4',
      '@deepseek-ai/cordis@4.1.0',
      '@deepseek-ai/schemastery@3.19.0',
      '@deepseek-ai/cordis@4.2.1',
      '@deepseek-ai/schemastery@3.20.1',
      '0.2.2-rc.5',
      '0.3.0-rc.5',
      '0.3.0-rc.4',
      'pnpm peers check',
      'No peer dependency issues found',
      '907 tests across 31 files',
      '`tests/scaffold.test.ts` 30',
      '`tests/docs-parity.test.ts` 37',
      '151 files',
      'dsh-omnara-0.9.0.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      'protected diff vs `bd88769`',
      '#34',
      'a9a755a',
      'publish.yml',
      'workflow_dispatch',
      'untouched',
      'no `v0.9.0` tag',
      'no npm publish',
      'killed, 0 survivors',
      'live API',
      'Plugin Manager UI',
      'translated Plugin Manager UI',
      'rendered command cards',
      'UNVERIFIED',
    ]) {
      expect(b5Log, `v0.9.0 B5 plan log must mention ${required}`).toContain(required);
    }
    expect(b5Log).not.toMatch(/__[A-Z_]+__/);
    expect(b5Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/);
    expect(b5Log).not.toMatch(/v0\.9\.0[^\n]*tag created/i);
    expect(b5Log).not.toContain('(live Omnara API)');
    expect(b5Log).not.toContain('(rendered `/omnara` command cards)');

    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).not.toContain('**v0.14.0** is the current release');
    expect(readme).not.toContain('**v0.13.0** is the current release');
    expect(readme).not.toContain('**v0.12.2** is the current release');
    expect(readme).not.toContain('**v0.12.0** is the current release');
    expect(readme).not.toContain('**v0.11.0** is the current release');
    expect(readme).not.toContain('**v0.10.0** is the current release');
    expect(readme).not.toContain('**v0.9.2** is the current release');
    expect(readme).not.toContain('**v0.9.1** is the current release');
    expect(readme).not.toContain('**v0.9.0** is the current release');
    expect(readme).toContain('`package.json` is at `0.17.0`, the current minor release');
    expect(readme).not.toContain('`package.json` is at `0.12.0`, the current minor release');
    expect(readme).toMatch(/`v0\.9\.0`[^\n]*released\/tagged (?:on `main` )?at `628f271`/);
    expect(readme).not.toContain('Only the `v0.9.0` release has been published to npm');
    expect(readme).not.toContain('`0.9.1`/`0.9.2` have not been published to npm');
    expect(readme).not.toContain('`package.json` is at `0.8.0`, the current minor release');
    expect(readme).toContain('**v0.8.0** was released/tagged on `main` at squash merge `5e4b330`');
    expect(readme).toContain('v0.8.0 was the config/usage/trace/slash-commands minor release');
    expect(readme).not.toContain('v0.8.0 is the config/usage/trace/slash-commands minor release');
    expect(readme).toContain('1110 tests across 35 files');
    expect(readme).toContain('1064 tests across 33 files');
    expect(readme).toContain('1018 tests across 33 files');
    expect(readme).toContain('970 tests across 31 files');
    expect(readme).toContain('963 tests across 31 files');
    expect(readme).toContain('907 tests across 31 files');
    expect(readme).toContain('151 files');
    expect(readme).toContain('dsh-omnara-0.9.0.tgz');
    expect(readme).toContain('dsh-omnara-0.9.1.tgz');
    expect(readme).toContain('dsh-omnara-0.9.2.tgz');
    expect(readme).toContain('dsh-omnara-0.10.0.tgz');
    expect(readme).toContain('dsh-omnara-0.11.0.tgz');
    expect(readme).toContain('dsh-omnara-0.12.0.tgz');
    expect(readme).toContain('dsh-omnara-0.12.1.tgz');
    expect(readme).toContain('152 tracked LF files');
    expect(readme).toContain('144 tracked LF files');
    expect(readme).toContain('v0.9.0 release consolidation (UNVERIFIED live)');
    expect(readme).toContain('v0.9.1 dogfooding fixes (UNVERIFIED live)');
    expect(readme).toContain('v0.9.2 retained-status/watch polish (UNVERIFIED live)');
    expect(readme).toContain('published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing');
    expect(readme).toContain('published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing');
    expect(readme).toContain('**272/272** descriptions');
    expect(readme).toContain('B4 remains blocked on `@omnara/sdk@0.1.67`');
    expect(readme).toContain(
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
    );
    expect(readme, 'README must not pin any SDK version other than 0.1.67').not.toMatch(
      /@omnara\/sdk@(?!0\.1\.67)/,
    );
    expect(readme).toContain('publish.yml');
    expect(readme).toContain('workflow_dispatch');
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(versioning).toContain('Likewise `0.10.0` is a **minor** release (not `0.9.3`/`1.0.0`)');
    expect(versioning).toContain('Likewise `0.11.0` is a **minor** release (not `0.10.1`/`1.0.0`)');
    expect(versioning).toContain('Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`)');
    expect(versioning).toContain('Likewise `0.9.0` is a **minor** release (not `0.8.1`)');
    expect(versioning).toContain('Likewise `0.9.1` is a **patch** release (not `0.9.2`/`0.10.0`)');
    expect(versioning).toContain('Likewise `0.9.2` is a **patch** release (not `0.9.3`/`0.10.0`)');
    expect(versioning).toContain('groups active, retained stopped, and errored snapshots');
    expect(versioning).toContain('Errored watches (no open stream; last stream errored):');
    expect(versioning).toContain(', <E> errored');
    expect(versioning).toContain('retained: no stream/auto-wake; errored: last error.');
    expect(versioning).not.toContain('groups active vs retained snapshots');
    expect(versioning).toContain('OMNARA_SUBCOMMANDS');
    expect(versioning).toContain('/omnara help [command]');
    expect(versioning).toContain('service.stopWatch');
    expect(versioning).toContain('locale/es.json');
    expect(versioning).toContain('locale/zh.json');
    expect(versioning).toContain('v0.8.0` stays at `5e4b330');
    expect(versioning).toContain('a9a755a');
    expect(versioning).toContain('publish.yml');
    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    expect(checklist).toContain('dsh-omnara-0.17.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.12.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.11.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.10.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.9.2.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.9.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.8.0.tgz');
  });


  it('keeps README Markdown structurally sound (fences, table columns, escaped pipes, line/cell guards)', () => {
    const lines = readme.split(/\r?\n/u);
    let inFence = false;
    let fenceCount = 0;
    for (const line of lines) {
      if (/^\s*```/u.test(line)) {
        fenceCount += 1;
        inFence = !inFence;
      }
    }
    expect(fenceCount, 'README code fences must be balanced and present').toBeGreaterThan(0);
    expect(fenceCount % 2, 'README code fence count must be even').toBe(0);
    expect(inFence, 'README must end with all code fences closed').toBe(false);

    let tablesInFence = false;
    for (const line of lines) {
      if (/^\s*```/u.test(line)) {
        tablesInFence = !tablesInFence;
        continue;
      }
      if (tablesInFence) continue;
      if (line.trim().startsWith('|')) {
        expect(splitMarkdownTableLine(line), `malformed pipe row: ${line.slice(0, 80)}`).not.toBeNull();
      }
    }
    expect(readme, 'broken pipe escape \\\\| is not allowed').not.toMatch(/\\\\\|/u);
    expect(readme, 'README must not contain tab characters').not.toContain('\t');
    expect(readme, 'README must not contain CR characters').not.toContain('\r');

    const proseLines: string[] = [];
    let inInlineFence = false;
    for (const line of lines) {
      if (/^\s*```/u.test(line)) {
        inInlineFence = !inInlineFence;
        continue;
      }
      if (inInlineFence) continue;
      proseLines.push(line);
    }
    const headingLines = proseLines.filter((line) => /^#/u.test(line));
    expect(headingLines.filter((line) => /^# /u.test(line)).length, 'README H1 count').toBe(1);
    for (const line of proseLines) {
      if (line.trim().startsWith('|')) continue;
      expect(
        (line.match(/`/gu) ?? []).length % 2,
        `unbalanced inline code backticks: ${line.slice(0, 100)}`,
      ).toBe(0);
    }
    for (const heading of headingLines) {
      expect(heading, `malformed heading: ${heading}`).toMatch(/^#{1,6} \S/u);
      expect(heading.length, `overlong heading: ${heading}`).toBeLessThanOrEqual(120);
    }
    for (const requiredHeading of [
      '# dsh-omnara',
      '## Shipped tools (26 of the planned 26)',
      '## First-turn prompt token estimate (26 tools)',
      '## Configuration',
      '## `/omnara` command (optional, UI-only)',
      '## Opt-in reactive wake bridge',
      '## Install (use in dsh)',
      '## Development install',
      '## Manual live-smoke script (maintainers, opt-in)',
      '## Known limits and unverified items',
      '## License',
    ]) {
      expect(headingLines, `missing heading ${requiredHeading}`).toContain(requiredHeading);
    }

    const longBullets = proseLines.filter((line) => line.startsWith('- ') && line.length > 80);
    const seenLongBullets = new Set<string>();
    for (const bullet of longBullets) {
      expect(
        seenLongBullets.has(bullet),
        `duplicate long README bullet: ${bullet.slice(0, 100)}`,
      ).toBe(false);
      seenLongBullets.add(bullet);
    }
    let previousProseBlank = false;
    for (const line of proseLines) {
      if (line.trim() === '') {
        previousProseBlank = true;
        continue;
      }
      if (
        previousProseBlank &&
        /^[a-z]/u.test(line) &&
        !/^v\d+\.\d+\.\d+\b/u.test(line)
      ) {
        throw new Error(`README paragraph starts lowercase after blank line: ${line.slice(0, 100)}`);
      }
      previousProseBlank = false;
    }

    const tables = parseMarkdownTables(readme);
    expect(tables.length, 'README must contain compact tables').toBeGreaterThanOrEqual(4);
    for (const table of tables) {
      const expectedColumns = table.header.length;
      expect(expectedColumns, `header columns at line ${table.lineNumber}`).toBeGreaterThan(1);
      table.rows.forEach((row, index) => {
        expect(
          row.length,
          `table row column count at line ${table.lineNumber + 2 + index}: ${table.rowLines[index]}`,
        ).toBe(expectedColumns);
      });
      for (const row of table.rows) {
        for (const cell of row) {
          expect(cell.length, `oversized table cell: ${cell.slice(0, 100)}`).toBeLessThanOrEqual(B8_GUARDS.tableCellMaxChars);
        }
      }
    }

    const toolTable = findReadmeTable([
      'Tool',
      'Read-only',
      'ask-destructive / ask-mutating',
      'Purpose',
    ]);
    for (const row of toolTable.rows) {
      expect(row[0], 'tool row name').toMatch(/^`omnara_[a-z_]+`$/u);
      expect(row[3]?.length ?? 0, `tool purpose cell for ${row[0]}`).toBeLessThanOrEqual(B8_GUARDS.toolPurposeMaxChars);
      expect(row[3]?.length ?? 0, `tool purpose cell for ${row[0]}`).toBeGreaterThan(10);
    }

    const nonTableLines = lines.filter((line) => !line.trim().startsWith('|'));
    let inCode = false;
    for (const line of nonTableLines) {
      if (/^\s*```/u.test(line)) {
        inCode = !inCode;
        continue;
      }
      if (inCode) continue;
      expect(
        line.length,
        `README line exceeds 450 chars (${line.length}): ${line.slice(0, 90)}`,
      ).toBeLessThanOrEqual(B8_GUARDS.readmeLineMaxChars);
    }
  });

  it('documents the B8 compact README structure, tools, commands, config, tokens, limits, and post-tag release facts', () => {
    const releaseTable = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']);
    const expectedReleases: Record<string, string> = {
      'v0.17.0': 'post-merge (`main`)',
      'v0.16.0': '326be5f',
      'v0.15.1': 'a8304bf',
      'v0.15.0': '890520f',
      'v0.14.0': '7f86a35',
      'v0.13.0': '9db3abb',
      'v0.12.2': 'fac957f',
      'v0.12.1': '2d08c33',
      'v0.12.0': '15766411',
      'v0.11.0': '82a6ef81',
      'v0.10.0': 'a3c74347',
      'v0.9.2': '3280884',
      'v0.9.1': '7f095a2',
      'v0.9.0': '628f271',
      'v0.8.0': '5e4b330',
      'v0.7.0': 'fccf2a7',
      'v0.6.0': '37a7394',
      'v0.5.1': '26e8b90',
      'v0.5.0': 'e9ef0d4',
      'v0.4.0': '1a97fdb',
      'v0.3.0': '1c8ba53',
      'v0.2.2': 'efe0d9f',
      'v0.2.1': 'f3f63a4',
      'v0.2.0': 'a4b76c7',
      'v0.1.0': '4b00de5',
    };
    expect(releaseTable.rows).toHaveLength(25);
    const releaseVersions = releaseTable.rows.map((row) => row[0]?.replace(/`/gu, ''));
    expect(releaseVersions).toEqual(Object.keys(expectedReleases));
    for (const row of releaseTable.rows) {
      const version = row[0]?.replace(/`/gu, '') ?? '';
      expect(row[1], `${version} tag/SHA cell`).toContain(expectedReleases[version] ?? '__missing__');
      expect(row[1], `${version} tag cell`).toContain(version);
      if (version === 'v0.17.0') {
        expect(row[1], `${version} tag cell marks post-merge`).toContain('post-merge');
        expect(row[2], `${version} highlight cell`).toContain('Current minor release');
        expect(row[2], `${version} highlight cell`).toContain('archivedAt');
        expect(row[2], `${version} highlight cell`).toContain('include_archived');
      } else if (version === 'v0.16.0') {
        expect(row[1], `${version} tag cell`).toContain('326be5f');
        expect(row[1], `${version} tag cell`).not.toContain('post-merge');
        expect(row[2], `${version} highlight cell`).toContain('Previous minor release');
        expect(row[2], `${version} highlight cell`).toContain('messages');
        expect(row[2], `${version} highlight cell`).toContain('eventKinds');
        expect(row[2], `${version} highlight cell`).toContain('contains');
      } else {
        if (version === 'v0.15.1') {
          expect(row[2], `${version} highlight cell`).toContain('Previous patch release');
          expect(row[2], `${version} highlight cell`).toContain('beforeSequence');
          expect(row[2], `${version} highlight cell`).toContain('beforeTurnSequence');
          expect(row[1], `${version} tag cell`).not.toContain('post-merge');
        }
        if (version === 'v0.15.0') {
          expect(row[2], `${version} highlight cell`).toContain('Previous minor release');
          expect(row[2], `${version} highlight cell`).toContain('apiBaseUrl');
          expect(row[2], `${version} highlight cell`).toContain('12` controls');
          expect(row[1], `${version} tag cell`).not.toContain('post-merge');
        }
        if (version === 'v0.14.0') {
          expect(row[2], `${version} highlight cell`).toContain('Previous minor release');
          expect(row[2], `${version} highlight cell`).toContain('integration');
          expect(row[2], `${version} highlight cell`).toContain('surrogate-safe');
          expect(row[1], `${version} tag cell`).not.toContain('post-merge');
        }
        if (version === 'v0.13.0') {
          expect(row[2], `${version} highlight cell`).toContain('Previous minor release');
          expect(row[2], `${version} highlight cell`).toContain('omnara_cron_triggers');
          expect(row[1], `${version} tag cell`).not.toContain('post-merge');
        }
        expect(row[1], `${version} immutable SHA cell`).toContain(expectedReleases[version] ?? '__missing__');
        expect(row[1], `${version} tag cell is immutable`).not.toContain('post-merge');
        if (version === 'v0.12.2') {
          expect(row[2], `${version} highlight cell`).toContain('Previous patch release');
          expect(row[2], `${version} highlight cell`).toContain('source.summary');
          expect(row[2], `${version} highlight cell`).toContain('reconnectEpoch');
        }
        if (version === 'v0.12.1') {
          expect(row[2], `${version} highlight cell`).toContain('Previous patch release');
          expect(row[2], `${version} highlight cell`).toContain('plugins.bundle.config');
          expect(row[2], `${version} highlight cell`).toContain('dsh.client.immediately');
        }
        if (version === 'v0.12.0') {
          expect(row[2], `${version} highlight cell`).toContain('Previous release');
          expect(row[2], `${version} highlight cell`).toContain('published to npm as `latest` 2026-12-27T19:59:41Z');
        }
        if (version === 'v0.11.0') {
          expect(row[2], `${version} highlight cell`).toContain('Previous minor release');
        }
      }
      expect((row[2]?.length ?? 0), `${version} highlight cell`).toBeGreaterThan(10);
    }
    assertTagObjectPairings('README.md', readme, Object.keys(KNOWN_TAG_OBJECTS));
    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).not.toContain('**v0.14.0** is the current release');
    expect(readme).not.toContain('**v0.13.0** is the current release');
    expect(readme).not.toContain('**v0.12.2** is the current release');
    expect(readme).not.toContain('**v0.12.0** is the current release');
    expect(readme).not.toContain('**v0.11.0** is the current release');
    expect(readme).not.toContain('**v0.10.0** is the current release');
    expect(readme).not.toContain('**v0.9.2** is the current release');
    expect(readme).not.toContain('**v0.9.1** is the current release');
    expect(readme).not.toContain('**v0.9.0** is the current release');
    expect(readme).toContain('`package.json` is at `0.17.0`, the current minor release');
    expect(readme).toContain('`v0.17.0` is the current release on this branch');
    expect(readme).not.toContain('`v0.16.0` is the current release on this branch');
    expect(readme).not.toContain('`v0.15.1` is the current release on this branch');
    expect(readme).not.toContain('`v0.15.0` is the current release on this branch');
    expect(readme).toContain('**1110 tests across 35 files**');
    expect(readme).toContain('**1064 tests across 33 files**');
    expect(readme).toContain('**1018 tests across 33 files**');
    expect(readme).toContain('**970 tests across 31 files**');
    expect(readme).toContain('**963 tests across 31 files**');
    expect(readme).toContain('dsh-omnara-0.9.1.tgz');
    expect(readme).toContain('dsh-omnara-0.9.2.tgz');
    expect(readme).toContain('dsh-omnara-0.10.0.tgz');
    expect(readme).toContain('dsh-omnara-0.11.0.tgz');
    expect(readme).toContain('dsh-omnara-0.12.0.tgz');
    expect(readme).toContain('dsh-omnara-0.12.1.tgz');
    expect(readme).toContain('**156 tracked LF files**');
    expect(readme).toContain('**152 tracked LF files**');
    expect(readme).toContain('**144 tracked LF files**');
    expect(readme).toContain('`0.12.1` has not been published to npm');
    expect(readme).toContain('`0.11.0` has not been published to npm');
    expect(readme).toContain('`0.10.0` has not been published to npm');
    expect(readme).not.toContain('`0.9.2` has not been published to npm');
    expect(readme).toContain('published to npm via maintainer-dispatched OIDC trusted publishing');
    expect(readme).toContain('no GitHub Release');
    expect(readme).toContain('v0.12.1 publish status');
    expect(readme).toContain('v0.12.0 publish status');
    expect(readme).toContain('v0.11.0 publish status');
    expect(readme).toContain('v0.10.0 publish status');
    expect(readme).toContain('v0.9.2 OIDC publish status');
    expect(readme).toContain('v0.9.1 OIDC publish status');
    expect(readme).toContain('dsh-omnara@0.9.2` is npm `latest`');
    expect(readme).toMatch(/v0\.9\.0[^\n]*released\/tagged on `main` at `628f271`/);
    expect(readme).toContain('**v0.8.0** was released/tagged on `main` at squash merge `5e4b330`');
    expect(readme).toContain('**v0.7.0** was released/tagged on `main` at squash merge `fccf2a7`');
    expect(readme).toContain(
      '**v0.7.0** at `fccf2a7`, **v0.6.0** at `37a7394`, **v0.5.1** at `26e8b90`, **v0.5.0** at `e9ef0d4`, **v0.4.0** at `1a97fdb`, **v0.3.0** at `1c8ba53`, **v0.2.2** at `efe0d9f`, **v0.2.1** at `f3f63a4`, **v0.2.0** at `a4b76c7`, and **v0.1.0** at `4b00de5` remain immutable earlier tags',
    );
    expect(readme).toMatch(/`\[Unreleased\]`[^\n]*reserved for future|\[Unreleased\][^\n]*reserved for future/i);
    expect(readme).toContain('B4 remains blocked on `@omnara/sdk@0.1.67`');
    expect(readme).toContain(
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
    );
    expect(readme).toContain('[`tests/sdk-drift.test.ts`](tests/sdk-drift.test.ts)');
    expect(readme).toContain('B4_MEDIA_REF_GATE');
    expect(readme).not.toMatch(/@omnara\/sdk@(?!0\.1\.67)/);

    const toolTable = findReadmeTable([
      'Tool',
      'Read-only',
      'ask-destructive / ask-mutating',
      'Purpose',
    ]);
    expect(toolTable.rows).toHaveLength(26);
    const expectedReadOnly: Record<(typeof SHIPPED_TOOLS)[number], string> = {
      omnara_agent_backlog: 'list only',
      omnara_agent_config: 'reads only',
      omnara_agent_profiles: 'reads only',
      omnara_archive_agent: 'no',
      omnara_artifact: 'yes',
      omnara_auth_status: 'yes',
      omnara_cancel_agent: 'no',
      omnara_cron_triggers: 'reads only',
      omnara_get_agent: 'yes',
      omnara_interactions: 'list only',
      omnara_launch_agent: 'no',
      omnara_list_agents: 'yes',
      omnara_list_projects: 'yes',
      omnara_list_resources: 'yes',
      omnara_login_poll: 'no',
      omnara_login_start: 'no',
      omnara_logout: 'no',
      omnara_memory_files: 'reads only',
      omnara_memory_stores: 'reads only',
      omnara_read_timeline: 'yes',
      omnara_send_message: 'no',
      omnara_skills: 'yes',
      omnara_tokens: 'list only',
      omnara_usage: 'yes',
      omnara_wait_for_update: 'yes',
      omnara_watch_agent: 'status only',
    };
    const names = toolTable.rows.map((row) => unquoteCell(row[0] ?? ''));
    expect(names.slice().sort()).toEqual([...SHIPPED_TOOLS]);
    for (const row of toolTable.rows) {
      const name = unquoteCell(row[0] ?? '') as (typeof SHIPPED_TOOLS)[number];
      expect(row[1], `${name} read-only status`).toBe(expectedReadOnly[name]);
      expect(row[2], `${name} permission cell`).toBe(EXPECTED_PERMISSION_CELL[name]);
      expect(row[3], `${name} purpose`).not.toMatch(/\|/u);
    }
    const toolDetails = readmeSection('### Tool details', '### Exhaustive permission matrix');
    for (const name of SHIPPED_TOOLS) {
      expect(toolDetails, `tool details subsection for ${name}`).toContain(`#### \`${name}\``);
    }
    for (const requiredDetail of [
      '`notifyEvents`, and `includeIntermediateToolUse` opt into the [reactive wake bridge](#opt-in-reactive-wake-bridge)',
      '2 * maxActiveStreams',
      'default and maximum `defaultWaitTimeoutMs`, 30,000 ms by default; host ceiling 120,000 ms',
      'latest saved-event sequence',
      'never replays historical events',
      'explicit value to override',
      'default notify wakes only on terminal `model_output` answers',
      'streamDeltas: false',
      'stream_deltas: false',
      'cancelOpenInteractions',
      'never read or returned',
      'tokenId',
      'irreversible',
      'timeline-derived',
      'application/json',
      '+json',
      'truncated: true',
      'MAX_MEMORY_FILE_BYTES',
      'expectedDigest',
      'omittedContext',
      'omittedQuestions',
      'omittedOptions',
      'omittedAnswers',
      '(N more ... omitted)',
      'previewFallback: "extension_utf8"',
    ]) {
      expect(toolDetails, `tool details must contain ${requiredDetail}`).toContain(requiredDetail);
    }

    for (const requiredReadmeDetail of [
      'parseAs: \'blob\'',
      'case-insensitive',
      'no SDK blocker remains',
      'Text preview (extension fallback)',
    ]) {
      expect(readme, `README must contain ${requiredReadmeDetail}`).toContain(requiredReadmeDetail);
    }

    const commandTable = findReadmeTable(['Command', 'Flags / Args', 'Scope & Notes']);
    const expectedCommands = [
      '/omnara',
      '/omnara help',
      '/omnara status',
      '/omnara login',
      '/omnara poll',
      '/omnara projects',
      '/omnara use',
      '/omnara agents',
      '/omnara archive',
      '/omnara interactions',
      '/omnara watches',
      '/omnara unwatch',
      '/omnara logout',
    ];
    const commandText = commandTable.rows.map((row) => row[0] ?? '').join('\n');
    for (const command of expectedCommands) {
      expect(commandText, `commands table must include ${command}`).toContain(command);
    }
    expect(commandTable.rows.length).toBe(12);
    const commandRow = (command: string): string[] => {
      const row = commandTable.rows.find((cells) => (cells[0] ?? '').includes(command));
      expect(row, `command row ${command}`).toBeDefined();
      return row as string[];
    };
    expect(commandRow('/omnara poll')[1]).toContain('loginSessionId');
    expect(commandRow('/omnara use')[1]).toContain('projectId');
    expect(commandRow('/omnara use')[1]).toContain('orgId');
    expect(commandRow('/omnara use')[1]).toContain('clear');
    expect(commandRow('/omnara agents')[1]).toContain('--subagents');
    expect(commandRow('/omnara agents')[1]).toContain('--archived');
    expect(commandRow('/omnara agents')[1]).toContain('--state <enum>');
    expect(commandRow('/omnara agents')[1]).toContain('--name <glob>');
    expect(commandRow('/omnara agents')[1]).toContain('--cursor <c>');
    expect(commandRow('/omnara archive')[1]).toContain('agentId');
    expect(commandRow('/omnara interactions')[1]).toContain('agentId');
    expect(commandRow('/omnara interactions')[1]).toContain('--state <open|resolved|canceled>');
    expect(commandRow('/omnara interactions')[1]).toContain('--cursor <c>');
    expect(commandRow('/omnara unwatch')[1]).toContain('agentId');
    expect(commandRow('/omnara help')[1]).toContain('command');
    expect(commandRow('/omnara unwatch')[2]).toContain('agent execution on Omnara continues unaffected.');
    expect(commandRow('/omnara agents')[2]).toMatch(/limit 50/i);
    expect(commandRow('/omnara interactions')[2]).toContain('open-only');
    expect(commandRow('/omnara watches')[2]).toContain(
      'Lists active, retained stopped, and errored host-side watches grouped as `<N active, M retained>`',
    );
    expect(commandRow('/omnara watches')[2]).toContain('appending `, <E> errored` when nonzero');
    expect(commandRow('/omnara watches')[2]).toContain('last-stream-errored headings');
    expect(commandRow('/omnara watches')[2]).not.toContain('Lists active and retained host-side watches');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B2a');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B2b');
    expect(findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) => row[0]?.includes('v0.9.0'))?.[2]).toContain('B7');
    const omnaraSection = readmeSection('## `/omnara` command (optional, UI-only)', '## Opt-in reactive wake bridge');
    for (const required of [
      'OMNARA_SUBCOMMANDS',
      'help | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents | archive <agentId> | interactions | watches [--prune] | unwatch <agentId> [--forget] | logout',
      'English-only in v0.9.0',
      'zero ANSI',
      'phone-friendly short lines',
      'no wide ASCII tables',
      'zero model tokens',
      'zero network',
      'zero credential reads',
      'zero fs/timers',
      'params with types/enums/defaults',
      'honesty notes',
      'compact budget-safe non-echoing error',
      'safe headroom and never truncate',
      'full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars',
      'Errored watches (no open stream; last stream errored):',
      ', <E> errored',
      'labels `active`/`retained`/`errored`',
      'connection: error',
      'Retained snapshots (no open stream or auto-wake):',
      '/omnara agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]',
      'interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]',
      'unwatch <agentId>',
      'host-side SSE watch / auto-wake',
      'No active host-side watch for <agentId>.',
      'omnara_watch_agent(action: "start")',
      'never calls `cancelAgent`',
      'no server-side watch/unwatch endpoint',
      'resolved/canceled are agent-scope only',
      'No open interactions on this page; more pages remain — continue with the next page hint above.',
      'More interactions available on later pages; next page: /omnara interactions --state open --cursor <nextCursor>',
      'Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.',
      'zero fs I/O, zero timers, zero ask-gate calls, and zero model tokens',
    ]) {
      expect(omnaraSection, `/omnara section must contain ${required}`).toContain(required);
    }
    expect(omnaraSection).not.toContain('/omnara watch ');
    expect(readmeRow('omnara')).toBe('');

    const configTable = findReadmeTable(['Key', 'Default', 'Notes', '`dsh-web` UI']);
    const expectedConfig: Record<string, string> = {
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
      credentialRefName: 'OMNARA_TOKEN',
      'defaultOrgId / defaultProjectId': 'unset',
      tokenName: 'dsh-omnara (<host>)',
      permissionMode: 'ask-destructive',
      allowArchiveWithoutAsk: 'false',
      allowCronDeleteWithoutAsk: 'false',
      maxEventsPerRead: '50',
      maxEventTextBytes: '65536',
      maxRenderTextChars: '4096',
      maxResponseBytes: '131072',
      maxActiveStreams: '8',
      streamIdleTtlMs: '900000',
      streamDeltas: 'false',
      defaultWaitTimeoutMs: '30000',
      maxPollWaitMs: '30000',
      maxPendingLogins: '5',
      allowInsecureHttp: 'false',
      notifyDebounceMs: '1500',
      maxAutoWakesPerHour: '30',
    };
    expect(configTable.rows).toHaveLength(Object.keys(expectedConfig).length);
    const liveConfigKeys = new Set([
      'apiBaseUrl',
      'issuerUrl',
      'defaultOrgId',
      'defaultProjectId',
      'permissionMode',
      'allowArchiveWithoutAsk',
      'allowCronDeleteWithoutAsk',
      'maxEventsPerRead',
      'streamDeltas',
      'defaultWaitTimeoutMs',
      'notifyDebounceMs',
      'maxAutoWakesPerHour',
    ]);
    const seenConfigKeys: string[] = [];
    for (const row of configTable.rows) {
      const key = (row[0] ?? '').replace(/`/gu, '').trim();
      expect(expectedConfig[key], `config key ${key}`).toBeDefined();
      expect(unquoteCell(row[1] ?? ''), `config default ${key}`).toBe(expectedConfig[key]);
      expect(row[2]?.length ?? 0, `config notes ${key}`).toBeGreaterThan(5);
      expect(row[2]?.length ?? 0, `config notes ${key} cell <= 140`).toBeLessThanOrEqual(140);
      for (const part of key.split(' / ')) {
        seenConfigKeys.push(part);
        expect(['live (volatile)', 'patch-only'], `config ui kind ${part}`).toContain(row[3]);
        expect(row[3], `config ui kind ${part}`).toBe(
          liveConfigKeys.has(part) ? 'live (volatile)' : 'patch-only',
        );
      }
    }
    expect(seenConfigKeys).toHaveLength(22);
    expect(new Set(seenConfigKeys).size).toBe(22);
    expect(seenConfigKeys.filter((key) => liveConfigKeys.has(key))).toHaveLength(12);
    expect(seenConfigKeys.filter((key) => !liveConfigKeys.has(key))).toHaveLength(10);
    for (const requiredConfigFact of [
      '**Scope precedence:** explicit tool arg > `/omnara use <projectId> [orgId]` in-memory session default > `cordis.patch.yml` / `dsh-web` Configure page (`defaultOrgId` / `defaultProjectId`) > auto-selected sole visible org AND sole visible project.',
      'sole persistent config file',
      'zero `node:fs`',
      'no `~/.omnara-dsh.json`',
      'multiple visible orgs/projects fail with an actionable list of every visible `{ id, name }`',
      'Org-key credentials cannot discover organizations via `/me`',
    ]) {
      expect(readme, `config docs must contain ${requiredConfigFact}`).toContain(requiredConfigFact);
    }

    const tokenSection = readmeSection('## First-turn prompt token estimate (26 tools)', '## Configuration');
    expect(parseMarkdownTables(tokenSection)).toHaveLength(1);
    const tokenTable = findReadmeTable(['Family', 'Tools (estimated tokens)', 'Family total']);
    const expectedFamilies: Record<string, string> = {
      Auth: '259',
      'Projects & agents': '4,020',
      'Profiles & skills': '1,303',
      'Timeline, watch & wait': '1,629',
      'Interactions & artifact': '918',
      'Backlog & tokens': '609',
      Memory: '806',
      Usage: '694',
      'Cron triggers': '634',
    };
    expect(tokenTable.rows).toHaveLength(9);
    for (const row of tokenTable.rows) {
      const family = row[0] ?? '';
      expect(expectedFamilies[family], `token family ${family}`).toBeDefined();
      expect(row[2], `token family total ${family}`).toBe(expectedFamilies[family]);
    }
    expect(tokenSection).toContain('**Total: 43,452 serialized chars → 10,872 estimated tokens**');
    expect(tokenSection).toContain('family totals sum to the same 10,872');
    expect(tokenSection).toMatch(/projectToolSchema/);
    expect(tokenSection).toMatch(/chars\s*\/\s*4/);
    expect(tokenSection).toContain('pinned by `tests/tool-prompt-budget.test.ts`');
    expect(tokenSection).toContain('not a provider-exact tokenizer, so actual token counts vary slightly by tokenizer vocabulary');
    expect(tokenSection).toContain(
      'system prompt guidance, tool-result content, and provider-specific tokenizer overhead are not included',
    );
    expect(readme).toContain('lowering totals from 36,578/9,154 to 32,077/8,027');
    expect(tokenSection).not.toContain('| `omnara_watch_agent` | 672 |');

    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    for (const requiredCaveat of [
      'First release (v0.1.0)',
      'dsh-omnara@0.9.2` is npm `latest` (published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing, gitHead `3280884`, 151 files, no GitHub Release)',
      'dsh-omnara@0.9.1` was published 2026-12-26T18:53:03Z the same way (gitHead `7f095a2`, 151 files, no GitHub Release)',
      'dsh-omnara@0.9.0',
      'manual publish by the maintainer via run `51967483701`',
      'GitHub Release `v0.9.0`',
      '`0.0.0-stage` placeholder stub',
      '`dist-tags.latest = "0.9.2"`',
      '`0.10.0` has not been published to npm at PR time',
      'no GitHub Release exists for `0.9.1`/`0.9.2`/`0.10.0`/`0.11.0`/`0.12.0`',
      '`0.11.0` has not been published to npm at PR time and has no GitHub Release',
      '`0.12.0` has not been published to npm at PR time and has no GitHub Release',
      '`v0.11.0` is the previous release, tagged on `main` at `82a6ef81`',
      '`v0.10.0` is the previous release, tagged on `main` at `a3c74347`',
      'unpublished on npm at PR time',
      '[\"0.0.0-stage\",\"0.9.0\",\"0.9.1\",\"0.9.2\"]',
      'published manually to npm by the maintainer',
      'live `dsh` host verification',
      'Plugin Manager UI/icon/detail',
      'translated Plugin Manager UI',
      'rendered command cards',
      'live Omnara API',
      'OAuth',
      'SSE',
      'real iPhone',
      'real provider tokenizer',
      'B4 remains blocked on `@omnara/sdk@0.1.67`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '`tests/sdk-drift.test.ts`',
      'No npm publish has been executed by automation or the bot in B8',
      'No automation, agent, or external caller triggers a publish',
      '51967483701',
      'manual maintainer',
      'explicit maintainer sign-off',
      'Out of scope by maintainer decision',
      'narrow captain-approved boundary override for project-scoped `cron-triggers` only (`v0.13.0`)',
      '`omnara_tool_calls`',
      '`createCustomToolWorker`',
      '`media_ref`/`artifactIds` forwarding is additionally SDK-limited',
      'v0.9.0 B2a `/omnara agents` flags (UNVERIFIED live)',
      'v0.9.0 B2b `/omnara interactions` and `/omnara unwatch` commands (UNVERIFIED live)',
      'v0.9.0 B7 declarative `/omnara` subcommand registry and `/omnara help [command]` (UNVERIFIED live)',
      'v0.9.0 B6 localized Plugin Manager metadata (UNVERIFIED live)',
      'v0.9.0 release consolidation (UNVERIFIED live)',
      'v0.17.0` is the current release on this branch',
      'v0.12.0` is the previous release, tagged on `main` at `15766411`',
      'v0.11.0` is the previous release, tagged on `main` at `82a6ef81`',
      'v0.10.0` is the previous release, tagged on `main` at `a3c74347`',
      'v0.11.0 local retained cleanup, opt-in watch, and includeSubagents no-op (UNVERIFIED live)',
      'v0.12.0 admin-boundary override record (captain-approved, narrow; UNVERIFIED live)',
      'v0.12.0 P1 agent profiles (UNVERIFIED live)',
      'v0.12.0 P2 read-only skills (UNVERIFIED live)',
      'v0.12.1 Configure bundle slot and honest diagnostics (UNVERIFIED live)',
      'v0.9.2 retained-status/watch polish (UNVERIFIED live)',
      'v0.9.1 dogfooding fixes (UNVERIFIED live)',
      'dsh-omnara-0.9.1.tgz',
      'dsh-omnara-0.9.2.tgz',
      'dsh-omnara-0.10.0.tgz',
      'dsh-omnara-0.11.0.tgz',
      'dsh-omnara-0.12.0.tgz',
      'dsh-omnara-0.12.1.tgz',
      'v0.10.0 live config and `dsh-web` Configure UI (UNVERIFIED live)',
      '`dist/ui/client.js`',
      '`dist/client.js` remains the Host Omnara API client (`src/client.ts`)',
      'rendered live Configure page behavior remains UNVERIFIED here (no browser was launched)',
      '`plugins.bundle.config` renders the 9-field configuration inline on `Plugins → dsh-omnara` (`<section data-plugin-config>`)',
      '`schemaDecodeFailed` and `namespaceMismatch` diagnostics, `es`/`zh` copy, 390px/coarse-pointer layout, and stale-revision reload guidance are structurally tested only',
      'live `dsh-client-modules` combo-route serving (`/plugins/??...dsh-omnara/client.js...&rev=...`, not direct `/dist/ui/client.js` requests)',
    ]) {
      expect(knownLimits, `Known limits must contain ${requiredCaveat}`).toContain(requiredCaveat);
    }
    const knownLimitLines = knownLimits.split(/\r?\n/u);
    for (const line of knownLimitLines) {
      expect(line.length, `Known limit line must be short: ${line.slice(0, 80)}`).toBeLessThanOrEqual(450);
    }
    expect(readme).toContain('## Install (use in dsh)');
    expect(readme).toContain('## Development install');
    expect(readme.indexOf('## Install (use in dsh)')).toBeLessThan(
      readme.indexOf('## Development install'),
    );
    expect(readmeSection('## Install (use in dsh)', '### Zero-code alternative')).toContain(
      'dsh plugin --profile web add',
    );
    expect(readmeSection('## Install (use in dsh)', '### Zero-code alternative')).toContain(
      '--dump-config',
    );
    expect(readmeSection('### Zero-code alternative', '## Development install')).toContain(
      '@deepseek-ai/dsh-mcp-client',
    );
    expect(readmeSection('## Development install', '## Manual live-smoke script')).toContain(
      'git clone https://github.com/mkarmona/dsh-omnara.git',
    );
    expect(readmeSection('## Development install', '## Manual live-smoke script')).toContain(
      'npm run verify',
    );
    expect(readmeSection('## Install (use in dsh)', '## Development install')).not.toContain(
      'npm run typecheck     # tsc --noEmit plus tsconfig.scripts.json',
    );
    expect(readme).not.toContain('Only `dsh-omnara@0.9.0` has been published to npm');
    expect(readme).not.toContain('Only the `v0.9.0` release has been published to npm');
    expect(readme).not.toContain('`0.9.1`/`0.9.2` have not been published to npm');
    expect(readme).not.toContain('`0.9.1` is also unpublished');
    const toolRowMax = Math.max(...toolTable.rowLines.map((line) => line.length));
    expect(toolRowMax, 'longest shipped-tool table row').toBe(233);
    const allTableRowLines = readme
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('|'));
    expect(Math.max(...allTableRowLines.map((line) => line.length)), 'longest table row').toBe(323);
  });

  it('syncs VERSIONING, README, and docs/ci with the hardened manual-dispatch publish policy', () => {
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    const ciDocs = readFileSync(join(repoRoot, 'docs/ci/README.md'), 'utf8');
    const readmeNormalized = readme.replace(/\s+/gu, ' ');
    const versioningNormalized = versioning.replace(/\s+/gu, ' ');
    const ciDocsNormalized = ciDocs.replace(/\s+/gu, ' ');

    for (const [label, text, normalized] of [
      ['README.md', readme, readmeNormalized],
      ['VERSIONING.md', versioning, versioningNormalized],
      ['docs/ci/README.md', ciDocs, ciDocsNormalized],
    ] as const) {
      for (const required of [
        'workflow_dispatch',
        'environment: npm',
        'DSH_OMNARA_NPMJS',
        'explicit maintainer sign-off',
        'manual',
        'release.yml',
        'pack-only',
        'No automation, agent, or external caller triggers a publish',
        'the bot has not published',
        'No npm publish has been executed by automation or the bot in B8',
        `run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``,
        'OIDC trusted publishing',
        'PR #38',
        'bd8d0bd',
        'f91aa2c73975f804a138adb78c046688f684e0ab',
        'b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5',
        'no repository secret',
        'no `registry-url`',
        'no `NODE_AUTH_TOKEN` env',
      ]) {
        expect(normalized, `${label} must mention ${required}`).toContain(required);
      }
      expect(normalized, `${label} must state future publishes remain manual`).toMatch(
        /future publishes remain manual maintainer dispatch plus explicit maintainer sign-off/i,
      );
      expect(normalized, `${label} must state manual maintainer publish`).toMatch(
        /published manually (?:to npm )?by the maintainer/i,
      );
      expect(normalized, `${label} must not keep the false unqualified no-publish claim`).not.toMatch(
        /No npm publish has been executed by maintainers or bot/i,
      );
      expect(normalized, `${label} must state no auto publish on tag push`).toMatch(
        /(?:no|not|never)\s+auto[- ]?publish|does not auto[- ]?publish|push-tag auto-publish (?:is )?disabled|push of .* tags?[^.]*packag(?:e|ing) only|triggers the release packaging workflow only/i,
      );
      expect(normalized, `${label} must not claim tag push auto-publishes`).not.toMatch(
        /pushing (?:a |the )?(?:release )?tag[^.]*publishes|tag push[^.]*publishes|automatically publishes on tag|auto-publishes on push/i,
      );
      expect(normalized, `${label} must not claim no CI workflow runs npm publish`).not.toMatch(
        /no (?:automation,? agent,? or CI workflow|CI workflow)[^.]*runs? `?npm publish`?/i,
      );
      expect(normalized, `${label} must not claim npm publish automation is added/claimed`).not.toMatch(
        /automation adds? npm publish|automated npm publish(?:ing)? is enabled/i,
      );
      expect(text, `${label} must not claim the current workflow uses NODE_AUTH_TOKEN`).not.toContain(
        'as `NODE_AUTH_TOKEN`',
      );
      expect(text, `${label} must not claim the current workflow relies on a repository secret`).not.toMatch(
        /registry-url:\s*['"]?https?:|secret \*\*name\*\* `DSH_OMNARA_NPMJS` \(never a secret value\) as/i,
      );
      for (const staleHash of [
        '11eee042b91c21989810729f190dcb8a9b0bb2a0',
        'a08e0c46c09558881985b8b3e9b337319850558cadd7fce7bcac212d494d0cd1',
      ]) {
        expect(text, `${label} must not keep stale workflow blob/sha ${staleHash}`).not.toContain(
          staleHash,
        );
      }
    }

    expect(readme).toContain('No npm publish has been executed by automation or the bot in B8');
    expect(versioning).toContain('No npm publish has been executed by automation or the bot in B8');
    const readmeLines = readme.split(/\r?\n/u);
    const readmeLine = (prefix: string): string =>
      readmeLines.find((line) => line.startsWith(prefix)) ?? '';
    const publishToNpmLines = readmeLines.filter(
      (line) =>
        line.includes('Publish to npm') &&
        !line.includes('Publish to npm via OIDC trusted publishing'),
    );
    expect(publishToNpmLines.length, 'README Publish to npm occurrences').toBeGreaterThanOrEqual(4);
    const manualPublishLines = readmeLines.filter(
      (line) => line.includes('published manually') && line.includes('51967483701'),
    );
    expect(manualPublishLines.length, 'README manual v0.9.0 publish lines').toBeGreaterThanOrEqual(3);
    for (const line of publishToNpmLines) {
      if (
        line.includes('maintainer-dispatched OIDC trusted publishing') &&
        !line.includes('published manually')
      ) {
        if (line.includes('v0.9.2') && !line.includes('v0.9.1')) {
          expect(
            line,
            `README v0.9.2 OIDC publish line must identify gitHead 3280884: ${line.slice(0, 120)}`,
          ).toContain('3280884');
        } else if (line.includes('v0.9.1') && !line.includes('v0.9.2')) {
          expect(
            line,
            `README v0.9.1 OIDC publish line must identify gitHead 7f095a2: ${line.slice(0, 120)}`,
          ).toContain('7f095a2');
        } else {
          expect(
            line,
            `README OIDC publish line must identify a live gitHead 3280884/7f095a2/15766411: ${line.slice(0, 120)}`,
          ).toMatch(/3280884|7f095a2|15766411|2d08c33/);
        }
        continue;
      }
      expect(
        line,
        `README manual Publish to npm line must include run id: ${line.slice(0, 120)}`,
      ).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    }
    const readmeOidcPublishLines = readmeLines.filter((line) =>
      line.includes('maintainer-dispatched OIDC trusted publishing'),
    );
    expect(readmeOidcPublishLines.length, 'README OIDC publish facts').toBeGreaterThanOrEqual(6);
    for (const line of readmeOidcPublishLines) {
      expect(
        line,
        `README OIDC publish line must identify a live gitHead: ${line.slice(0, 120)}`,
      ).toMatch(/3280884|7f095a2|15766411|2d08c33/);
      expect(
        line,
        `README OIDC publish line must state no repository secret or no GitHub Release: ${line.slice(0, 120)}`,
      ).toMatch(/no repository secret|no GitHub Release/);
    }
    const readmeBlock = (prefix: string): string => {
      const index = readmeLines.findIndex((line) => line.startsWith(prefix));
      if (index === -1) return '';
      const block = [readmeLines[index] ?? ''];
      for (let i = index + 1; i < readmeLines.length; i += 1) {
        const next = readmeLines[i] ?? '';
        if (next.trim() === '' || next.startsWith('- ') || next.startsWith('**')) break;
        block.push(next);
      }
      return block.join(' ');
    };
    const readmeLiveStatusLine = readmeBlock('- **Current live status:**');
    expect(readmeLiveStatusLine).toContain('**v0.17.0** is the current release on this branch');
    expect(readmeLiveStatusLine).toContain('(annotated `v0.17.0` tag applied on the release commit on `main` post-merge; unpublished on npm at PR time with no GitHub Release)');
    expect(readmeLiveStatusLine).toContain('`v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`) and was published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (2026-12-30, no assets)');
    expect(readmeLiveStatusLine).toContain('`v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub Release');
    expect(readmeLiveStatusLine).toContain('`v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release');
    expect(readmeLiveStatusLine).toContain(
      '`v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.12.1` is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`) and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets)',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.12.0` is tagged on `main` at `15766411` (tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`) and was published to npm 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release)',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`) and unpublished on npm at PR time (no GitHub Release)',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time (no GitHub Release)',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.9.2` is tagged at `3280884` and published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (no GitHub Release)',
    );
    expect(readmeLiveStatusLine).toContain(
      '`v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release)',
    );
    expect(readmeLiveStatusLine).not.toContain('`0.9.2` has not been published to npm');
    expect(readmeLiveStatusLine).not.toContain('`v0.9.1` is tagged at `7f095a2` (no npm publish');
    const readmeLiveV090Line = readmeLine('- **v0.9.0 live publish:**');
    expect(readmeLiveV090Line).toContain('published manually to npm by the maintainer');
    expect(readmeLiveV090Line).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readmeLiveV090Line).toContain('GitHub Release `v0.9.0`');
    const readmeSignoffLine = readmeLine('- **Sign-off and live status:**');
    expect(readmeSignoffLine).toContain('No automation, agent, or external caller triggers a publish');
    expect(readmeSignoffLine).toContain('the bot has not published');
    const readmeManualPublishLine = readmeLine('- **Manual v0.9.0 publish:**');
    expect(readmeManualPublishLine).toContain('published manually to npm by the maintainer');
    expect(readmeManualPublishLine).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readmeManualPublishLine).toContain('pre-#38 workflow');
    expect(readmeManualPublishLine).toContain('secret **name** `DSH_OMNARA_NPMJS` only');
    const readmeManualV092PublishLine = readmeLine('- **Manual v0.9.2 OIDC publish:**');
    expect(readmeManualV092PublishLine).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)');
    expect(readmeManualV092PublishLine).toContain('2026-12-26T21:46:19Z');
    expect(readmeManualV092PublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(readmeManualV092PublishLine).toContain('no repository secret');
    expect(readmeManualV092PublishLine).toContain('no GitHub Release exists for `v0.9.2`');
    const readmeKnownPublishLine = readmeLine('- **Publish live status:**');
    expect(readmeKnownPublishLine).toContain('v0.9.2 was published to npm 2026-12-26T21:46:19Z');
    expect(readmeKnownPublishLine).toContain('v0.9.1 was published 2026-12-26T18:53:03Z');
    expect(readmeKnownPublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(readmeKnownPublishLine).toContain('3280884');
    expect(readmeKnownPublishLine).toContain('7f095a2');
    expect(readmeKnownPublishLine).toContain('no GitHub Release');
    const readmeKnownPublishV090Line =
      readmeLines.find((line) => line.startsWith('- v0.9.0 was published manually')) ?? '';
    expect(readmeKnownPublishV090Line).toContain('published manually to npm by the maintainer');
    expect(readmeKnownPublishV090Line).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readmeKnownPublishV090Line).toContain('pre-#38 workflow');
    expect(readmeKnownPublishV090Line).toContain('the bot has not published');
    const readmeKnownNoPublishLine =
      readmeLines.find((line) => line.startsWith('- No npm publish has been executed')) ?? '';
    expect(readmeKnownNoPublishLine).toContain(
      'No npm publish has been executed by automation or the bot in B8',
    );
    expect(readmeKnownNoPublishLine).toContain('`0.0.0-stage` placeholder stub');
    expect(readmeKnownNoPublishLine).toContain('dsh-omnara@0.9.2` is npm `latest`');
    expect(readmeKnownNoPublishLine).toContain('`0.10.0`/`0.11.0`/`0.12.0` have not been published to npm');
    expect(readmeKnownNoPublishLine).toContain('no GitHub Release');
    const readmeOidcLine = readmeLine('- **OIDC trusted publishing (current workflow):**');
    expect(readmeOidcLine).toContain('id-token: write # Publish to npm via OIDC trusted publishing');
    expect(readmeOidcLine).toContain('no `NODE_AUTH_TOKEN` env');
    expect(readmeOidcLine).toContain('no `registry-url`');
    expect(readmeOidcLine).toContain('no repository secret');
    expect(readmeOidcLine).toContain('npm publish --access public --provenance');
    const readmeInstallLine =
      readmeLines.find((line) => line.startsWith('This is **v0.17.0**, ')) ?? '';
    const readmeInstallBlock = readmeBlock('This is **v0.17.0**, ');
    expect(readmeInstallBlock).toContain('`v0.16.0` is tagged on `main` at `326be5f` and was published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (no assets)');
    expect(readmeInstallBlock).toContain('`v0.15.1` is tagged on `main` at `a8304bf` and is unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.15.0` is tagged on `main` at `890520f` and is unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.14.0` is tagged on `main` at `7f86a35` and is unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.13.0` is tagged on `main` at `9db3abb` and is unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.12.2` is tagged on `main` at `fac957f` and is unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.12.1` is tagged on `main` at `2d08c33` and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets)');
    expect(readmeInstallBlock).toContain('`v0.12.0` is tagged on `main` at `15766411` and was published to npm 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` and unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time (no GitHub Release)');
    expect(readmeInstallBlock).toContain('`v0.9.2` is tagged on `main` at `3280884`');
    expect(readmeInstallBlock).toContain('published to npm via maintainer-dispatched OIDC trusted publishing');
    expect(readmeInstallBlock).toContain('`npm install dsh-omnara@0.9.2`; `0.16.0` is npm latest');
    expect(readmeInstallBlock).not.toContain('`npm install dsh-omnara@0.9.2` / latest');
    expect(readmeInstallBlock).toContain('with no GitHub Release');
    expect(readmeInstallLine).not.toContain('`0.16.0` has not been published to npm');
    expect(readmeInstallLine).not.toContain('unpublished, no GitHub Release');
    expect(readmeInstallLine).toContain('annotated tag applied on the release commit on `main` post-merge; not created');
    const readmeInstallNextLine =
      readmeLines.find((line) => line.startsWith('`v0.9.1` is tagged at `7f095a2`')) ?? '';
    expect(readmeInstallNextLine).toContain('`v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release)');
    expect(readmeInstallNextLine).toContain('`v0.9.0` is released/tagged at `628f271` with GitHub Release `v0.9.0`');
    expect(readmeInstallNextLine).toContain('`0.17.0` has not been published to npm at PR time — install `0.17.0` from git or a local checkout/tarball, or `npm install dsh-omnara@0.16.0` (npm latest)');
    const readmeInstallV090Line =
      readmeLines.find((line) => line.startsWith('- `v0.9.0` was published manually')) ?? '';
    expect(readmeInstallV090Line).toContain('published manually to npm by the maintainer');
    expect(readmeInstallV090Line).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readmeInstallV090Line).toContain('GitHub Release `v0.9.0`');
    const readmeV010PublishLine = readmeLine('- **v0.10.0 publish status:**');
    expect(readmeV010PublishLine).toContain('`0.10.0` has not been published to npm at PR time');
    expect(readmeV010PublishLine).toContain('has no GitHub Release');
    expect(readmeV010PublishLine).toContain('dsh-omnara@0.9.2` is npm `latest`');
    expect(readmeV010PublishLine).toContain('published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing');
    expect(readmeV010PublishLine).toContain('gitHead `3280884`, 151 files');
    expect(readmeV010PublishLine).toContain('npm lists `0.9.0`, `0.9.1`, `0.9.2`, and `0.0.0-stage`');
    expect(readmeV010PublishLine).toContain('OIDC trusted publishing');
    expect(readmeV010PublishLine).toContain('no repository secret');
    const readmeV011PublishLine = readmeBlock('- **v0.11.0 publish status:**');
    expect(readmeV011PublishLine).toContain('`0.11.0` has not been published to npm at PR time and has no GitHub Release');
    expect(readmeV011PublishLine).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`, unpublished on npm at PR time)');
    expect(readmeV011PublishLine).toContain('`0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time');
    expect(readmeV011PublishLine).toContain('dsh-omnara@0.9.2` remains npm `latest`');
    expect(readmeV011PublishLine).toContain('gitHead `3280884`, 151 files');
    expect(readmeV011PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2"]');
    expect(readmeV011PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(readmeV011PublishLine).toContain('OIDC trusted publishing');
    expect(readmeV011PublishLine).toContain('no repository secret');
    const readmeV012PublishLine = readmeBlock('- **v0.12.0 publish status:**');
    expect(readmeV012PublishLine).toContain('`0.12.0` has not been published to npm at PR time and has no GitHub Release');
    expect(readmeV012PublishLine).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`) and unpublished on npm at PR time');
    expect(readmeV012PublishLine).toContain('`v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time');
    expect(readmeV012PublishLine).toContain('`0.12.0` has no tag on this branch (the `v0.12.0` tag is applied post-merge)');
    expect(readmeV012PublishLine).toContain('dsh-omnara@0.9.2` remains npm `latest`');
    expect(readmeV012PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2"]');
    expect(readmeV012PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(readmeV012PublishLine).toContain('OIDC trusted publishing');
    expect(readmeV012PublishLine).toContain('no repository secret');
    const readmeV0121PublishLine = readmeBlock('- **v0.12.1 publish status:**');
    expect(readmeV0121PublishLine).toContain('`0.12.1` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.12.1` tag is applied post-merge)');
    expect(readmeV0121PublishLine).toContain('`v0.12.0` is tagged on `main` at `15766411` (tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`) and was published to npm 2026-12-27T19:59:41Z via maintainer-dispatched OIDC trusted publishing as `latest` (gitHead `15766411`, 163 files, no GitHub Release)');
    expect(readmeV0121PublishLine).toContain('`0.11.0` and `0.10.0` remain unpublished on npm at PR time');
    expect(readmeV0121PublishLine).toContain('`dsh-omnara@0.12.0` is npm `latest`');
    expect(readmeV0121PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]');
    expect(readmeV0121PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(readmeV0121PublishLine).toContain('OIDC trusted publishing');
    expect(readmeV0121PublishLine).toContain('no repository secret');
    const readmeV092PublishLine = readmeLine('- **v0.9.2 OIDC publish status:**');
    expect(readmeV092PublishLine).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)');
    expect(readmeV092PublishLine).toContain('2026-12-26T21:46:19Z');
    expect(readmeV092PublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(readmeV092PublishLine).toContain('no repository secret');
    expect(readmeV092PublishLine).toContain('no GitHub Release');
    const readmeV091PublishLine = readmeLine('- **v0.9.1 OIDC publish status:**');
    expect(readmeV091PublishLine).toContain('`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files)');
    expect(readmeV091PublishLine).toContain('2026-12-26T18:53:03Z');
    expect(readmeV091PublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(readmeV091PublishLine).toContain('no repository secret');
    expect(readmeV091PublishLine).toContain('no GitHub Release');
    expect(readmeV091PublishLine).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(readmeV091PublishLine).toContain('GitHub Release `v0.9.0`');
    const readmePublicationLine = readmeLine('- **npm publication status:**');
    const readmePublicationStubLine =
      readmeLines.find((line) => line.startsWith('- npm also lists ')) ?? '';
    const readmePublicationBlock = `${readmePublicationLine}\n${readmePublicationStubLine}`;
    expect(readmePublicationLine).toContain('dsh-omnara@0.9.2` is npm `latest`');
    expect(readmePublicationLine).toContain('published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing');
    expect(readmePublicationLine).toContain('gitHead `3280884`, 151 files, no GitHub Release');
    expect(readmePublicationLine).toContain('dsh-omnara@0.9.1` was published 2026-12-26T18:53:03Z the same way');
    expect(readmePublicationBlock).toContain('gitHead `7f095a2`, 151 files, no GitHub Release');
    expect(readmePublicationBlock).toContain('dsh-omnara@0.9.0');
    expect(readmePublicationBlock).toContain('manual publish by the maintainer via run `51967483701`');
    expect(readmePublicationBlock).toContain('GitHub Release `v0.9.0`');
    expect(readmePublicationBlock).toContain('`0.0.0-stage` placeholder stub');
    expect(readmePublicationBlock).toContain('`dist-tags.latest = "0.9.2"`');
    expect(readmePublicationBlock).toContain('earlier releases remain unpublished');
    const readmePublicationV010Line =
      readmeBlock('- `0.10.0` has not been published to npm at PR time');
    expect(readmePublicationV010Line).toContain('`0.10.0` has not been published to npm at PR time');
    expect(readmePublicationV010Line).toContain('no GitHub Release exists for `0.9.1`/`0.9.2`/`0.10.0`/`0.11.0`/`0.12.0`');
    expect(readmePublicationV010Line).toContain('`v0.9.1` is tagged on `main` at `7f095a2`');
    expect(readmePublicationV010Line).toContain('`v0.9.2` is tagged on `main` at `3280884`');
    expect(readmePublicationV010Line).toContain('`v0.10.0` is tagged on `main` at `a3c74347`');
    expect(readmePublicationV010Line).toContain('f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8');
    expect(readmePublicationV010Line).toContain('`v0.11.0` is tagged on `main` at `82a6ef81`');
    expect(readmePublicationV010Line).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(readmePublicationV010Line).toContain('only the `v0.12.0` tag is applied post-merge');
    expect(readmePublicationV010Line).not.toContain('the `v0.10.0` tag is applied post-merge');
    const readmePublicationV011Line =
      readmeBlock('- `0.11.0` has not been published to npm at PR time');
    expect(readmePublicationV011Line).toContain('`0.11.0` has not been published to npm at PR time and has no GitHub Release');
    expect(readmePublicationV011Line).toContain('`v0.11.0` is tagged on `main` at `82a6ef81`');
    expect(readmePublicationV011Line).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(readmePublicationV011Line).toContain('`0.12.0` has not been published to npm at PR time and has no GitHub Release');
    expect(readmePublicationV011Line).toContain('`v0.12.0` has no tag on this branch');
    expect(readmePublicationV011Line).toContain('the `v0.12.0` tag is applied post-merge');
    expect(readmePublicationV011Line).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2"]');
    expect(readmePublicationV011Line).toContain('dist-tags.latest = "0.9.2"');

    const versioningLines = versioning.split(/\r?\n/u);
    const versioningLine = (prefix: string): string =>
      versioningLines.find((line) => line.startsWith(prefix)) ?? '';
    const versioningNeverPublishLine = versioningLine(
      '- **Never publish to npm without explicit maintainer sign-off.**',
    );
    expect(versioningNeverPublishLine).toContain(
      'No automation, agent, or external caller triggers a publish',
    );
    expect(versioningNeverPublishLine).toContain('the bot has not published');
    expect(versioningNeverPublishLine).toContain('published manually by the maintainer');
    expect(versioningNeverPublishLine).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(versioningNeverPublishLine).toContain('pre-#38 workflow');
    expect(versioningNeverPublishLine).toContain('for `0.10.0`/`0.11.0`/`0.12.0`; `0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm at PR time');
    const versioningWorkflowBullet = versioningNormalized.slice(
      versioningNormalized.indexOf(
        '- **Manual publish workflow (`.github/workflows/publish.yml`',
      ),
      versioningNormalized.indexOf('- **Manual publish record:**'),
    );
    expect(
      versioningWorkflowBullet,
      'VERSIONING primary workflow bullet must be present and non-empty',
    ).not.toBe('');
    for (const required of [
      'hardened in PR #35 `99857af`',
      'switched to OIDC trusted publishing in PR #38 `bd8d0bd`',
      `blob \`${B8_GUARDS.publishWorkflowBlobHash}\``,
      `sha256 \`${B8_GUARDS.proposedPublishSha256}\``,
      '`id-token: write # Publish to npm via OIDC trusted publishing`',
      '**no `NODE_AUTH_TOKEN` env**',
      '**no `registry-url`**',
      '**no repository secret**',
      'push-tag auto-publish is disabled',
      '`.github/workflows/release.yml` stays pack-only',
    ]) {
      expect(
        versioningWorkflowBullet,
        `VERSIONING primary workflow bullet must mention ${required}`,
      ).toContain(required);
    }
    expect(
      versioningWorkflowBullet,
      'VERSIONING primary workflow bullet must not contain NODE_AUTH_TOKEN interpolation',
    ).not.toMatch(/NODE_AUTH_TOKEN:\s*\$\{\{/u);
    expect(
      versioningWorkflowBullet,
      'VERSIONING primary workflow bullet must not contain registry-url assignment',
    ).not.toMatch(/registry-url:\s*https?/u);
    expect(
      versioningWorkflowBullet,
      'VERSIONING primary workflow bullet must not carry the old OIDC comment wording',
    ).not.toMatch(/required for --provenance \(and future OIDC trusted publishing\)/u);
    const versioningManualRecordLine = versioningLine('- **Manual publish record:**');
    expect(versioningManualRecordLine).toContain('`npm view dsh-omnara versions` reports');
    expect(versioningManualRecordLine).toContain('`["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`');
    expect(versioningManualRecordLine).toContain('`dist-tags.latest = "0.9.2"`');
    expect(versioningManualRecordLine).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)');
    expect(versioningManualRecordLine).toContain('was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing');
    expect(versioningManualRecordLine).toContain('`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files)');
    expect(versioningManualRecordLine).toContain('was published 2026-12-26T18:53:03Z the same way with no GitHub Release');
    expect(versioningManualRecordLine).toContain('with no GitHub Release');
    expect(versioningManualRecordLine).toContain('`dsh-omnara@0.9.0` was published manually by the maintainer');
    expect(versioningManualRecordLine).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(versioningManualRecordLine).toContain('the bot has not published');
    expect(versioningManualRecordLine).toContain('0.0.0-stage');
    expect(versioningManualRecordLine).toContain('pre-#38 workflow');
    expect(versioningManualRecordLine).toContain('OIDC trusted publishing with no repository secret');
    expect(versioningManualRecordLine).toContain('`0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm and have no GitHub Release at PR time');
    expect(versioningManualRecordLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(versioningManualRecordLine).toContain('`v0.10.0` is tagged on `main` at `a3c74347`');
    expect(versioningManualRecordLine).toContain('`v0.11.0` is tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`');
    expect(versioningManualRecordLine).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(versioningManualRecordLine).toContain('the `v0.12.0` tag is applied post-merge');
    expect(versioningManualRecordLine).not.toContain('`0.9.1` and `0.9.2` have not been published to npm');
    const versioningStale = versioning;
    expect(versioningStale).toContain('Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`)');
    expect(versioningStale).toContain('**v0.12.1 current-release addendum:**');
    expect(versioningStale).toContain('preserved as the historical v0.12.0 release record');
    expect(versioningStale).toContain('**v0.12.1 publish addendum:**');
    expect(versioningStale).toContain('`dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published to npm 2026-12-27T19:59:41Z as `latest` via maintainer-dispatched OIDC trusted publishing with no GitHub Release');
    expect(versioningStale).toContain('`["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]` with `dist-tags.latest = "0.12.0"`');
    expect(versioningStale).toContain('`0.10.0` and `0.11.0` remain unpublished on npm at PR time');
    expect(versioningStale).toContain('`0.12.1` is unpublished at PR time with no GitHub Release and no `v0.12.1` tag on this branch');
    expect(versioningStale).toContain('stays the historical per-release record');
    expect(versioningStale).not.toContain('**v0.12.1 current-release addendum:** **v0.12.1');
    const ciPublishBullet = ciDocsNormalized.slice(
      ciDocsNormalized.indexOf('- **OIDC trusted publishing and publish command (current workflow):**'),
      ciDocsNormalized.indexOf('## Why staged instead of committed'),
    );
    expect(ciPublishBullet).toContain('the bot has not published');
    expect(ciPublishBullet).toContain('published manually by the maintainer');
    expect(ciPublishBullet).toContain(`run \`${LIVE_MANUAL_PUBLISH_RUN_ID}\``);
    expect(ciPublishBullet).toContain('environment: npm');
    expect(ciPublishBullet).toContain('DSH_OMNARA_NPMJS');
    expect(ciPublishBullet).toContain('pre-#38 workflow');
    expect(ciPublishBullet).toContain('no `NODE_AUTH_TOKEN` env');
    expect(ciPublishBullet).toContain('no `registry-url`');
    expect(ciPublishBullet).toContain('no repository secret');
    expect(ciPublishBullet).toContain('npm publish --access public --provenance');
    expect(ciPublishBullet).toContain('`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published');
    expect(ciPublishBullet).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published');
    expect(ciPublishBullet).toContain('2026-12-26T21:46:19Z');
    expect(ciPublishBullet).toContain('maintainer-dispatched OIDC trusted publishing with no GitHub Release');
    expect(ciPublishBullet).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`)');
    expect(ciPublishBullet).toContain('`0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR time (`0.12.0` has no tag on this branch; the `v0.12.0` tag is applied post-merge), and the reference templates are untouched');
    expect(ciPublishBullet).not.toContain('`0.9.2` is unpublished at PR time');
    for (const [label, text] of [
      ['README.md', readme],
      ['VERSIONING.md', versioning],
      ['docs/ci/README.md', ciDocs],
    ] as const) {
      for (const line of text.split(/\r?\n/u)) {
        expect(
          line,
          `${label} must not claim the bot published: ${line.slice(0, 120)}`,
        ).not.toMatch(/the bot (?:did publish|has published)/iu);
      }
      expect(text, `${label} must not claim releases are not yet published`).not.toMatch(
        /not yet published to npm|none of these releases is published to npm yet/i,
      );
    }

    const changelogForWorkflow = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    for (const [label, text] of [
      ['CHANGELOG.md', changelogForWorkflow],
      ['plan', plan],
    ] as const) {
      for (const staleHash of [
        '11eee042b91c21989810729f190dcb8a9b0bb2a0',
        'a08e0c46c09558881985b8b3e9b337319850558cadd7fce7bcac212d494d0cd1',
      ]) {
        expect(text, `${label} must not keep stale workflow blob/sha ${staleHash}`).not.toContain(
          staleHash,
        );
      }
    }

    expect(readme).toContain('51967483701');
    expect(readme).not.toContain('none of these releases is published to npm yet');
    expect(readme).not.toContain('not yet published to npm');
    expect(readme).toMatch(/workflow_dispatch/);
    expect(readme).toContain('push-tag auto-publish is disabled');
    expect(readme).toMatch(/release\.yml`? stays pack-only/);
    expect(readme).toContain('secret **name** `DSH_OMNARA_NPMJS`');
    expect(readme).toContain('environment: npm');
    expect(versioning).toContain('environment: npm');
    expect(versioning).toContain('DSH_OMNARA_NPMJS');
    expect(versioning).toContain('99857af');
    expect(versioning).toContain('bd8d0bd');
    expect(versioning).toContain('f91aa2c73975f804a138adb78c046688f684e0ab');
    expect(versioning).toContain('b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5');
    expect(versioning).toContain('OIDC trusted publishing');
    expect(versioning).toContain('no repository secret');
    expect(versioning).toContain('docs/ci/proposed-publish.yml');
    expect(versioning).toContain('cp docs/ci/proposed-publish.yml .github/workflows/publish.yml');
    expect(versioning).toContain('push-tag auto-publish is disabled');
    expect(versioning).toMatch(/release\.yml`? stays pack-only/);
    expect(versioning).toContain('No automation, agent, or external caller triggers a publish');
    expect(versioning).toContain('51967483701');
    expect(versioning).toContain('npm view dsh-omnara version');
    expect(versioning).toContain('Both installed and staged CI/release workflow pairs carry the v0.5.0 upgrades');
    expect(versioningNormalized).toContain(
      '`publish.yml` is pinned separately (hardened manual workflow switched to OIDC trusted publishing, byte-identical to `docs/ci/proposed-publish.yml`) and does not share those CI/release upgrades.',
    );
    expect(versioningNormalized).not.toContain('Both installed and staged workflows carry the v0.5.0 upgrades');

    expect(ciDocs).toContain('docs/ci/proposed-publish.yml');
    expect(ciDocs).toContain('cp docs/ci/proposed-publish.yml .github/workflows/publish.yml');
    expect(ciDocs).toContain('environment: npm');
    expect(ciDocs).toContain('DSH_OMNARA_NPMJS');
    expect(ciDocs).toContain('bd8d0bd');
    expect(ciDocs).toContain('OIDC trusted publishing');
    expect(ciDocs).toContain('f91aa2c73975f804a138adb78c046688f684e0ab');
    expect(ciDocs).toContain('b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5');
    expect(ciDocsNormalized).toContain('no repository secret');
    expect(ciDocs).toContain('workflow_dispatch');
    expect(ciDocs).toContain('release.yml');
    expect(ciDocsNormalized).toMatch(/pack-only|packaging only|does not publish/i);
    expect(ciDocsNormalized).toMatch(/push-tag auto-publish is disabled|no active push|workflow_dispatch only/i);
    expect(ciDocs).toContain('51967483701');
    expect(ciDocsNormalized).toContain('No npm publish has been executed by automation or the bot in B8');
    expect(ciDocsNormalized).toContain('No automation, agent, or external caller triggers a publish');
    expect(ciDocsNormalized).toContain('the bot has not published');
    expect(ciDocs).toContain('b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5');
  });

  it('pins the hardened publish.yml invariants and byte-identical proposed-publish.yml template', () => {
    const installedPublishPath = join(repoRoot, '.github/workflows/publish.yml');
    const proposedPublishPath = join(repoRoot, 'docs/ci/proposed-publish.yml');
    expect(existsSync(installedPublishPath)).toBe(true);
    expect(existsSync(proposedPublishPath)).toBe(true);
    const installedPublish = readFileSync(installedPublishPath, 'utf8');
    const proposedPublish = readFileSync(proposedPublishPath, 'utf8');
    expect(proposedPublish, 'proposed-publish.yml must be byte-identical to installed publish.yml').toBe(
      installedPublish,
    );
    expect(createHash('sha256').update(installedPublish).digest('hex')).toBe(
      B8_GUARDS.proposedPublishSha256,
    );
    expect(createHash('sha256').update(proposedPublish).digest('hex')).toBe(
      B8_GUARDS.proposedPublishSha256,
    );

    const installedCi = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const installedRelease = readFileSync(join(repoRoot, '.github/workflows/release.yml'), 'utf8');
    expect(installedCi).toBe(readFileSync(join(repoRoot, 'docs/ci/proposed-ci.yml'), 'utf8'));
    expect(installedRelease).toBe(
      readFileSync(join(repoRoot, 'docs/ci/proposed-release.yml'), 'utf8'),
    );
    expect(installedRelease).not.toMatch(/npm\s+publish/i);
    expect(installedRelease).not.toMatch(/DSH_OMNARA_NPMJS|NODE_AUTH_TOKEN|id-token/i);

    type PublishStep = {
      name?: string;
      run?: string;
      uses?: string;
      shell?: string;
      with?: Record<string, unknown>;
      env?: Record<string, unknown>;
    };
    type PublishWorkflow = {
      name?: string;
      on?: {
        workflow_dispatch?: { inputs?: Record<string, { required?: boolean; type?: string }> };
        push?: unknown;
        pull_request?: unknown;
      };
      permissions?: Record<string, string>;
      concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
      jobs?: Record<
        string,
        {
          'timeout-minutes'?: number;
          environment?: { name?: string } | string;
          steps?: PublishStep[];
        }
      >;
    };
    const workflow = parseYaml(installedPublish) as PublishWorkflow;
    expect(workflow.name).toBe('Publish to npm');
    expect(Object.keys(workflow.on ?? {})).toEqual(['workflow_dispatch']);
    expect(workflow.on?.workflow_dispatch?.inputs?.tag).toEqual({
      description: 'Existing release tag to publish (e.g. v0.9.0 or v1.0.0)',
      required: true,
      type: 'string',
    });
    expect(workflow.on?.push).toBeUndefined();
    expect(workflow.on?.pull_request).toBeUndefined();
    expect(installedPublish).not.toMatch(/^\s*push:\s*$/mu);
    expect(installedPublish).not.toMatch(/^\s*tags:\s*$/mu);
    expect(workflow.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    expect(workflow.concurrency?.['cancel-in-progress']).toBe(false);
    expect(workflow.concurrency?.group).toBe('npm-publish-${{ inputs.tag || github.ref }}');
    const publishJob = workflow.jobs?.publish;
    expect(publishJob, 'publish job').toBeDefined();
    expect(typeof publishJob?.environment === 'string' ? publishJob.environment : publishJob?.environment?.name).toBe('npm');
    expect(publishJob?.['timeout-minutes']).toBe(20);
    const steps = publishJob?.steps ?? [];
    expect(steps.length).toBeGreaterThanOrEqual(7);
    const stepUses = steps.map((step) => step.uses).filter((uses): uses is string => !!uses).sort();
    expect(stepUses).toEqual(['actions/checkout@v7', 'actions/setup-node@v7']);
    const checkoutStep = steps.find((step) => step.uses === 'actions/checkout@v7');
    expect(checkoutStep?.with?.ref).toBe('refs/tags/${{ steps.meta.outputs.tag }}');
    expect(String(checkoutStep?.with?.['fetch-depth'])).toBe('0');
    const setupNodeStep = steps.find((step) => step.uses === 'actions/setup-node@v7');
    expect(String(setupNodeStep?.with?.['node-version'])).toBe('24');
    expect(setupNodeStep?.with?.cache).toBe('npm');
    expect(setupNodeStep?.with?.['registry-url']).toBeUndefined();
    expect(installedPublish).toContain(B8_GUARDS.oidcPublishingMarker);
    expect(installedPublish).toContain(
      'id-token: write # Publish to npm via OIDC trusted publishing',
    );
    expect(installedPublish).not.toContain('registry-url');
    expect(installedPublish).not.toContain('NODE_AUTH_TOKEN');
    expect(installedPublish).not.toContain('DSH_OMNARA_NPMJS');
    expect(installedPublish).not.toContain('secrets.');

    const runBlocks = steps
      .map((step) => step.run)
      .filter((run): run is string => typeof run === 'string');
    expect(runBlocks.length).toBeGreaterThanOrEqual(6);
    for (const run of runBlocks) {
      expect(run, 'run blocks must not interpolate ${{ inputs.* }}').not.toMatch(/\$\{\{\s*inputs\./u);
      expect(run, 'run blocks must use env vars instead of ${{ ... }} expressions').not.toContain('${{');
    }
    expect(installedPublish).toContain('TAG_INPUT: ${{ inputs.tag }}');
    expect(installedPublish).toContain('ref: refs/tags/${{ steps.meta.outputs.tag }}');
    const allRuns = runBlocks.join('\n');
    expect(allRuns).toContain('^v[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?$');
    expect(allRuns).toContain('if [[ ! "$tag" =~');
    expect(allRuns).toContain("require('./package.json').version");
    expect(allRuns).toContain('git describe --tags --exact-match HEAD');
    expect(allRuns).toContain('npm view "dsh-omnara@${VERSION}" version');
    expect(allRuns).toContain('npm ci');
    expect(allRuns).toContain('npm run verify');
    expect(allRuns).toContain('git status --porcelain');
    expect(allRuns).toContain('npm publish --access public --provenance');
    expect(allRuns).toMatch(/git status --porcelain[^\n]*clean|test -z "\$\(git status --porcelain\)"/u);
    const publishStep = steps.find(
      (step) =>
        typeof step.run === 'string' &&
        step.run.includes('npm publish --access public --provenance'),
    );
    expect(publishStep?.run).toBe('npm publish --access public --provenance');
    expect(publishStep?.env).toBeUndefined();
    expect(installedPublish).not.toMatch(
      /npm_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{10,}|omnara_(?:pat|org)_v1_[A-Za-z0-9_]+|AKIA[A-Z0-9]{16}/u,
    );
    for (const line of installedPublish.split(/\r?\n/u)) {
      if (/(?:TOKEN|SECRET|PASSWORD|API_KEY)\s*:/u.test(line) && !line.trim().startsWith('#')) {
        expect(line, 'no token/secret env values are allowed in the OIDC workflow').toMatch(
          /^\s*TAG_INPUT:|^\s*REF_NAME:|^\s*TAG:|^\s*VERSION:|^\s*TAG_INPUT: \$\{\{ inputs\.tag \}\}|TAG:|VERSION:/u,
        );
      }
    }
    for (const [label, script] of steps
      .filter((step) => typeof step.run === 'string' && step.shell === 'bash')
      .map((step, index) => [`publish step ${index + 1}`, step.run as string] as const)) {
      if (spawnSync('bash', ['-c', 'exit 0']).status === 0) {
        const checked = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
        expect(checked.status, `${label} bash -n: ${checked.stderr ?? ''}`).toBe(0);
      }
    }
    expect(installedPublish).not.toMatch(/workflow_run|schedule:|release:|pull_request_target/u);
  });

  it('records the v0.9.0 Batch B8 plan log and preserves the protected-file and tag invariants', () => {
    const b8Start = plan.indexOf('### v0.9.0 Batch B8 — ');
    expect(b8Start, 'v0.9.0 B8 plan log heading').toBeGreaterThan(
      plan.indexOf('### v0.9.0 Batch B5 — '),
    );
    const b8Log = plan.slice(b8Start);
    for (const required of [
      'feat/v0.9.0-b8-postrelease-docs',
      '628f2710f7f6bb5da3ba9ef7b57d7e0cc9105602',
      'bc06ef53e58c8c4528a0e961629936db20652e4b',
      'README.md',
      'publish.yml',
      '99857af',
      B8_GUARDS.publishWorkflowBlobHash,
      'docs/ci/proposed-publish.yml',
      'byte-identical',
      'sha256',
      B8_GUARDS.proposedPublishSha256,
      LIVE_MANUAL_PUBLISH_RUN_ID,
      'published manually by the maintainer',
      'max tool row 180 (max purpose 78); longest table row 273 (token family)',
      'environment: npm',
      'DSH_OMNARA_NPMJS',
      'workflow_dispatch',
      'release.yml',
      'pack-only',
      'no version bump',
      'no re-tag',
      'protected diff vs `origin/main` `bd8d0bd`',
      'bd8d0bd',
      'PR #38',
      'OIDC trusted publishing',
      'no repository secret',
      'killed, 0 survivors',
      '151 files',
      'dsh-omnara-0.9.0.tgz',
      '140 tracked LF files',
      '32,077',
      '8,027',
      '272/272',
      'B4 blocked',
      'UNVERIFIED',
      'no npm publish',
      'no `.github` edits',
      'no `v0.9.0` re-tag',
      'Fix round 2 at review head `dee6eed146691cbc2d0c87051cca063936b28e4b`',
      'Post-release addendum (2026-12-26)',
      'GitHub Release',
      '0.0.0-stage',
      '71/71 killed, 0 survivors',
      'R03 gutted `assertTagObjectPairings` body',
      'Fix round 3 at review head `e7c036217004067e7eec1ce405d983ce288c42e1`',
      'pairedTag',
      '2/2 killed, 0 survivors',
      'Fix round 4 at review head `c5eade563fc054fd9bf816b04f9de68b839cad82`',
      'rebased round-4 parent `ed192dc`',
      'Fix round 5 at review head `c5eade563fc054fd9bf816b04f9de68b839cad82`',
      'rebased `feat/v0.9.0-b8-postrelease-docs` cleanly from original base `628f271` onto `origin/main` @ `bd8d0bd517e98ed8e998dab08bc7ee1211d669ec`',
      'PR #38 "Update publish.yml"',
      '34/34 killed, 0 survivors',
      'Fix round 6 at review head `1235d815d6f2e18578bf05aa85da156774b80073`',
      '3/3 killed, 0 survivors',
    ]) {
      expect(b8Log, `v0.9.0 B8 plan log must mention ${required}`).toContain(required);
    }
    expect(b8Log).not.toMatch(/__[A-Z_]+__/u);
    expect(b8Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    const fixRound5Line =
      b8Log.split(/\r?\n/u).find((line) => line.startsWith('- **Fix round 5 at review head')) ?? '';
    expect(fixRound5Line, 'plan fix round 5 log line').not.toBe('');
    for (const required of [
      'c5eade563fc054fd9bf816b04f9de68b839cad82',
      'rebased round-4 parent `ed192dc`',
      'PR #38 "Update publish.yml"',
      'bd8d0bd517e98ed8e998dab08bc7ee1211d669ec',
      'OIDC trusted publishing',
      'no repository secret',
      '34/34 killed, 0 survivors',
    ]) {
      expect(fixRound5Line, `plan fix round 5 line must mention ${required}`).toContain(required);
    }
    const fixRound4Line =
      b8Log.split(/\r?\n/u).find((line) => line.startsWith('- **Fix round 4 at review head')) ?? '';
    expect(fixRound4Line, 'plan fix round 4 log line').not.toBe('');
    for (const required of [
      'c5eade563fc054fd9bf816b04f9de68b839cad82',
      'rebased round-4 parent `ed192dc`',
      '147,557 chars / 392 lines',
      '147,558',
    ]) {
      expect(fixRound4Line, `plan fix round 4 line must mention ${required}`).toContain(required);
    }
    expect(fixRound5Line).not.toContain('4b78328e8bf7e6460d016ac1a4b01787b9bf15fa');

    const readmeBody = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const readmeLineCount = readmeBody.split(/\r?\n/u).length;
    const expectedReadmeMetric = `${readmeBody.length.toLocaleString('en-US')} chars / ${readmeLineCount.toLocaleString('en-US')} lines`;
    const historicalReadmeMetric = '145,040 chars / 1,007 lines';
    // Historical B8/v0.9.1 metric lines stay pinned to their snapshots; the live
    // README metric is pinned by the v0.9.2 log and recomputed from README.md.
    const historicalReadmeMetricLines = b8Log
      .split(/\r?\n/u)
      .filter(
        (line) =>
          line.includes('**Metrics:**') || line.includes('README metrics after fix round 5:'),
      );
    expect(historicalReadmeMetricLines.length, 'historical B8 README metric lines').toBeGreaterThanOrEqual(2);
    for (const line of historicalReadmeMetricLines) {
      expect(
        line,
        `historical B8 README metric line must stay pinned at ${historicalReadmeMetric}`,
      ).toContain(historicalReadmeMetric);
      expect(line).not.toContain('144,119 chars');
      expect(line).not.toContain('143,447 chars');
      expect(line).not.toContain('144,308 chars');
      expect(line).not.toContain('144,307 chars');
    }
    const summaryReadmeMetricLine =
      b8Log.split(/\r?\n/u).find((line) => line.includes('**Metrics:**')) ?? '';
    expect(
      summaryReadmeMetricLine,
      'plan old README metric must use the same body-without-trailing-newline convention',
    ).toContain('old README 147,557 chars / 392 lines');
    expect(
      summaryReadmeMetricLine,
      'plan summary must not restore mixed-convention old README metric 147,558',
    ).not.toContain('old README 147,558 chars');
    const v091Start = plan.indexOf('### v0.9.1 Dogfooding-Fix Patch Release — ');
    expect(v091Start, 'v0.9.1 plan log heading').toBeGreaterThan(b8Start);
    const v092Start = plan.indexOf('### v0.9.2 Retained-Snapshot Status and ');
    expect(v092Start, 'v0.9.2 plan log heading').toBeGreaterThan(v091Start);
    const v091Log = plan.slice(v091Start, v092Start);
    const v091HistoricalMetric = '150,792 chars / 1,018 lines';
    expect(
      v091Log,
      `v0.9.1 plan historical README metric must stay pinned (${v091HistoricalMetric})`,
    ).toContain(`current README metric after v0.9.1 edits: \`${v091HistoricalMetric}\``);
    for (const line of v091Log.split(/\r?\n/u)) {
      if (!line.includes('current README metric after v0.9.1 edits:')) continue;
      expect(line).toContain(v091HistoricalMetric);
      expect(line).not.toContain(historicalReadmeMetric);
    }
    expect(v091Log).not.toMatch(/__[A-Z_]+__/u);
    expect(v091Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    for (const required of [
      'feat/v0.9.1-dogfooding-fixes',
      'fbe6cb73fd54a74c2d04cb8b2ee5f063a025dff5',
      'pendingInteraction',
      'awaitingToolCallIds',
      'openInteractionIds',
      'noteAuthoritativeInteractions',
      'noteInteractionResolved',
      'Fix round 1 at review head `583adf99a172e90e68bcd93c0f81996bcdc7f0cc` (fix commits `9d1eebe`, `8017556`)',
      'Fix round 2 at review head `8017556c99fe3b4cbe062f41d6f1fc2b09fd0e39`',
      'two-outage epoch re-wake',
      'stale in-flight snapshot',
      'expectedRevision: null',
      'no-watch-captured',
      'Root cause 1',
      'Root cause 2',
      'Root cause 3',
      'Agent event stream stalled',
      'recoverable',
      'buffered-tail',
      'afterSequence',
      'trimSnippetToBoundary',
      'MAX_WAKE_SNIPPET_CHARS',
      '0.9.0` → `0.9.1`',
      'package.json',
      'package-lock.json',
      '140 tracked LF files',
      '963 tests across 31 files',
      '151 files',
      'dsh-omnara-0.9.1.tgz',
      '32,077',
      '8,027',
      '272/272',
      'B4 mandatory gate check',
      'npm view @omnara/sdk version',
      '0.1.67',
      'npx vitest run tests/sdk-drift.test.ts',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'pnpm-without-npm proofs',
      '/tmp/nonpm-bin',
      'npm: NOT FOUND',
      'tsc: NOT FOUND',
      '+ dsh-omnara 0.9.1',
      'lifecycle `[]`',
      '["Config","apply","inject","name"]',
      'pnpm peers check',
      'No peer dependency issues found',
      'rc25',
      'rc30',
      'rc4',
      'Probes (in-place mutate',
      'killed, 0 survivors',
      'protected diff vs `fbe6cb73fd54a74c2d04cb8b2ee5f063a025dff5`',
      'f91aa2c73975f804a138adb78c046688f684e0ab',
      'b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5',
      'byte-identical',
      'tags `v0.1.0`–`v0.9.0` intact',
      'no `v0.9.1` tag on this branch',
      'no `.github` edits',
      'UNVERIFIED',
    ]) {
      expect(v091Log, `v0.9.1 plan log must mention ${required}`).toContain(required);
    }

    const v092Log = plan.slice(v092Start);
    const v092HistoricalMetric = '188,541 chars / 1,173 lines';
    expect(
      v092Log,
      `v0.9.2 plan historical README metric must stay pinned (${v092HistoricalMetric})`,
    ).toContain(`current README metric after v0.9.2 edits: \`${v092HistoricalMetric}\``);
    for (const line of v092Log.split(/\r?\n/u)) {
      if (!line.includes('current README metric after v0.9.2 edits:')) continue;
      expect(line).toContain(v092HistoricalMetric);
      expect(line).not.toContain(historicalReadmeMetric);
      expect(line).not.toContain(v091HistoricalMetric);
      expect(line).not.toContain(expectedReadmeMetric);
    }
    expect(v092Log).not.toMatch(/__[A-Z_]+__/u);
    expect(v092Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    for (const required of [
      'feat/v0.9.2-polish',
      '7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d',
      'Root cause / fix',
      'StreamHub.status',
      'not_started',
      'stopped',
      'buildWaitResult',
      'stop-after-error',
      'Omnara watches (<N active, <M retained>):',
      'Omnara watches (0 active, 1 retained, 1 errored):',
      'Retained snapshots (no open stream or auto-wake):',
      'Errored watches (no open stream; last stream errored):',
      'stopped snapshot retained; no open stream or auto-wake',
      'lastSavedSequence',
      'bufferedEvents',
      'no model tokens',
      '4,028 chars / 68-char headroom',
      '0.9.1` → `0.9.2`',
      'package.json',
      'package-lock.json',
      '140 tracked LF files',
      '970 tests across 31 files',
      '151 files',
      'dsh-omnara-0.9.2.tgz',
      '32,077',
      '8,027',
      '272/272',
      'B4 mandatory gate check',
      'npm view @omnara/sdk version',
      '0.1.67',
      'npx vitest run tests/sdk-drift.test.ts',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'pnpm-without-npm proofs',
      '/tmp/nonpm-bin',
      'npm: NOT FOUND',
      'tsc: NOT FOUND',
      '+ dsh-omnara 0.9.2',
      'lifecycle `[]`',
      '["Config","apply","inject","name"]',
      'pnpm peers check',
      'No peer dependency issues found',
      'rc25',
      'rc30',
      'rc4',
      'Probes (in-place mutate',
      'killed, 0 survivors',
      'protected diff vs `7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d`',
      'f91aa2c73975f804a138adb78c046688f684e0ab',
      'b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5',
      'byte-identical',
      'tags `v0.1.0`–`v0.9.1` intact',
      'no `v0.9.2` tag on this branch',
      'no `.github` edits',
      'v0.9.1 published via maintainer-dispatched OIDC trusted publishing',
      '`0.9.2` not published/no GitHub Release at PR time',
      'UNVERIFIED',
    ]) {
      expect(v092Log, `v0.9.2 plan log must mention ${required}`).toContain(required);
    }

    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version?: string };
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');
    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    assertTagObjectPairings('VERSIONING.md', versioning);
    expect(versioning).toContain('Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`)');
    expect(versioning).toContain('**v0.12.1 current-release addendum:**');
    expect(versioning).toContain('**v0.12.1 publish addendum:**');
    expect(versioning).toContain('`v0.12.0` is tagged on `main` at `157664111feae49880898e7da5073f6f84e4332c`');
    expect(versioning).toContain('bf94398f0e226846d003747e33b0f6115e1ed69c');
    expect(versioning).toContain('`v0.11.0` stays at `82a6ef81`');
    expect(versioning).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(versioning).toContain('`v0.10.0` stays at `a3c74347`');
    expect(versioning).toContain('f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8');
    expect(versioning).toContain('Likewise `0.11.0` is a **minor** release (not `0.10.1`/`1.0.0`)');
    expect(versioning).toContain('Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`)');
    expect(versioning).toContain('`v0.9.2` stays at `3280884`');
    expect(versioning).toContain('3107978cb24684f2a240122f2330b3968f7a127e');
    expect(versioning).toContain('`v0.9.1` stays at `7f095a2`');
    expect(versioning).toContain('be2af77b6d67c6afd796bc6bdbc996f24e5adce7');
    expect(versioning).toContain('Likewise `0.10.0` is a **minor** release (not `0.9.3`/`1.0.0`)');
    expect(versioning).toContain('Likewise `0.9.2` is a **patch** release (not `0.9.3`/`0.10.0`)');
    expect(versioning).toContain('`v0.9.0` stays at `628f271`');
    expect(versioning).toContain('Tags are never moved');
    expect(versioning).toContain('v0.8.0` stays at `5e4b330`');
    expect(versioning).toContain('v0.7.0` stays at `fccf2a7`');
    expect(versioning).toContain('v0.6.0` stays at `37a7394`');
    expect(versioning).not.toContain('applied on the release commit on `main` by the controller after the release PR merges');
    expect(readme).not.toContain('applied on `main` by the controller post-merge');
    expect(readme).not.toContain('not on this branch');
    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).not.toContain('**v0.14.0** is the current release');
    expect(readme).not.toContain('**v0.13.0** is the current release');
    expect(readme).not.toContain('**v0.12.2** is the current release');
    expect(readme).not.toContain('**v0.12.0** is the current release');
    expect(readme).not.toContain('**v0.11.0** is the current release');
    expect(readme).not.toContain('**v0.10.0** is the current release');
    expect(readme).not.toContain('**v0.9.2** is the current release');
    expect(readme).toContain('151 files');
    expect(readme).toContain('dsh-omnara-0.9.0.tgz');
    expect(readme).toContain('dsh-omnara-0.9.1.tgz');
    expect(readme).toContain('dsh-omnara-0.9.2.tgz');
    expect(readme).toContain('dsh-omnara-0.10.0.tgz');
    expect(readme).toContain('dsh-omnara-0.11.0.tgz');
    expect(readme).toContain('907 tests across 31 files');
    expect(readme).toContain('963 tests across 31 files');
    expect(readme).toContain('970 tests across 31 files');
    expect(readme).toContain('1018 tests across 33 files');
    expect(readme).toContain('1064 tests across 33 files');
    expect(readme).toContain('published to npm 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing');
    expect(readme).toContain('published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing');
    expect(readme).toContain('140 tracked LF files');
    expect(readme).toContain('144 tracked LF files');
    expect(readme).toContain('**272/272** descriptions');
    expect(readme).toContain('**Total: 43,452 serialized chars → 10,872 estimated tokens**');
    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);
  });


  it('pins the current v0.17.0 release bullet, previous v0.16.0/v0.15.1/v0.15.0/v0.14.0/v0.13.0/v0.12.2/v0.12.1/v0.12.0/v0.11.0 bullets, and truthful live npm publish facts', () => {
    const lines = readme.split(/\r?\n/u);
    const releaseBlock = (prefix: string): string => {
      const index = lines.findIndex((line) => line.startsWith(prefix));
      if (index === -1) return '';
      const block = [lines[index] ?? ''];
      for (let i = index + 1; i < lines.length; i += 1) {
        const next = lines[i] ?? '';
        if (next.trim() === '' || next.startsWith('- ') || next.startsWith('**')) break;
        block.push(next);
      }
      return block.join(' ');
    };
    const currentLine = releaseBlock('- `v0.17.0` is the current release on this branch');
    expect(currentLine, 'current v0.17.0 release bullet').not.toBe('');
    expect(currentLine).toContain('**171 files**');
    expect(currentLine).toContain('`dsh-omnara-0.17.0.tgz`');
    expect(currentLine).toContain('**1337 tests across 37 files**');
    expect(currentLine).toContain('**160 tracked LF files**');
    expect(currentLine).toContain('**272/272** descriptions');
    expect(currentLine).toContain('**43,452 / 10,872** prompt tokens');
    expect(currentLine).toContain('4,031');
    expect(currentLine).toContain('include_archived');
    expect(currentLine).toContain('archivedAt');
    expect(currentLine).toContain('activityState');
    expect(currentLine).toContain('0.16.0` → `0.17.0`');
    expect(currentLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(currentLine).not.toContain('dsh-omnara-0.16.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.15.1.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.15.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.14.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.13.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.12.2.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.12.1.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.12.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.11.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.10.0.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.9.2.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(currentLine).not.toContain('dsh-omnara-0.9.0.tgz');
    const v0160PreviousLine = releaseBlock('- `v0.16.0` is the previous release, tagged on `main` at `326be5f`');
    expect(v0160PreviousLine, 'v0.16.0 previous release bullet').not.toBe('');
    expect(v0160PreviousLine).toContain('1b5cceeb4ac7cbc76a52064fd87094b19e362f86');
    expect(v0160PreviousLine).toContain('published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets');
    expect(v0160PreviousLine).toContain('minor:');
    expect(v0160PreviousLine).toContain('**1333 tests across 37 files**');
    expect(v0160PreviousLine).toContain('**171 files**');
    expect(v0160PreviousLine).toContain('`dsh-omnara-0.16.0.tgz`');
    expect(v0160PreviousLine).toContain('**160 tracked LF files**');
    expect(v0160PreviousLine).toContain('**272/272** descriptions');
    expect(v0160PreviousLine).toContain('**43,368 / 10,851** prompt tokens');
    expect(v0160PreviousLine).toContain("view: 'messages'");
    expect(v0160PreviousLine).toContain('eventKinds');
    expect(v0160PreviousLine).toContain('contains');
    expect(v0160PreviousLine).toContain('0.15.1` → `0.16.0`');
    expect(v0160PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0160PreviousLine).not.toContain('dsh-omnara-0.17.0.tgz');
    expect(v0160PreviousLine).not.toContain('dsh-omnara-0.15.1.tgz');
    const v0151PreviousLine = releaseBlock('- `v0.15.1` is the previous release, tagged on `main` at `a8304bf`');
    expect(v0151PreviousLine, 'v0.15.1 previous release bullet').not.toBe('');
    expect(v0151PreviousLine).toContain('0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f');
    expect(v0151PreviousLine).toContain('patch:');
    expect(v0151PreviousLine).toContain('**1243 tests across 36 files**');
    expect(v0151PreviousLine).toContain('**167 files**');
    expect(v0151PreviousLine).toContain('`dsh-omnara-0.15.1.tgz`');
    expect(v0151PreviousLine).toContain('**156 tracked LF files**');
    expect(v0151PreviousLine).toContain('**42,894 / 10,733** prompt tokens');
    expect(v0151PreviousLine).toContain('beforeSequence');
    expect(v0151PreviousLine).toContain('beforeTurnSequence');
    expect(v0151PreviousLine).toContain('0.15.0` → `0.15.1`');
    expect(v0151PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0151PreviousLine).not.toContain('dsh-omnara-0.16.0.tgz');
    const v0150PreviousLine = releaseBlock('- `v0.15.0` is the previous release, tagged on `main` at `890520f`');
    expect(v0150PreviousLine, 'v0.15.0 previous release bullet').not.toBe('');
    expect(v0150PreviousLine).toContain('fd887e68b27a4ce54637b570319dac2584fa25b3');
    expect(v0150PreviousLine).toContain('minor:');
    expect(v0150PreviousLine).toContain('**1241 tests across 36 files**');
    expect(v0150PreviousLine).toContain('**167 files**');
    expect(v0150PreviousLine).toContain('`dsh-omnara-0.15.0.tgz`');
    expect(v0150PreviousLine).toContain('**156 tracked LF files**');
    expect(v0150PreviousLine).toContain('**42,775 / 10,703** prompt tokens');
    expect(v0150PreviousLine).toContain('apiBaseUrl');
    expect(v0150PreviousLine).toContain('issuerUrl');
    expect(v0150PreviousLine).toContain('12` controls');
    expect(v0150PreviousLine).toContain('0.14.0` → `0.15.0`');
    expect(v0150PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0150PreviousLine).not.toContain('dsh-omnara-0.15.1.tgz');
    const v0140PreviousLine = releaseBlock('- `v0.14.0` is the previous release, tagged on `main` at `7f86a35`');
    expect(v0140PreviousLine, 'v0.14.0 previous release bullet').not.toBe('');
    expect(v0140PreviousLine).toContain('ed2a2b716e580beaf868f05cb443e61bd055fd23');
    expect(v0140PreviousLine).toContain('unpublished on npm at PR time, no GitHub Release');
    expect(v0140PreviousLine).toContain('**1230 tests across 36 files**');
    expect(v0140PreviousLine).toContain('**167 files**');
    expect(v0140PreviousLine).toContain('`dsh-omnara-0.14.0.tgz`');
    expect(v0140PreviousLine).toContain('**156 tracked LF files**');
    expect(v0140PreviousLine).toContain('**42,775 / 10,703** prompt tokens');
    expect(v0140PreviousLine).toContain('integration');
    expect(v0140PreviousLine).toContain('surrogate-safe');
    expect(v0140PreviousLine).toContain('0.13.0` → `0.14.0`');
    expect(v0140PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0140PreviousLine).not.toContain('dsh-omnara-0.15.0.tgz');
    const v0130PreviousLine = releaseBlock('- `v0.13.0` is the previous release, tagged on `main` at `9db3abb`');
    expect(v0130PreviousLine, 'v0.13.0 previous release bullet').not.toBe('');
    expect(v0130PreviousLine).toContain('b8517be0121fb103780f5c7797c4cdb7fef489f1');
    expect(v0130PreviousLine).toContain('unpublished on npm at PR time, no GitHub Release');
    expect(v0130PreviousLine).toContain('**1214 tests across 36 files**');
    expect(v0130PreviousLine).toContain('**167 files**');
    expect(v0130PreviousLine).toContain('`dsh-omnara-0.13.0.tgz`');
    expect(v0130PreviousLine).toContain('**156 tracked LF files**');
    expect(v0130PreviousLine).toContain('**42,712 / 10,687** prompt tokens');
    expect(v0130PreviousLine).toContain('omnara_cron_triggers');
    expect(v0130PreviousLine).toContain('allowCronDeleteWithoutAsk');
    expect(v0130PreviousLine).toContain('0.12.2` → `0.13.0`');
    expect(v0130PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0130PreviousLine).not.toContain('dsh-omnara-0.14.0.tgz');
    const v0122PreviousLine = releaseBlock('- `v0.12.2` is the previous release, tagged on `main` at `fac957f`');
    expect(v0122PreviousLine, 'v0.12.2 previous release bullet').not.toBe('');
    expect(v0122PreviousLine).toContain('0576559fd902f9924d5ba4febcd2810a4e9ec6f5');
    expect(v0122PreviousLine).toContain('unpublished on npm at PR time, no GitHub Release');
    expect(v0122PreviousLine).toContain('**1166 tests across 35 files**');
    expect(v0122PreviousLine).toContain('**163 files**');
    expect(v0122PreviousLine).toContain('`dsh-omnara-0.12.2.tgz`');
    expect(v0122PreviousLine).toContain('**152 tracked LF files**');
    expect(v0122PreviousLine).toContain('**40,241 / 10,069** prompt tokens');
    expect(v0122PreviousLine).toContain('delivered durable sequences');
    expect(v0122PreviousLine).toContain('reconnectEpoch');
    expect(v0122PreviousLine).toContain('source.summary');
    expect(v0122PreviousLine).toContain('0.12.1` → `0.12.2`');
    expect(v0122PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0122PreviousLine).not.toContain('dsh-omnara-0.12.1.tgz');
    expect(v0122PreviousLine).not.toContain('dsh-omnara-0.12.0.tgz');
    const v0121PreviousLine = releaseBlock('- `v0.12.1` is the previous release, tagged on `main` at `2d08c33`');
    expect(v0121PreviousLine, 'v0.12.1 previous release bullet').not.toBe('');
    expect(v0121PreviousLine).toContain('afdfb0c44e5260a428b455b2807e832651f57545');
    expect(v0121PreviousLine).toContain('published to npm 2026-12-28T08:56:30Z as `latest`');
    expect(v0121PreviousLine).toContain('gitHead `2d08c33`, 163 files, GitHub Release `v0.12.1`');
    expect(v0121PreviousLine).toContain('**1152 tests across 35 files**');
    expect(v0121PreviousLine).toContain('**163 files**');
    expect(v0121PreviousLine).toContain('`dsh-omnara-0.12.1.tgz`');
    expect(v0121PreviousLine).toContain('**152 tracked LF files**');
    expect(v0121PreviousLine).toContain('**272/272** descriptions');
    expect(v0121PreviousLine).toContain('**40,241 / 10,069** prompt tokens');
    expect(v0121PreviousLine).toContain('plugins.bundle.config');
    expect(v0121PreviousLine).toContain('dsh.client.immediately');
    expect(v0121PreviousLine).toContain('schemaDecodeFailed');
    expect(v0121PreviousLine).toContain('namespaceMismatch');
    expect(v0121PreviousLine).toContain('0.12.0` → `0.12.1`');
    expect(v0121PreviousLine).toContain('B4 blocked on `@omnara/sdk@0.1.67`');
    expect(v0121PreviousLine).not.toContain('dsh-omnara-0.12.2.tgz');
    expect(v0121PreviousLine).not.toContain('dsh-omnara-0.12.0.tgz');
    const v012PreviousLine = releaseBlock('- `v0.12.0` is the previous release, tagged on `main` at `15766411`');
    expect(v012PreviousLine, 'v0.12.0 previous release bullet').not.toBe('');
    expect(v012PreviousLine).toContain('bf94398f0e226846d003747e33b0f6115e1ed69c');
    expect(v012PreviousLine).toContain('published to npm 2026-12-27T19:59:41Z as `latest`');
    expect(v012PreviousLine).toContain('gitHead `15766411`, 163 files, no GitHub Release');
    expect(v012PreviousLine).toContain('**1110 tests across 35 files**');
    expect(v012PreviousLine).toContain('**163 files**');
    expect(v012PreviousLine).toContain('`dsh-omnara-0.12.0.tgz`');
    expect(v012PreviousLine).toContain('**152 tracked LF files**');
    expect(v012PreviousLine).toContain('**272/272** descriptions');
    expect(v012PreviousLine).toContain('**40,241 / 10,069** prompt tokens');
    expect(v012PreviousLine).toContain('omnara_agent_profiles');
    expect(v012PreviousLine).toContain('omnara_skills');
    expect(v012PreviousLine).toContain('admin-boundary override');
    expect(v012PreviousLine).toContain('23 → 25 tools');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.12.1.tgz');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.11.0.tgz');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.10.0.tgz');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.9.2.tgz');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(v012PreviousLine).not.toContain('dsh-omnara-0.9.0.tgz');
    const v011PreviousLine = releaseBlock('- `v0.11.0` is the previous release, tagged on `main` at `82a6ef81`');
    expect(v011PreviousLine, 'v0.11.0 previous release bullet').not.toBe('');
    expect(v011PreviousLine).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(v011PreviousLine).toContain('unpublished on npm at PR time');
    expect(v011PreviousLine).toContain('**1064 tests across 33 files**');
    expect(v011PreviousLine).toContain('**155 files**');
    expect(v011PreviousLine).toContain('`dsh-omnara-0.11.0.tgz`');
    expect(v011PreviousLine).toContain('**144 tracked LF files**');
    expect(v011PreviousLine).toContain('**35,030 / 8,766** prompt tokens');
    expect(v011PreviousLine).toContain('--forget');
    expect(v011PreviousLine).toContain('--prune');
    expect(v011PreviousLine).toContain('forget`/`prune_retained');
    expect(v011PreviousLine).toContain('opt-in `watch`');
    expect(v011PreviousLine).toContain('includeSubagents: true');
    expect(v011PreviousLine).not.toContain('dsh-omnara-0.10.0.tgz');
    expect(v011PreviousLine).not.toContain('dsh-omnara-0.9.2.tgz');
    expect(v011PreviousLine).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(v011PreviousLine).not.toContain('dsh-omnara-0.9.0.tgz');
    const v010PreviousLine = releaseBlock('- `v0.10.0` is the previous release, tagged on `main` at `a3c74347`');
    expect(v010PreviousLine, 'v0.10.0 previous release bullet').not.toBe('');
    expect(v010PreviousLine).toContain('f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8');
    expect(v010PreviousLine).toContain('unpublished on npm at PR time');
    expect(v010PreviousLine).toContain('**1018 tests across 33 files**');
    expect(v010PreviousLine).toContain('**155 files**');
    expect(v010PreviousLine).toContain('`dsh-omnara-0.10.0.tgz`');
    expect(v010PreviousLine).toContain('**144 tracked LF files**');
    expect(v010PreviousLine).toContain('allowArchiveWithoutAsk');
    expect(v010PreviousLine).toContain('.volatile()');
    expect(v010PreviousLine).toContain('dist/ui/client.js');
    expect(v010PreviousLine).not.toContain('dsh-omnara-0.9.2.tgz');
    expect(v010PreviousLine).not.toContain('dsh-omnara-0.9.1.tgz');
    expect(v010PreviousLine).not.toContain('dsh-omnara-0.9.0.tgz');
    const v092PreviousLine =
      lines.find((line) => line.startsWith('- `v0.9.2` is the previous release, tagged on `main` at `3280884`')) ?? '';
    expect(v092PreviousLine, 'v0.9.2 previous release bullet').not.toBe('');
    expect(v092PreviousLine).toContain('3107978cb24684f2a240122f2330b3968f7a127e');
    expect(v092PreviousLine).toContain('**970 tests across 31 files**');
    expect(v092PreviousLine).toContain('**151 files**');
    expect(v092PreviousLine).toContain('`dsh-omnara-0.9.2.tgz`');
    expect(v092PreviousLine).toContain('**140 tracked LF files**');
    expect(v092PreviousLine).toContain('published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing, no GitHub Release');
    const packBulletLine = releaseBlock('- `v0.2.0`/`v0.2.1`');
    expect(packBulletLine).toContain('`v0.9.2` packs 151 files in `dsh-omnara-0.9.2.tgz`');
    expect(packBulletLine).toContain('`v0.10.0` packs 155 files in `dsh-omnara-0.10.0.tgz`');
    expect(packBulletLine).toContain('`v0.11.0` packs 155 files in `dsh-omnara-0.11.0.tgz`');
    expect(packBulletLine).toContain('`v0.12.0` packs 163 files in `dsh-omnara-0.12.0.tgz`');
    expect(packBulletLine).toContain('`v0.12.1` packs 163 files in `dsh-omnara-0.12.1.tgz`');
    expect(packBulletLine).toContain('`v0.12.2` packs 163 files in `dsh-omnara-0.12.2.tgz`');
    expect(packBulletLine).toContain('`v0.13.0` packs 167 files in `dsh-omnara-0.13.0.tgz`');
    expect(packBulletLine).toContain('`v0.14.0` packs 167 files in `dsh-omnara-0.14.0.tgz`');
    expect(packBulletLine).toContain('`v0.15.0` packs 167 files in `dsh-omnara-0.15.0.tgz`');
    expect(packBulletLine).toContain('`v0.16.0` packs 171 files in `dsh-omnara-0.16.0.tgz`');
    expect(packBulletLine).toContain('`v0.17.0` packs 171 files in `dsh-omnara-0.17.0.tgz`');
    const watchesDetailLine =
      lines.find((line) => line.startsWith('- `/omnara watches [--prune]` —')) ?? '';
    expect(watchesDetailLine).toContain('appends `, <E> errored` only when errored watches exist');

    const v091KnownLine =
      lines.find((line) => line.startsWith('- `v0.9.1` is tagged on `main` at `7f095a2`')) ?? '';
    expect(v091KnownLine).toContain(
      'published to npm 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing, no GitHub Release',
    );
    expect(v091KnownLine).not.toContain('unpublished');

    const v010PublishLine = lines.find((line) => line.startsWith('- **v0.10.0 publish status:**')) ?? '';
    expect(v010PublishLine).toContain('`0.10.0` has not been published to npm at PR time and has no GitHub Release');
    expect(v010PublishLine).toContain('dsh-omnara@0.9.2` is npm `latest`');
    expect(v010PublishLine).toContain('latest');
    expect(v010PublishLine).toContain('OIDC trusted publishing');
    expect(v010PublishLine).toContain('no repository secret');
    const v011PublishLine = releaseBlock('- **v0.11.0 publish status:**');
    expect(v011PublishLine).toContain('`0.11.0` has not been published to npm at PR time and has no GitHub Release');
    expect(v011PublishLine).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`, unpublished on npm at PR time)');
    expect(v011PublishLine).toContain('`0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time');
    expect(v011PublishLine).toContain('dsh-omnara@0.9.2` remains npm `latest`');
    expect(v011PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2"]');
    expect(v011PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(v011PublishLine).toContain('OIDC trusted publishing');
    expect(v011PublishLine).toContain('no repository secret');
    const v012PublishLine = releaseBlock('- **v0.12.0 publish status:**');
    expect(v012PublishLine).toContain('`0.12.0` has not been published to npm at PR time and has no GitHub Release');
    expect(v012PublishLine).toContain('`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`) and unpublished on npm at PR time');
    expect(v012PublishLine).toContain('`0.12.0` has no tag on this branch (the `v0.12.0` tag is applied post-merge)');
    expect(v012PublishLine).toContain('dsh-omnara@0.9.2` remains npm `latest`');
    expect(v012PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2"]');
    expect(v012PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(v012PublishLine).toContain('OIDC trusted publishing');
    expect(v012PublishLine).toContain('no repository secret');
    const v0121PublishLine = releaseBlock('- **v0.12.1 publish status:**');
    expect(v0121PublishLine).toContain('`0.12.1` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch');
    expect(v0121PublishLine).toContain('`v0.12.0` is tagged on `main` at `15766411` (tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`)');
    expect(v0121PublishLine).toContain('was published to npm 2026-12-27T19:59:41Z via maintainer-dispatched OIDC trusted publishing as `latest`');
    expect(v0121PublishLine).toContain('`dsh-omnara@0.12.0` is npm `latest`');
    expect(v0121PublishLine).toContain('["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]');
    expect(v0121PublishLine).toContain('GitHub Releases exist only for `v0.9.0`');
    expect(v0121PublishLine).toContain('OIDC trusted publishing');
    expect(v0121PublishLine).toContain('no repository secret');

    const v092PublishLine = lines.find((line) => line.startsWith('- **v0.9.2 OIDC publish status:**')) ?? '';
    expect(v092PublishLine).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)');
    expect(v092PublishLine).toContain('2026-12-26T21:46:19Z');
    expect(v092PublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(v092PublishLine).toContain('no repository secret');
    expect(v092PublishLine).toContain('no GitHub Release');

    const v091PublishLine =
      lines.find((line) => line.startsWith('- **v0.9.1 OIDC publish status:**')) ?? '';
    expect(v091PublishLine).toContain('`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files)');
    expect(v091PublishLine).toContain('2026-12-26T18:53:03Z');
    expect(v091PublishLine).toContain('maintainer-dispatched OIDC trusted publishing');
    expect(v091PublishLine).toContain('no repository secret');
    expect(v091PublishLine).toContain('no GitHub Release');

    expect(readme).not.toContain('Only the `v0.9.0` release has been published to npm');
    expect(readme).not.toContain('`0.9.1` has not been published');
    expect(readme).not.toContain('`0.9.1`/`0.9.2` have not been published to npm');
    expect(readme).not.toContain('v0.9.1 pending');
    expect(readme).not.toContain('v0.9.1/v0.9.2 pending');
    expect(readme).not.toContain('`v0.9.1` is tagged at `7f095a2` (unpublished, no GitHub Release)');

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    const versioningRecord =
      versioning.split(/\r?\n/u).find((line) => line.startsWith('- **Manual publish record:**')) ?? '';
    expect(versioningRecord).toContain(
      '`npm view dsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`',
    );
    expect(versioningRecord).toContain('`dist-tags.latest = "0.9.2"`');
    expect(versioningRecord).toContain(
      '`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing',
    );
    expect(versioningRecord).toContain(
      '`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z the same way with no GitHub Release',
    );
    expect(versioningRecord).toContain('with no GitHub Release');
    expect(versioningRecord).toContain(
      '`0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm and have no GitHub Release at PR time',
    );
    expect(versioningRecord).toContain('`v0.10.0` is tagged on `main` at `a3c74347`');
    expect(versioningRecord).toContain('`v0.11.0` is tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`');
    expect(versioningRecord).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(versioningRecord).toContain('the `v0.12.0` tag is applied post-merge');
    for (const staleRecord of [
      '`npm view dsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1"]`',
      '`dist-tags.latest = "0.9.1"`',
    ]) {
      expect(versioningRecord, `live publish record must not keep stale ${staleRecord}`).not.toContain(
        staleRecord,
      );
    }
    expect(versioning).not.toContain('`npm view dsh-omnara version` reports `0.9.0`');
    expect(versioning).not.toContain('`0.9.1` and `0.9.2` have not been published to npm');

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v010 = changelog.slice(changelog.indexOf('## [0.10.0]'), changelog.indexOf('## [0.9.2]'));
    expect(v010).toContain(
      '`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via',
    );
    expect(v010).toContain('with no GitHub Release');
    expect(v010).toContain(
      '`npm view\ndsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`',
    );
    expect(v010).toContain('`dist-tags.latest = "0.9.2"`');
    expect(v010).toContain('`0.10.0` is unpublished to npm');
    expect(v010).not.toContain('`0.9.2` has not been published');
    expect(v010).not.toContain('Only `dsh-omnara@0.9.0` was published');
    expect(v010).toContain('dsh-omnara-0.10.0.tgz');
    expect(v010).not.toContain('dsh-omnara-0.9.2.tgz');
    const v092 = changelog.slice(changelog.indexOf('## [0.9.2]'), changelog.indexOf('## [0.9.1]'));
    expect(v092).toContain(
      '`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing',
    );
    expect(v092).toContain('with no GitHub Release');
    expect(v092).toContain(
      'registry versions are `["0.0.0-stage","0.9.0","0.9.1"]` with `dist-tags.latest = "0.9.1"`',
    );
    expect(v092).toContain(
      'no npm publish or GitHub Release has been created for `0.9.2` at PR time',
    );
    expect(v092).not.toContain('`0.9.1` has not been published');
    expect(v092).not.toContain('Only `dsh-omnara@0.9.0` was published');
    expect(v092).toContain('dsh-omnara-0.9.2.tgz');
    expect(v092).not.toContain('dsh-omnara-0.9.1.tgz');

    const plan = readFileSync(join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'), 'utf8');
    const v010LogStart = plan.indexOf('### v0.10.0 Minor Release — ');
    expect(v010LogStart, 'v0.10.0 plan log heading').toBeGreaterThan(0);
    const v092Log = plan.slice(plan.indexOf('### v0.9.2 Retained-Snapshot Status and '), v010LogStart);
    expect(v092Log).toContain('v0.9.1 published via maintainer-dispatched OIDC trusted publishing');
    expect(v092Log).toContain('`0.9.2` not published/no GitHub Release at PR time');
    expect(v092Log).toContain('Errored watches (no open stream; last stream errored):');
    expect(v092Log).toContain('Fix round 2 at review head `702d33f038d19b4594ca141fbc982ffb11a8d3a3`');
    expect(v092Log).toContain(
      'Fix round 3 at review head `ef614138817840324523f41766cc3af048a45306` (fix commit `04e9ded`)',
    );
    expect(v092Log).toContain('probes 42/42 killed; no version bump/tag/push/PR/publish.');
    expect(plan).toContain('active/retained/errored presentation (branch');
    expect(plan).not.toContain('active/retained presentation (branch');
    expect(plan.endsWith('\n')).toBe(true);
    const planStatusLines = plan.split(/\r?\n/u).filter((line) => line.includes('statusLine:'));
    expect(planStatusLines.length).toBeGreaterThan(0);
    for (const line of planStatusLines) {
      expect(line).toContain('blocked on @omnara/sdk@0.1.67');
    }
    expect(v092Log).toContain('active/retained/errored grouping/summary');
    expect(v092Log).toContain('npm state at v0.9.1 release time:');
    const summaryRow =
      findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) =>
        row[0]?.includes('v0.9.2'),
      )?.[2] ?? '';
    expect(summaryRow).toContain('`/omnara watches` active/retained/errored grouping');
    expect(summaryRow).not.toContain('`/omnara watches` active/retained grouping');
    const v010SummaryRow =
      findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows.find((row) =>
        row[0]?.includes('v0.10.0'),
      )?.[2] ?? '';
    expect(v010SummaryRow).toContain('allowArchiveWithoutAsk');
    expect(v010SummaryRow).toContain('.volatile()');
    expect(v010SummaryRow).toContain('dist/ui/client.js');
    expect(readme).toContain('active, retained stopped, and errored host-side watches');
    expect(readme).toContain('Errored watches (no open stream; last stream errored):');
    expect(readme).toContain('labels `active`/`retained`/`errored`');
    expect(readme).toContain('connection: error');
    expect(readme).toContain(', <E> errored');
    expect(readme).toContain('\nnpm install dsh-omnara@0.16.0\n');
    expect(readme).not.toContain('\nnpm install dsh-omnara@0.9.2\n');
    expect(readme).not.toContain('\nnpm install dsh-omnara@0.9.0\n');
    expect(readme).not.toContain('\nnpm install dsh-omnara@0.9.1\n');
    const versioningCurrentLine =
      versioning.split(/\r?\n/u).find((line) => line.startsWith('- The current release is `0.12.0`')) ?? '';
    expect(versioningCurrentLine).toContain(
      '`v0.11.0` is the previous release, tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`',
    );
    expect(versioningCurrentLine).toContain('d3d82ebf883ceca69144a187890451324c6cd4f3');
    expect(versioningCurrentLine).toContain('`0.11.0` is unpublished on npm at PR time');
    expect(versioningCurrentLine).toContain('`0.12.0` is unpublished with no GitHub Release at PR time');
    expect(versioningCurrentLine).toContain(
      '`v0.10.0` is tagged on `main` at `a3c7434704800bec28e2c7c57708caf761b0ed76`',
    );
    expect(versioningCurrentLine).toContain('f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8');
    expect(versioningCurrentLine).toContain('`0.10.0` is unpublished on npm at PR time');
    expect(versioningCurrentLine).toContain(
      '`v0.9.2` is tagged on `main` at `3280884`',
    );
    expect(versioningCurrentLine).toContain(
      'published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing',
    );
    expect(versioningCurrentLine).toContain(
      'published to npm 2026-12-26T18:53:03Z the same way',
    );
    expect(versioningCurrentLine).not.toContain('and not published to npm');
    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    expect(commandsSrc).toContain('List watch states or prune local retained snapshots.');
    expect(commandsSrc).toContain("summary: 'List watch states or prune local retained snapshots.'");
    expect(commandsSrc).toContain('Errored watches (no open stream; last stream errored):');
    expect(commandsSrc).toContain('Omnara watches (');
    expect(v092).toContain('Omnara watches (0 active, 1 retained, 1 errored):');
    expect(v092).toContain('Errored watches (no open stream; last stream errored):');
    expect(versioning).toContain('`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files)');
    expect(versioning).toContain('`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)');
    expect(versioning).toContain('`dist-tags.latest = "0.9.2"`');
  });


  it('documents v0.10.0 live config, allowArchiveWithoutAsk, and the dsh-web Configure page honestly', async () => {
    const configSection = readmeSection('## Configuration', '### Plugin Manager Configure page (dsh-web)');
    for (const required of [
      '22 keys',
      '12 `.volatile()` live fields',
      '10 strictly patch-only fields',
      '`allowArchiveWithoutAsk`',
      '`allowCronDeleteWithoutAsk`',
      '`permissionMode`',
      '`defaultOrgId`',
      '`defaultProjectId`',
      '`streamDeltas`',
      '`maxEventsPerRead`',
      '`defaultWaitTimeoutMs`',
      '`notifyDebounceMs`',
      '`maxAutoWakesPerHour`',
      '`apiBaseUrl`',
      '`issuerUrl`',
      '`credentialRefName`',
      '`allowInsecureHttp`',
      '`tokenName`',
      '`maxEventTextBytes`',
      '`maxRenderTextChars`',
      '`maxResponseBytes`',
      '`maxActiveStreams`',
      '`streamIdleTtlMs`',
      '`maxPollWaitMs`',
      '`maxPendingLogins`',
      '# allowArchiveWithoutAsk: true # archive-only opt-in (ask-destructive); one-way, no unarchive',
      '# allowCronDeleteWithoutAsk: true # cron-delete-only opt-in (ask-destructive); archive/memory/token unaffected',
      '**Scope precedence:** explicit tool arg > `/omnara use <projectId> [orgId]` in-memory session default > `cordis.patch.yml` / `dsh-web` Configure page (`defaultOrgId` / `defaultProjectId`) > auto-selected sole visible org AND sole visible project.',
      'leave both `defaultOrgId` and `defaultProjectId` blank for auto-select',
      'blank or whitespace-only configured values are treated as unset',
      "emits `{ op: 'unset', path: [...] }` (never `\"\"`/`null`) so auto-select applies again",
      '**`defaultOrgId / defaultProjectId`:**',
      "`{ op: 'unset', path: [...] }`",
      '**`allowArchiveWithoutAsk`:** Boolean, default `false`. Applies ONLY to `omnara_archive_agent` under `permissionMode: ask-destructive`; `ask-mutating` and `ask-all` still ask.',
      '**`allowCronDeleteWithoutAsk`:** Boolean, default `false`. Applies ONLY to `omnara_cron_triggers(action: "delete")` under `permissionMode: ask-destructive`; `ask-mutating` and `ask-all` still ask.',
      'It never loosens cron `create`/`update`/`run`, `omnara_archive_agent`, memory delete, agent profile delete, or token revoke; `allowArchiveWithoutAsk` stays archive-only.',
      '**user-only — no LLM tool or `/omnara` command flips `allowCronDeleteWithoutAsk` or `permissionMode`**',
      '@omnara/sdk@0.1.67` has no unarchive endpoint',
      'archived history stays readable via `include_archived`/`--archived`',
      'memory delete and token revoke remain `ask`',
      'Togglable in `cordis.patch.yml` or the `dsh-web` Configure page',
      '**user-only — no LLM tool or `/omnara` command flips `allowArchiveWithoutAsk` or `permissionMode`**',
      '`permissionMode` and `allowArchiveWithoutAsk` are user-only configuration (no LLM tool or `/omnara` command can change them)',
      'delivers **complete saved events only** with identical final model output',
      'there is **no live-typing delta UI**',
      'the setting applies to the **next watch start**',
    ]) {
      expect(configSection, `Configuration must document ${required}`).toContain(required);
    }
    expect(configSection).toContain('one-way, no unarchive');
    expect(configSection).not.toContain('omnara_archive_agent stays strictly ask');
    expect(readme).toContain('| `allowArchiveWithoutAsk` | `false` |');
    expect(readme).toMatch(/\| `allowArchiveWithoutAsk` \|[^\n]*\| live \(volatile\) \|/);
    expect(readme).toContain('| `allowCronDeleteWithoutAsk` | `false` |');
    expect(readme).toMatch(/\| `allowCronDeleteWithoutAsk` \|[^\n]*\| live \(volatile\) \|/);

    const configureSection = readmeSection(
      '### Plugin Manager Configure page (dsh-web)',
      '### Localization (Plugin Manager metadata)',
    );
    for (const required of [
      '`dist/ui/client.js`',
      'classic script (no ESM/CJS syntax)',
      'exported as `./client`',
      'platform: "web"',
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-settings',
      '@deepseek-ai/dsh-client-ui-plugin-manager',
      'no `immediately`',
      '@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation',
      '**web-only** and never loaded by CLI, headless, or Fish Pocket profiles',
      'exports `apply` and `inject: [\'slots\', \'locale\', \'configForms\']`',
      '`plugins.row.config`',
      '`plugins.bundle.config`',
      '`dsh-omnara#dsh-omnara`',
      '`RowConfigPage`',
      '`BundleConfigPage`',
      '`ctx.locale.register`',
      '`dsh-omnara` namespace',
      '`ctx.configForms.get(\'dsh-omnara\')`',
      "re-renders on store updates, unsubscribes on unmount, and **never** calls the shared controller's `.dispose()` (on unmount it only invokes the subscription disposer returned by `subscribe`, a function or `{ dispose() }` object)",
      'inline on `Plugins → dsh-omnara`',
      '`<section data-plugin-config>`',
      'row detail view reached via the clickable row title / `›` chevron under **Parts**',
      'no separate labeled "Configure" button',
      'Honest diagnostics: `schemaDecodeFailed`',
      'endless "Loading configuration" spinner',
      '`namespaceMismatch`',
      '`omnara`-matching namespace candidates, capped at 5 and ≤80 chars each, never unrelated plugin namespaces',
      'localized in `en`/`es`/`zh`',
      '`dsh-client-modules` serves browser bundles through combo routes (`/plugins/??...dsh-omnara/client.js...&rev=...`), NOT direct `/dist/ui/client.js` requests',
      'inspect the combo route/network tab when debugging, not `dist/ui/client.js` directly',
      '`en`/`es`/`zh`',
      '**5 Core fields**',
      '**Advanced** group',
      '**4 numeric limit fields**',
      '**`allowCronDeleteWithoutAsk`** switch',
      '**`apiBaseUrl`** / **`issuerUrl`** URL fields',
      '**5 Core + 7 Advanced = 12 controls**',
      '`allowArchiveWithoutAsk`, `permissionMode`, `defaultOrgId`, `defaultProjectId`, `streamDeltas`',
      '`maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, `maxAutoWakesPerHour`',
      '`role="switch"` + `aria-checked`',
      '`<select>` for `permissionMode`',
      'inline range validation',
      'Save/Discard semantics (Save commits; unsaved draft edits are discarded on reload) plus a per-field Reset to default',
      "toggling booleans or numbers (including `0`) or the enum always emits `{ op: 'set', path: [field], value }`",
      "clearing `defaultOrgId`/`defaultProjectId` emits `{ op: 'unset', path: [field] }` (never `null`/`\"\"`)",
      'absent `form`, `loading`/`unavailable`, `writable: false`',
      'stale-`revision` refusal (`false`)',
      'transport rejection with honest reload/retry guidance',
      '`--dsw-alias-*` CSS tokens only (no literal colors)',
      '390px / coarse-pointer responsive layout',
      'zero new runtime dependencies',
      '**`dist/client.js` remains the Host Omnara API client** (`src/client.ts`), distinct from this browser-only `dist/ui/client.js`',
      '**UNVERIFIED live:** no browser was launched here',
      'rendered live `dsh-web` bundle inline section on `Plugins → dsh-omnara` (12 controls, including the Advanced `apiBaseUrl`/`issuerUrl` fields and reload-required hints), the row-detail chevron path under Parts, `es`/`zh` copy, the `schemaDecodeFailed`/`namespaceMismatch` diagnostics, 390px/coarse-pointer layout, and stale-revision reload guidance remain UNVERIFIED',
    ]) {
      expect(configureSection, `Configure page docs must contain ${required}`).toContain(required);
    }
    expect(configureSection, 'configure docs must drop the stale immediately flag claim').not.toContain('immediately: true');

    // Semantic prose field-list pin: parse the Configuration prose lists of the
    // 9 live fields and 12 patch-only fields and compare them, as sets and by
    // length, against the authoritative `Config.dict` volatile metadata so
    // dropping or renaming a field in the prose fails even if the table still
    // mentions it.
    const { Config } = await import('../src/config.js');
    const dict = (
      Config as unknown as { dict: Record<string, { meta?: { volatile?: boolean } }> }
    ).dict;
    const authoritativeLive = Object.entries(dict)
      .filter(([, entry]) => entry.meta?.volatile === true)
      .map(([key]) => key)
      .sort();
    const authoritativePatchOnly = Object.entries(dict)
      .filter(([, entry]) => entry.meta?.volatile !== true)
      .map(([key]) => key)
      .sort();
    expect(authoritativeLive, 'authoritative volatile live field set').toHaveLength(12);
    expect(authoritativePatchOnly, 'authoritative patch-only field set').toHaveLength(10);
    const liveProseMatch =
      /\*\*12 `\.volatile\(\)` live fields\*\* \(([^)]*)\)/u.exec(configSection)?.[1] ?? '';
    const patchProseMatch =
      /\*\*10 strictly patch-only fields\*\* \(([^)]*)\)/u.exec(configSection)?.[1] ?? '';
    const proseKeys = (text: string): string[] =>
      [...text.matchAll(/`([A-Za-z0-9_]+)`/gu)].map((match) => match[1] as string);
    const liveProse = proseKeys(liveProseMatch);
    const patchProse = proseKeys(patchProseMatch);
    expect(liveProse, 'README Configuration 12 live-field prose list length').toHaveLength(12);
    expect(patchProse, 'README Configuration 10 patch-only prose list length').toHaveLength(10);
    expect(new Set(liveProse).size, 'README live-field prose list duplicates').toBe(12);
    expect(new Set(patchProse).size, 'README patch-only prose list duplicates').toBe(10);
    expect([...liveProse].sort(), 'README live-field prose list matches Config.dict volatile set').toEqual(
      authoritativeLive,
    );
    expect(
      [...patchProse].sort(),
      'README patch-only prose list matches Config.dict non-volatile set',
    ).toEqual(authoritativePatchOnly);
    expect(
      [...new Set([...liveProse, ...patchProse])].sort(),
      'README prose field lists cover exactly the 22 config keys',
    ).toEqual(Object.keys(dict).sort());

    const authSection = readmeSection('## Auth and permissions', '### Exhaustive permission matrix');
    for (const required of [
      'The exhaustive matrix below shows defaults with `allowArchiveWithoutAsk: false`',
      'with `allowArchiveWithoutAsk: true` under `ask-destructive` only `omnara_archive_agent` is allowed (one-way archive)',
      'memory delete, agent profile delete, token revoke, and unknown/unlisted tools remain `ask`',
      '`ask-mutating`/`ask-all` are unchanged',
      '`allowArchiveWithoutAsk` and `permissionMode` are user-only configuration (no tool/command path)',
      'With `allowArchiveWithoutAsk: true` (valid under `ask-destructive` only) the archive tool alone is allowed (archive is one-way; `@omnara/sdk@0.1.67` has no unarchive API)',
      'With `allowCronDeleteWithoutAsk: true` (valid under `ask-destructive` only) only `omnara_cron_triggers(action: "delete")` is allowed',
      '`omnara_cron_triggers`: `list`/`get` are `allow` in both approval modes; `create`/`update`/`run` are `allow` under `ask-destructive` and `ask` under `ask-mutating`/`ask-all`',
      '`delete` is permanently destructive and asks in every approval mode',
    ]) {
      expect(authSection, `Auth/permissions docs must contain ${required}`).toContain(required);
    }

    const omnaraSection = readmeSection('## `/omnara` command (optional, UI-only)', '## Opt-in reactive wake bridge');
    expect(omnaraSection).toContain('Server-side one-way idempotent archive (no unarchive); LLM asks by default; `allowArchiveWithoutAsk: true` (`ask-destructive`) allows archive alone; `dsh-web` Configure page toggle; memory delete/token revoke still ask.');
    expect(omnaraSection).toContain('the model-facing `omnara_archive_agent` tool asks by default, and `allowArchiveWithoutAsk: true` (under `ask-destructive` only, also togglable on the `dsh-web` Configure page) allows archive alone while memory delete and token revoke still ask; archive is one-way (`@omnara/sdk@0.1.67` has no unarchive API)');
    expect(omnaraSection).toContain('For archive/delete in approvals-disabled apps: temporarily set `permissionMode: allow-all` in `cordis.patch.yml` and revert it right after archive/delete; prefer enabling approvals.');
    expect(omnaraSection).toContain('(the model-facing `omnara_archive_agent` tool asks by default and is allowed only with `allowArchiveWithoutAsk: true` under `ask-destructive`)');
    expect(omnaraSection).toContain('full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars');

    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    for (const required of [
      'v0.10.0 live config and `dsh-web` Configure UI (UNVERIFIED live)',
      'one-way archive — `@omnara/sdk@0.1.67` has no unarchive API',
      'rendered live Configure page behavior remains UNVERIFIED here (no browser was launched)',
      '9 controls, `es`/`zh` copy, 390px/coarse-pointer responsive layout, and stale-revision reload guidance are structurally tested only',
      '`dist/ui/client.js` is a web-only classic script bundle (never loaded by CLI, headless, or Fish Pocket profiles)',
      '`dist/client.js` remains the Host Omnara API client (`src/client.ts`)',
      '`streamDeltas: false` delivers complete saved events only with identical final model output and there is no live-typing delta UI',
      '`allowArchiveWithoutAsk` and `permissionMode` are user-only configuration (no LLM tool or `/omnara` command path)',
    ]) {
      expect(knownLimits, `Known limits must contain ${required}`).toContain(required);
    }

    const plan = readFileSync(
      join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
      'utf8',
    );
    const v010LogStart = plan.indexOf('### v0.10.0 Minor Release — ');
    const v010Log = plan.slice(v010LogStart);
    expect(v010LogStart, 'v0.10.0 plan log heading').toBeGreaterThan(0);
    for (const required of [
      'feat/v0.10.0-ui-config',
      '3280884fd05fb6aee9ee1480a5832735ecef67d8',
      '24a782a28a4189842060bc3c3c11d72da70d0484',
      'bb6cb8b',
      '9b6cd9c',
      '61c8a7c',
      '28573d3',
      '24a782a2',
      '992 tests across 33 files',
      '27/27',
      'review findings `[]`',
      '1017 tests across 33 files',
      'review `[]`',
      'dist/ui/**',
      'dist/ui/client.js',
      '4,031 chars / 65-char headroom / longest line 93 / detailed max line 96',
      '19/19',
      'pin-hardening SUGGESTION',
      '166,271 chars / 1,079 lines',
      '0.9.2` → `0.10.0`',
      '144 tracked LF files',
      'dsh-omnara-0.10.0.tgz',
      '155 files',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'npm run verify',
      'pnpm-without-npm proofs',
      '/tmp/b4-nonpm-bin',
      'npm: NOT FOUND',
      'tsc: NOT FOUND',
      '+ dsh-omnara 0.10.0',
      'lifecycle `[]`',
      '["Config","apply","inject","name"]',
      'exports["./client"]',
      './dist/ui/client.js',
      'exports["."]',
      './dist/index.js',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'killed, 0 survivors',
      'no `.github/**` edits',
      'workflow_dispatch',
      'OIDC trusted publishing',
      'no `v0.10.0` tag',
      'v0.9.2` record',
      '3107978cb24684f2a240122f2330b3968f7a127e',
      'dsh-omnara@0.9.2` published',
      '2026-12-26T21:46:19Z',
      '0.10.0` unpublished',
      'UNVERIFIED',
    ]) {
      expect(v010Log, `v0.10.0 plan log must mention ${required}`).toContain(required);
    }
    expect(v010Log).not.toMatch(/__[A-Z_]+__/u);
    expect(v010Log).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(v010Log).not.toContain('PENDING_PROBE_LEDGER');
  });

  it('keeps the B8 structural and publish-policy test pins present (guard against weakened pins)', () => {
    type ParsedMeta = {
      variables: Map<string, ts.Expression>;
      calls: ts.CallExpression[];
      functionNames: Set<string>;
      functions: Map<string, ts.FunctionDeclaration>;
      stringLiterals: Set<string>;
      templateTexts: string[];
      regexLiterals: string[];
    };
    const parseMeta = (fileName: string, source: string): ParsedMeta => {
      const sourceFile = ts.createSourceFile(
        fileName,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      );
      const parsed: ParsedMeta = {
        variables: new Map(),
        calls: [],
        functionNames: new Set(),
        functions: new Map(),
        stringLiterals: new Set(),
        templateTexts: [],
        regexLiterals: [],
      };
      const visit = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.initializer
        ) {
          parsed.variables.set(node.name.text, node.initializer);
        }
        if (ts.isFunctionDeclaration(node) && node.name) {
          parsed.functionNames.add(node.name.text);
          parsed.functions.set(node.name.text, node);
        }
        if (ts.isCallExpression(node)) parsed.calls.push(node);
        if (ts.isStringLiteralLike(node)) parsed.stringLiterals.add(node.text);
        if (ts.isTemplateExpression(node)) {
          parsed.templateTexts.push(node.head.text);
          for (const span of node.templateSpans) {
            parsed.templateTexts.push(span.literal.text);
          }
        }
        if (ts.isNoSubstitutionTemplateLiteral(node)) {
          parsed.templateTexts.push(node.text);
        }
        if (ts.isRegularExpressionLiteral(node)) parsed.regexLiterals.push(node.text);
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
      return parsed;
    };
    const literalValue = (expr: ts.Expression | undefined): string | number | undefined => {
      if (!expr) return undefined;
      if (ts.isStringLiteralLike(expr)) return expr.text;
      if (ts.isNumericLiteral(expr)) return Number(expr.text.replace(/_/gu, ''));
      return undefined;
    };
    const objectValues = (
      parsed: ParsedMeta,
      name: string,
      sourceFile: ts.SourceFile,
    ): Record<string, string | number | undefined> => {
      let init = parsed.variables.get(name);
      while (
        init &&
        (ts.isAsExpression(init) ||
          ts.isSatisfiesExpression(init) ||
          ts.isParenthesizedExpression(init))
      ) {
        init = init.expression;
      }
      const out: Record<string, string | number | undefined> = {};
      if (!init || !ts.isObjectLiteralExpression(init)) return out;
      for (const prop of init.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
          ? prop.name.text
          : prop.name.getText(sourceFile);
        out[key] = literalValue(prop.initializer);
      }
      return out;
    };
    const methodName = (call: ts.CallExpression): string | undefined => {
      if (ts.isPropertyAccessExpression(call.expression)) return call.expression.name.text;
      if (ts.isIdentifier(call.expression)) return call.expression.text;
      return undefined;
    };
    const normalizeNodeText = (node: ts.Node, sourceFile: ts.SourceFile): string =>
      node.getText(sourceFile).replace(/\s+/gu, '');

    const docsParitySource = readFileSync(join(repoRoot, 'tests/docs-parity.test.ts'), 'utf8');
    const metaGuardMarker =
      "it('keeps the B8 structural and publish-policy test pins present (guard against weakened pins)'";
    const metaStart = docsParitySource.indexOf(metaGuardMarker);
    expect(metaStart, 'meta-guard marker').toBeGreaterThan(0);
    const metaEnd = docsParitySource.indexOf('\n  });\n', metaStart);
    expect(metaEnd, 'meta-guard end').toBeGreaterThan(metaStart);
    const metaClosing = '\n  });\n';
    const behavioralSource =
      docsParitySource.slice(0, metaStart) + docsParitySource.slice(metaEnd + metaClosing.length);
    const docsFile = ts.createSourceFile(
      'tests/docs-parity.test.ts',
      behavioralSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const docsMeta = parseMeta('tests/docs-parity.test.ts', behavioralSource);
    expect(objectValues(docsMeta, 'B8_GUARDS', docsFile)).toEqual({
      toolPurposeMaxChars: 140,
      tableCellMaxChars: 280,
      readmeLineMaxChars: 450,
      proposedPublishSha256: 'b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5',
      publishWorkflowBlobHash: 'f91aa2c73975f804a138adb78c046688f684e0ab',
      oidcPublishingMarker: '# Publish to npm via OIDC trusted publishing',
    });
    expect(literalValue(docsMeta.variables.get('LIVE_MANUAL_PUBLISH_RUN_ID'))).toBe('51967483701');
    expect(docsMeta.functionNames.has('assertTagObjectPairings')).toBe(true);
    const helperNode = docsMeta.functions.get('assertTagObjectPairings');
    expect(helperNode, 'assertTagObjectPairings function declaration').toBeDefined();
    const helperSource = (helperNode as ts.FunctionDeclaration).getText(docsFile);
    const helperFile = ts.createSourceFile(
      'assertTagObjectPairings.ts',
      helperSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const helperMeta = parseMeta('assertTagObjectPairings.ts', helperSource);
    const helperVar = (name: string): string => {
      const expr = helperMeta.variables.get(name);
      return expr ? normalizeNodeText(expr, helperFile) : '';
    };
    expect(helperVar('objectToTag')).toContain('newMap');
    expect(helperVar('objectToTag')).toContain('KNOWN_TAG_OBJECTS');
    expect(helperVar('expectedTag')).toContain('.get(');
    expect(helperVar('pairedTag')).toContain('tagsBefore[');
    expect(helperVar('pairedTag')).not.toContain('expectedTag');
    expect(
      helperMeta.calls.some(
        (call) =>
          methodName(call) === 'get' &&
          normalizeNodeText(call.expression, helperFile).includes('objectToTag'),
      ),
      'assertTagObjectPairings must call objectToTag.get(...)',
    ).toBe(true);
    expect(
      helperMeta.calls.some(
        (call) =>
          methodName(call) === 'toBe' &&
          call.arguments[0] !== undefined &&
          normalizeNodeText(call.arguments[0], helperFile) === 'expectedTag' &&
          normalizeNodeText(call.expression, helperFile).includes('pairedTag'),
      ),
      'assertTagObjectPairings must assert paired equality with .toBe(expectedTag)',
    ).toBe(true);

    const docsCalls = (method: string): ts.CallExpression[] =>
      docsMeta.calls.filter((call) => methodName(call) === method);
    const lessEqualArgs = docsCalls('toBeLessThanOrEqual')
      .map((call) => call.arguments[0])
      .filter((arg): arg is ts.Expression => arg !== undefined)
      .map((arg) => normalizeNodeText(arg, docsFile));
    expect(lessEqualArgs).toContain('B8_GUARDS.toolPurposeMaxChars');
    expect(lessEqualArgs).toContain('B8_GUARDS.tableCellMaxChars');
    expect(lessEqualArgs).toContain('B8_GUARDS.readmeLineMaxChars');

    const expectCalls = docsCalls('expect');
    const expectWithMessage = (message: string): boolean =>
      expectCalls.some((call) => {
        const second = call.arguments[1];
        if (!second || literalValue(second) !== message) return false;
        const property = call.parent;
        if (!property || !ts.isPropertyAccessExpression(property)) return false;
        const outer = property.parent;
        return (
          !!outer &&
          ts.isCallExpression(outer) &&
          property.name.text === 'toBe' &&
          outer.arguments[0] !== undefined &&
          normalizeNodeText(outer.arguments[0], docsFile) === 'installedPublish'
        );
      });
    expect(
      expectWithMessage('proposed-publish.yml must be byte-identical to installed publish.yml'),
    ).toBe(true);
    expect(
      docsCalls('toBe').some(
        (call) =>
          call.arguments[0] !== undefined &&
          normalizeNodeText(call.arguments[0], docsFile) ===
            'B8_GUARDS.proposedPublishSha256' &&
          normalizeNodeText(call.expression, docsFile).includes('installedPublish') &&
          normalizeNodeText(call.expression, docsFile).includes("digest('hex')"),
      ),
    ).toBe(true);
    expect(
      docsCalls('toBe').some(
        (call) =>
          normalizeNodeText(call.expression, docsFile).includes('environment') &&
          literalValue(call.arguments[0]) === 'npm',
      ),
    ).toBe(true);
    expect(
      docsCalls('toContain').some(
        (call) =>
          call.arguments[0] !== undefined &&
          normalizeNodeText(call.arguments[0], docsFile) === 'B8_GUARDS.oidcPublishingMarker',
      ),
    ).toBe(true);
    expect(
      docsCalls('toBe').some(
        (call) =>
          normalizeNodeText(call.expression, docsFile).includes('checkoutStep?.with?.ref') &&
          literalValue(call.arguments[0]) === 'refs/tags/${{ steps.meta.outputs.tag }}',
      ),
    ).toBe(true);
    expect(
      docsCalls('toBe').some(
        (call) =>
          normalizeNodeText(call.expression, docsFile).includes("['fetch-depth']") &&
          literalValue(call.arguments[0]) === '0',
      ),
    ).toBe(true);
    expect(
      docsCalls('toBe').some(
        (call) =>
          normalizeNodeText(call.expression, docsFile).includes("['timeout-minutes']") &&
          literalValue(call.arguments[0]) === 20,
      ),
    ).toBe(true);
    for (const requiredContain of [
      'git describe --tags --exact-match HEAD',
      'git status --porcelain',
      'npm view "dsh-omnara@${VERSION}" version',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
    ]) {
      expect(
        docsCalls('toContain').some((call) => literalValue(call.arguments[0]) === requiredContain),
        `meta-guard missing toContain pin: ${requiredContain}`,
      ).toBe(true);
    }
    for (const requiredLiteral of [
      'system prompt guidance, tool-result content, and provider-specific tokenizer overhead are not included',
      'No npm publish has been executed by automation or the bot in B8',
      'published manually by the maintainer',
      'published to npm manually by the maintainer',
      'No automation, agent, or external caller triggers a publish',
      'the bot has not published',
      'Post-release addendum (2026-12-26):',
      'GitHub Release',
      '0.0.0-stage',
      'published to npm via maintainer-dispatched OIDC trusted publishing',
      '`npm view dsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1"]`',
      '`dist-tags.latest = "0.9.1"`',
      '`dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files)',
      'Errored watches (no open stream; last stream errored):',
      'Omnara watches (0 active, 1 retained, 1 errored):',
      'List watch states or prune local retained snapshots.',
      'Publish to npm',
      '# Publish to npm via OIDC trusted publishing',
      'id-token: write # Publish to npm via OIDC trusted publishing',
      'registry-url',
      'NODE_AUTH_TOKEN',
      'secrets.',
      'DSH_OMNARA_NPMJS',
      'PR #38',
      'bd8d0bd',
      'OIDC trusted publishing',
      'no repository secret',
      'pre-#38 workflow',
      'no `registry-url`',
      'no `NODE_AUTH_TOKEN` env',
    ]) {
      expect(
        docsMeta.stringLiterals.has(requiredLiteral),
        `meta-guard missing string literal pin: ${requiredLiteral}`,
      ).toBe(true);
    }
    expect(
      docsMeta.templateTexts.some((text) => text.includes('duplicate long README bullet')),
    ).toBe(true);
    expect(
      docsMeta.templateTexts.some((text) =>
        text.includes('README paragraph starts lowercase after blank line'),
      ),
    ).toBe(true);
    expect(
      docsCalls('assertTagObjectPairings').some(
        (call) => literalValue(call.arguments[0]) === 'README.md',
      ),
    ).toBe(true);
    expect(
      docsCalls('assertTagObjectPairings').some(
        (call) => literalValue(call.arguments[0]) === 'VERSIONING.md',
      ),
    ).toBe(true);
    expect(
      docsMeta.regexLiterals.some((text) => text.includes('B4 media_ref gate: blocked on @omnara')),
    ).toBe(true);
    expect(
      docsMeta.regexLiterals.some((text) =>
        text.includes('the bot (?:did publish|has published)'),
      ),
    ).toBe(true);

    const tokenSource = readFileSync(join(repoRoot, 'tests/tool-prompt-budget.test.ts'), 'utf8');
    const tokenFile = ts.createSourceFile(
      'tests/tool-prompt-budget.test.ts',
      tokenSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const tokenMeta = parseMeta('tests/tool-prompt-budget.test.ts', tokenSource);
    expect(literalValue(tokenMeta.variables.get('EXPECTED_CHARS'))).toBe(43_452);
    expect(literalValue(tokenMeta.variables.get('EXPECTED_TOTAL_TOKENS'))).toBe(10_872);
    const expectedTools = tokenMeta.variables.get('EXPECTED_TOOLS');
    expect(
      expectedTools &&
        ts.isObjectLiteralExpression(expectedTools) &&
        expectedTools.properties.length,
    ).toBe(26);
    const expectedFamilies = tokenMeta.variables.get('EXPECTED_FAMILY_TOTALS');
    expect(
      expectedFamilies &&
        ts.isObjectLiteralExpression(expectedFamilies) &&
        expectedFamilies.properties.length,
    ).toBe(9);
    const totalSentenceExpr = tokenMeta.variables.get('EXPECTED_TOTAL_SENTENCE');
    expect(totalSentenceExpr).toBeDefined();
    expect(normalizeNodeText(totalSentenceExpr as ts.Expression, tokenFile)).toContain(
      'serializedchars→',
    );
    expect(normalizeNodeText(totalSentenceExpr as ts.Expression, tokenFile)).toContain(
      'estimatedtokens',
    );
    expect(
      tokenMeta.calls.some((call) => methodName(call) === 'projectToolSchema'),
    ).toBe(true);
    expect(tokenMeta.variables.has('tokenSection') || tokenSource.includes('const tokenSection')).toBe(
      true,
    );
  });


  it('documents v0.11.0 E1 local retained forget/prune surfaces and honesty without server history mutation', () => {
    const omnaraReadmeSection = readme.slice(
      readme.indexOf('## `/omnara` command (optional, UI-only)'),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    for (const required of [
      'unwatch <agentId> [--forget]',
      'watches [--prune]',
      '--forget',
      '--prune',
      'Removed the local retained cursor/buffer snapshot for <agentId>',
      'No active host-side watch and no local retained snapshot for <agentId>.',
      'Nothing was stopped or removed',
      'No retained snapshots to prune.',
      'Pruned N retained snapshots (active and errored watches unchanged; server history untouched).',
      'server history is untouched',
      'future implicit-baseline watch starts from the latest saved event',
      'local retained cursor/buffer',
      'OmnaraService.forgetRetainedWatch',
    ]) {
      expect(omnaraReadmeSection, `README /omnara E1 docs must contain ${required}`).toContain(required);
    }
    const commandTable = findReadmeTable(['Command', 'Flags / Args', 'Scope & Notes']);
    const watchesRow = commandTable.rows.find((row) => (row[0] ?? '').includes('/omnara watches')) ?? [];
    expect(watchesRow[1]).toContain('--prune');
    const unwatchRow = commandTable.rows.find((row) => (row[0] ?? '').includes('/omnara unwatch')) ?? [];
    expect(unwatchRow[1]).toContain('--forget');
    expect(unwatchRow[2]).toContain('server history untouched');
    expect(unwatchRow[2]).toContain('future implicit-baseline watch starts from latest');
    const watchDetail = readmeToolDetail('omnara_watch_agent');
    for (const required of [
      'forget: true',
      'prune_retained',
      'local retained snapshots',
      'server history is untouched',
      'future implicit-baseline watch starts from the latest saved event',
      'active and live errored watch states stay untouched',
    ]) {
      expect(watchDetail, `README watch detail E1 must contain ${required}`).toContain(required);
    }
    expect(readme).toContain('status: allow / allow; start/stop/prune_retained/notify: allow / ask');
    expect(readme).toContain('| `omnara_watch_agent` start/stop/prune_retained/notify | allow | ask | ask | allow |');
    const tokenSection = readme.slice(readme.indexOf('## First-turn prompt token estimate (26 tools)'), readme.indexOf('## Configuration'));
    expect(tokenSection).toContain('`omnara_watch_agent` 774');
    expect(tokenSection).toContain('| Timeline, watch & wait |');
    expect(tokenSection).toContain('| 1,629 |');

    const commandsSrc = readFileSync(join(repoRoot, 'src/commands.ts'), 'utf8');
    for (const required of [
      'parseUnwatchArgs',
      'parseWatchesArgs',
      'service.forgetRetainedWatch',
      'service.pruneRetainedWatches',
      "usage: 'unwatch <agentId> [--forget]'",
      "usage: 'watches [--prune]'",
      'Removed the local retained cursor/buffer snapshot for',
      'No active host-side watch and no local retained snapshot for',
      'A future implicit-baseline watch starts from the latest saved event',
      'Pruned ${pruned} retained snapshots (active and errored watches unchanged; server history untouched).',
      'No retained snapshots to prune.',
      'server history untouched',
      '--forget',
      '--prune',
    ]) {
      expect(commandsSrc, `commands.ts E1 must contain ${required}`).toContain(required);
    }
    expect(commandsSrc).not.toContain('cancelAgent');
    const watchSrc = readFileSync(join(repoRoot, 'src/tools/watch.ts'), 'utf8');
    for (const required of [
      "prune_retained",
      'retainedForgotten',
      'activeWatchesUnchanged',
      'erroredWatchesUnchanged',
      'serverHistoryUntouched',
      'Local retained snapshot removed; server history untouched.',
      'No retained snapshots to prune.',
      'forget is only supported with action "stop".',
    ]) {
      expect(watchSrc, `watch tool E1 must contain ${required}`).toContain(required);
    }
    expect(watchSrc).not.toContain('cancelAgent');
    const hubSrc = readFileSync(join(repoRoot, 'src/stream-hub.ts'), 'utf8');
    expect(hubSrc).toContain('forgetRetained(agentId: string): boolean');
    expect(hubSrc).toContain('pruneRetained(): number');
    const serviceSrc = readFileSync(join(repoRoot, 'src/service.ts'), 'utf8');
    expect(serviceSrc).toContain('forgetRetainedWatch(agentId: string): boolean');
    expect(serviceSrc).toContain('pruneRetainedWatches(): number');
    expect(serviceSrc).not.toContain('cancelAgent');
  });

  it('documents v0.11.0 E2 opt-in watch on send/launch with failure isolation, baseline, token, and wake-cost pins', () => {
    const launchDetail = readmeToolDetail('omnara_launch_agent');
    const sendDetail = readmeToolDetail('omnara_send_message');
    for (const [name, detail, verb] of [
      ['omnara_launch_agent', launchDetail, 'launch'],
      ['omnara_send_message', sendDetail, 'message'],
    ] as const) {
      for (const required of [
        'watch: { notify, notifyEvents?, includeIntermediateToolUse? }',
        'omitted = no watch',
        'never defaults to followup',
        'reject before credentials/network',
        `notify: "off"`,
        'followup',
        'inject',
        'steer',
        'a watch-start failure never fails the ' + verb,
        'watchStarted',
        'watchNotify',
        'watchArmedNotify',
        'watchAlreadyActive',
        'watchBaselineSequence',
        'watchSkipped',
        'watchHint',
        'actually armed mode',
        'Watch already active (armed notify <armed>, requested <requested> not applied); next: omnara_wait_for_update.',
        'max_active_streams',
        'no_agent_context',
        'watch_error',
        'latest saved-event sequence',
        'one bounded `listEvents` lookup',
        'history is never replayed',
        'ask-mutating',
        'ask-all',
        'never changes a decision from `ask` to `allow`',
      ]) {
        expect(detail, `${name} E2 detail must contain ${required}`).toContain(required);
      }
    }
    const launchRow = readmeRow('omnara_launch_agent');
    const sendRow = readmeRow('omnara_send_message');
    expect(launchRow).toContain('optionally starting an opt-in host watch');
    expect(sendRow).toContain('starting a watch');
    const permissionSection = readme.slice(
      readme.indexOf('- **Permission gate:**'),
      readme.indexOf('### Exhaustive permission matrix'),
    );
    for (const required of [
      '`omnara_launch_agent`/`omnara_send_message` with a non-off `watch.notify` explain the same wake cost in `ask-mutating`/`ask-all`',
      '`inject` queues silent model-facing context and never wakes an idle driver',
      '`followup`/`steer` wake the dsh agent in the background and may spend model tokens',
      'Missing/invalid `watch.notify`',
      'falls back to the generic `ask` reason',
      '`watch` never turns `ask` into `allow`',
    ]) {
      expect(permissionSection, `README permission E2 must contain ${required}`).toContain(required);
    }
    const tokenSection = readme.slice(
      readme.indexOf('## First-turn prompt token estimate (26 tools)'),
      readme.indexOf('## Configuration'),
    );
    expect(tokenSection).toContain('`omnara_launch_agent` 1009');
    expect(tokenSection).toContain('`omnara_send_message` 684');
    expect(tokenSection).toContain('| Projects & agents |');
    expect(tokenSection).toContain('| 4,020 |');
    expect(tokenSection).toContain('| Profiles & skills |');
    expect(tokenSection).toContain('| 1,303 |');
    expect(tokenSection).toContain('**Total: 43,452 serialized chars → 10,872 estimated tokens**');

    const watchStartSrc = readFileSync(join(repoRoot, 'src/tools/watch.ts'), 'utf8');
    for (const required of [
      'export function parseWatchOption',
      'export async function startHostWatchForAgent',
      'export async function resolveLatestSavedSequence',
      'explicitAfterSequence: false',
      'no_agent_context',
      'max_active_streams',
      'watch_error',
      'OmnaraStreamLimitError',
      'baselineSequence: baseline',
      'acknowledgedSequence: baseline',
      'watch.notify is required and must be one of off, inject, followup, or steer.',
      'watch supports only notify, notifyEvents, and includeIntermediateToolUse.',
      'watch must be an object with a required notify mode.',
      "if (notify !== 'off' && params.wakeAgent === undefined)",
      'hub.status(agentId).active',
      'hub.ensureCapacity(agentId)',
      'hub.stopWatch(agentId)',
      'service.wakeBridge.disarm(agentId)',
      'const armed = params.service.wakeBridge.status(params.agentId).mode;',
      'A watch was already active with notify ${armed}; requested notify ${option.notify} was not applied (left unchanged).',
      "error instanceof OmnaraStreamLimitError ? 'max_active_streams' : 'watch_error'",
    ]) {
      expect(watchStartSrc, `watch.ts E2 must contain ${required}`).toContain(required);
    }
    expect(watchStartSrc, 'watch.ts must not re-export DEFAULT_NOTIFY_EVENTS').not.toContain(
      'export { DEFAULT_NOTIFY_EVENTS };',
    );
    expect(watchStartSrc).not.toContain('from \'./watch-start.js\'');
    expect(watchStartSrc).not.toContain('config: params.config');
    expect(watchStartSrc).not.toMatch(
      /export interface StartHostWatchParams \{\n\s+config: Config;/u,
    );
    expect(watchStartSrc).not.toMatch(
      /resolveWatchFieldsForTool\(params: \{\n\s+option: WatchOption;\n\s+config: Config;/u,
    );
    expect(existsSync(join(repoRoot, 'src/tools/watch-start.ts'))).toBe(false);
    const lifecycleSrc = readFileSync(join(repoRoot, 'src/tools/agents-lifecycle.ts'), 'utf8');
    for (const required of [
      'parseWatchOption(args.watch)',
      'resolveWatchFieldsForTool',
      'watchParameterSchema',
      'WATCH_OUTPUT_PROPERTIES',
      'watchStarted',
      'watchNotify',
      'watchArmedNotify',
      'watchAlreadyActive',
      'watchSkipped',
      'watchBaselineSequence',
      'watchHint',
      'WATCH_SKIP_REASONS',
      'WATCH_NOTIFY_OPTIONS',
      "successNoun: 'launch'",
      "successNoun: 'message'",
      'withWatchArgumentErrors',
      'from \'./watch.js\'',
    ]) {
      expect(lifecycleSrc, `agents-lifecycle.ts E2 must contain ${required}`).toContain(required);
    }
    expect(lifecycleSrc).not.toMatch(
      /resolveWatchFieldsForTool\(\{\n\s+option: watchOption,\n\s+config,/u,
    );
    const mappersSrc = readFileSync(join(repoRoot, 'src/tools/agent-mappers.ts'), 'utf8');
    for (const required of [
      'watchResultLines',
      'Watch started (notify ${notify}${baseline}); next: omnara_wait_for_update.',
      'Watch already active (armed notify ${armed}, requested ${notify} not applied); next: omnara_wait_for_update.',
      'const armed = value.watchArmedNotify ?? notify;',
      'Watch not started (${reason}): ${hint}',
      'from \'./watch.js\'',
    ]) {
      expect(mappersSrc, `agent-mappers.ts E2 must contain ${required}`).toContain(required);
    }
    const permissionsSrc = readFileSync(join(repoRoot, 'src/permissions.ts'), 'utf8');
    for (const required of [
      'watchOptionNotifyOf',
      "const WATCH_OPTION_TOOLS = new Set(['omnara_launch_agent', 'omnara_send_message']);",
      'also authorizes a host SSE watch',
      'Enabling watch notify "inject"',
      'Enabling watch notify "${wakeNotify}"',
    ]) {
      expect(permissionsSrc, `permissions.ts E2 must contain ${required}`).toContain(required);
    }
    const buildTsconfig = JSON.parse(
      readFileSync(join(repoRoot, 'tsconfig.build.json'), 'utf8'),
    ) as { exclude?: string[] };
    expect(buildTsconfig.exclude).toEqual(['tests']);
  });


  it('documents v0.11.0 E3 includeSubagents no-op with parentAgentId and strict rejection pins', () => {
    const listAgentsDetail = readmeToolDetail('omnara_list_agents');
    for (const required of [
      '`includeSubagents: true` is accepted as a redundant no-op',
      "subagent listings always return that parent's subagents",
      'only `cursor`/`limit` reach the wire',
      '`includeSubagents: false` is rejected',
      '`name`/`agentProfileId`/`includeArchived`/`activityState`/`sort`/`includeUsage` reject before credentials/network',
      'The `parentAgentId` parameter description states only `cursor` and `limit` apply (`includeSubagents: true` is accepted as a no-op); other filters reject.',
      'Without `parentAgentId`, `includeSubagents` passes through as `include_subagents` unchanged',
    ]) {
      expect(listAgentsDetail, `README list_agents E3 detail must contain ${required}`).toContain(required);
    }
    const tokenSection = readme.slice(
      readme.indexOf('## First-turn prompt token estimate (26 tools)'),
      readme.indexOf('## Configuration'),
    );
    expect(tokenSection).toContain('`omnara_list_agents` 491');
    expect(tokenSection).toContain('| Projects & agents |');
    expect(tokenSection).toContain('| 4,020 |');
    expect(tokenSection).toContain('| Profiles & skills |');
    expect(tokenSection).toContain('| 1,303 |');
    expect(tokenSection).toContain('**Total: 43,452 serialized chars → 10,872 estimated tokens**');

    const agentsReadSrc = readFileSync(join(repoRoot, 'src/tools/agents-read.ts'), 'utf8');
    const unsupported =
      /const SUBAGENT_UNSUPPORTED_FILTERS = \[([^\]]*)\]/u.exec(agentsReadSrc)?.[1] ?? '';
    for (const filter of [
      'name',
      'agentProfileId',
      'includeArchived',
      'activityState',
      'sort',
      'includeUsage',
    ]) {
      expect(unsupported, `SUBAGENT_UNSUPPORTED_FILTERS must include ${filter}`).toContain(
        `'${filter}'`,
      );
    }
    expect(
      unsupported,
      'SUBAGENT_UNSUPPORTED_FILTERS must not blanket-reject includeSubagents',
    ).not.toContain("'includeSubagents'");
    for (const required of [
      "List direct subagents instead of top-level agents; only cursor and limit apply (includeSubagents: true is accepted as a no-op); other filters reject.",
      "includeSubagents: false contradicts listing a parent agent's subagents; omit includeSubagents or pass true.",
      "throw new OmnaraInvalidArgumentError('includeSubagents must be a boolean.');",
      "true is accepted as a no-op (subagent listings always return that parent's subagents) and false is rejected.",
      'query: pagination,',
      '? { include_subagents: args.includeSubagents }',
    ]) {
      expect(agentsReadSrc, `agents-read.ts E3 must contain ${required}`).toContain(required);
    }
    const validationStart = agentsReadSrc.indexOf('if (parentAgentId !== undefined) {');
    const resolveClientIndex = agentsReadSrc.indexOf(
      'const client = await service.resolveClient(ctx);',
    );
    const subagentCallIndex = agentsReadSrc.indexOf('query: pagination,');
    expect(validationStart).toBeGreaterThan(-1);
    expect(resolveClientIndex).toBeGreaterThan(validationStart);
    expect(subagentCallIndex).toBeGreaterThan(resolveClientIndex);
    const parentValidationBlock = agentsReadSrc.slice(validationStart, resolveClientIndex);
    for (const required of [
      "typeof args.includeSubagents !== 'boolean'",
      'includeSubagents must be a boolean.',
      "includeSubagents: false contradicts listing a parent agent's subagents; omit includeSubagents or pass true.",
      'SUBAGENT_UNSUPPORTED_FILTERS',
    ]) {
      expect(parentValidationBlock, `parent validation block must contain ${required}`).toContain(
        required,
      );
    }
    expect(parentValidationBlock).not.toContain('include_subagents');
    expect(agentsReadSrc).not.toContain('only cursor and limit may accompany');
    expect(parentValidationBlock).not.toContain('include_subagents');

    // --- E4 v0.11.0 release bump, consolidated docs, and final proof pins ---
    const e4Pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    const e4Lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(e4Pkg.version).toBe('0.17.0');
    expect(e4Lock.version).toBe('0.17.0');
    expect(e4Lock.packages?.['']?.version).toBe('0.17.0');

    const e4Changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(e4Changelog).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    expect(e4Changelog).toContain('## [0.11.0] - 2026-12-27');
    expect(e4Changelog).toContain('## [0.10.0] - 2026-12-27');
    const e4ChangelogEntry = e4Changelog.slice(
      e4Changelog.indexOf('## [0.11.0] - 2026-12-27'),
      e4Changelog.indexOf('## [0.10.0] - 2026-12-27'),
    );
    const readmeBodyForE4 = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const readmeBodyLiveMetric = `${readmeBodyForE4.length.toLocaleString('en-US')} chars / ${readmeBodyForE4
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const historicalV0110Metric = '188,541 chars / 1,173 lines';
    expect(readmeBodyLiveMetric, 'live README metric differs from the v0.11.0 historical snapshot').not.toBe(historicalV0110Metric);
    for (const required of [
      'Minor release',
      'unwatch <agentId> [--forget]',
      'watches [--prune]',
      'forget?: boolean',
      'prune_retained',
      '`allow` under `ask-destructive`',
      '`ask` under `ask-mutating`/`ask-all`',
      'watchSkipped',
      'max_active_streams',
      'no_agent_context',
      'watch_error',
      'latest saved-event sequence',
      'watchArmedNotify',
      'includeSubagents',
      'parentAgentId',
      'no new',
      '23 tools',
      '272/272',
      '9\n`.volatile()` live config fields',
      'allowArchiveWithoutAsk',
      'user-only',
      'server history is untouched',
      'active and live errored watch',
      'never call `cancelAgent`',
      'a3c7434704800bec28e2c7c57708caf761b0ed76',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      'dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published',
      '2026-12-26T21:46:19Z',
      '2026-12-26T18:53:03Z',
      '51967483701',
      'latest` remains `0.9.2`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      'GitHub Releases exist only for `v0.9.0`',
      'no `v0.11.0` tag on this release branch',
      'unpublished with no\n  GitHub Release at PR time',
      '`workflow_dispatch`-only',
      'zero `.github/**` edits',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '1.0.0` still waits',
      '1064 tests across 33 files',
      '163eba282cf03b1fa74333b37d5d5d19c96fa174',
      '155 files',
      'dsh-omnara-0.11.0.tgz',
      '144 tracked LF files',
      '4,031 chars / 65-char headroom',
      'detailed views max line 96',
      'README metric at this E4 bump: `176,825 chars / 1,121 lines`',
    ]) {
      expect(e4ChangelogEntry, `0.11.0 CHANGELOG must contain ${required}`).toContain(required);
    }
    expect(e4ChangelogEntry).not.toContain('not yet published to npm');
    expect(e4Changelog).not.toMatch(/^\[[^\]]+\]:\s/m);

    const e4Versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.11.0` is a **minor** release (not `0.10.1`/`1.0.0`)',
      'Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`)',
      '`v0.11.0` stays at `82a6ef81`',
      'd3d82ebf883ceca69144a187890451324c6cd4f3',
      '`v0.10.0` stays at `a3c74347`',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      '- The current release is `0.12.0`',
      '`v0.12.0` tag is not created on this release branch',
      '`0.12.0` is unpublished with no GitHub Release at PR time',
      '`v0.11.0` is the previous release, tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`',
      '`0.11.0` is unpublished on npm at PR time',
      '`v0.10.0` is tagged on `main` at `a3c7434704800bec28e2c7c57708caf761b0ed76`',
      '`0.10.0` is unpublished on npm at PR time',
      '`dist-tags.latest = "0.9.2"`',
      '`["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`',
      '`0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm and have no GitHub Release at PR time',
      'for `0.10.0`/`0.11.0`/`0.12.0`; `0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm at PR time',
      'Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`)',
      '**v0.12.1 current-release addendum:**',
      '**v0.12.1 publish addendum:**',
      '`v0.12.0` is tagged on `main` at `157664111feae49880898e7da5073f6f84e4332c`',
      'bf94398f0e226846d003747e33b0f6115e1ed69c',
      '`dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published to npm 2026-12-27T19:59:41Z',
    ]) {
      expect(e4Versioning, `VERSIONING must contain ${required}`).toContain(required);
    }

    for (const required of [
      '**Version:** v0.17.0 — current release on this branch',
      '**v0.17.0** is the current release',
      '`package.json` is at `0.17.0`, the current minor release',
      'v0.12.0` is tagged on `main` at `15766411`',
      'bf94398f0e226846d003747e33b0f6115e1ed69c',
      'v0.11.0` is tagged on `main` at `82a6ef81`',
      'd3d82ebf883ceca69144a187890451324c6cd4f3',
      'v0.10.0` is tagged on `main` at `a3c74347`',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      'unpublished on npm at PR time',
      '**1110 tests across 35 files**',
      '**1152 tests across 35 files**',
      '**163 files** `dsh-omnara-0.12.0.tgz`',
      '**167 files** `dsh-omnara-0.13.0.tgz`',
      '**167 files** `dsh-omnara-0.14.0.tgz`',
      '**156 tracked LF files**',
      '**40,241 / 10,069** prompt tokens',
      '**1064 tests across 33 files**',
      '**155 files** `dsh-omnara-0.11.0.tgz`',
      '**144 tracked LF files**',
      '**35,030 / 8,766** prompt tokens',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
      '`omnara_list_agents` 491',
      '| 4,020 |',
      '| 1,303 |',
      'full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars',
      '**272/272** descriptions',
      '`1.0.0` waits on the live checks',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'GitHub Releases exist only for `v0.9.0`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]',
      '`v0.12.0` tag is applied post-merge',
      '`v0.17.0` tag is applied on the release commit on `main` post-merge',
    ]) {
      expect(readme, `README E4 release facts must contain ${required}`).toContain(required);
    }
    expect(readme).not.toContain('**v0.12.0** is the current release');
    expect(readme).not.toContain('**v0.11.0** is the current release');
    expect(readme).not.toContain('**v0.10.0** is the current release');
    expect(readme).not.toContain('`0.12.1` has been published to npm');
    expect(readme).not.toContain('`0.11.0` has been published to npm');
    const e4ReleaseRows = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows;
    const e4V0170Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.17.0')) ?? [];
    expect(e4V0170Row[1], 'v0.17.0 table tag cell').toContain('post-merge (`main`)');
    expect(e4V0170Row[2], 'v0.17.0 table highlight').toContain('Current minor release');
    expect(e4V0170Row[2], 'v0.17.0 table highlight').toContain('archivedAt');
    const e4V0160Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.16.0')) ?? [];
    expect(e4V0160Row[1], 'v0.16.0 table tag cell').toContain('326be5f');
    expect(e4V0160Row[1], 'v0.16.0 table tag cell').not.toContain('post-merge');
    expect(e4V0160Row[2], 'v0.16.0 table highlight').toContain('Previous minor release');
    expect(e4V0160Row[2], 'v0.16.0 table highlight').toContain("view: 'messages'");
    const e4V0151Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.15.1')) ?? [];
    expect(e4V0151Row[1], 'v0.15.1 table tag cell').toContain('a8304bf');
    expect(e4V0151Row[1], 'v0.15.1 table tag cell').not.toContain('post-merge');
    expect(e4V0151Row[2], 'v0.15.1 table highlight').toContain('Previous patch release');
    expect(e4V0151Row[2], 'v0.15.1 table highlight').toContain('beforeSequence');
    const e4V0150Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.15.0')) ?? [];
    expect(e4V0150Row[1], 'v0.15.0 table tag cell').toContain('890520f');
    expect(e4V0150Row[1], 'v0.15.0 table tag cell').not.toContain('post-merge');
    expect(e4V0150Row[2], 'v0.15.0 table highlight').toContain('Previous minor release');
    expect(e4V0150Row[2], 'v0.15.0 table highlight').toContain('apiBaseUrl');
    const e4V0140Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.14.0')) ?? [];
    expect(e4V0140Row[1], 'v0.14.0 table tag cell').toContain('7f86a35');
    expect(e4V0140Row[2], 'v0.14.0 table highlight').toContain('Previous minor release');
    expect(e4V0140Row[2], 'v0.14.0 table highlight').toContain('integration');
    const e4V0130Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.13.0')) ?? [];
    expect(e4V0130Row[1], 'v0.13.0 table tag cell').toContain('9db3abb');
    expect(e4V0130Row[1], 'v0.13.0 table tag cell').not.toContain('post-merge');
    expect(e4V0130Row[2], 'v0.13.0 table highlight').toContain('Previous minor release');
    expect(e4V0130Row[2], 'v0.13.0 table highlight').toContain('omnara_cron_triggers');
    const e4V0122Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.12.2')) ?? [];
    expect(e4V0122Row[1], 'v0.12.2 table tag cell').toContain('fac957f');
    expect(e4V0122Row[2], 'v0.12.2 table highlight').toContain('Previous patch release');
    expect(e4V0122Row[2], 'v0.12.2 table highlight').toContain('source.summary');
    const e4V0121Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.12.1')) ?? [];
    expect(e4V0121Row[1], 'v0.12.1 table tag cell').toContain('2d08c33');
    expect(e4V0121Row[1], 'v0.12.1 table tag cell').not.toContain('post-merge');
    expect(e4V0121Row[2], 'v0.12.1 table highlight').toContain('Previous patch release');
    expect(e4V0121Row[2], 'v0.12.1 table highlight').toContain('plugins.bundle.config');
    expect(e4V0121Row[2], 'v0.12.1 table highlight').toContain('dsh.client.immediately');
    const e4V012Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.12.0')) ?? [];
    expect(e4V012Row[1], 'v0.12.0 table tag cell').toContain('15766411');
    expect(e4V012Row[1], 'v0.12.0 table tag cell').not.toContain('post-merge');
    expect(e4V012Row[2], 'v0.12.0 table highlight').toContain('Previous release');
    expect(e4V012Row[2], 'v0.12.0 table highlight').toContain('omnara_agent_profiles');
    expect(e4V012Row[2], 'v0.12.0 table highlight').toContain('omnara_skills');
    expect(e4V012Row[2], 'v0.12.0 table highlight').toContain('admin-boundary override');
    expect(e4V012Row[2], 'v0.12.0 table highlight').toContain('23 → 25 tools');
    const e4V011Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.11.0')) ?? [];
    expect(e4V011Row[1], 'v0.11.0 table tag cell').toContain('82a6ef81');
    expect(e4V011Row[1], 'v0.11.0 table tag cell').not.toContain('post-merge');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('Previous minor release');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('--forget');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('--prune');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('prune_retained');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('opt-in `watch`');
    expect(e4V011Row[2], 'v0.11.0 table highlight').toContain('includeSubagents: true');
    const e4V010Row = e4ReleaseRows.find((row) => row[0]?.includes('v0.10.0')) ?? [];
    expect(e4V010Row[2], 'v0.10.0 table highlight').toContain('allowArchiveWithoutAsk');

    const e4Checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
      'dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz',
      'inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`',
      '- [ ] Gate 1 v0.12.1 `plugins.bundle.config` inline Configure section on `Plugins → dsh-omnara`',
      '- [ ] Gate 1 v0.12.1 row-detail `plugins.row.config` page reached via the clickable row title / `›` chevron under Parts',
      '- [ ] Gate 1 v0.12.1 honest `namespaceMismatch` / `schemaDecodeFailed` diagnostics',
      '- [ ] Gate 1 v0.12.1 bundle loads through the `dsh-client-modules` combo route',
      '- [ ] Gate 1 v0.11.0 local retained cleanup (`/omnara unwatch <agentId> --forget`, `/omnara watches --prune`, `omnara_watch_agent` `stop` `forget: true` / `action: \'prune_retained\'`; local retained only, active/errored untouched, server history untouched, future implicit-baseline watch starts from latest) UNVERIFIED',
      '- [ ] Gate 1 v0.11.0 opt-in `watch` on `omnara_send_message`/`omnara_launch_agent` (passive/followup/inject/steer; omitted = no watch; `watchSkipped` failure isolation `max_active_streams`/`no_agent_context`/`watch_error`; baseline latest saved sequence/no replay; already-active untouched with `watchArmedNotify`) UNVERIFIED',
      '- [ ] Gate 1 v0.11.0 `omnara_list_agents` `parentAgentId` + `includeSubagents: true` no-op (`false`/other filters rejected; wire query cursor/limit only) UNVERIFIED',
      '- [ ] Gate 1 v0.12.0 `omnara_agent_profiles`',
      '- [ ] Gate 1 v0.12.0 read-only `omnara_skills`',
      'Gate 1 v0.12.0 narrow captain-approved admin-boundary override recorded',
      'Confirm the three installed workflows are byte-identical to their templates:',
      '43,452',
      '10,872',
    ]) {
      expect(e4Checklist, `LIVE-CHECKLIST E4 must contain ${required}`).toContain(required);
    }
    expect(e4Checklist).not.toContain('dsh-omnara-0.12.0.tgz');
    expect(e4Checklist).not.toContain('dsh-omnara-0.11.0.tgz');
    expect(e4Checklist).not.toContain('dsh-omnara-0.10.0.tgz');
    expect(e4Checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(e4Checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);
    expect(e4Checklist).not.toContain('0.1.67');
    expect(e4Checklist).not.toMatch(/@omnara\/sdk@/i);
    expect(e4Checklist).not.toMatch(/^\s*- \[[xX]\]/m);
    expect(e4Checklist).not.toContain('no version bump in B3');

    const e4CiDocsNormalized = readFileSync(join(repoRoot, 'docs/ci/README.md'), 'utf8').replace(
      /\s+/gu,
      ' ',
    );
    for (const required of [
      '`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)',
      '2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release',
      '`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`)',
      '`0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR time',
      'the reference templates are untouched',
      'No npm publish has been executed by automation or the bot in B8',
    ]) {
      expect(e4CiDocsNormalized, `docs/ci README E4 must contain ${required}`).toContain(required);
    }

    expect(plan).toContain(
      '### v0.11.0 Ergonomics Release — local retained forget/prune, opt-in watch on send/launch, includeSubagents no-op (branch feat/v0.11.0-ergonomics; base v0.10.0 merge a3c74347; no tag/push/PR/publish)',
    );
    const e4PlanStart = plan.indexOf('### v0.11.0 Ergonomics Release — ');
    expect(e4PlanStart, 'v0.11.0 plan log heading').toBeGreaterThan(0);
    const e4PlanLog = plan.slice(e4PlanStart);
    for (const required of [
      'feat/v0.11.0-ergonomics',
      'base v0.10.0 merge a3c74347',
      'a3c7434704800bec28e2c7c57708caf761b0ed76',
      'f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8',
      'no tag/push/PR/publish',
      'af4f3a8a',
      '148bdb15',
      '1039 tests across 33 files',
      '21 new tests',
      'review findings `[]`',
      '19/19 killed, 0 survivors',
      '4,031 chars / 65-char headroom / longest line 93 / detailed max line 96',
      '168,573 chars / 1,091 lines',
      '09511e51',
      'ca347845',
      '68e9e93f',
      '1059 tests across 33 files',
      '34,839',
      '8,718',
      '172,353 chars / 1,101 lines',
      '163eba28',
      '1064 tests across 33 files',
      '34,968',
      '8,751',
      '172,801 chars / 1,103 lines',
      'review `[]` after E4',
      '0.10.0` → `0.11.0`',
      '35,030',
      '8,766',
      '`omnara_list_agents` 470',
      '`Projects & agents` 3,999',
      `current README metric after v0.11.0 edits: \`${historicalV0110Metric}\``,
      '144 tracked LF files',
      '155 files',
      'dsh-omnara-0.11.0.tgz',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'npm run verify',
      'pnpm-without-npm proofs',
      '/tmp/e4-nonpm-bin',
      'npm: NOT FOUND',
      'tsc: NOT FOUND',
      'installed=dsh-omnara@0.11.0',
      'lifecycle `[]`',
      '["Config","apply","inject","name"]',
      'exports["."]',
      './dist/index.js',
      'exports["./client"]',
      './dist/ui/client.js',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'killed, 0 survivors',
      'workflow_dispatch',
      'OIDC trusted publishing',
      'no `.github/**` edits',
      'npm `latest` remains `0.9.2`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      'GitHub Releases exist only for `v0.9.0`',
      'UNVERIFIED',
    ]) {
      expect(e4PlanLog, `v0.11.0 plan log must contain ${required}`).toContain(required);
    }
    expect(e4PlanLog).not.toMatch(/__[A-Z_]+__/u);
    expect(e4PlanLog).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(e4PlanLog).not.toContain('PENDING_PROBE_LEDGER');
  });

  it('documents v0.12.0 Batch P1 omnara_agent_profiles as a narrow profiles-only admin boundary', () => {
    const detail = readmeToolDetail('omnara_agent_profiles');
    expect(detail, 'README omnara_agent_profiles detail').not.toBe('');
    for (const required of [
      'admin-boundary override for **agent profiles only**',
      '`list`, `get`, `create`, `update`, `rename`, and `delete`',
      'never wraps org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls`',
      '`omnara_list_resources(resource: "agent_profiles")` behavior is unchanged',
      '`includeStats` → `include_stats`',
      '`statsSince` → `stats_since`',
      'whole UTC hour',
      '`agentCount` only when stats are present',
      'bounded, redacted config summary',
      'trimmed, 1–120 chars',
      '**exactly one** of `configId`',
      '`Idempotency-Key` header to `createAgentProfile` only',
      '`replayed: true` on HTTP 200',
      '**never sends `budgets`**',
      '`409` conflict hints plus `currentDigest`/`issues`',
      '`422` field diagnostics',
      '`allowArchiveWithoutAsk: true` loosens only `omnara_archive_agent`, so profile delete stays `ask`',
      'Peer messaging is **not** a create flag by design',
      '`AgentConfigDefinition.agents`',
      '`all_project_agents`',
      'passed verbatim',
      'nothing silently sets `all_project_agents: true`',
      'Partial-failure honesty',
      'reuse `configId "<id>"`',
      '`omnara_usage` target `"agent_profile"`',
      'rejected before credentials or network',
      'strict per-action schemas',
    ]) {
      expect(detail, `README omnara_agent_profiles detail must contain ${required}`).toContain(
        required,
      );
    }
    expect(readme).toContain('| `omnara_agent_profiles` list/get | allow | allow | ask | allow |');
    expect(readme).toContain(
      '| `omnara_agent_profiles` create/update/rename | allow | ask | ask | allow |',
    );
    expect(readme).toContain('| `omnara_agent_profiles` delete | ask | ask | ask | allow |');
    expect(readme).toContain(
      '| `omnara_agent_profiles` | reads only | list/get: allow / allow; create/update/rename: allow / ask; delete: ask / ask |',
    );

    const profilesSrc = readFileSync(join(repoRoot, 'src/tools/agent-profiles.ts'), 'utf8');
    for (const required of [
      "name: 'omnara_agent_profiles'",
      "const PROFILE_ACTIONS = ['list', 'get', 'create', 'update', 'rename', 'delete'] as const",
      "Usage is available via omnara_usage target agent_profile.",
      'Peer messaging lives in AgentConfigDefinition.agents inside configSource and is passed verbatim: nothing here sets all_project_agents or widens messaging; budgets are never sent on create.',
      'parseConfigSource(args.configSource, \'configSource\')',
      'omnaraSdk.listAgentProfiles(',
      'omnaraSdk.getAgentProfile(',
      'omnaraSdk.createAgentConfig(',
      'omnaraSdk.createAgentProfile(',
      'omnaraSdk.updateAgentProfile(',
      'omnaraSdk.renameAgentProfile(',
      'omnaraSdk.deleteAgentProfile(',
      'headers: { \'Idempotency-Key\': idempotencyKey }',
      'body: { name, config: configId }',
      'expected_current_config_id: expectedCurrentConfigId',
      'A config was created first (${safeId}); reuse configId "${safeId}" with action "${action}" to retry without recompiling.',
      'Profile config changed concurrently',
      'mapAgentConfigSummary(config, { includeSource: false })',
      'include_stats: args.includeStats',
      'stats_since: statsSince',
    ]) {
      expect(profilesSrc, `src/tools/agent-profiles.ts must contain ${required}`).toContain(required);
    }
    expect(profilesSrc, 'profile create must not send budgets').not.toMatch(
      /createAgentProfile\([\s\S]*?budgets\s*:/u,
    );
    expect(profilesSrc, 'no silent all_project_agents injection').not.toContain(
      'all_project_agents: true',
    );
    expect(profilesSrc, 'no silent agents injection').not.toMatch(/\bagents:\s*\{\s*all_project_agents/u);
    expect(profilesSrc, 'no budgets argument accepted').not.toContain("'budgets'");
    expect(profilesSrc, 'no getAgentProfileUsage call').not.toContain('getAgentProfileUsage');
    expect(profilesSrc, 'no usage action').not.toContain("'usage'");

    const sdkDriftSrc = readFileSync(join(repoRoot, 'tests/sdk-drift.test.ts'), 'utf8');
    for (const method of [
      'listAgentProfiles',
      'getAgentProfile',
      'createAgentProfile',
      'updateAgentProfile',
      'renameAgentProfile',
      'deleteAgentProfile',
      'createAgentConfig',
    ]) {
      expect(
        sdkDriftSrc,
        `tests/sdk-drift.test.ts must pin SDK method ${method}`,
      ).toContain(`  '${method}',`);
    }

    const permissionsSrc = readFileSync(join(repoRoot, 'src/permissions.ts'), 'utf8');
    expect(permissionsSrc).toContain('omnara_agent_profiles: {');
    expect(permissionsSrc).toContain("if (toolName === 'omnara_agent_profiles' && actionOf(args) === 'delete') return true;");
    expect(permissionsSrc).toContain(
      "if (toolName === 'omnara_agent_profiles') return 'this permanently deletes the Omnara agent profile';",
    );
    const indexSrc = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8');
    expect(indexSrc).toContain('registerAgentProfileTools');
    expect(indexSrc).toContain('disposeAgentProfiles();');
  });


  it('documents v0.12.0 Batch P2 read-only omnara_skills with bounds, availability, and grants wording', () => {
    const detail = readmeToolDetail('omnara_skills');
    expect(detail, 'README omnara_skills detail').not.toBe('');
    for (const required of [
      'captain-approved **read-only** skills surface',
      '`list`, `list_project`, `get`, and `list_grants` only',
      'never wraps skill CRUD',
      '`createSkill`/`updateSkill`/`deleteSkill`',
      '`createSkillGrant`/`deleteSkillGrant`/`getSkillGrant`',
      '`getDaemonSkillArchive`',
      'zero local filesystem I/O',
      '`allowArchiveWithoutAsk`/`permissionMode` stay user-only',
      '`GET /orgs/{org}/skills`',
      'up to 200 chars, no control characters or quotes',
      '`ownerKind` → `owner_kind`',
      '`ownerProjectId` → `owner_project_id`',
      '`proj_...`, required when `ownerKind` is `project`',
      '`skill_md`/`files`',
      '`GET /orgs/{org}/projects/{project}/skills`',
      'sole visible project auto-selects; missing/ambiguous projects fail with actionable errors',
      '`availability_source` (`direct`/`grant`)',
      '`{ source: "direct" }` or `{ source: "grant", grantId }`',
      '`GET /orgs/{org}/skills/{skillId}`',
      'capped by `maxEventTextBytes`, `skillMdTruncated: true` when cut',
      'capped at 200 entries (`filesTruncated: true` beyond that, each `path` redacted and surrogate-safely bounded to 512 chars (`MAX_SKILL_FILE_PATH_CHARS`, `sliceCharsSafe`), integer `size` preserved)',
      'zero filesystem reads and no archive-byte fetch',
      '`GET /orgs/{org}/skills/{skillId}/grants`',
      'maps `{ grant, target_project }` to `{ grantId, skillId, targetProjectId, targetProjectName?, createdAt }`',
      '`sort` limited to `name`/`-name`/`created_at`/`-created_at`',
      'use `resolveOrgId`',
      'org-key `/me` 403 returns actionable guidance',
      'never probe projects',
      'rejected before credential resolution or network without echoing input',
      '`404`/`422` responses normalize via `normalizeToolError`',
      'bounded, redacted renders sized by `maxRenderTextChars`',
    ]) {
      expect(detail, `README omnara_skills detail must contain ${required}`).toContain(required);
    }
    expect(readme).toContain('| `omnara_skills` | yes | allow / allow |');
    expect(readme).toContain(
      '| `omnara_skills` list/list_project/get/list_grants | allow | allow | ask | allow |',
    );
    expect(readme).toContain(
      '`omnara_skills` is read-only: `list`, `list_project`, `get`, and `list_grants` are `allow` in both `ask-destructive` and `ask-mutating`, `ask` in `ask-all`, and `allow` in `allow-all`; unknown/missing/non-string actions fail closed to `ask`.',
    );
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toContain('v0.12.0 P2 read-only skills (UNVERIFIED live)');
    expect(readme).toContain(
      '(still 26 tools; 43,452 serialized chars / 10,872 estimated tokens)',
    );

    const skillsSrc = readFileSync(join(repoRoot, 'src/tools/skills.ts'), 'utf8');
    for (const required of [
      "name: 'omnara_skills'",
      "const SKILL_ACTIONS = ['list', 'list_project', 'get', 'list_grants'] as const",
      "const GRANT_SORTS = ['name', '-name', '-created_at', 'created_at'] as const",
      "const OWNER_KINDS = ['org', 'project', 'user'] as const",
      "const AVAILABILITY_SOURCES = ['direct', 'grant'] as const",
      'const SKILL_ID_PATTERN = /^skl_[a-z2-7]{26}$/u;',
      'const PROJECT_ID_PATTERN = /^proj_[a-z2-7]{26}$/u;',
      'const MAX_NAME_FILTER_CHARS = 200;',
      'const MAX_SKILL_FILES = 200;',
      'const MAX_SKILL_FILE_PATH_CHARS = 512;',
      'omnaraSdk.listSkills(',
      'omnaraSdk.listProjectAvailableSkills(',
      'omnaraSdk.getSkill(',
      'omnaraSdk.listSkillGrants(',
      'owner_kind: owner.ownerKind',
      'owner_project_id: owner.ownerProjectId',
      'availability_source: availabilitySource',
      'sort: sort as (typeof RESOURCE_SORTS)[number]',
      'sort: sort as (typeof GRANT_SORTS)[number]',
      'resolveOrgId({',
      'resolveScope(',
      '...signal',
      'truncateToBytes(redactSecrets(source.skill_md), maxEventTextBytes)',
      'source.files.slice(0, MAX_SKILL_FILES)',
      'sliceCharsSafe(redactSecrets(record.path), MAX_SKILL_FILE_PATH_CHARS)',
      'normalizeToolError(error)',
      'redactDeep(result)',
    ]) {
      expect(skillsSrc, `src/tools/skills.ts must contain ${required}`).toContain(required);
    }
    for (const forbidden of [
      'createSkill',
      'updateSkill',
      'deleteSkill',
      'createSkillGrant',
      'deleteSkillGrant',
      'getSkillGrant',
      'getDaemonSkillArchive',
      'node:fs',
      'child_process',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'addEventListener',
      'eval(',
      'new Function',
      'allowArchiveWithoutAsk',
      'permissionMode',
      'isDestructiveAction',
    ]) {
      expect(skillsSrc, `src/tools/skills.ts must not contain ${forbidden}`).not.toContain(
        forbidden,
      );
    }
    expect(skillsSrc, 'no archive fetch').not.toContain('getDaemonSkillArchive');
    expect(skillsSrc, 'no write/delete SDK calls').not.toMatch(
      /omnaraSdk\.(?:create|update|delete|archive|upload)[A-Za-z]*\(/u,
    );

    const sdkDriftSrc = readFileSync(join(repoRoot, 'tests/sdk-drift.test.ts'), 'utf8');
    for (const method of [
      'listSkills',
      'listProjectAvailableSkills',
      'getSkill',
      'listSkillGrants',
    ]) {
      expect(
        sdkDriftSrc,
        `tests/sdk-drift.test.ts must pin SDK method ${method}`,
      ).toContain(`  '${method}',`);
    }
    for (const url of [
      "url: '/orgs/{orgID}/skills';",
      "url: '/orgs/{orgID}/projects/{projectID}/skills';",
      "url: '/orgs/{orgID}/skills/{skillID}';",
      "url: '/orgs/{orgID}/skills/{skillID}/grants';",
    ]) {
      expect(sdkDriftSrc, `tests/sdk-drift.test.ts must pin ${url}`).toContain(url);
    }

    const permissionsSrc = readFileSync(join(repoRoot, 'src/permissions.ts'), 'utf8');
    expect(permissionsSrc).toContain('omnara_skills: {');
    expect(permissionsSrc).not.toContain("toolName === 'omnara_skills'");
    expect(permissionsSrc).not.toMatch(/omnara_skills[^}]*delete/u);
    const indexSrc = readFileSync(join(repoRoot, 'src/index.ts'), 'utf8');
    expect(indexSrc).toContain('registerSkillTools');
    expect(indexSrc).toContain('disposeSkills();');
    const budgetSrc = readFileSync(join(repoRoot, 'tests/tool-prompt-budget.test.ts'), 'utf8');
    expect(budgetSrc).toContain('omnara_skills: { tokens: 506, chars: 2_023 },');

    const pkgP3 = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    const lockP3 = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkgP3.version).toBe('0.17.0');
    expect(lockP3.version).toBe('0.17.0');
    expect(lockP3.packages?.['']?.version).toBe('0.17.0');

    const changelogP3 = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelogP3).toContain('## [0.12.0] - 2026-12-27');
    expect(changelogP3).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    expect(changelogP3).toContain('this is **`0.12.0`**');
    expect(changelogP3).toContain('narrow admin-boundary override');
    expect(changelogP3).toContain('never silently injects `all_project_agents: true`');
    expect(changelogP3).toContain('delete` is strictly');
    expect(changelogP3).toContain('budgets` ever sent');
    expect(changelogP3).toContain('omnara_usage` target `agent_profile`');
    expect(changelogP3).toContain('skill CRUD and grant mutations are deferred out of scope');
    expect(changelogP3).toContain('no `v0.12.0`');
    expect(changelogP3).not.toMatch(/^\[[^\]]+\]:\s/m);

    const readmeBodyP3 = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const readmeMetricP3 = `${readmeBodyP3.length.toLocaleString('en-US')} chars / ${readmeBodyP3
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const v0120HistoricalMetric = '188,541 chars / 1,173 lines';
    const v0122HistoricalMetric = '202,263 chars / 1,225 lines';
    expect(changelogP3).toContain(
      `README metric at this v0.12.0 bump: \`${v0120HistoricalMetric}\``,
    );
    const changelogV0122 = changelogP3.slice(changelogP3.indexOf('## [0.12.2]'), changelogP3.indexOf('## [0.12.1]'));
    expect(changelogV0122).toContain(
      `README metric at this v0.12.2 bump: \`${v0122HistoricalMetric}\``,
    );
    const changelogV0121 = changelogP3.slice(changelogP3.indexOf('## [0.12.1]'), changelogP3.indexOf('## [0.12.0]'));
    expect(changelogV0121).toContain(
      'README metric at this v0.12.1 bump: `194,622 chars / 1,193 lines`',
    );
    expect(readmeMetricP3, 'live README metric must have moved past the v0.12.0 snapshot').not.toBe(v0120HistoricalMetric);

    const versioningP3 = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`)',
      'two new tools',
      '23 → 25 tools',
      'captain-approved narrow admin-boundary override record',
      'profiles CRUD',
      '`createAgentConfig` compile prerequisite',
      'read-only skills surface first',
      'skill CRUD and grant mutations deferred out of scope',
      'org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/',
      'remain permanently out of scope',
      '`budgets` are never sent',
      'profile `delete` stays',
      'strictly `ask` in both approval modes',
      'never loosened by `allowArchiveWithoutAsk`',
      'passed verbatim via `AgentConfigDefinition.agents`',
      'never silently sets',
      '`all_project_agents: true`',
      '`v0.11.0` stays at `82a6ef81`',
      'd3d82ebf883ceca69144a187890451324c6cd4f3',
      '- The current release is `0.12.0`',
      '`v0.12.0` tag is not created on this release branch',
      '`0.12.0` is unpublished with no GitHub Release at PR time',
      '`v0.11.0` is the previous release, tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`',
      '`0.11.0` is unpublished on npm at PR time',
      '`dist-tags.latest = "0.9.2"`',
      '`["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`',
      '`0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm and have no GitHub Release at PR time',
      'GitHub Releases exist only for `v0.9.0`',
      'Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`)',
      '**v0.12.1 current-release addendum:**',
      '**v0.12.1 publish addendum:**',
      '`v0.12.0` is tagged on `main` at `157664111feae49880898e7da5073f6f84e4332c`',
      'bf94398f0e226846d003747e33b0f6115e1ed69c',
      '`dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published to npm 2026-12-27T19:59:41Z as `latest` via maintainer-dispatched OIDC trusted publishing with no GitHub Release',
    ]) {
      expect(versioningP3, `VERSIONING P3 must contain ${required}`).toContain(required);
    }
    assertTagObjectPairings('VERSIONING.md', versioningP3);

    for (const required of [
      '**Version:** v0.17.0 — current release on this branch',
      '**v0.17.0** is the current release',
      '`package.json` is at `0.17.0`, the current minor release',
      'v0.12.0` is tagged on `main` at `15766411`',
      'bf94398f0e226846d003747e33b0f6115e1ed69c',
      'v0.11.0` is tagged on `main` at `82a6ef81`',
      'd3d82ebf883ceca69144a187890451324c6cd4f3',
      'unpublished on npm at PR time',
      '**1110 tests across 35 files**',
      '**1152 tests across 35 files**',
      '**163 files** `dsh-omnara-0.12.0.tgz`',
      '**167 files** `dsh-omnara-0.13.0.tgz`',
      '**167 files** `dsh-omnara-0.14.0.tgz`',
      '**156 tracked LF files**',
      '**40,241 / 10,069** prompt tokens',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
      '`omnara_agent_profiles` 797',
      '`omnara_skills` 506',
      '| Profiles & skills |',
      '| 1,303 |',
      '| Projects & agents |',
      '| 4,020 |',
      'full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars',
      '**272/272** descriptions',
      '`1.0.0` waits on the live checks',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'GitHub Releases exist only for `v0.9.0`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]',
      '`v0.12.0` tag is applied post-merge',
      '`v0.17.0` tag is applied on the release commit on `main` post-merge',
      '`0.10.0`/`0.11.0`/`0.12.0` have not been published at PR time',
      '`0.12.1` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch',
    ]) {
      expect(readme, `README P3 must contain ${required}`).toContain(required);
    }

    const profilesDetail = readmeToolDetail('omnara_agent_profiles');
    for (const required of [
      'captain-approved admin-boundary override',
      '`AgentConfigDefinition.agents`',
      '`all_project_agents` defaults to false when omitted',
      "outbound messaging uses the new profile's `config.agents`",
      "inbound uses the calling peer's `config.agents`",
      'direct `omnara_send_message` works with user credentials',
      'nothing silently sets `all_project_agents: true`',
      '`allowArchiveWithoutAsk: true` loosens only `omnara_archive_agent`, so profile delete stays `ask`',
      '**never sends `budgets`**',
      '`omnara_usage` target `"agent_profile"`',
      'reuse `configId "<id>"`',
      '`409` conflict hints plus `currentDigest`/`issues`',
      '`422` field diagnostics',
      '`expectedCurrentConfigId`',
    ]) {
      expect(profilesDetail, `README profiles detail P3 must contain ${required}`).toContain(
        required,
      );
    }
    const skillsDetail = readmeToolDetail('omnara_skills');
    for (const required of [
      'captain-approved **read-only** skills surface',
      'never wraps skill CRUD',
      'skill CRUD and grant mutations are deferred out of scope',
      'zero local filesystem I/O',
      'no archive-byte fetch',
      'skill_md',
      'maxEventTextBytes',
      'capped at 200 entries',
    ]) {
      expect(skillsDetail, `README skills detail P3 must contain ${required}`).toContain(required);
    }

    const knownLimitsP3 = readme.slice(readme.indexOf('## Known limits and unverified items'));
    for (const required of [
      'v0.12.0 admin-boundary override record (captain-approved, narrow; UNVERIFIED live)',
      'org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls` remain permanently out of scope',
      '`budgets` are never sent',
      'profile `delete` stays strictly `ask` in both approval modes and is never loosened by `allowArchiveWithoutAsk`',
      'peer messaging is passed verbatim via `AgentConfigDefinition.agents` (`all_project_agents` default false) and never silently sets `all_project_agents: true`',
      '`allowArchiveWithoutAsk`/`permissionMode` remain user-only',
      'v0.12.0 P1 agent profiles (UNVERIFIED live)',
      'v0.12.0 P2 read-only skills (UNVERIFIED live)',
    ]) {
      expect(knownLimitsP3, `Known limits P3 must contain ${required}`).toContain(required);
    }

    const releaseRowsP3 = findReadmeTable(['Version', 'Tag / SHA', 'Highlights']).rows;
    expect(releaseRowsP3).toHaveLength(25);
    const v0170RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.17.0')) ?? [];
    expect(v0170RowP3[1], 'v0.17.0 tag cell').toContain('post-merge (`main`)');
    expect(v0170RowP3[2], 'v0.17.0 highlight').toContain('Current minor release');
    const v0160RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.16.0')) ?? [];
    expect(v0160RowP3[1], 'v0.16.0 tag cell').toContain('326be5f');
    expect(v0160RowP3[1], 'v0.16.0 tag cell').not.toContain('post-merge');
    expect(v0160RowP3[2], 'v0.16.0 highlight').toContain('Previous minor release');
    const v0151RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.15.1')) ?? [];
    expect(v0151RowP3[1], 'v0.15.1 tag cell').toContain('a8304bf');
    expect(v0151RowP3[1], 'v0.15.1 tag cell').not.toContain('post-merge');
    expect(v0151RowP3[2], 'v0.15.1 highlight').toContain('Previous patch release');
    expect(v0151RowP3[2], 'v0.15.1 highlight').toContain('beforeSequence');
    const v0150RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.15.0')) ?? [];
    expect(v0150RowP3[1], 'v0.15.0 tag cell').toContain('890520f');
    expect(v0150RowP3[1], 'v0.15.0 tag cell').not.toContain('post-merge');
    expect(v0150RowP3[2], 'v0.15.0 highlight').toContain('Previous minor release');
    expect(v0150RowP3[2], 'v0.15.0 highlight').toContain('apiBaseUrl');
    const v0140RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.14.0')) ?? [];
    expect(v0140RowP3[1], 'v0.14.0 tag cell').toContain('7f86a35');
    expect(v0140RowP3[2], 'v0.14.0 highlight').toContain('Previous minor release');
    expect(v0140RowP3[2], 'v0.14.0 highlight').toContain('integration');
    const v0130RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.13.0')) ?? [];
    expect(v0130RowP3[1], 'v0.13.0 tag cell').toContain('9db3abb');
    expect(v0130RowP3[1], 'v0.13.0 tag cell').not.toContain('post-merge');
    expect(v0130RowP3[2], 'v0.13.0 highlight').toContain('Previous minor release');
    expect(v0130RowP3[2], 'v0.13.0 highlight').toContain('omnara_cron_triggers');
    const v0122RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.12.2')) ?? [];
    expect(v0122RowP3[1], 'v0.12.2 tag cell').toContain('fac957f');
    expect(v0122RowP3[2], 'v0.12.2 highlight').toContain('Previous patch release');
    expect(v0122RowP3[2], 'v0.12.2 highlight').toContain('source.summary');
    const v0121RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.12.1')) ?? [];
    expect(v0121RowP3[1], 'v0.12.1 tag cell').toContain('2d08c33');
    expect(v0121RowP3[1], 'v0.12.1 tag cell').not.toContain('post-merge');
    expect(v0121RowP3[2], 'v0.12.1 highlight').toContain('Previous patch release');
    expect(v0121RowP3[2], 'v0.12.1 highlight').toContain('plugins.bundle.config');
    expect(v0121RowP3[2], 'v0.12.1 highlight').toContain('0.12.0` → `0.12.1`');
    const v012RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.12.0')) ?? [];
    expect(v012RowP3[1], 'v0.12.0 tag cell').toContain('15766411');
    expect(v012RowP3[1], 'v0.12.0 tag cell').not.toContain('post-merge');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('Previous release');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('omnara_agent_profiles');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('createAgentConfig');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('omnara_skills');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('admin-boundary override');
    expect(v012RowP3[2], 'v0.12.0 highlight').toContain('25 tools');
    const v011RowP3 = releaseRowsP3.find((row) => row[0]?.includes('v0.11.0')) ?? [];
    expect(v011RowP3[1], 'v0.11.0 tag cell').toContain('82a6ef81');
    expect(v011RowP3[1], 'v0.11.0 tag cell').not.toContain('post-merge');
    expect(v011RowP3[2], 'v0.11.0 highlight').toContain('Previous minor release');
    expect(findReadmeTable([
      'Tool',
      'Read-only',
      'ask-destructive / ask-mutating',
      'Purpose',
    ]).rows).toHaveLength(26);
    const familyRowsP3 = findReadmeTable(['Family', 'Tools (estimated tokens)', 'Family total']).rows;
    expect(familyRowsP3).toHaveLength(9);
    expect(familyRowsP3.find((row) => row[0] === 'Profiles & skills')?.[2]).toBe('1,303');
    expect(familyRowsP3.find((row) => row[0] === 'Projects & agents')?.[2]).toBe('4,020');

    const checklistP3 = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    expect(checklistP3).toContain('`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts');
    expect(checklistP3).toContain('dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz');
    expect(checklistP3).toContain('inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`');
    expect(checklistP3).not.toContain('dsh-omnara-0.12.0.tgz');
    expect(checklistP3).toContain('Gate 1 v0.12.0 `omnara_agent_profiles`');
    expect(checklistP3).toContain('Gate 1 v0.12.0 read-only `omnara_skills`');
    expect(checklistP3).toContain('Gate 1 v0.12.0 narrow captain-approved admin-boundary override recorded');
    expect(checklistP3).toContain('Gate 1 v0.12.1 `plugins.bundle.config` inline Configure section on `Plugins → dsh-omnara`');
    expect(checklistP3).toContain('Gate 1 v0.12.1 row-detail `plugins.row.config` page reached via the clickable row title / `›` chevron under Parts');
    expect(checklistP3).toContain('Gate 1 v0.12.1 honest `namespaceMismatch` / `schemaDecodeFailed` diagnostics');
    expect(checklistP3).toContain('Gate 1 v0.12.1 bundle loads through the `dsh-client-modules` combo route');
    expect(checklistP3).toContain('confirm the three installed workflows are byte-identical to their templates:'.replace('confirm', 'Confirm'));
    expect(checklistP3.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklistP3.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);
    expect(checklistP3).not.toContain('0.1.67');
    expect(checklistP3).not.toMatch(/@omnara\/sdk@/i);
    expect(checklistP3).not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklistP3).not.toContain('no version bump in B3');

    const ciDocsP3 = readFileSync(join(repoRoot, 'docs/ci/README.md'), 'utf8').replace(/\s+/gu, ' ');
    for (const required of [
      '`dsh-omnara@0.9.2` (gitHead `3280884`, 151 files)',
      '2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release',
      '`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`)',
      '`0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR time',
      'the reference templates are untouched',
      'No npm publish has been executed by automation or the bot in B8',
    ]) {
      expect(ciDocsP3, `docs/ci README P3 must contain ${required}`).toContain(required);
    }

    expect(plan).toContain(
      '### v0.12.0 Agent Profiles & Skills Release — narrow admin-boundary override (branch feat/v0.12.0-resources; base v0.11.0 merge 82a6ef81; no tag/push/PR/publish)',
    );
    const p3PlanStart = plan.indexOf('### v0.12.0 Agent Profiles & Skills Release — ');
    expect(p3PlanStart, 'v0.12.0 plan log heading').toBeGreaterThan(0);
    const p3PlanLog = plan.slice(p3PlanStart);
    for (const required of [
      'feat/v0.12.0-resources',
      'base v0.11.0 merge 82a6ef81',
      '82a6ef814f559cbfedcccd8ffaf2a81d28e402a6',
      'd3d82ebf883ceca69144a187890451324c6cd4f3',
      'no tag/push/PR/publish',
      '955f6f24',
      '55d3eeec',
      'ce72b779',
      '9568a6cb',
      '1087 → 1088 tests',
      '1104 → 1106 tests',
      'dec157b9',
      '4 partial-failure error-bound tests',
      '1106 → 1110 tests across 35 files',
      '4258 → ≤4096',
      '1110 tests across 35 files',
      '159 files',
      '148 tracked LF files',
      '163 files',
      '152 tracked LF files',
      'dsh-omnara-0.12.0.tgz',
      '0.11.0` → `0.12.0`',
      '40,241',
      '10,069',
      '`Profiles & skills`',
      '1,303',
      '797',
      '506',
      '3,999',
      '4,031/65/93/96',
      '272/272',
      '188,541 chars / 1,173 lines',
      'current README metric after v0.12.2 edits: `' + v0122HistoricalMetric + '`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'npm run verify',
      'pnpm-without-npm proofs',
      '/tmp/p3-nonpm-bin',
      'npm: NOT FOUND',
      'tsc: NOT FOUND',
      'installed=dsh-omnara@0.12.0',
      'lifecycle `[]`',
      '["Config","apply","inject","name"]',
      'exports["."]',
      './dist/index.js',
      'exports["./client"]',
      './dist/ui/client.js',
      'rc25',
      'rc30',
      'rc4',
      'No peer dependency issues found',
      'killed, 0 survivors',
      'workflow_dispatch',
      'OIDC trusted publishing',
      'no `.github/**` edits',
      'npm `latest` remains `0.9.2`',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2"]',
      'GitHub Releases exist only for `v0.9.0`',
      'captain-approved narrow admin-boundary override',
      'read-only skills first',
      'UNVERIFIED',
    ]) {
      expect(p3PlanLog, `v0.12.0 plan log must contain ${required}`).toContain(required);
    }
    expect(p3PlanLog).not.toMatch(/__[A-Z_]+__/u);
    expect(p3PlanLog).not.toMatch(/@@[A-Z_]+@@/u);
    expect(p3PlanLog).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(p3PlanLog).not.toContain('PENDING_PROBE_LEDGER');

    for (const metric of [
      'current README metric after v0.9.2 edits: `188,541 chars / 1,173 lines`',
      'current README metric after v0.11.0 edits: `188,541 chars / 1,173 lines`',
      'current README metric after v0.12.0 edits: `188,541 chars / 1,173 lines`',
    ]) {
      expect(plan, `plan historical README metric pin ${metric}`).toContain(metric);
    }
    expect(
      plan,
      `plan live README metric pin current README metric after v0.12.2 edits: \`${v0122HistoricalMetric}\``,
    ).toContain(`current README metric after v0.12.2 edits: \`${v0122HistoricalMetric}\``);
    expect(
      plan,
      'plan historical README metric pin current README metric after v0.12.1 edits: `194,622 chars / 1,193 lines`',
    ).toContain('current README metric after v0.12.1 edits: `194,622 chars / 1,193 lines`');
  });

  it('documents the v0.12.1 patch release bundle-config fix, honest diagnostics, and live npm facts across README/CHANGELOG/VERSIONING/LIVE-CHECKLIST/plan', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version?: string };
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');

    const configureSection = readmeSection(
      '### Plugin Manager Configure page (dsh-web)',
      '### Localization (Plugin Manager metadata)',
    );
    for (const required of [
      'dsh.client` declares `platform: "web"`',
      '`@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, and `@deepseek-ai/dsh-client-ui-plugin-manager`',
      'no `immediately`; that stage-one flag throws under `@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation',
      "exports `apply` and `inject: ['slots', 'locale', 'configForms']`",
      '`apply` registers **both** `plugins.row.config` keyed **`dsh-omnara#dsh-omnara`** (`RowConfigPage`) and `plugins.bundle.config` keyed **`dsh-omnara`** (`BundleConfigPage`)',
      "`BundleConfigPage` subscribes to the shared controller from `ctx.configForms.get('dsh-omnara')`",
      '`plugins.bundle.config` renders the 12-field configuration **inline on `Plugins → dsh-omnara`** (`<section data-plugin-config>`)',
      '`plugins.row.config` opens in the row detail view reached via the clickable row title / `›` chevron under **Parts** in the Plugin Manager (there is no separate labeled "Configure" button)',
      '`schemaDecodeFailed` (a non-definitive loading hint shown when the expected namespace is listed in the describe mirror and the form reports `loading` — the signature of a decode failure that leaves it stuck; its `{ns}` text says the configuration is still loading and to check host `@deepseek-ai/schemastery` compatibility if it persists, no longer "could not be decoded"; instead of an endless "Loading configuration" spinner)',
      '`namespaceMismatch` (the expected `dsh-omnara` namespace is missing; lists only `omnara`-matching namespace candidates, capped at 5 and ≤80 chars each, never unrelated plugin namespaces), localized in `en`/`es`/`zh`',
      '`dsh-client-modules` serves browser bundles through combo routes (`/plugins/??...dsh-omnara/client.js...&rev=...`), NOT direct `/dist/ui/client.js` requests',
      'zero new runtime dependencies',
    ]) {
      expect(configureSection, `v0.12.1 Configure page docs must contain ${required}`).toContain(required);
    }
    expect(configureSection).not.toContain('immediately: true');

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0121 = changelog.slice(changelog.indexOf('## [0.12.1]'), changelog.indexOf('## [0.12.0]'));
    expect(v0121).toContain('Patch release');
    expect(v0121).toContain('plugins.bundle.config');
    expect(v0121).toContain('schemaDecodeFailed');
    expect(v0121).toContain('namespaceMismatch');
    expect(v0121).toContain('0.12.0` → `0.12.1`');
    expect(changelog).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    expect(changelog.slice(changelog.indexOf('## [0.12.0]'), changelog.indexOf('## [0.11.0]'))).toContain(
      'README metric at this v0.12.0 bump: `188,541 chars / 1,173 lines`',
    );
    expect(changelog).toContain('## [0.12.0] - 2026-12-27');
    expect(changelog).toContain('## [0.11.0] - 2026-12-27');

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    expect(versioning).toContain('Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`)');
    expect(versioning).toContain('**v0.12.1 current-release addendum:**');
    expect(versioning).toContain('**v0.12.1 publish addendum:**');
    expect(versioning).toContain('preserved as the historical v0.12.0 release record');
    expect(versioning).toContain('stays the historical per-release record');
    expect(versioning).toContain('Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`)');

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    expect(checklist).toContain('dsh-omnara-0.17.0.tgz');
    expect(checklist).not.toContain('dsh-omnara-0.12.0.tgz');
    const v0121GateItems = checklist
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('- [ ] Gate 1 v0.12.1 '));
    expect(v0121GateItems.length, 'v0.12.1 Gate 1 checklist items').toBe(4);
    for (const line of v0121GateItems) {
      expect(line, 'v0.12.1 Gate 1 item must stay unchecked UNVERIFIED').toMatch(/UNVERIFIED$/u);
    }
    expect(checklist).toContain('plugins.bundle.config');
    expect(checklist).toContain('plugins.row.config');
    expect(checklist).toContain('/plugins/??...dsh-omnara/client.js...&rev=...');
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);

    const planTail = plan.slice(plan.indexOf('### v0.12.1 Patch Release — '));
    for (const required of [
      '### v0.12.1 Patch Release — ',
      'fix/v0.12.1-ui-bundle-config',
      'base v0.12.0 release 15766411',
      '157664111feae49880898e7da5073f6f84e4332c',
      'bf94398f0e226846d003747e33b0f6115e1ed69c',
      'f9dc7b9f',
      '6c22075f',
      '0bf61b9',
      'e8c06b6',
      'C3 docs+bump commit',
      '49862b3f',
      '3377809',
      '3649563',
      '41b252bd',
      '26362b6',
      'the final docs-sync commit carrying this record as the branch tip (no self-referential SHA)',
      'C1 fix 3',
      'C1 fix 4',
      'C1 fix 5',
      'guard host-supplied `props.form.mutate` reads',
      'render the post-swap snapshot/draft on the first commit before passive effects flush',
      'guard nested host-data reads such as namespace entries and `value` fields',
      'round 5 at `26362b6`',
      'host-supplied `props.form.mutate` read unguarded',
      'same host-form `mutate` crash',
      'previous service snapshot/draft rendered on the first commit after a swap with real deferred effects',
      'nested host-data getters unguarded',
      'all fixed in `41b252bd`',
      'final round at `41b252bd`: spec `[]`, quality `[]`',
      '25/25 killed, 0 survivors',
      'for C1 at `6c22075f`',
      'spec review `[]` at `f9dc7b9f`',
      '1 WARNING + 5 SUGGESTIONs',
      'controller resolved once in lazy `useState`',
      'README SUGGESTION was deferred to C3',
      'handled in `0bf61b9`',
      'quality **1 SUGGESTION**',
      'synthesized `mutate` masked a missing/disposed controller as a false conflict',
      'round 3 at `e8c06b6`',
      'stale `/ latest` annotation on `0.9.2` in the live Install paragraph',
      'Reset stays enabled without a callable `mutate`',
      'qualify the `.dispose()` wording',
      'Reset fixed in `49862b3f` (C1 fix 3)',
      'stale `/ latest` annotation removed and qualified `.dispose()` wording fixed in `3377809` (C3 docs sync)',
      'round 4 at `3377809`',
      'plan record omitted final commit SHAs / said pending',
      'per-render controller identity churn could loop for a non-caching provider',
      '3 SUGGESTIONs',
      'soften the `schemaDecodeFailed` wording',
      'guard host-property reads',
      'scope `activeCtx` lifetime',
      'all fixed in `3649563`',
      'final round at `3649563`: spec `[]`, quality `[]`',
      'final re-review returned `[]`',
      "never calls the shared controller's `.dispose()`",
      'subscription disposer returned by `subscribe`, a function or `{ dispose() }` object',
      '1152 tests across 35 files',
      'no new probe counts were run for `e8c06b6`',
      '2 new TDD tests',
      '1 new TDD test',
      '7 new TDD tests',
      '8 new TDD tests',
      'WeakMap-cached stable controller identity per `configForms` service instance',
      'scoped `activeCtx` cleanup on bundle-slot disposal',
      'non-definitive loading hint',
      'no-`mutate`',
      'non-function-`mutate`',
      'Save-disabled',
      'src/config.ts',
      'src/permissions.ts',
      'src/commands.ts',
      'src/tools/**',
      'dist/client.js',
      'rc25',
      'rc4',
      'rc30',
      'lifecycle `[]`',
      'exports["./client"]',
      'pnpm peers check',
      'No peer dependency issues found',
      'module-graph no-cycle PASS',
      'parseDshClient` reports `immediately: undefined`',
      'isolation guard PASS',
      'schemastery `3.20.1`↔`3.19.0` round-trip VALID',
      '### v0.12.1 Patch Release — ',
      '40,241 / 10,069',
      '272/272',
      '4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '2026-12-27T19:59:41Z',
      '["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]',
      'dist-tags.latest = "0.12.0"',
      '0.10.0` and `0.11.0` remain unpublished on npm at PR time',
      'GitHub Releases exist only for `v0.9.0`',
      '0.12.1` is unpublished at PR time with no GitHub Release and no `v0.12.1` tag on this branch',
      'PR open only',
      'no merge, tag, push, PR, or npm publish',
      'UNVERIFIED',
    ]) {
      expect(planTail, `v0.12.1 plan record must contain ${required}`).toContain(required);
    }
    expect(planTail).not.toMatch(/__[A-Z_]+__/u);
    expect(planTail).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planTail).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(planTail).not.toContain('PENDING_PROBE_LEDGER');
    expect(plan.endsWith('\n')).toBe(true);
  });

  it('preserves historical release pins and package metadata while pinning the current README metric for v0.12.2', () => {
    const readmeBody = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const liveMetric = `${readmeBody.length.toLocaleString('en-US')} chars / ${readmeBody
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const v0122HistoricalMetric = '202,263 chars / 1,225 lines';
    expect(liveMetric, 'README moved past the v0.12.2 bump snapshot').not.toBe(
      v0122HistoricalMetric,
    );
    expect(readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain(
      `README metric at this v0.12.2 bump: \`${v0122HistoricalMetric}\``,
    );
    expect(plan).toContain(`current README metric after v0.12.2 edits: \`${v0122HistoricalMetric}\``);
    expect(readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain(
      'README metric at this v0.12.1 bump: `194,622 chars / 1,193 lines`',
    );
    expect(plan).toContain('current README metric after v0.12.1 edits: `194,622 chars / 1,193 lines`');
    for (const historical of [
      'README metric at this v0.12.0 bump: `188,541 chars / 1,173 lines`',
      'README metric at this E4 bump: `176,825 chars / 1,121 lines`',
    ]) {
      expect(
        readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8'),
        `historical CHANGELOG metric must stay pinned: ${historical}`,
      ).toContain(historical);
    }
    expect(plan).toContain('current README metric after v0.9.2 edits: `188,541 chars / 1,173 lines`');
    expect(plan).toContain('current README metric after v0.11.0 edits: `188,541 chars / 1,173 lines`');
    expect(plan).toContain('current README metric after v0.12.0 edits: `188,541 chars / 1,173 lines`');
    expect(plan).toContain('current README metric after v0.9.1 edits: `150,792 chars / 1,018 lines`');
    expect(plan).toContain('current README metric after v0.10.0 edits: `166,271 chars / 1,079 lines`');
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    expect(pkg.version).toBe('0.17.0');
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.dsh?.client).toEqual({
      platform: 'web',
      inject: [
        '@deepseek-ai/dsh-client-locale',
        '@deepseek-ai/dsh-client-ui-settings',
        '@deepseek-ai/dsh-client-ui-plugin-manager',
      ],
    });
    expect(pkg.dsh?.client?.immediately).toBeUndefined();
  });

  it('documents the v0.12.2 wake-bridge dedupe and notice-readability patch across CHANGELOG, VERSIONING, README, LIVE-CHECKLIST, and the plan log', () => {
    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0122Start = changelog.indexOf('## [0.12.2]');
    const v0121Start = changelog.indexOf('## [0.12.1]');
    expect(v0122Start, 'CHANGELOG [0.12.2] entry').toBeGreaterThan(-1);
    expect(v0121Start, 'CHANGELOG [0.12.1] entry').toBeGreaterThan(v0122Start);
    const v0122 = changelog.slice(v0122Start, v0121Start);
    for (const required of [
      'Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'still **25 tools**',
      '40,241 serialized chars / 10,069 estimated tokens',
      '4,031 chars / 65-char headroom',
      '272/272',
      '0.12.1` → `0.12.2`',
      'README metric at this v0.12.2 bump: `202,263 chars / 1,225 lines`',
      'full suite **1166 tests across 35 files**',
      '**163 files** `dsh-omnara-0.12.2.tgz`',
      '**1166/1166 tests across 35 files**',
      '152 tracked LF files',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'no `v0.12.2` tag on this branch',
      'DEFAULT_NOTIFY_EVENTS',
      'flushArm()',
      'stream:<agentId>:reconnecting:<epoch>',
      'Omnara · <shortAgentId> · <kind>',
      'WAKE_UNTRUSTED_TAG',
      'Re-arming an existing armed watch — a pause re-arm via `omnara_watch_agent(action: "start", …)` on the paused watch, which may also change the notify mode, `notifyEvents`, or `includeIntermediateToolUse` — carries those `delivered` sequences across (a notify-config change on an active unpaused watch is rejected, not re-armed)',
      "a stop drops the arm's dedupe state (`disarm()` clears `delivered`), so stop + start suppresses through the start's latest-saved `baselineSequence` instead, and an explicit earlier `afterSequence` replays saved events from that cursor and can re-wake",
      'the preview always describes the whole delivered batch so its kind label agrees with `source.summary` (`multiple events` for a mixed batch) even when the budget hides every event line (`Events: N (0 shown)`)',
      'When `maxRenderTextChars` is too small to fit even that zero-shown render, the `truncateText` fallback instead leads with the tag, the untrusted-data warning, the `Read full detail:` cursor, `Events: N (0 shown)`, and the hidden-events cursor line (dropping the preview and per-event lines), so no later content can push that prefix out; when the budget is below that prefix (~285 characters with a 30-character agent id) `truncateText` still cuts its tail and marks it with `[truncated]`',
      '`1.0.0` still waits on the full live checklist',
      'UNVERIFIED',
    ]) {
      expect(v0122, `0.12.2 entry must mention ${required}`).toContain(required);
    }

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.12.2` is a **patch** release (not `0.13.0`/`1.0.0`)',
      '**v0.12.2 current-release addendum:**',
      '**v0.12.2 publish addendum:**',
      '`v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620`',
      'was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets)',
      '`0.12.2` is unpublished at PR time with no GitHub Release and no `v0.12.2` tag on this branch',
      "across and never re-wakes an already-delivered durable sequence (a stop drops the arm's dedupe state,",
      "so stop + start relies on the start's `baselineSequence` = latest saved sequence; an explicit earlier",
      'preview always describes the whole delivered batch and its kind label agrees with `source.summary`',
      'fallback leads with the tag, the untrusted-data warning, the `Read full detail:` cursor,',
      'so no later content can push that prefix out; below that prefix (~285 characters with a',
      '30-character agent id) `truncateText` still cuts its tail with `[truncated]`.',
    ]) {
      expect(versioning, `VERSIONING v0.12.2 record must mention ${required}`).toContain(required);
    }

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '- [ ] Gate 1 v0.12.2 live wake notice',
      'source.summary` = `Omnara · <shortAgentId> · <kind>`',
      'notifyEvents: ["model_output", "interaction"]',
      '`dsh-omnara-0.17.0.tgz`',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.12.2 record must mention ${required}`).toContain(required);
    }
    const unchecked = checklist.split(/\r?\n/u).filter((line) => line.startsWith('- [ ] '));
    expect(unchecked.length, 'LIVE-CHECKLIST unchecked items (all gates UNVERIFIED)').toBe(46);

    for (const required of [
      'On the normal render the text leads with the tag `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` followed immediately by a preview line',
      'The preview always describes the whole delivered batch, so its kind label agrees with the notice `source.summary` (`multiple events` for a mixed batch) even when the budget hides every event line (`Events: N (0 shown)`)',
      'When `maxRenderTextChars` is too small to fit even that zero-shown render, the `truncateText` fallback instead leads with the tag, the untrusted-data warning, the `Read full detail:` cursor, `Events: N (0 shown)`, and the hidden-events cursor line (dropping the preview and per-event lines), so no later content can push that prefix out;',
      'when the budget is below that prefix (~285 characters with a 30-character agent id) `truncateText` still cuts its tail and marks it with `[truncated]`.',
      'a failed delivery records nothing and pauses the arm instead, so re-arming an existing armed watch (a pause re-arm via `omnara_watch_agent(action: "start", …)` on the paused watch, which may also change notify mode/`notifyEvents`/`includeIntermediateToolUse`; an unpaused active config mismatch is rejected, not re-armed)',
      'carries those sequences across and never re-wakes on an already-delivered durable sequence without `omnara_read_timeline`/`omnara_wait_for_update`.',
      "**Stop + start does not carry `delivered`:** `disarm()` clears the arm's dedupe state (`delivered`, `seen`), so a stop + start suppresses an already-delivered sequence only through the start's latest-saved `baselineSequence`; passing an explicit earlier `afterSequence` sets `baselineSequence` to that cursor, replays saved events from it, and can re-wake.",
    ]) {
      expect(readme, `README v0.12.2 wake notice text must mention ${required}`).toContain(required);
    }
    expect(readme, 'README must not credit the delivered set for stop + start').not.toContain('(or stop + start) without');
    expect(changelog, 'CHANGELOG must not credit the delivered set for stop + start').not.toContain('(or stop + start) after a wake was delivered');
    expect(versioning, 'VERSIONING must not credit the delivered set for stop/start').not.toContain('so re-arming or stop/start never re-wakes');
    expect(readme, 'README must not invent a notify-config re-arm flow').not.toContain('notify-config re-arm');
    expect(changelog, 'CHANGELOG must not invent a notify-config re-arm flow').not.toContain('notify-config re-arm');
    expect(versioning, 'VERSIONING must not invent a notify-config re-arm flow').not.toContain('notify-config re-arm');

    const plan = readFileSync(join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'), 'utf8');
    const planV0122Start = plan.indexOf('### v0.12.2 Patch Release — ');
    expect(planV0122Start, 'plan v0.12.2 record heading').toBeGreaterThan(-1);
    const planTail = plan.slice(planV0122Start);
    for (const required of [
      'fix/v0.12.2-wake-bridge-dedupe',
      'base v0.12.1 release `2d08c33`',
      'current README metric after v0.12.2 edits: `202,263 chars / 1,225 lines`',
      "a stop drops the arm's dedupe state via `disarm()`, so stop + start suppresses through the start's latest-saved `baselineSequence`",
      '1166 tests across 35 files',
      'dsh-omnara-0.12.2.tgz',
      '40,241 serialized chars / 10,069 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'installed 0.12.2',
      'lifecycle `[]`',
      'No peer dependency issues found',
      'rc25',
      'rc4',
      'rc30',
      'UNVERIFIED',
    ]) {
      expect(planTail, `v0.12.2 plan record must mention ${required}`).toContain(required);
    }
    expect(planTail).not.toMatch(/__[A-Z_]+__/u);
    expect(planTail).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planTail).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(plan.endsWith('\n')).toBe(true);
  });
  it('documents cron trigger idempotency echoing and the run agentIdKind response split honestly', () => {
    const detail = readmeToolDetail('omnara_cron_triggers');
    for (const required of [
      '`create`/`run` always resolve an `Idempotency-Key` (caller-supplied verbatim or generated), send it, echo it in `idempotencyKey`, and render `Retry key:`',
      '`run` requires `cronTriggerId` and returns `{ agentId, agentIdKind, idempotencyKey }` honestly: an explicit `agent_id: null` maps to `agentIdKind: "integration"` (no agent launched) and an agent id maps to `"agent"` with a short follow-up hint that `omnara_watch_agent`/`omnara_read_timeline` can follow the launched agent; both branches render a `Retry key:` line and no watch is started automatically,',
      'while a bodyless or non-JSON 200 (or a 204) maps to `"unknown"` with a confirm-via-`omnara_list_agents`-before-re-running hint instead of claiming integration; a JSON-content-type body whose `agent_id` is missing or malformed, including an empty or unparsable JSON 200, fails closed earlier in the SDK response schema and returns no hint or `Retry key:`.',
    ]) {
      expect(detail, `README cron detail must contain ${required}`).toContain(required);
    }
    expect(detail).not.toContain(
      'a missing/unrecognized `agent_id` maps to `"unknown"` with a confirm-via-`omnara_list_agents`-before-re-running hint instead of claiming integration;',
    );
    expect(detail).not.toContain(
      'fails closed earlier in the SDK response schema, plus a short follow-up hint',
    );
    expect(detail).not.toContain('an unparsable/empty 200 or 204 response');
    expect(detail).not.toContain(
      'each with a short follow-up hint that `omnara_watch_agent`/`omnara_read_timeline` can follow a launched agent and a `Retry key:` line',
    );
  });

  it('documents the historical v0.13.0 crons release record across CHANGELOG, VERSIONING, README history, LIVE-CHECKLIST, and the plan log', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.optionalDependencies).toBeUndefined();

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0130Start = changelog.indexOf('## [0.13.0]');
    const v0122Start = changelog.indexOf('## [0.12.2]');
    expect(v0130Start, 'CHANGELOG [0.13.0] entry').toBeGreaterThan(-1);
    expect(v0122Start, 'CHANGELOG [0.12.2] entry').toBeGreaterThan(v0130Start);
    const entry = changelog.slice(v0130Start, v0122Start);
    expect(
      entry.split('42,712 serialized chars / 10,687 estimated tokens').length - 1,
      '0.13.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.13.0`**',
      '25 → 26 tools',
      '5 Core + 5 Advanced = 10 controls',
      'allowCronDeleteWithoutAsk',
      'CRON_DELETE_APPROVALS_GUIDANCE',
      'narrow captain-approved boundary override for project-scoped `cron-triggers`',
      '42,712 serialized chars / 10,687 estimated tokens',
      '4,031 chars / 65-char headroom',
      '272/272',
      'full suite **1214 tests across 36 files**',
      '**167 files** `dsh-omnara-0.13.0.tgz`',
      '`npm pack --dry-run` **167 files** `dsh-omnara-0.13.0.tgz`',
      '`rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned)',
      '**1214/1214 tests across 36 files**',
      '156 tracked LF files',
      'README metric at this v0.13.0 bump: `215,688 chars / 1,285 lines`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '`v0.13.0` tag is applied post-merge',
      '`1.0.0` still waits on the full live checklist',
      'UNVERIFIED',
    ]) {
      expect(entry, `0.13.0 entry must mention ${required}`).toContain(required);
    }
    expect(entry).toMatch(/### Added/);
    expect(entry).toMatch(/### Changed/);
    expect(entry).toMatch(/### Verification/);
    expect(entry).not.toContain('still **25 tools**');
    expect(entry).not.toContain('this is **`0.12.3`**');
    expect(
      entry.split('**167 files** `dsh-omnara-0.13.0.tgz`').length - 1,
      '0.13.0 CHANGELOG bullets pin the 167-file pack',
    ).toBe(3);
    expect(entry).not.toContain('**163 files** `dsh-omnara-0.13.0.tgz`');

    expect(readme).not.toContain('**Version:** v0.13.0 — current release on this branch');
    expect(readme).toContain('Previous release `v0.13.0` is tagged on `main` at `9db3abb`');
    expect(readme).toContain('## Shipped tools (26 of the planned 26)');
    expect(readme).toContain('### Exhaustive permission matrix (26 tools/actions × 4 modes)');
    for (const required of [
      '| `omnara_cron_triggers` | reads only | list/get: allow / allow; create/update/run: allow / ask; delete: ask / ask |',
      '| `omnara_cron_triggers` list/get | allow | allow | ask | allow |',
      '| `omnara_cron_triggers` create/update/run | allow | ask | ask | allow |',
      '| `omnara_cron_triggers` delete | ask | ask | ask | allow |',
      '| `allowCronDeleteWithoutAsk` | `false` |',
      '# allowCronDeleteWithoutAsk: true # cron-delete-only opt-in (ask-destructive); archive/memory/token unaffected',
      '**5 Core + 7 Advanced = 12 controls**',
      '**12 `.volatile()` live fields**',
      '| Cron triggers | `omnara_cron_triggers` 634 | 634 |',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
      "For a one-shot delayed run use `omnara_send_message`'s `scheduledFor`",
      'both branches render a `Retry key:` line and no watch is started automatically',
      'narrow captain-approved boundary override for project-scoped `cron-triggers` only (`v0.13.0`)',
      '**superseding the v0.12.0 scope record above, which listed `cron` among the permanently out-of-scope admin surfaces, for project-scoped `cron-triggers` only**',
      'pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned)',
      '**1214 tests across 36 files**',
      '**167 files** `dsh-omnara-0.13.0.tgz`',
      '`v0.13.0` packs 167 files in `dsh-omnara-0.13.0.tgz`',
    ]) {
      expect(readme, `README v0.13.0 release surface must contain ${required}`).toContain(required);
    }

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.13.0` is a **minor** release (not `0.12.3`/`1.0.0`)',
      '**v0.13.0 config-key and UI-control record:**',
      '**v0.13.0 tag and publish policy note:**',
      '**v0.13.0 current-release addendum:**',
      '**v0.13.0 publish addendum:**',
      '`v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a`',
      '0576559fd902f9924d5ba4febcd2810a4e9ec6f5',
      '5 Core + 5 Advanced = 10',
      'the bot does not publish',
      '`0.13.0` is unpublished with no GitHub Release at PR time',
      'superseding the v0.12.0 record\'s',
      '`0.13.0` is unpublished at PR time with no GitHub Release and no `v0.13.0` tag on this branch',
    ]) {
      expect(versioning, `VERSIONING v0.13.0 record must mention ${required}`).toContain(required);
    }

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '- [ ] Gate 1 v0.13.0 `omnara_cron_triggers` rendered cards and live tool loop',
      '- [ ] Gate 1 v0.13.0 Configure UI Advanced `allowCronDeleteWithoutAsk` switch',
      '- [ ] Gate 2 v0.13.0 live cron-trigger endpoints',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.13.0 record must mention ${required}`).toContain(required);
    }
    const unchecked = checklist.split(/\r?\n/u).filter((line) => line.startsWith('- [ ] '));
    expect(unchecked.length, 'LIVE-CHECKLIST unchecked items (all gates UNVERIFIED)').toBe(46);
    expect(checklist, 'no LIVE-CHECKLIST item may be pre-checked').not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);

    const planV0130Start = plan.indexOf('### v0.13.0 Minor Release — ');
    expect(planV0130Start, 'plan v0.13.0 record heading').toBeGreaterThan(-1);
    const planTail = plan.slice(planV0130Start);
    for (const required of [
      'feat/v0.13.0-cron-triggers',
      'base v0.12.2 release `fac957f`',
      'current README metric after v0.13.0 edits: `215,688 chars / 1,285 lines`',
      '1214 tests across 36 files',
      '167 files',
      'dsh-omnara-0.13.0.tgz',
      '156 tracked LF files',
      '42,712 serialized chars / 10,687 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'installed 0.13.0',
      'lifecycle `[]`',
      'No peer dependency issues found',
      'rc25',
      'rc4',
      'rc30',
      '42 unchecked / 0 checked',
      '10 applied / 10 killed / 0 survivors',
      'C3 fix round 1',
      '`S1` S5 negative assertion:',
      '4 applied / 3 killed / 1 intentionally unfailing',
      'manual proofs run at release time; not test-pinned',
      '`eebdcf1` (`chore(release): bump version to 0.13.0`)',
      '`1bc4cb3` (`docs(crons): consolidate v0.13.0 release docs and current-release pins`)',
      '`d4c6b65` (`docs(crons): record v0.13.0 verification, pnpm proofs, and probe ledger`)',
      '`dda80c7` (`docs(crons): C3 fix round 1 — S5 negative pin, scope supersede wording, matrix title, manual-proof labels`); final C3 head at review `dda80c7afc8f3c323e091faac5966dafc70b99b7`',
      'C3 fix round 1 (Atlas spec review at `d4c6b65`; fix head `dda80c7`; 4 SUGGESTIONs S1–S4',
      'C3 fix round 2 (Atlas quality review at `dda80c7`; 1 SUGGESTION F1, 0 WARNING/CRITICAL',
      '4 applied / 4 killed / 0 survivors',
      'UNVERIFIED',
    ]) {
      expect(planTail, `v0.13.0 plan record must mention ${required}`).toContain(required);
    }
    expect(planTail).not.toMatch(/__[A-Z_]+__/u);
    expect(planTail).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planTail).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(planTail).not.toContain('plus the plan-record/pin commit');
    expect(plan.endsWith('\n')).toBe(true);
  });

  it('documents the historical v0.14.0 release record across README, CHANGELOG, VERSIONING, LIVE-CHECKLIST, and the plan log', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.optionalDependencies).toBeUndefined();

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0140Start = changelog.indexOf('## [0.14.0]');
    const v0130Start = changelog.indexOf('## [0.13.0]');
    expect(v0140Start, 'CHANGELOG [0.14.0] entry').toBeGreaterThan(-1);
    expect(v0130Start, 'CHANGELOG [0.13.0] entry').toBeGreaterThan(v0140Start);
    const entry = changelog.slice(v0140Start, v0130Start);
    expect(
      entry.split('42,775 serialized chars / 10,703 estimated tokens').length - 1,
      '0.14.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.14.0`**',
      '26 → 26 tools',
      "type: 'integration'",
      'narrow captain-approved boundary override for integration-target cron writes',
      'sliceCharsSafe',
      'setOwn',
      '42,775 serialized chars / 10,703 estimated tokens',
      '4,031 chars / 65-char headroom',
      '272/272',
      'full suite **1230 tests across 36 files**',
      '**167 files** `dsh-omnara-0.14.0.tgz`',
      '`npm pack --dry-run` **167 files** `dsh-omnara-0.14.0.tgz`',
      '`rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned)',
      '**1230/1230 tests across 36 files**',
      '156 tracked LF files',
      'README metric at this v0.14.0 bump: `222,925 chars / 1,311 lines`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '`v0.14.0` tag is applied post-merge',
      '`1.0.0` still waits on the full live checklist',
      'the new `settings` parameter plus 10 clarified pre-existing descriptions (`integrationId`, `messageTemplate`, `enabled`, `deliveryMode`, `sort`, `cronTriggerId`, `cron`, `timezone`, `name`, and `idempotencyKey`)',
      'UNVERIFIED',
    ]) {
      expect(entry, `0.14.0 entry must mention ${required}`).toContain(required);
    }
    expect(entry).not.toContain('two cron parameter descriptions clarified');
    expect(entry).toMatch(/### Added/);
    expect(entry).toMatch(/### Fixed/);
    expect(entry).toMatch(/### Changed/);
    expect(entry).toMatch(/### Verification/);
    expect(entry).not.toContain('still **25 tools**');
    expect(entry).not.toContain('this is **`0.13.1`**');
    expect(
      entry.split('**167 files** `dsh-omnara-0.14.0.tgz`').length - 1,
      '0.14.0 CHANGELOG bullets pin the 167-file pack',
    ).toBe(3);
    expect(entry).not.toContain('**163 files** `dsh-omnara-0.14.0.tgz`');

    expect(readme).not.toContain('**Version:** v0.14.0 — current release');
    expect(readme).not.toContain('**v0.14.0** is the current release');
    expect(readme).toContain('## Shipped tools (26 of the planned 26)');
    expect(readme).toContain('### Exhaustive permission matrix (26 tools/actions × 4 modes)');
    for (const required of [
      '| `omnara_cron_triggers` | reads only | list/get: allow / allow; create/update/run: allow / ask; delete: ask / ask |',
      '| `omnara_cron_triggers` list/get | allow | allow | ask | allow |',
      '| `omnara_cron_triggers` create/update/run | allow | ask | ask | allow |',
      '| `omnara_cron_triggers` delete | ask | ask | ask | allow |',
      '| `allowCronDeleteWithoutAsk` | `false` |',
      '# allowCronDeleteWithoutAsk: true # cron-delete-only opt-in (ask-destructive); archive/memory/token unaffected',
      '**5 Core + 7 Advanced = 12 controls**',
      '**12 `.volatile()` live fields**',
      '| Cron triggers | `omnara_cron_triggers` 634 | 634 |',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
      "For a one-shot delayed run use `omnara_send_message`'s `scheduledFor`",
      'both branches render a `Retry key:` line and no watch is started automatically',
      'accepts `agent`, `profile`, or `integration` targets',
      "`type: 'integration'` targets",
      '`MAX_INTEGRATION_SETTINGS_BYTES`',
      '`messageTemplate` (max 65,536 chars; required for `agent`/`profile`, rejected when the target is `integration`)',
      '`deliveryMode` (accepted for `agent` targets and rejected for `profile`/`integration` targets)',
      '`integrationId` and `settings` are required together and sent as `{ type: "integration", integration_id, settings }`',
      'target type/ID are immutable (it reads the trigger first and rejects retargeting before any update call)',
      '`idempotencyKey` is rejected on `update`',
      '`redactedSettingsPreview`, `MAX_SETTINGS_PREVIEW_BYTES = 512`',
      '`400`/`409`/`422` server schema-validation errors keep redacted/bounded `issues` through `normalizeToolError`',
      'own `__proto__` keys are preserved via `setOwn`',
      'surrogate-safely bounded to 512 chars (`MAX_SKILL_FILE_PATH_CHARS`, `sliceCharsSafe`)',
      '`targetProjectName` redacted and surrogate-safely bounded to 256 chars (`MAX_TARGET_PROJECT_NAME_CHARS`, `sliceCharsSafe`)',
      'Surrogate-safe previews: unknown argument keys (64 code units), skill file paths (512 chars), and grant target project names (256 chars) are redacted before `sliceCharsSafe` truncation',
      'narrow captain-approved boundary override addendum for integration-target cron writes (`v0.14.0`)',
      'v0.14.0 narrow captain-approved boundary override record (integration-target cron writes; UNVERIFIED live)',
      'integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope',
      '**1230 tests across 36 files**',
      '**167 files** `dsh-omnara-0.14.0.tgz`',
      '`v0.14.0` packs 167 files in `dsh-omnara-0.14.0.tgz`',
      'pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned)',
      '`v0.13.0` is the previous release, tagged on `main` at `9db3abb`',
      'b8517be0121fb103780f5c7797c4cdb7fef489f1',
      'cron triggers recur on `cron`/`timezone` (all target types) and are paused with `enabled: false`',
    ]) {
      expect(readme, `README v0.14.0 release surface must contain ${required}`).toContain(required);
    }
    expect(readme).not.toContain('(both target types)');

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.14.0` is a **minor** release (not `0.13.1`/`1.0.0`)',
      '**v0.14.0 narrow captain-approved boundary override record:**',
      '**v0.14.0 tag and publish policy note:**',
      '**v0.14.0 current-release addendum:**',
      '**v0.14.0 publish addendum:**',
      'the bot does not publish',
      'integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope',
      '`v0.13.0` stays immutable and tagged on `main`',
      '9db3abb400b6b00643cad893f34702d0cf3084a9',
      'b8517be0121fb103780f5c7797c4cdb7fef489f1',
      '`0.14.0` is unpublished at PR time with no GitHub Release and no `v0.14.0` tag on this branch',
      'the new `settings` parameter plus 10 clarified pre-existing descriptions (`integrationId`, `messageTemplate`, `enabled`, `deliveryMode`, `sort`, `cronTriggerId`, `cron`, `timezone`, `name`, and `idempotencyKey`)',
    ]) {
      expect(versioning, `VERSIONING v0.14.0 record must mention ${required}`).toContain(required);
    }
    expect(versioning).not.toContain('two cron parameter descriptions clarified');

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '- [ ] Gate 2 v0.14.0 live integration-target cron `create`/`update` (paired `integrationId` + plain-object `settings` validated against the integration\'s published schema; `message_template` omitted/rejected for integration targets; 400/422 diagnostics) UNVERIFIED',
      '`43,452` serialized chars → `10,872` estimated tokens',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.14.0 record must mention ${required}`).toContain(required);
    }

    const planV0140Start = plan.indexOf('### v0.14.0 Minor Release — ');
    expect(planV0140Start, 'plan v0.14.0 record heading').toBeGreaterThan(-1);
    const planTail = plan.slice(planV0140Start);
    for (const required of [
      'feat/v0.14.0-skills-integration-crons',
      'base v0.13.0 release `9db3abb`',
      'closing batch `F3` at base `c8b32bb`',
      'current README metric after v0.14.0 edits: `222,925 chars / 1,311 lines`',
      '1230 tests across 36 files',
      '167 files',
      'dsh-omnara-0.14.0.tgz',
      '156 tracked LF files',
      '42,775 serialized chars / 10,703 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '43 unchecked / 0 checked',
      'manual proofs run at release time; not test-pinned',
      'truncateUtf8Bytes',
      'truncateToBytes',
      'remaining bare string `.slice(0, ...)` preview sites outside `src/tools/skills.ts`',
      'v0.14.1',
      '`752184c` (`chore(release): bump version to 0.14.0`)',
      '`e163a6cf6a2deea8abf28ffabebe19c7bc1a16cf` (`docs(release): record v0.14.0 verification, pnpm proofs, and probe ledger`)',
      'the F3 fix-round-1 docs/pins commit named by subject only',
      'F3 fix round 1 (Atlas spec review at `e163a6cf6a2deea8abf28ffabebe19c7bc1a16cf`; 2 WARNINGs S1–S2, 0 CRITICAL',
      '10 changed, 1 added, 0 removed',
      '53 mixed array/string sites',
      '3 applied / 3 killed / 0 survivors',
      'from the round-0 snapshot `222,926 chars / 1,311 lines`',
      '`b04212b497c1cd2bba78ba963513918092557fab` (`docs(release): consolidate v0.14.0 release docs and current-release pins`)',
      'installed 0.14.0',
      'lifecycle `[]`',
      'No peer dependency issues found',
      'rc25',
      'rc4',
      'rc30',
      '11 applied / 11 killed / 0 survivors',
      'P1 restore the pre-F2 README cron restriction line',
      'P11 duplicate the LIVE-CHECKLIST B4 pointer line',
      'hash-checked',
      '`7e1d013` (`fix(skills): use surrogate-safe truncation in error and summary previews`)',
      '`b4bf07d` (`feat(crons): allow integration targets on omnara_cron_triggers create/update`)',
      '`28a58e0` (`fix(crons): preserve own __proto__ settings keys and restore v0.13.0 release token record`)',
      '`c8b32bb` (`test(presentation): pin own __proto__ key preservation in presenter rawInput`)',
      'UNVERIFIED',
    ]) {
      expect(planTail, `v0.14.0 plan record must mention ${required}`).toContain(required);
    }
    expect(planTail).not.toMatch(/__[A-Z_]+__/u);
    expect(planTail).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planTail).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(plan.endsWith('\n')).toBe(true);
  });

  it('documents the v0.15.0 release across README, CHANGELOG, VERSIONING, LIVE-CHECKLIST, the plan log, and package metadata', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.optionalDependencies).toBeUndefined();

    const readmeBody = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const liveMetric = `${readmeBody.length.toLocaleString('en-US')} chars / ${readmeBody
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const v0140HistoricalMetric = '222,925 chars / 1,311 lines';
    const v0130HistoricalMetric = '215,688 chars / 1,285 lines';
    // Live current-tree README metric (re-pinned per release/U2 edit); the
    // historical v0.14.0 value ('222,925 chars / 1,311 lines') stays pinned in
    // the historical release/CHANGELOG assertions and in the v0.14.0 plan-record
    // assertion — never here.
    const currentReadmeMetric = '240,889 chars / 1,383 lines';
    expect(liveMetric, 'current live-tree README metric (re-pin per release)').toBe(
      currentReadmeMetric,
    );
    expect(liveMetric).not.toBe('231,928 chars / 1,347 lines');
    expect(liveMetric).not.toBe(v0140HistoricalMetric);
    expect(liveMetric).not.toBe(v0130HistoricalMetric);

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0150Start = changelog.indexOf('## [0.15.0]');
    const v0140Start = changelog.indexOf('## [0.14.0]');
    expect(v0150Start, 'CHANGELOG [0.15.0] entry').toBeGreaterThan(-1);
    expect(v0140Start, 'CHANGELOG [0.14.0] entry').toBeGreaterThan(v0150Start);
    expect(changelog).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    const entry = changelog.slice(v0150Start, v0140Start);
    expect(
      entry.split('42,775 serialized chars / 10,703 estimated tokens').length - 1,
      '0.15.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.15.0`**',
      '26 → 26 tools',
      '5 Core + 7 Advanced = 12 controls',
      "'https://api.omnara.com/v1'",
      "'https://app.omnara.com'",
      'Option A',
      '.volatile()',
      'readLiveConfigValue',
      'assertSecureUrls',
      'cordis.patch.yml',
      'src/client.ts` and `src/auth.ts` are unchanged',
      'Dirty-only `https:` validation mirroring `assertSecureUrl`',
      'Userinfo is accepted',
      'never blocks saving unrelated fields',
      '`{ op: \'unset\', path: [field] }`',
      '`allowInsecureHttp` stays **YAML-only**',
      '`src/index.ts:40` is now compiler-enforced',
      'cast removed',
      'config-level userinfo parity',
      'bundle defaults tied to `CONFIG_FALLBACKS`',
      '42,775 serialized chars / 10,703 estimated tokens',
      '4,031 chars / 65-char headroom',
      '272/272',
      'full suite **1241 tests across 36 files**',
      '**167 files** `dsh-omnara-0.15.0.tgz`',
      '`npm pack --dry-run` **167 files** `dsh-omnara-0.15.0.tgz`',
      '`rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned)',
      '**1241/1241 tests across 36 files**',
      '156 tracked LF files',
      'README metric at this v0.15.0 bump: `229,024 chars / 1,336 lines`',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '`v0.15.0` tag is applied post-merge',
      '`1.0.0` still waits on the full live checklist',
      'UNVERIFIED',
    ]) {
      expect(entry, `0.15.0 entry must mention ${required}`).toContain(required);
    }
    expect(entry).toMatch(/### Added/);
    expect(entry).toMatch(/### Changed/);
    expect(entry).toMatch(/### Verification/);
    expect(entry).not.toContain('still **25 tools**');
    expect(entry).not.toContain('this is **`0.14.1`**');
    expect(
      entry.split('**167 files** `dsh-omnara-0.15.0.tgz`').length - 1,
      '0.15.0 CHANGELOG bullets pin the 167-file pack',
    ).toBe(3);
    expect(entry).not.toContain('**163 files** `dsh-omnara-0.15.0.tgz`');

    expect(readme).toContain('**Version:** v0.17.0 — current release on this branch');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).not.toContain('**v0.15.0** is the current release');
    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).toContain('`package.json` is at `0.17.0`, the current minor release');
    expect(readme).not.toContain('**Version:** v0.14.0 — current release');
    expect(readme).toContain('## Shipped tools (26 of the planned 26)');
    expect(readme).toContain('### Exhaustive permission matrix (26 tools/actions × 4 modes)');
    for (const required of [
      '**5 Core + 7 Advanced = 12 controls**',
      '**12 `.volatile()` live fields**',
      '**10 strictly patch-only fields**',
      '| `apiBaseUrl` | `https://api.omnara.com/v1` | Omnara API base URL; must be `https:` unless `allowInsecureHttp` + loopback host; reload required. | live (volatile) |',
      '| `issuerUrl` | `https://app.omnara.com` | OAuth issuer; same HTTPS rule and origin match; reload required. | live (volatile) |',
      '**Option A schema/reload contract (`v0.15.0`):**',
      '`Object.freeze({ ...config, apiBaseUrl, issuerUrl })`',
      'validate dirty edits as absolute `https:` URLs',
      'userinfo is accepted, mirroring `assertSecureUrl`',
      'never blocks saving unrelated fields',
      '`allowInsecureHttp` is never exposed in the UI',
      "Reset restores `https://api.omnara.com/v1` / `https://app.omnara.com` via `{ op: 'unset', path: [field] }`",
      '**Total: 43,452 serialized chars → 10,872 estimated tokens**',
      '| Cron triggers | `omnara_cron_triggers` 634 | 634 |',
      '**1241 tests across 36 files**',
      '**167 files** `dsh-omnara-0.15.0.tgz`',
      '`v0.15.0` packs 167 files in `dsh-omnara-0.15.0.tgz`',
      '`v0.14.0` is the previous release, tagged on `main` at `7f86a35`',
      'ed2a2b716e580beaf868f05cb443e61bd055fd23',
      '**v0.15.0 Configure UI URL fields and reload behaviour (UNVERIFIED live):**',
      'plus config-level userinfo parity, are covered by `tests/ui-client.test.ts`, `tests/config-live.test.ts`, and `tests/scaffold.test.ts` only;',
      'a saved URL change persisting to `cordis.patch.yml`, taking effect on the next reload, the rendered fields in a real `dsh-web` page, and a YAML loopback `http://localhost` + `allowInsecureHttp: true` mock saving unrelated fields remain UNVERIFIED.',
      'pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned)',
    ]) {
      expect(readme, `README v0.15.0 release surface must contain ${required}`).toContain(required);
    }

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.15.0` is a **minor** release (not `0.14.1`/`1.0.0`)',
      '**v0.15.0 volatile-schema / reload-applied record:**',
      '**v0.15.0 tag and publish policy note:**',
      '**v0.15.0 current-release addendum:**',
      '**v0.15.0 publish addendum:**',
      'the bot never publishes',
      '`v0.14.0` is immutable and tagged on `main` at',
      '7f86a3541d79104e32fbd65101ec41d700dcc4c0',
      'ed2a2b716e580beaf868f05cb443e61bd055fd23',
      'patch-writable through the `dsh-web` Configure',
      'page while still taking effect only on reload',
      '`allowInsecureHttp` remains YAML-only',
      '`0.15.0` is unpublished at PR time with no GitHub Release and no `v0.15.0` tag on this branch',
      'Publish policy is unchanged',
      '`0.15.0` is the current minor release on branch `feat/v0.15.0-ui-urls`',
    ]) {
      expect(versioning, `VERSIONING v0.15.0 record must mention ${required}`).toContain(required);
    }

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
      'dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz',
      'inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`',
      '- [ ] Gate 1 v0.15.0 `dsh-web` Configure page Advanced `apiBaseUrl`/`issuerUrl` URL fields (`5 Core + 7 Advanced = 12` controls',
      '`43,452` serialized chars → `10,872` estimated tokens',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.15.0 record must mention ${required}`).toContain(required);
    }
    const unchecked = checklist.split(/\r?\n/u).filter((line) => line.startsWith('- [ ] '));
    expect(unchecked.length, 'LIVE-CHECKLIST unchecked items (all gates UNVERIFIED)').toBe(46);
    expect(checklist, 'no LIVE-CHECKLIST item may be pre-checked').not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);

    const planV0150Start = plan.indexOf('### v0.15.0 Minor Release — ');
    expect(planV0150Start, 'plan v0.15.0 record heading').toBeGreaterThan(-1);
    const planV0140Start = plan.indexOf('### v0.14.0 Minor Release — ');
    expect(planV0140Start, 'plan v0.14.0 record heading').toBeGreaterThan(-1);
    expect(planV0150Start, 'plan v0.15.0 record appends after the v0.14.0 record').toBeGreaterThan(planV0140Start);
    const planV0150 = plan.slice(planV0150Start);
    for (const required of [
      'feat/v0.15.0-ui-urls',
      'base v0.14.0 release `7f86a35`',
      'closing batch `U2` at base `9dd3ee8`',
      'Option A',
      'SettingsSchemaService',
      'SettingsForms',
      'dsh-omnara-v0.15.0-u1-settings-service-blocked.md',
      'current README metric after v0.15.0 edits: `229,024 chars / 1,336 lines`',
      '1241 tests across 36 files',
      '167 files',
      'dsh-omnara-0.15.0.tgz',
      '156 tracked LF files',
      '42,775 serialized chars / 10,703 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '44 unchecked / 0 checked',
      'manual proofs run at release time; not test-pinned',
      'truncateUtf8Bytes',
      'truncateToBytes',
      'v0.14.1',
      '`2457c5d` (`chore(release): bump version to 0.15.0`)',
      '`ccc16b3` (`feat(ui): expose apiBaseUrl and issuerUrl in Advanced Configure UI`)',
      '`5dc36b3` (`test(ui-client): pin es/zh reload hints and label live README metric`)',
      '`696b1b4` (`test(ui-client): loosen reload-hint regex and correct README metric comment`)',
      '`9dd3ee8` (`fix(ui): drop boot-snapshot cast and pin URL defaults/userinfo`)',
      '`5b84458053ef441c5402214998904bf9e6fec30b` (`docs(release): consolidate v0.15.0 release docs and current-release pins`)',
      'followed by the U2 fix-round-1 commit named by subject only (`test(docs-parity): pin the v0.15.0 UNVERIFIED-live test-coverage sentence`)',
      'U2 fix round 1 (Atlas spec review at `d28f1c1d535fc7614e1ea05c25d95f5491311105`; 1 SUGGESTION S1, 0 WARNING/CRITICAL',
      '2 applied / 2 killed / 0 survivors',
      'P13 rename the README `tests/config-live.test.ts` coverage sentence to `tests/config-livX.test.ts`',
      'P14 rewrite the README v0.15.0 UNVERIFIED tail sentence',
      'manual proofs run at release time; not test-pinned',
      'installed 0.15.0',
      'lifecycle `[]`',
      'No peer dependency issues found',
      'import.meta.resolve(\'dsh-omnara\')` → installed `dist/index.js`',
      'import.meta.resolve(\'dsh-omnara/client\')` → installed `dist/ui/client.js`',
      '12 applied / 12 killed / 0 survivors',
      'P1 revert README `5 Core + 7 Advanced = 12 controls` to `5 Core + 5 Advanced = 10 controls`',
      'P12 rewrite the U1-authored README userinfo sentence',
      'hash-checked',
      'README U1-authored sections re-verified, not rewritten (U1 spec-review S3 handoff)',
      'UNVERIFIED',
    ]) {
      expect(planV0150, `v0.15.0 plan record must mention ${required}`).toContain(required);
    }
    expect(planV0150).not.toMatch(/__[A-Z_]+__/u);
    expect(planV0150).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planV0150).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(plan.endsWith('\n')).toBe(true);
  });


  it('documents the v0.15.1 patch release (timeline boundary 0 descriptions) across README, CHANGELOG, VERSIONING, LIVE-CHECKLIST, the plan log, and package metadata', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.optionalDependencies).toBeUndefined();

    const readmeBody = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const liveMetric = `${readmeBody.length.toLocaleString('en-US')} chars / ${readmeBody
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const currentReadmeMetric = '240,889 chars / 1,383 lines';
    expect(liveMetric, 'current live-tree README metric (re-pin per release)').toBe(
      currentReadmeMetric,
    );
    expect(liveMetric).not.toBe('231,928 chars / 1,347 lines');
    expect(liveMetric).not.toBe('229,024 chars / 1,336 lines');
    expect(liveMetric).not.toBe('222,925 chars / 1,311 lines');

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0151Start = changelog.indexOf('## [0.15.1]');
    const v0150Start = changelog.indexOf('## [0.15.0]');
    expect(v0151Start, 'CHANGELOG [0.15.1] entry').toBeGreaterThan(-1);
    expect(v0150Start, 'CHANGELOG [0.15.0] entry').toBeGreaterThan(v0151Start);
    expect(changelog).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    expect(changelog).not.toMatch(/Future work is tracked here; `v0\.16\.0` is the current release\./);
    expect(changelog).not.toMatch(/Future work is tracked here; `v0\.15\.0` is the current release\./);
    const entry = changelog.slice(v0151Start, v0150Start);
    expect(
      entry.split('42,894 serialized chars / 10,733 estimated tokens').length - 1,
      '0.15.1 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.15.1`**',
      '26 → 26 tools',
      'zero runtime/behaviour change',
      'pass 0 for latest (turn_events also accepts omitting it)',
      'omit or pass 0 for newest turns',
      'before_sequence: 0',
      'before_turn_sequence: 0',
      'nothing strips falsy `0`. **SDK documentation (`@omnara/sdk@0.1.67`):**',
      '"chronological within the page"',
      'ordered chronologically within the page',
      'these server-side latest/newest semantics and the within-page chronological ordering remain UNVERIFIED against `api.omnara.com`.',
      '42,894 serialized chars / 10,733 estimated tokens',
      '4,031 chars',
      '`dsh-omnara-0.15.1.tgz`',
      'README metric at this v0.15.1 bump: `231,928 chars / 1,347 lines`',
      'full suite **1243 tests across 36 files**',
      'manual proofs run at release time; not test-pinned',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'UNVERIFIED',
    ]) {
      expect(entry, `0.15.1 entry must mention ${required}`).toContain(required);
    }
    expect(entry).toMatch(/### Fixed/);
    expect(entry).toMatch(/### Changed/);
    expect(entry).toMatch(/### Verification/);
    expect(entry).not.toContain('this is **`0.16.0`**');
    expect(entry).not.toContain('this is **`0.14.1`**');
    expect(entry).not.toContain('nothing strips falsy `0`. `@omnara/sdk@0.1.67` documents');
    expect(
      changelog.slice(v0150Start, changelog.indexOf('## [0.14.0]')),
      'CHANGELOG [0.15.0] entry stays verbatim',
    ).toContain('README metric at this v0.15.0 bump: `229,024 chars / 1,336 lines`');

    expect(readme).toContain('**Version:** v0.17.0 — current release on this branch');
    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).toContain('`package.json` is at `0.17.0`, the current minor release');
    expect(readme).not.toContain('**v0.15.0** is the current release');
    expect(readme).not.toContain('**Version:** v0.15.0 — current release on this branch');
    expect(readme).not.toContain('`package.json` is at `0.15.0`, the current minor release');
    expect(readme).toContain(
      'Previous release `v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; unpublished on npm at PR time with no GitHub Release);',
    );
    for (const required of [
      '| `v0.15.1` | `v0.15.1` @ `a8304bf` | Previous patch release, tagged on `main` at `a8304bf` (unpublished on npm, no GitHub Release): `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` descriptions now document `0` = latest/newest; zero runtime change; still 26 tools; `0.15.0` → `0.15.1`. |',
      '| `v0.15.0` | `v0.15.0` @ `890520f` | Previous minor release (unpublished on npm, no GitHub Release):',
      '| Timeline, watch & wait | `omnara_read_timeline` 675, `omnara_watch_agent` 774, `omnara_wait_for_update` 180 | 1,629 |',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens** — sum of per-tool `ceil(chars / 4)`; family totals sum to the same 10,872.',
      'and first-turn tool prompt tokens move to 43,452 chars / 10,872 estimated tokens.',
      'measured at 43,452 serialized chars / 10,872 estimated tokens',
      '- `v0.15.1` is the previous release, tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; patch: `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` parameter descriptions now state that `0` means the latest/newest page',
      '- `v0.15.0` is the previous release, tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; minor:',
      '- **v0.15.1 timeline boundary `0` description fix (UNVERIFIED live):**',
      'the server-side latest/newest page semantics and the within-page chronological ordering come from the `@omnara/sdk@0.1.67` type docs and remain UNVERIFIED against `api.omnara.com`.',
      '**1243 tests across 36 files**',
      '**167 files** `dsh-omnara-0.15.1.tgz`',
      '`v0.15.1` packs 167 files in `dsh-omnara-0.15.1.tgz`',
      'This is **v0.17.0**, current release on this branch',
      '**dsh compatibility (v0.17.0):**',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      'pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned)',
    ]) {
      expect(readme, `README v0.15.1 release surface must contain ${required}`).toContain(required);
    }
    expect(readme).toContain('**1241 tests across 36 files**');
    expect(readme).toContain('**42,775 / 10,703** prompt tokens');

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.15.1` is a **patch** release (not `0.16.0`/`1.0.0`)',
      '**v0.15.1 timeline boundary description record:**',
      '**v0.15.1 tag and publish policy note:**',
      '**v0.15.1 current-release addendum:**',
      '**v0.15.1 publish addendum:**',
      '`v0.15.0` is immutable and tagged on `main` at',
      '890520f245430a78fba70f1b8b14750c2ab9c0e8',
      'fd887e68b27a4ce54637b570319dac2584fa25b3',
      '`0.15.1` is unpublished at PR time with no GitHub Release and no `v0.15.1` tag on this branch',
      '`0.15.1` is the current patch release on branch `fix/v0.15.1-timeline-before-docs`',
      '42,894` chars / `10,733` estimated tokens',
      'B4 remains blocked on `@omnara/sdk@0.1.67`',
    ]) {
      expect(versioning, `VERSIONING v0.15.1 record must mention ${required}`).toContain(required);
    }
    expect(versioning).toContain('Likewise `0.15.0` is a **minor** release (not `0.14.1`/`1.0.0`)');
    expect(versioning).toContain('42,775` chars / `10,703` estimated tokens');

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
      'dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz',
      'inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`',
      '`43,452` serialized chars → `10,872` estimated tokens',
      'comparison to `43,452`/`10,872`',
      'v0.13.0, v0.14.0, v0.15.0, v0.15.1, v0.16.0, or v0.17.0 releases; no publish automation is added.',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.15.1 record must mention ${required}`).toContain(required);
    }
    expect(checklist).not.toContain('dsh-omnara-0.15.0.tgz');
    const unchecked = checklist.split(/\r?\n/u).filter((line) => line.startsWith('- [ ] '));
    expect(unchecked.length, 'LIVE-CHECKLIST unchecked items (all gates UNVERIFIED)').toBe(46);
    expect(checklist, 'no LIVE-CHECKLIST item may be pre-checked').not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);

    const timelineSrc = readFileSync(join(repoRoot, 'src/tools/timeline.ts'), 'utf8');
    expect(timelineSrc).toContain(
      'Exclusive boundary: older events before this sequence (chronological within page); pass 0 for latest; filtered reads and messages default to the newest page when omitted; events, turn_events, and messages views only.',
    );
    expect(timelineSrc).toContain(
      'Exclusive turn-sequence boundary: older turns before this sequence; omit or pass 0 for newest turns; turns view only.',
    );
    expect(timelineSrc).not.toContain(
      'Exclusive boundary: older events before this sequence; events and turn_events views only.',
    );
    expect(timelineSrc).not.toContain(
      'Exclusive turn-sequence boundary: older turns before this sequence; turns view only.',
    );

    const planV0151Start = plan.indexOf('### v0.15.1 Patch Release — ');
    expect(planV0151Start, 'plan v0.15.1 record heading').toBeGreaterThan(-1);
    const planV0150Start = plan.indexOf('### v0.15.0 Minor Release — ');
    expect(planV0151Start, 'plan v0.15.1 record appends after the v0.15.0 record').toBeGreaterThan(planV0150Start);
    const planV0151 = plan.slice(planV0151Start);
    for (const required of [
      'fix/v0.15.1-timeline-before-docs',
      'base v0.15.0 release `890520f`',
      '890520f245430a78fba70f1b8b14750c2ab9c0e8',
      'current README metric after v0.15.1 edits: `231,928 chars / 1,347 lines`',
      '1243 tests across 36 files',
      '167 files',
      'dsh-omnara-0.15.1.tgz',
      '156 tracked LF files',
      '42,894 serialized chars / 10,733 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '44 unchecked / 0 checked',
      'manual proofs run at release time; not test-pinned',
      'pass 0 for latest',
      'omit or pass 0 for newest turns',
      'killed, 0 survivors',
      'installed 0.15.1',
      'lifecycle `[]`',
      'No peer dependency issues found',
      'UNVERIFIED',
    ]) {
      expect(planV0151, `v0.15.1 plan record must mention ${required}`).toContain(required);
    }
    expect(planV0151).not.toMatch(/__[A-Z_]+__/u);
    expect(planV0151).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planV0151).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(plan.endsWith('\n')).toBe(true);
  });

  it('documents the v0.16.0 and v0.17.0 minor releases across README, CHANGELOG, VERSIONING, LIVE-CHECKLIST, the plan log, and package metadata', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<string, any>;
    const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(pkg.version).toBe('0.17.0');
    expect(lock.version).toBe('0.17.0');
    expect(lock.packages?.['']?.version).toBe('0.17.0');
    expect(pkg.engines).toEqual({ node: '>=22', dsh: '^0.2.2-rc.5 || ^0.3.0-rc.4' });
    expect(pkg.dependencies).toEqual({ '@omnara/sdk': '0.1.67' });
    expect(pkg.optionalDependencies).toBeUndefined();

    const readmeBody = readme.endsWith('\n') ? readme.slice(0, -1) : readme;
    const liveMetric = `${readmeBody.length.toLocaleString('en-US')} chars / ${readmeBody
      .split(/\r?\n/u)
      .length.toLocaleString('en-US')} lines`;
    const currentReadmeMetric = '240,889 chars / 1,383 lines';
    expect(liveMetric, 'current live-tree README metric (re-pin per release)').toBe(
      currentReadmeMetric,
    );
    expect(liveMetric).not.toBe('231,928 chars / 1,347 lines');
    expect(liveMetric).not.toBe('229,024 chars / 1,336 lines');
    expect(liveMetric).not.toBe('222,925 chars / 1,311 lines');

    const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const v0170Start = changelog.indexOf('## [0.17.0] - 2026-12-30');
    const v0160Start = changelog.indexOf('## [0.16.0] - 2026-12-30');
    const v0151Start = changelog.indexOf('## [0.15.1]');
    expect(v0170Start, 'CHANGELOG [0.17.0] entry').toBeGreaterThan(-1);
    expect(v0160Start, 'CHANGELOG [0.16.0] entry').toBeGreaterThan(v0170Start);
    expect(v0151Start, 'CHANGELOG [0.15.1] entry').toBeGreaterThan(v0160Start);
    expect(changelog).toMatch(/Future work is tracked here; `v0\.17\.0` is the current release\./);
    expect(changelog).not.toMatch(/Future work is tracked here; `v0\.16\.0` is the current release\./);
    expect(changelog).not.toMatch(/Future work is tracked here; `v0\.15\.1` is the current release\./);
    const entry = changelog.slice(v0160Start, v0151Start);
    expect(
      entry.split('43,368 serialized chars / 10,851 estimated tokens').length - 1,
      '0.16.0 entry repeats the pinned token sentence exactly twice',
    ).toBe(2);
    for (const required of [
      'Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules',
      'this is **`0.16.0`**',
      '26 → 26 tools',
      "`view: 'messages'`",
      'eventKinds',
      'contains',
      '1–200 characters',
      'already-redacted projected `event.text`',
      'only when `includeReasoning: true`',
      'single-request fast path',
      'MAX_SCAN_PAGES = 10',
      'MAX_SCAN_EVENTS = 500',
      'MAX_EVENTS_PER_SCAN_PAGE = 100',
      'latestOverallSequence',
      'scannedEvents',
      'scannedPages',
      'stopReason',
      'cursor_stalled',
      'nextBeforeSequence',
      'nextAfterSequence: null',
      'Showing <M> (scanned <K> events across <P> page(s)',
      'single matched event renders its full text',
      'dropEventReasoning',
      'shrinkTimelineEventToFit',
      '43,368 serialized chars / 10,851 estimated tokens',
      '2,700 chars / 675 estimated tokens',
      'Timeline, watch & wait` family 1,629',
      '4,031 chars',
      '`dsh-omnara-0.16.0.tgz`',
      'README metric at this v0.16.0 bump: `237,141 chars / 1,369 lines`',
      'full suite **1333 tests across 37 files**',
      'manual proofs run at release time; not test-pinned',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '45 unchecked / 0 checked',
      'UNVERIFIED',
    ]) {
      expect(entry, `0.16.0 entry must mention ${required}`).toContain(required);
    }
    expect(entry).toMatch(/### Added/);
    expect(entry).toMatch(/### Changed/);
    expect(entry).toMatch(/### Verification/);
    expect(entry).not.toContain('this is **`0.15.2`**');
    expect(entry).not.toContain('1.0.0` is released');
    expect(
      changelog.slice(v0151Start, changelog.indexOf('## [0.15.0]')),
      'CHANGELOG [0.15.1] entry stays verbatim',
    ).toContain('README metric at this v0.15.1 bump: `231,928 chars / 1,347 lines`');

    expect(readme).toContain('**Version:** v0.17.0 — current release on this branch');
    expect(readme).toContain('**v0.17.0** is the current release');
    expect(readme).toContain('`package.json` is at `0.17.0`, the current minor release');
    expect(readme).not.toContain('**v0.16.0** is the current release');
    expect(readme).not.toContain('**v0.15.1** is the current release');
    expect(readme).not.toContain('**Version:** v0.15.1 — current release on this branch');
    expect(readme).toContain(
      'Previous release `v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets);',
    );
    expect(readme).toContain(
      'Previous release `v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; unpublished on npm at PR time with no GitHub Release);',
    );
    for (const required of [
      '| `v0.16.0` | `v0.16.0` @ `326be5f` | Previous minor release at `326be5f` (npm `latest`, published 2026-12-30T06:18:20Z; GitHub Release `v0.16.0`, no assets): `view: \'messages\'`, `eventKinds`/`contains` filters, bounded 10-page/500-event scan; unfiltered reads single-request; 26 tools; `0.15.1` → `0.16.0`. |',
      '| `v0.15.1` | `v0.15.1` @ `a8304bf` | Previous patch release, tagged on `main` at `a8304bf` (unpublished on npm, no GitHub Release):',
      '| Timeline, watch & wait | `omnara_read_timeline` 675, `omnara_watch_agent` 774, `omnara_wait_for_update` 180 | 1,629 |',
      '**Total: 43,452 serialized chars → 10,872 estimated tokens** — sum of per-tool `ceil(chars / 4)`; family totals sum to the same 10,872.',
      'and first-turn tool prompt tokens move to 43,452 chars / 10,872 estimated tokens.',
      'measured at 43,452 serialized chars / 10,872 estimated tokens',
      '`view: \'messages\'` is a conversation preset (`agent_input` + `model_output`): with neither `beforeSequence` nor `afterSequence` it scans backward from the newest page (`before_sequence: 0`), so `limit: 1` returns the latest conversation message in one call',
      'an explicit `eventKinds` with `messages` is rejected (`use the events view for custom eventKinds`)',
      'Optional `eventKinds` (unique `agent_input`/`model_output`/`tool_result`/`context_checkpoint` values; `events`/`turn_events` only) and `contains` (1–200 characters after trimming, case-insensitive; `events`/`turn_events`/`messages` only) filter reads pre-network validated, with non-echoing rejections re-raised as `OmnaraInvalidArgumentError`.',
      '`contains` is matched only against already-redacted projected event text (`projectAgentEvent()` runs `redactSecrets()` before matching) and against `reasoning` only when `includeReasoning: true`',
      'clipped to 64 characters on a surrogate-safe boundary',
      'Filtered reads run one bounded client-side multi-page scan: at most `10` pages, `500` raw events, and `100` events per page, under the shared `30,000 ms` read deadline, aborting before and after each fetch; a non-advancing, repeated, or empty-but-advertised cursor stops with `stopReason: \'cursor_stalled\'`.',
      'Scan metadata: `latestOverallSequence` (unknown → `null`), `scannedEvents`, `scannedPages`, `partial`, and `stopReason` (`limit_reached`, `end_of_log`, `scan_cap`, `timeout_budget`, `byte_budget`, `cursor_stalled`), with gap-free continuation cursors (`nextBeforeSequence`/`nextAfterSequence`; forward `end_of_log` reports `nextAfterSequence: null`); matched events stay chronological (newest last).',
      'Unfiltered `events`/`turn_events` reads keep the single-request fast path (one SDK call, the same output fields, no scan metadata).',
      'The filtered render leads with `Latest overall seq: <N>` (when known), `Showing <M> (scanned <K> events across <P> page(s)[, partial — continue with beforeSequence/afterSequence <C>])`, and `Filter: …`; a single matched event renders its full text bounded by `maxEventTextBytes`, mirroring the unfiltered single-event render.',
      '- `v0.16.0` is the previous release, tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets;',
      'minor: `omnara_read_timeline` gains `view: \'messages\'`, optional `eventKinds`/`contains` filters, and a bounded client-side multi-page scan capped at `10` pages / `500` events / `100` events per page with honest `stopReason` values and gap-free continuation cursors;',
      '`contains` is 1–200 trimmed characters and is matched only against already-redacted projected text (`reasoning` only with `includeReasoning: true`); unfiltered `events`/`turn_events` reads keep the single-request fast path; a single matched event renders its full text; still 26 tools, no `/omnara` command or config/permission change; `0.15.1` → `0.16.0`;',
      '**1333 tests across 37 files**',
      '**171 files** `dsh-omnara-0.16.0.tgz`',
      '`v0.16.0` packs 171 files in `dsh-omnara-0.16.0.tgz`',
      'and `v0.17.0` packs 171 files in `dsh-omnara-0.17.0.tgz`',
      'This is **v0.17.0**, current release on this branch',
      '**dsh compatibility (v0.17.0):**',
      '- **v0.16.0 `view: \'messages\'`, `eventKinds`/`contains` filters, and bounded multi-page scan (UNVERIFIED live):**',
      'anchor',
    ]) {
      if (required === 'anchor') {
        expect(readme, 'README v0.16.0 UNVERIFIED bullet').toContain(
          'true server-side latest-page ordering for `before_sequence: 0`, `contains` matching against server-shaped redacted projected text, rendered filtered cards, and the single-match full-text render remain UNVERIFIED against `api.omnara.com` and a live `dsh` host.',
        );
        continue;
      }
      expect(readme, `README v0.16.0 release surface must contain ${required}`).toContain(required);
    }
    expect(readme).toContain('**1243 tests across 36 files**');
    expect(readme).toContain('**42,894 / 10,733** prompt tokens');

    const versioning = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.16.0` is a **minor** release (not `0.15.2`/`1.0.0`)',
      '**v0.16.0 secret-oracle and scan-bound record:**',
      '**v0.16.0 tag and publish policy note:**',
      '**v0.16.0 current-release addendum:**',
      '**v0.16.0 publish addendum:**',
      '`v0.15.1` is immutable and tagged on `main` at',
      'a8304bf459de5d8cb4267f253618bdcb208e2507',
      '0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f',
      '`0.16.0` is unpublished at PR time with no GitHub Release and no `v0.16.0` tag on this branch',
      '`0.16.0` is the current minor release on branch `feat/v0.16.0-timeline-option-a`',
      '43,368` chars / `10,851` estimated tokens',
      'B4 remains blocked on `@omnara/sdk@0.1.67`',
      'the bot does not publish',
    ]) {
      expect(versioning, `VERSIONING v0.16.0 record must mention ${required}`).toContain(required);
    }
    expect(versioning).toContain('Likewise `0.15.1` is a **patch** release (not `0.16.0`/`1.0.0`)');
    expect(versioning).toContain('42,894` chars / `10,733` estimated tokens');

    const checklist = readFileSync(join(repoRoot, 'docs/LIVE-CHECKLIST.md'), 'utf8');
    for (const required of [
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
      'dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz',
      'inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`',
      '`43,452` serialized chars → `10,872` estimated tokens',
      'comparison to `43,452`/`10,872`',
      'v0.9.0, v0.9.1, v0.9.2, v0.10.0, v0.11.0, v0.12.0, v0.12.1, v0.12.2, v0.13.0, v0.14.0, v0.15.0, v0.15.1, v0.16.0, or v0.17.0 releases; no publish automation is added.',
      '- [ ] Gate 2 v0.16.0 `omnara_read_timeline` `view: \'messages\'` / `eventKinds` / `contains` filters and the bounded multi-page scan against the real API (true server-side latest-page ordering for `before_sequence: 0` on `listEvents`/`listTurnEvents`, `contains` matching against server-shaped redacted projected text, rendered filtered cards with `Latest overall seq:`/`Showing …`/`Filter:` lines, and the single-match full-text render) UNVERIFIED',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.16.0 record must mention ${required}`).toContain(required);
    }
    expect(checklist).not.toContain('dsh-omnara-0.15.1.tgz');
    const unchecked = checklist.split(/\r?\n/u).filter((line) => line.startsWith('- [ ] '));
    expect(unchecked.length, 'LIVE-CHECKLIST unchecked items (all gates UNVERIFIED)').toBe(46);
    expect(checklist, 'no LIVE-CHECKLIST item may be pre-checked').not.toMatch(/^\s*- \[[xX]\]/m);
    expect(checklist.match(/tests\/sdk-drift\.test\.ts/g) ?? []).toHaveLength(1);
    expect(checklist.match(/B4_MEDIA_REF_GATE/g) ?? []).toHaveLength(1);

    const timelineSrc = readFileSync(join(repoRoot, 'src/tools/timeline.ts'), 'utf8');
    for (const required of [
      "['events', 'messages', 'turns', 'turn_events', 'event', 'trace']",
      'filtered reads and messages default to the newest page when omitted; events, turn_events, and messages views only.',
      "Unique event kinds to match; events/turn_events only; rejected with messages.",
      '1-200 char case-insensitive match on redacted text/reasoning; events/turn_events/messages only.',
    ]) {
      expect(timelineSrc, `timeline.ts must keep ${required}`).toContain(required);
    }
    const filterSrc = readFileSync(join(repoRoot, 'src/tools/timeline-filter.ts'), 'utf8');
    for (const required of [
      'export const MAX_SCAN_PAGES = 10;',
      'export const MAX_SCAN_EVENTS = 500;',
      'export const MAX_EVENTS_PER_SCAN_PAGE = 100;',
      'export const MAX_CONTAINS_LENGTH = 200;',
      "export const MESSAGE_EVENT_KINDS = ['agent_input', 'model_output'] as const;",
      'SECURITY CONTRACT',
      'already-redacted `event.text` — and `event.reasoning` ONLY when',
    ]) {
      expect(filterSrc, `timeline-filter.ts must keep ${required}`).toContain(required);
    }

    const planV0160Start = plan.indexOf('### v0.16.0 Minor Release — ');
    expect(planV0160Start, 'plan v0.16.0 record heading').toBeGreaterThan(-1);
    const planV0151Start = plan.indexOf('### v0.15.1 Patch Release — ');
    expect(planV0160Start, 'plan v0.16.0 record appends after the v0.15.1 record').toBeGreaterThan(planV0151Start);
    const planV0160 = plan.slice(planV0160Start);
    for (const required of [
      'feat/v0.16.0-timeline-option-a',
      'base v0.15.1 release `a8304bf`',
      'base `f1b3278611ec4c369bd7f4fc43b116880999f783`',
      '`0039d4c` (`feat(timeline): add pure bounded scanner and redacted filter helpers`)',
      '`befa7b1` (`fix(timeline): keep newest events on backward page over-return`)',
      '`4edec90` (`fix(timeline): materialize messages preset, bound reasoning, byte trim, and forward end cursor`)',
      '`e2ff4f6` (`feat(timeline): add view messages, eventKinds, and redacted contains filters`)',
      '`d88c88f` (`test(timeline): pin messages forward scan and forward-partial render`)',
      '`f1b3278` (`fix(timeline): pin filtered byte cap and signal, fix beforeSequence docs, full single-match render`)',
      '`chore(release): bump version to 0.16.0`',
      '`docs(release): consolidate v0.16.0 release docs`',
      '`test(docs-parity): pin the v0.16.0 release record and move current-release pins`',
      'both closure reviews `[]`',
      'T1 spec review S1–S3',
      'T1 quality review F1–F4 and F6 fixed in `4edec90`',
      'T2 spec review S1 (forward pins) fixed in `d88c88f`',
      'T2 quality review F1–F8',
      'F3 (Pan-approved full-text single-match render) folded into `f1b3278`',
      'current README metric after v0.16.0 edits: `237,141 chars / 1,369 lines`',
      '1333 tests across 37 files',
      '171 files',
      'dsh-omnara-0.16.0.tgz',
      '160 tracked LF files',
      '43,368 serialized chars / 10,851 estimated tokens',
      'B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)',
      '45 unchecked / 0 checked',
      'manual proofs run at release time; not test-pinned',
      '**18 applied / 18 killed, 0 survivors**',
      'killed, 0 survivors',
      'installed 0.16.0',
      'lifecycle `[]`',
      'No peer dependency issues found',
      '0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f',
      '8 remaining bare string',
      'truncateUtf8Bytes',
      'truncateToBytes',
      'external client spec',
      'v0.14.1',
      'UNVERIFIED',
    ]) {
      expect(planV0160, `v0.16.0 plan record must mention ${required}`).toContain(required);
    }
    expect(planV0160).not.toMatch(/__[A-Z_]+__/u);
    expect(planV0160).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planV0160).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(planV0160).not.toContain('PROBE_LEDGER_PENDING');
    expect(planV0160, 'plan record must not contain a doubled bullet lead-in').not.toMatch(
      /^- \*\*[^*\n]+\*\*:? - \*\*/mu,
    );
    expect(plan.endsWith('\n')).toBe(true);

    // v0.17.0 release record pins (current-release docs, VERSIONING, checklist, plan).
    const versioningForV0170 = readFileSync(join(repoRoot, 'VERSIONING.md'), 'utf8');
    for (const required of [
      'Likewise `0.17.0` is a **minor** release (not `0.16.2`/`1.0.0`)',
      'VERSIONING.md`:27',
      '`0.5.0` precedent',
      '**v0.17.0 tool-schema/wire and archived-list render record:**',
      '**v0.17.0 tag and publish policy note:**',
      '**v0.17.0 current-release addendum:**',
      '**v0.17.0 publish addendum:**',
      '`0.17.0` is the current minor release on branch `release/v0.17.0`',
      '`0.17.0` is unpublished at PR time with no GitHub Release',
      '`v0.16.0` is immutable and tagged on `main` at `326be5f`',
      '1b5cceeb4ac7cbc76a52064fd87094b19e362f86',
      'published to npm 2026-12-30T06:18:20Z as `latest`',
      'gitHead `326be5f`, 171 files',
      'GitHub Release `v0.16.0` (no assets)',
      '43,452` chars / `10,872` estimated tokens',
    ]) {
      expect(versioningForV0170, `VERSIONING v0.17.0 record must mention ${required}`).toContain(required);
    }
    expect(versioningForV0170).not.toContain('Likewise `0.17.0` is a **patch** release');

    for (const required of [
      '**Version:** v0.17.0 — current release on this branch',
      '**v0.17.0** is the current release',
      '`package.json` is at `0.17.0`, the current minor release',
      '| `v0.17.0` | `v0.17.0` @ post-merge (`main`) | Current minor release:',
      '- `v0.17.0` is the current release on this branch (annotated tag applied post-merge; minor:',
      '**v0.17.0 archived-list render and `activityState: "archived"` `include_archived` implication (UNVERIFIED live):**',
      '- Archived rows render the returned `archivedAt` timestamp in the list line',
      'This is **v0.17.0**, current release on this branch',
      '**dsh compatibility (v0.17.0):**',
      '**171 files** `dsh-omnara-0.17.0.tgz`',
      'and `v0.17.0` packs 171 files in `dsh-omnara-0.17.0.tgz`',
      '**1337 tests across 37 files**',
      '**43,452 / 10,872** prompt tokens',
      'README npm-latest/v0.16.0 tag/GitHub Release claims corrected',
    ]) {
      expect(readme, `README v0.17.0 release surface must mention ${required}`).toContain(required);
    }
    expect(readme).not.toContain('**Version:** v0.16.0 — current release');

    for (const required of [
      '- [ ] Gate 2 v0.17.0 `omnara_list_agents` `archivedAt` render and `activityState: "archived"` `include_archived: true` implication against the real API',
      'v0.9.0, v0.9.1, v0.9.2, v0.10.0, v0.11.0, v0.12.0, v0.12.1, v0.12.2, v0.13.0, v0.14.0, v0.15.0, v0.15.1, v0.16.0, or v0.17.0 releases; no publish automation is added.',
      '`npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts',
      'dsh-omnara-0.17.0.tgz',
    ]) {
      expect(checklist, `LIVE-CHECKLIST v0.17.0 record must mention ${required}`).toContain(required);
    }

    const planV0170Start = plan.indexOf('### v0.17.0 Minor Release — ');
    expect(planV0170Start, 'plan v0.17.0 record heading').toBeGreaterThan(planV0160Start);
    const ciReadmeV0170 = readFileSync(join(repoRoot, 'docs/ci/README.md'), 'utf8').replace(/\s+/gu, ' ');
    for (const required of [
      '`dsh-omnara@0.16.0` (gitHead `326be5f`, 171 files) was published 2026-12-30T06:18:20Z as `latest`',
      'GitHub Release `v0.16.0` (no assets)',
      '`0.17.0` is unpublished at PR time with no GitHub Release and no `v0.17.0` tag on this branch',
    ]) {
      expect(ciReadmeV0170, `docs/ci README v0.17.0 record must mention ${required}`).toContain(required);
    }

    const planV0170 = plan.slice(planV0170Start);
    for (const required of [
      'branch `release/v0.17.0`',
      'base v0.16.0 release `326be5f`',
      '`a2c39ef`',
      '`f2c64eb`',
      '`d717c39`',
      'VERSIONING.md`:27',
      '`0.5.0` precedent',
      '`chore(release): bump version to 0.17.0`',
      '1337 tests across 37 files',
      '171 files',
      'dsh-omnara-0.17.0.tgz',
      '160 tracked LF files',
      '43,452 serialized chars / 10,872 estimated tokens',
      '`omnara_list_agents` 1,963 chars / 491 estimated tokens',
      '**README metric after v0.17.0 edits:** `240,889 chars / 1,383 lines`',
      'max table row 323',
      'installed 0.17.0',
      'lifecycle `[]`',
      'No peer dependency issues found',
      '1b5cceeb4ac7cbc76a52064fd87094b19e362f86',
      '**17 applied / 17 killed, 0 survivors**',
      '46 unchecked / 0 checked',
      'UNVERIFIED',
    ]) {
      expect(planV0170, `v0.17.0 plan record must mention ${required}`).toContain(required);
    }
    expect(planV0170).not.toMatch(/__[A-Z_]+__/u);
    expect(planV0170).not.toMatch(/@@[A-Z_]+@@/u);
    expect(planV0170).not.toMatch(/VERIFY_|PROBE_PLACEHOLDER|PROBE_RESULT|HEAD_SHA/u);
    expect(planV0170, 'v0.17.0 plan record must not contain a doubled bullet lead-in').not.toMatch(
      /^- \*\*[^*\n]+\*\*:? - \*\*/mu,
    );
    expect(plan.endsWith('\n')).toBe(true);
  });
});
