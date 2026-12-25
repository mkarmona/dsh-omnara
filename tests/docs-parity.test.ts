import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '..');
const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
const plan = readFileSync(
  join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
  'utf8',
);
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

const EXPECTED_PERMISSION_CELL: Record<(typeof SHIPPED_TOOLS)[number], string> = {
  omnara_archive_agent: 'ask',
  omnara_artifact: 'allow',
  omnara_auth_status: 'allow',
  omnara_cancel_agent: 'ask',
  omnara_get_agent: 'allow',
  omnara_interactions: 'list: allow / resolve: ask',
  omnara_launch_agent: 'ask',
  omnara_list_agents: 'allow',
  omnara_list_projects: 'allow',
  omnara_list_resources: 'allow',
  omnara_login_poll: 'ask',
  omnara_login_start: 'ask',
  omnara_logout: 'ask',
  omnara_memory_files: 'list/read: allow / write/delete: ask',
  omnara_memory_stores: 'list/list_org/get: allow / create/update/delete: ask',
  omnara_read_timeline: 'allow',
  omnara_send_message: 'ask',
  omnara_wait_for_update: 'allow',
  omnara_watch_agent: 'status: allow / start/stop: ask',
};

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
    const installSection = readme.slice(
      readme.indexOf('## Install (use in dsh)'),
      readme.indexOf('## Development install'),
    );
    expect(installSection).toMatch(/first release \(\*\*v0\.1\.0\*\*\)/i);
    expect(installSection).toMatch(/not yet published to npm/i);
  });

  it('states the truthful live implementation status and exact 19-tool table in the README', () => {
    expect(readme).toMatch(
      /^\*\*Version:\*\* v0\.1\.0 — first release \(tagged on `main`\)\.$/m,
    );
    expect(readme).toMatch(/\*\*Status \(live on `main`\):\*\*/);
    expect(readme).toMatch(/This is the first release, \*\*v0\.1\.0\*\*/);
    expect(readme).toMatch(/not yet published to npm/i);
    expect(readme).toMatch(
      /Batch 0 .*Batch 1 .*Batch 2 .*Batch 3 .*Batch 4 .*Batch 4b .*merged on `main`/,
    );
    expect(readme).toMatch(/Batch 5 .*merged on `main` in PR #7/);
    expect(readme).toMatch(/Batch 6 .*merged on `main` in PR #8/);
    expect(readme).toMatch(/Batch 6 is merged on `main` in PR #8/);
    expect(readme).not.toMatch(/implemented in (?:this PR|PR #8)/i);
    expect(readme).not.toMatch(/Batch 6 .*not implemented/i);
    expect(readme).not.toMatch(/Not yet implemented[^\n]*wake bridge/i);
    expect(readme).toContain('## Shipped tools (19 of the planned 19)');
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
    for (const row of toolRows) {
      expect(row).toMatch(
        /^\| `omnara_[a-z_]+` \| (?:yes|no|list only|reads only) \| (?:allow|ask|list: allow \/ resolve: ask|list\/list_org\/get: allow \/ create\/update\/delete: ask|list\/read: allow \/ write\/delete: ask|status: allow \/ start\/stop: ask) \|/,
      );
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
      '| status: allow / start/stop: ask |',
    );
    expect(readmeRow('omnara_watch_agent')).toMatch(/notify/i);
    expect(readmeRow('omnara_watch_agent')).toMatch(/notifyEvents/i);
    expect(readmeRow('omnara_watch_agent')).toMatch(/default/i);
    expect(readmeRow('omnara_watch_agent')).toMatch(/retained cursor\/ring/i);
    expect(readmeRow('omnara_watch_agent')).toMatch(/explicit value to override/i);
    expect(readmeRow('omnara_watch_agent')).toMatch(/2 \* maxActiveStreams/);
    expect(readme).toMatch(/budget_too_small/);
    expect(readme).toMatch(/~480 bytes/);
    expect(readme).toMatch(/MAX_ERROR_TEXT_CHARS/);
    expect(readmeRow('omnara_wait_for_update')).toContain(
      'default and maximum `defaultWaitTimeoutMs`, 30,000 ms by default; host ceiling 120,000 ms',
    );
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

  it('keeps locale metadata aligned, advertises all shipped capability areas including memory and the opt-in wake bridge without push claims', () => {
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
    expect(description).toMatch(/wake bridge/i);
    expect(description).toMatch(/opt in|opt-in/i);
    expect(description).toMatch(/default off/i);
    expect(description).toMatch(/in-process dsh host agent/i);
    expect(description).toMatch(/followup or steer wakes an idle agent/i);
    expect(description).toMatch(/inject queues silent model-facing context/i);
    expect(description).toMatch(/never wakes an idle driver/i);
    expect(description).toMatch(/no daemon, webhook, or Apple APNs push/i);
    expect(description).toMatch(/suspended iPhone/i);
    expect(description).toMatch(/resume/i);
    expect(description).not.toMatch(/Batch 5|Batch 6/i);
    expect(description).not.toMatch(/sends? (?:push|APNs) notifications?/i);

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

  it('records the Batch 5 token measurement and verification honesty in the README', () => {
    expect(readme).toContain('## First-turn prompt token estimate (19 tools)');
    expect(readme).toMatch(/projectToolSchema/);
    expect(readme).toMatch(/chars\s*\/\s*4/);
    expect(readme).toMatch(/5,239/);
    expect(readme).toMatch(/20,929/);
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
    expect(readme).toMatch(/GitHub Actions CI workflow is not configured/i);
    const knownLimits = readme.slice(readme.indexOf('## Known limits and unverified items'));
    expect(knownLimits).toMatch(/First release \(v0\.1\.0\)/);
    expect(knownLimits).toMatch(/not yet published to npm/i);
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
    expect(section).toMatch(/no new tool|still 19 tools/i);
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
    expect(readme).toContain('`tests/wake-bridge.test.ts` (direct API/lifecycle, 15)');
    expect(readme).toContain(
      '`tests/wake-bridge-tool.test.ts` (watch/wait mapping/filter/debounce/rate-cap/dedupe/tagging/bounds/disarm/missing-agent/schemas/StreamHub producer, 38)',
    );
    expect(readme).toContain('`tests/wake-bridge-apply.test.ts` (apply `agent/disposed` adapter, 1)');
    expect(readme).toContain('`tests/permissions.test.ts` (notify gating)');
  });
});
