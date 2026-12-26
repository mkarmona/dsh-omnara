import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectToolSchema } from '@deepseek-ai/dsh-tools';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { mountPluginWithCordis } from './helpers/e2e-server.js';

const repoRoot = join(import.meta.dirname, '..');

describe('Batch 5 first-turn prompt token measurement for the 23-tool surface', () => {
  const EXPECTED_TOOLS: Record<string, { tokens: number; chars: number }> = {
    omnara_agent_backlog: { tokens: 539, chars: 2_155 },
    omnara_agent_config: { tokens: 478, chars: 1_909 },
    omnara_archive_agent: { tokens: 168, chars: 672 },
    omnara_artifact: { tokens: 426, chars: 1_703 },
    omnara_auth_status: { tokens: 76, chars: 304 },
    omnara_cancel_agent: { tokens: 220, chars: 879 },
    omnara_get_agent: { tokens: 381, chars: 1_523 },
    omnara_interactions: { tokens: 609, chars: 2_433 },
    omnara_launch_agent: { tokens: 818, chars: 3_270 },
    omnara_list_agents: { tokens: 465, chars: 1_857 },
    omnara_list_projects: { tokens: 155, chars: 617 },
    omnara_list_resources: { tokens: 713, chars: 2_851 },
    omnara_login_poll: { tokens: 104, chars: 414 },
    omnara_login_start: { tokens: 54, chars: 215 },
    omnara_logout: { tokens: 52, chars: 205 },
    omnara_memory_files: { tokens: 476, chars: 1_901 },
    omnara_memory_stores: { tokens: 442, chars: 1_765 },
    omnara_read_timeline: { tokens: 599, chars: 2_395 },
    omnara_send_message: { tokens: 440, chars: 1_759 },
    omnara_tokens: { tokens: 207, chars: 827 },
    omnara_usage: { tokens: 755, chars: 3_020 },
    omnara_wait_for_update: { tokens: 206, chars: 822 },
    omnara_watch_agent: { tokens: 771, chars: 3_082 },
  };
  const EXPECTED_FAMILY_TOTALS: Record<string, number> = {
    Auth: 286,
    'Projects & agents': 3_838,
    'Timeline, watch & wait': 1_576,
    'Interactions & artifact': 1_035,
    'Backlog & tokens': 746,
    Memory: 918,
    Usage: 755,
  };
  const EXPECTED_CHARS = 36_578;
  const EXPECTED_TOTAL_TOKENS = 9_154;
  const EXPECTED_TOTAL_SENTENCE = `**Total: 36,578 serialized chars → 9,154 estimated tokens**`;
  const PREVIOUS_TOTAL_SENTENCE = `**Total: 27,061 serialized chars → 6,774 estimated tokens**`;
  const OLDER_TOTAL_SENTENCE = `**Total: 22,759 serialized chars → 5,698 estimated tokens**`;

  it('projects model-facing schemas with projectToolSchema and pins the recorded README/plan total exactly', async () => {
    const mounted = await mountPluginWithCordis({
      apiBaseUrl: 'https://api.omnara.com/v1',
      issuerUrl: 'https://app.omnara.com',
    });
    try {
      expect(mounted.tools.size).toBe(23);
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
    expect(readme).toContain('## First-turn prompt token estimate (23 tools)');
    expect(readme).toMatch(/projectToolSchema/);
    expect(readme).toMatch(/chars\s*\/\s*4/);
    expect(readme).toMatch(/prompt token/i);
    expect(readme).toContain('pinned by `tests/tool-prompt-budget.test.ts`');
    expect(readme).toContain(EXPECTED_TOTAL_SENTENCE);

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
    const v080Log = plan.slice(v080LogStart);
    expect(v080Log).toContain(EXPECTED_TOTAL_SENTENCE);
    const v040Totals = v040Log.match(totalSentencePattern) ?? [];
    expect(v040Totals.length).toBeGreaterThan(0);
    for (const sentence of v040Totals) {
      expect(sentence).toBe('Total: 22,251 serialized chars → 5,571 estimated tokens');
    }

    const tokenSection = readme.slice(
      readme.indexOf('## First-turn prompt token estimate (23 tools)'),
      readme.indexOf('## Configuration'),
    );
    for (const [family, total] of Object.entries(EXPECTED_FAMILY_TOTALS)) {
      const row = tokenSection
        .split(/\r?\n/u)
        .find((line) => line.startsWith(`| ${family} |`));
      expect(row, `README family row ${family}`).toBeDefined();
      expect(row, `README family total ${family}`).toMatch(
        new RegExp(`\\| ${total.toLocaleString('en-US')} \\|$`),
      );
    }
    for (const [name, expected] of Object.entries(EXPECTED_TOOLS)) {
      const row = tokenSection
        .split(/\r?\n/u)
        .find((line) => line.startsWith(`| \`${name}\` |`));
      expect(row, `README token row for ${name}`).toBe(
        `| \`${name}\` | ${expected.tokens} | ${expected.chars.toLocaleString('en-US')} |`,
      );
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
        'Organization ID (org_...). Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.';
      const projectText =
        'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.';
      const cursorText = 'Opaque cursor from a previous nextCursor.';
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
        'omnara_usage',
      ]) {
        expect(propDescription(name, 'orgId'), `${name}.orgId`).toBe(orgText);
      }
      expect(propDescription('omnara_watch_agent', 'orgId')).toBe(
        'Organization ID (org_...); start action only. Overrides the /omnara use session default and defaultOrgId; else the session default, configured default, or the only visible organization.',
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
        'omnara_usage',
      ]) {
        expect(propDescription(name, 'projectId'), `${name}.projectId`).toBe(projectText);
      }
      expect(propDescription('omnara_watch_agent', 'projectId')).toBe(
        'Project ID (proj_...); start action only. Overrides the /omnara use session default and defaultProjectId; find one with omnara_list_projects.',
      );
      expect(propDescription('omnara_list_resources', 'projectId')).toBe(
        'Project ID (proj_...). Overrides the /omnara use session default and defaultProjectId; required for agent_profiles and machines lists; find one with omnara_list_projects.',
      );
      for (const name of [
        'omnara_list_projects',
        'omnara_list_resources',
        'omnara_list_agents',
        'omnara_interactions',
        'omnara_memory_stores',
        'omnara_memory_files',
        'omnara_agent_backlog',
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
        'Agent profile ID (aprf_...) to launch; mutually exclusive with config and configSource. List with omnara_list_resources resource "agent_profiles".',
      );
      expect(propDescription('omnara_get_agent', 'agentId')).toBe(
        'Agent ID (agt_...) to read; find one with omnara_list_agents.',
      );
    } finally {
      await mounted.fiber.dispose();
    }
  });
});
