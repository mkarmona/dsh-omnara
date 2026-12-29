import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectToolSchema } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { mountPluginWithCordis } from './helpers/e2e-server.js';

const repoRoot = join(import.meta.dirname, '..');

describe('Batch 5 first-turn prompt token measurement for the 26-tool surface', () => {
  const EXPECTED_TOOLS: Record<string, { tokens: number; chars: number }> = {
    omnara_agent_backlog: { tokens: 426, chars: 1_703 },
    omnara_agent_config: { tokens: 391, chars: 1_561 },
    omnara_agent_profiles: { tokens: 797, chars: 3_188 },
    omnara_archive_agent: { tokens: 151, chars: 603 },
    omnara_artifact: { tokens: 385, chars: 1_537 },
    omnara_auth_status: { tokens: 62, chars: 248 },
    omnara_cancel_agent: { tokens: 197, chars: 785 },
    omnara_cron_triggers: { tokens: 634, chars: 2_534 },
    omnara_get_agent: { tokens: 335, chars: 1_340 },
    omnara_interactions: { tokens: 533, chars: 2_130 },
    omnara_launch_agent: { tokens: 1_009, chars: 4_036 },
    omnara_list_agents: { tokens: 470, chars: 1_879 },
    omnara_list_projects: { tokens: 129, chars: 514 },
    omnara_list_resources: { tokens: 633, chars: 2_531 },
    omnara_login_poll: { tokens: 98, chars: 389 },
    omnara_login_start: { tokens: 51, chars: 201 },
    omnara_logout: { tokens: 48, chars: 192 },
    omnara_memory_files: { tokens: 419, chars: 1_674 },
    omnara_memory_stores: { tokens: 387, chars: 1_548 },
    omnara_read_timeline: { tokens: 674, chars: 2_693 },
    omnara_send_message: { tokens: 684, chars: 2_736 },
    omnara_skills: { tokens: 506, chars: 2_023 },
    omnara_tokens: { tokens: 183, chars: 730 },
    omnara_usage: { tokens: 694, chars: 2_774 },
    omnara_wait_for_update: { tokens: 180, chars: 718 },
    omnara_watch_agent: { tokens: 774, chars: 3_094 },
  };
  const EXPECTED_FAMILY_TOTALS: Record<string, number> = {
    Auth: 259,
    'Projects & agents': 3_999,
    'Profiles & skills': 1_303,
    'Timeline, watch & wait': 1_628,
    'Interactions & artifact': 918,
    'Backlog & tokens': 609,
    Memory: 806,
    Usage: 694,
    'Cron triggers': 634,
  };
  const FAMILY_MEMBERS: Record<string, readonly string[]> = {
    Auth: ['omnara_auth_status', 'omnara_login_start', 'omnara_login_poll', 'omnara_logout'],
    'Projects & agents': [
      'omnara_list_projects',
      'omnara_list_resources',
      'omnara_list_agents',
      'omnara_get_agent',
      'omnara_launch_agent',
      'omnara_send_message',
      'omnara_cancel_agent',
      'omnara_archive_agent',
      'omnara_agent_config',
    ],
    'Profiles & skills': ['omnara_agent_profiles', 'omnara_skills'],
    'Timeline, watch & wait': [
      'omnara_read_timeline',
      'omnara_watch_agent',
      'omnara_wait_for_update',
    ],
    'Interactions & artifact': ['omnara_interactions', 'omnara_artifact'],
    'Backlog & tokens': ['omnara_agent_backlog', 'omnara_tokens'],
    Memory: ['omnara_memory_stores', 'omnara_memory_files'],
    Usage: ['omnara_usage'],
    'Cron triggers': ['omnara_cron_triggers'],
  };
  const EXPECTED_CHARS = 43_361;
  const EXPECTED_TOTAL_TOKENS = 10_850;
  const EXPECTED_CHARS_LABEL = EXPECTED_CHARS.toLocaleString('en-US');
  const EXPECTED_TOKENS_LABEL = EXPECTED_TOTAL_TOKENS.toLocaleString('en-US');
  const EXPECTED_TOTAL_SENTENCE = `**Total: ${EXPECTED_CHARS_LABEL} serialized chars → ${EXPECTED_TOKENS_LABEL} estimated tokens**`;
  const V080_TOTAL_SENTENCE = `**Total: 36,578 serialized chars → 9,154 estimated tokens**`;
  const PREVIOUS_TOTAL_SENTENCE = `**Total: 27,061 serialized chars → 6,774 estimated tokens**`;
  const OLDER_TOTAL_SENTENCE = `**Total: 22,759 serialized chars → 5,698 estimated tokens**`;

  it('projects model-facing schemas with projectToolSchema and pins the recorded README/plan total exactly', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      expect(mounted.tools.size).toBe(26);
      let totalChars = 0;
      let totalTokens = 0;
      for (const name of Object.keys(EXPECTED_TOOLS).sort()) {
        const tool = mounted.tools.get(name);
        expect(tool, name).toBeDefined();
        const projected = projectToolSchema(tool as ToolDefinition, true);
        expect(Object.keys(projected).sort()).toEqual(['description', 'name', 'parameters']);
        expect(projected['execute' as keyof typeof projected]).toBeUndefined();
        expect(projected['output' as keyof typeof projected]).toBeUndefined();
        expect(projected['presentCall' as keyof typeof projected]).toBeUndefined();
        expect(projected['presentResult' as keyof typeof projected]).toBeUndefined();
        const serialized = JSON.stringify({
          name: projected.name,
          description: projected.description,
          parameters: projected.parameters,
        });
        const chars = serialized.length;
        const tokens = Math.ceil(chars / 4);
        totalChars += chars;
        totalTokens += tokens;
        expect({ tokens, chars }, `${name} token/char budget`).toEqual(EXPECTED_TOOLS[name]);
      }
      expect(totalChars).toBe(EXPECTED_CHARS);
      expect(totalTokens).toBe(EXPECTED_TOTAL_TOKENS);
    } finally {
      await mounted.fiber.dispose();
    }

    expect(
      Object.values(EXPECTED_FAMILY_TOTALS).reduce((sum, value) => sum + value, 0),
    ).toBe(EXPECTED_TOTAL_TOKENS);

    const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8');
    expect(readme).toContain('## First-turn prompt token estimate (26 tools)');
    expect(readme).toMatch(/projectToolSchema/);
    expect(readme).toMatch(/chars\s*\/\s*4/);
    expect(readme).toMatch(/prompt token/i);
    expect(readme).toContain('pinned by `tests/tool-prompt-budget.test.ts`');
    expect(readme).toContain(EXPECTED_TOTAL_SENTENCE);

    // Pin every duplicate README total phrase individually so a half-updated
    // chars/tokens value in any one location fails without global-absence
    // assertions that would false-positive on historical totals.
    const readmeLines = readme.split(/\r?\n/u);
    const statusIndex = readmeLines.findIndex((line) =>
      line.startsWith('**Status (live on `main`):**'),
    );
    expect(statusIndex, 'README status line').toBeGreaterThan(-1);
    const statusParts = [readmeLines[statusIndex] ?? ''];
    for (let i = statusIndex + 1; i < readmeLines.length; i += 1) {
      const next = readmeLines[i] ?? '';
      if (next.trim() === '' || next.startsWith('**') || next.startsWith('- ')) break;
      statusParts.push(next);
    }
    const statusLine = statusParts.join(' ');
    expect(statusLine, 'README status line token total').toContain(
      `and first-turn tool prompt tokens move to ${EXPECTED_CHARS_LABEL} chars / ${EXPECTED_TOKENS_LABEL} estimated tokens.`,
    );
    const commandSection = readme.slice(
      readme.indexOf('When the host composes `@deepseek-ai/dsh-commands`'),
      readme.indexOf('## Opt-in reactive wake bridge'),
    );
    expect(commandSection, 'README /omnara command section').not.toBe('');
    expect(commandSection, 'README /omnara command section token total').toContain(
      `measured at ${EXPECTED_CHARS_LABEL} serialized chars / ${EXPECTED_TOKENS_LABEL} estimated tokens`,
    );
    const commandKnownLimitLine = readmeLines.find((line) =>
      line.startsWith('- **Optional `/omnara` command UI is only partially live-verified:**'),
    );
    expect(commandKnownLimitLine, 'README /omnara known-limit line').toBeDefined();
    expect(commandKnownLimitLine, 'README /omnara known-limit token total').toContain(
      `(still 26 tools; ${EXPECTED_CHARS_LABEL} serialized chars / ${EXPECTED_TOKENS_LABEL} estimated tokens)`,
    );
    expect(readme).toContain(`family totals sum to the same ${EXPECTED_TOKENS_LABEL}`);
    expect(readme).toContain(
      'lowering totals from 36,578/9,154 to 32,077/8,027',
    );

    const plan = readFileSync(
      join(repoRoot, 'docs/superpowers/plans/2026-12-24-dsh-omnara.md'),
      'utf8',
    );
    const logStart = plan.indexOf('### Batch 5 — PR #7');
    const logEnd = plan.indexOf('### Batch 6 (v2) — PR #8', logStart);
    expect(logStart, 'Batch 5 log heading').toBeGreaterThan(0);
    expect(logEnd, 'Batch 6 log heading').toBeGreaterThan(logStart);
    const batch5Log = plan.slice(logStart, logEnd);
    expect(batch5Log).toContain('`tests/tool-prompt-budget.test.ts`');

    // Every total sentence in the README and Batch 6 log must match the
    // computed total; the Batch 5 log keeps its historical measurement. A
    // stale duplicated sentence cannot hide behind toContain.
    const totalSentencePattern =
      /Total: [\d,]+ serialized chars → [\d,]+ estimated tokens/g;
    const expectedPlainTotal = EXPECTED_TOTAL_SENTENCE.replace(/\*\*/g, '');
    const readmeTotals = readme.match(totalSentencePattern) ?? [];
    expect(readmeTotals).toEqual([expectedPlainTotal]);
    const batch5Totals = batch5Log.match(totalSentencePattern) ?? [];
    expect(batch5Totals.length).toBeGreaterThan(0);
    for (const sentence of batch5Totals) {
      expect(sentence).toBe('Total: 19,817 serialized chars → 4,961 estimated tokens');
    }
    const batch6LogStart = plan.indexOf('### Batch 6 (v2) — PR #8', logEnd);
    expect(batch6LogStart, 'Batch 6 log heading').toBe(logEnd);
    const finalLogStart = plan.indexOf('### Final whole-branch review fixes');
    expect(finalLogStart, 'final review fixes log heading').toBeGreaterThan(batch6LogStart);
    const batch6Log = plan.slice(batch6LogStart, finalLogStart);
    const batch6Totals = batch6Log.match(totalSentencePattern) ?? [];
    expect(batch6Totals).toEqual(['Total: 20,845 serialized chars → 5,218 estimated tokens']);
    const v040LogStart = plan.indexOf('### v0.4.0 Minor Release — ');
    expect(v040LogStart).toBeGreaterThan(finalLogStart);
    const historicalFinalLog = plan.slice(finalLogStart, v040LogStart);
    const historicalTotals = historicalFinalLog.match(totalSentencePattern) ?? [];
    expect(historicalTotals.length).toBeGreaterThan(0);
    for (const sentence of historicalTotals) {
      expect(sentence).toBe('Total: 20,929 serialized chars → 5,239 estimated tokens');
    }
    const v040Log = plan.slice(v040LogStart, plan.indexOf('### v0.5.0 Minor Release — '));
    expect(v040Log).toContain('**Total: 22,251 serialized chars → 5,571 estimated tokens**');
    const v050LogStart = plan.indexOf('### v0.5.0 Minor Release — ');
    const v051LogStart = plan.indexOf('### v0.5.1 Patch Release — ');
    expect(v051LogStart).toBeGreaterThan(v050LogStart);
    const v050Log = plan.slice(v050LogStart, v051LogStart);
    expect(v050Log).toContain(OLDER_TOTAL_SENTENCE);
    const v060LogStart = plan.indexOf('### v0.6.0 Minor Release — ');
    expect(v060LogStart).toBeGreaterThan(v051LogStart);
    const v051Log = plan.slice(v051LogStart, v060LogStart);
    expect(v051Log).toContain(OLDER_TOTAL_SENTENCE);
    const v070LogStart = plan.indexOf('### v0.7.0 Minor Release — ');
    expect(v070LogStart).toBeGreaterThan(v060LogStart);
    const v060Log = plan.slice(v060LogStart, v070LogStart);
    expect(v060Log).toContain('**Total: 23,187 serialized chars → 5,805 estimated tokens**');
    const v080LogStart = plan.indexOf('### v0.8.0 Minor Release — ');
    expect(v080LogStart).toBeGreaterThan(v070LogStart);
    const v070Log = plan.slice(v070LogStart, v080LogStart);
    expect(v070Log).toContain(PREVIOUS_TOTAL_SENTENCE);
    const b1LogStart = plan.indexOf('### v0.9.0 Batch B1 — ');
    expect(b1LogStart, 'v0.9.0 B1 log heading').toBeGreaterThan(v080LogStart);
    const v080Log = plan.slice(v080LogStart, b1LogStart);
    expect(v080Log).toContain(V080_TOTAL_SENTENCE);
    const b1Log = plan.slice(b1LogStart);
    expect(b1Log).toContain('**Total: 32,077 serialized chars → 8,027 estimated tokens**');
    const v040Totals = v040Log.match(totalSentencePattern) ?? [];
    expect(v040Totals.length).toBeGreaterThan(0);
    for (const sentence of v040Totals) {
      expect(sentence).toBe('Total: 22,251 serialized chars → 5,571 estimated tokens');
    }

    const tokenSection = readme.slice(
      readme.indexOf('## First-turn prompt token estimate (26 tools)'),
      readme.indexOf('## Configuration'),
    );
    const readmeFamilyRows = tokenSection
      .split(/\r?\n/u)
      .filter((line) => /^\| [^|]+ \| .* \| [\d,]+ \|$/u.test(line));
    expect(
      readmeFamilyRows.map((line) => line.split('|')[1]?.trim()),
      'README token-family row count and order',
    ).toEqual(Object.keys(EXPECTED_FAMILY_TOTALS));
    for (const [family, total] of Object.entries(EXPECTED_FAMILY_TOTALS)) {
      const row = tokenSection
        .split(/\r?\n/u)
        .find((line) => line.startsWith(`| ${family} |`));
      expect(row, `README family row ${family}`).toBeDefined();
      const members = FAMILY_MEMBERS[family];
      expect(members, `README family members ${family}`).toBeDefined();
      const memberTokens = (members ?? []).map((name) => {
        const expected = EXPECTED_TOOLS[name];
        expect(expected, `README family member ${name}`).toBeDefined();
        return `\`${name}\` ${expected?.tokens ?? 0}`;
      });
      expect(
        (members ?? []).reduce(
          (sum, name) => sum + (EXPECTED_TOOLS[name]?.tokens ?? 0),
          0,
        ),
        `README family member token sum ${family}`,
      ).toBe(total);
      expect(row, `README family row ${family}`).toBe(
        `| ${family} | ${memberTokens.join(', ')} | ${total.toLocaleString('en-US')} |`,
      );
    }
    expect(tokenSection, 'README token section stays compact (family table only)').not.toMatch(
      /^\| `omnara_[a-z_]+` \| \d+ \| [\d,]+ \|$/mu,
    );
    expect(tokenSection).toContain(
      `**Total: ${EXPECTED_CHARS_LABEL} serialized chars → ${EXPECTED_TOKENS_LABEL} estimated tokens**`,
    );
  });

  it('preserves safety and behavioral cues in trimmed model-facing descriptions', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      const tool = (name: string): ToolDefinition => {
        const found = mounted.tools.get(name);
        expect(found, name).toBeDefined();
        return found as ToolDefinition;
      };
      const description = (name: string): string => tool(name).description;
      const prop = (name: string, key: string): string => {
        const properties = (tool(name).parameters as {
          properties?: Record<string, { description?: string }>;
        }).properties;
        return properties?.[key]?.description ?? '';
      };

      // Destructive/irreversible + approval language stays in the model-facing copy.
      for (const pattern of [/non-secret metadata/i, /never token values/i, /destructive/i, /irreversible/i, /ask-destructive/i]) {
        expect(description('omnara_tokens'), 'omnara_tokens destructive cue').toMatch(pattern);
      }
      for (const pattern of [/no local filesystem I\/O/i, /10,485,760|10 MiB/i, /before any API call/i, /destructive/i, /permanently/i, /approval/i, /ask-destructive/i, /ask-mutating/i, /preview/i, /binary/i, /digest/i]) {
        expect(description('omnara_memory_files'), 'omnara_memory_files safety cue').toMatch(pattern);
      }
      for (const pattern of [/destructive/i, /permanently/i, /approval/i, /ask-destructive/i, /ask-mutating/i, /paginated/i]) {
        expect(description('omnara_memory_stores'), 'omnara_memory_stores safety cue').toMatch(pattern);
      }
      expect(description('omnara_interactions')).toMatch(/subagents/i);
      expect(description('omnara_interactions')).toMatch(/gated mutation/i);
      expect(description('omnara_artifact')).toMatch(/timeline-derived/i);
      expect(description('omnara_artifact')).toMatch(/nothing is written to local files/i);
      expect(prop('omnara_artifact', 'action')).toMatch(/no global artifact list exists/i);
      expect(description('omnara_cron_triggers')).toMatch(/cron triggers/i);
      expect(description('omnara_cron_triggers')).toMatch(/bounded, redacted/i);
      expect(description('omnara_cron_triggers')).toMatch(/previews/i);
      expect(description('omnara_cron_triggers')).toMatch(/delete is permanent/i);
      expect(description('omnara_cron_triggers')).not.toMatch(/allowCronDeleteWithoutAsk|allowArchiveWithoutAsk/i);
      expect(prop('omnara_cron_triggers', 'name')).toMatch(/1-200/);
      expect(prop('omnara_cron_triggers', 'name')).toMatch(/1-64/);
      expect(prop('omnara_cron_triggers', 'cronTriggerId')).toMatch(/get\/update\/delete\/run/i);
      expect(prop('omnara_cron_triggers', 'cron')).toMatch(/9-256/);
      expect(prop('omnara_cron_triggers', 'timezone')).toMatch(/64/);
      expect(prop('omnara_cron_triggers', 'messageTemplate')).toMatch(/65536/);
      expect(prop('omnara_cron_triggers', 'enabled')).toBe(
        'create/update: false pauses future firings (reversible); create default true; update preserves current.',
      );
      expect(prop('omnara_cron_triggers', 'settings')).toBe(
        'create/update integration target: plain JSON object (max 65536 bytes); pair with integrationId.',
      );
      expect(prop('omnara_cron_triggers', 'deliveryMode')).toMatch(/omitted on update preserves/i);
      expect(prop('omnara_cron_triggers', 'idempotencyKey')).toMatch(/create\/run only/i);


      // omnara_agent_config keeps its return-field cue within the token budget.
      for (const pattern of [
        /without restarting its conversation/i,
        /YAML\/JSON source/i,
        /optimistic concurrency/i,
        /returns new config\/input\/event IDs/i,
        /409\/422 diagnostics preserved/i,
      ]) {
        expect(description('omnara_agent_config'), 'omnara_agent_config return cue').toMatch(
          pattern,
        );
      }

      // Anti-sleep watch/wait guidance and idempotency reuse remain in launch/send.
      for (const name of ['omnara_launch_agent', 'omnara_send_message']) {
        expect(description(name), `${name} watch/notify guidance`).toMatch(/watch\/notify \+ wait/i);
        expect(description(name), `${name} anti-sleep cue`).toMatch(/sleep\/poll/i);
        expect(prop(name, 'idempotencyKey'), `${name} idempotency reuse`).toMatch(/same key|reuse/i);
      }

      // Wake defaults, rename note, and opt-in intermediate tool_use cues stay intact.
      const watch = 'omnara_watch_agent';
      expect(description(watch)).toMatch(/never wakes an idle driver/i);
      expect(description(watch)).toMatch(/By default notify wakes only on terminal model_output answers, interactions, and stream errors/i);
      expect(description(watch)).toMatch(/recovered tool failures do not wake unless opted in/i);
      expect(description(watch)).toMatch(/notifyEvents: \["tool_result_failed"\]/i);
      expect(prop(watch, 'notify')).toMatch(/default off/i);
      expect(prop(watch, 'notify')).toMatch(/inject.*followup.*steer/i);
      expect(prop(watch, 'notify')).toMatch(/silent model-facing context/i);
      expect(prop(watch, 'notify')).toMatch(/followup or steer wakes an idle agent/i);
      expect(prop(watch, 'notify')).toMatch(/background turn wake-ups/i);
      expect(prop(watch, 'notifyEvents')).toMatch(/default model_output, interaction, and stream_error/i);
      expect(prop(watch, 'notifyEvents')).toMatch(/former turn_error value was renamed to tool_result_failed/i);
      expect(prop(watch, 'notifyEvents')).toMatch(/tool_result_failed is opt-in for failed\/denied\/canceled/i);
      expect(prop(watch, 'includeIntermediateToolUse')).toMatch(/stop_reason "tool_use"/i);
      expect(prop(watch, 'includeIntermediateToolUse')).toMatch(/default false/i);

      // Bounds/limits and durable recovery hints remain.
      expect(description('omnara_read_timeline')).toMatch(/durable recovery/i);
      expect(prop('omnara_wait_for_update', 'timeoutMs')).toMatch(/1-30000/);
      expect(prop('omnara_wait_for_update', 'timeoutMs')).toMatch(/default 30000/);
      expect(prop('omnara_list_resources', 'projectId')).toMatch(/required for agent_profiles\/machines lists/);
      expect(prop('omnara_list_resources', 'projectId')).toMatch(/omnara_list_projects/);
    } finally {
      await mounted.fiber.dispose();
    }
  });

  it('pins the shortened shared parameter copy and discovery pointers across tools', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      const propDescription = (toolName: string, prop: string): string | undefined => {
        const tool = mounted.tools.get(toolName);
        expect(tool, toolName).toBeDefined();
        const properties = (
          tool as ToolDefinition
        ).parameters as { properties?: Record<string, { description?: string }> };
        return properties.properties?.[prop]?.description;
      };
      const orgText =
        'Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.';
      const projectText =
        'Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.';
      const cursorText = 'Cursor from nextCursor.';
      const limitText = '1-100, default 50.';
      for (const name of [
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_list_agents',
        'omnara_get_agent',
        'omnara_launch_agent',
        'omnara_send_message',
        'omnara_cancel_agent',
        'omnara_archive_agent',
        'omnara_read_timeline',
        'omnara_interactions',
        'omnara_artifact',
        'omnara_memory_stores',
        'omnara_memory_files',
        'omnara_agent_backlog',
        'omnara_agent_config',
        'omnara_agent_profiles',
        'omnara_skills',
        'omnara_cron_triggers',
        'omnara_usage',
      ]) {
        expect(propDescription(name, 'orgId'), `${name}.orgId`).toBe(orgText);
      }
      expect(propDescription('omnara_watch_agent', 'orgId')).toBe(
        'Org ID (org_...); start only. Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.',
      );
      for (const name of [
        'omnara_list_agents',
        'omnara_get_agent',
        'omnara_launch_agent',
        'omnara_send_message',
        'omnara_cancel_agent',
        'omnara_archive_agent',
        'omnara_read_timeline',
        'omnara_interactions',
        'omnara_artifact',
        'omnara_memory_stores',
        'omnara_memory_files',
        'omnara_agent_backlog',
        'omnara_agent_config',
        'omnara_agent_profiles',
        'omnara_skills',
        'omnara_cron_triggers',
        'omnara_usage',
      ]) {
        expect(propDescription(name, 'projectId'), `${name}.projectId`).toBe(projectText);
      }
      expect(propDescription('omnara_watch_agent', 'projectId')).toBe(
        'Project ID (proj_...); start only. Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.',
      );
      expect(propDescription('omnara_list_resources', 'projectId')).toBe(
        'Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; required for agent_profiles/machines lists; list via omnara_list_projects.',
      );
      for (const name of [
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_list_agents',
        'omnara_interactions',
        'omnara_memory_stores',
        'omnara_memory_files',
        'omnara_agent_backlog',
        'omnara_agent_profiles',
        'omnara_skills',
        'omnara_cron_triggers',
        'omnara_tokens',
      ]) {
        expect(propDescription(name, 'cursor'), `${name}.cursor`).toBe(cursorText);
        expect(propDescription(name, 'limit'), `${name}.limit`).toBe(limitText);
      }
      expect(propDescription('omnara_read_timeline', 'limit')).toBe('1-50, default 50.');
      expect(propDescription('omnara_artifact', 'limit')).toBe(
        '1-50 events, default 50; list_from_timeline only.',
      );
      expect(propDescription('omnara_launch_agent', 'profile')).toBe(
        'Agent profile ID (aprf_...) to launch; exclusive with config/configSource; list via omnara_list_resources agent_profiles.',
      );
      expect(propDescription('omnara_get_agent', 'agentId')).toBe(
        'Agent ID (agt_...); list with omnara_list_agents.',
      );
    } finally {
      await mounted.fiber.dispose();
    }
  });
});
