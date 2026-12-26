#!/usr/bin/env node
/**
 * dsh-omnara manual live-smoke script (opt-in, manual-only).
 *
 * This helper lets a maintainer exercise a live Omnara account safely. It is
 * never run by `npm test`/`npm run verify`, is not wired into docs/ci or any CI
 * workflow, and is excluded from the npm package (scripts/ is not in the
 * package.json files whitelist). It has no hardcoded tokens or secrets: the API
 * key is read from OMNARA_API_KEY at runtime and every output/error is
 * redacted. The script never writes local files or credentials.
 *
 * Covers the v0.1.0–v0.8.0 tool paths: read-only auth/discovery/timeline/artifact,
 * timeline event/trace views, backlog list, token metadata list (never prints
 * token values), agent config get, org/project usage reports + org timeseries,
 * machine/pool get + connection check, project/agent interactions list, and a
 * bounded read-only SSE probe (`stream_deltas: false`). Mutating schedule/cancel
 * and interaction-resolution steps run only under --allow-mutations with
 * warnings and try/finally cleanup/manual hints.
 *
 * The SDK capability gate for B4 is intentionally not duplicated here;
 * tests/sdk-drift.test.ts is its single source of truth (avoid pin drift).
 *
 * Status: UNVERIFIED against the live Omnara API from this repository; only
 * the offline modes are covered by tests.
 */

const DEFAULT_API_URL = 'https://api.omnara.com/v1';
const REDACTION_MASK = '[REDACTED]';
const OMNARA_TOKEN_PATTERN = /omnara_(?:pat|org)_v1_[A-Za-z0-9._~+=\/%-]+/gi;
const BEARER_PATTERN = /\bBearer\s+(?:"[^"]*"|'[^']*'|["']?[^\s"',;)\[\]\\}<>]+)/gi;
const SSE_PROBE_TIMEOUT_MS = 1_000;
const SCHEDULE_DELAY_MS = 60 * 60 * 1_000;
const ephemeralSecrets = new Set();

/** @typedef {{ help: boolean, dryRun: boolean, live: boolean, allowMutations: boolean }} Flags */
/** @typedef {{ flags: Flags, unknown: string[] }} ParsedArgs */

/**
 * @param {unknown} value
 */
function registerSecret(value) {
  if (typeof value !== 'string' || value.trim().length === 0) return;
  ephemeralSecrets.add(value);
  const encoded = encodeURIComponent(value);
  if (encoded !== value) ephemeralSecrets.add(encoded);
}

/**
 * Mask bearer tokens, Omnara PAT/org keys, and the runtime API key.
 * @param {unknown} value
 * @returns {string}
 */
function redact(value) {
  let result = typeof value === 'string' ? value : String(value ?? '');
  result = result.replace(BEARER_PATTERN, `Bearer ${REDACTION_MASK}`);
  if (ephemeralSecrets.size > 0) {
    const ordered = [...ephemeralSecrets].sort((a, b) => b.length - a.length);
    for (const secret of ordered) {
      if (secret.length === 0) continue;
      result = result.split(secret).join(REDACTION_MASK);
    }
  }
  result = result.replace(OMNARA_TOKEN_PATTERN, REDACTION_MASK);
  return result;
}

function out(line = '') {
  process.stdout.write(`${redact(line)}\n`);
}

function err(line = '') {
  process.stderr.write(`${redact(line)}\n`);
}

/**
 * @param {string[]} argv
 * @returns {ParsedArgs}
 */
function parseArgs(argv) {
  const flags = { help: false, dryRun: false, live: false, allowMutations: false };
  const unknown = [];
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') flags.help = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--live') flags.live = true;
    else if (arg === '--allow-mutations') flags.allowMutations = true;
    else unknown.push(arg);
  }
  return { flags, unknown };
}

function printChecklist() {
  out('dsh-omnara manual live-smoke script (opt-in, manual-only; UNVERIFIED against the live Omnara API here)');
  out('');
  out('Usage:');
  out('  node scripts/live-smoke.mjs [--help] [-h] [--dry-run] [--live] [--allow-mutations]');
  out('');
  out('Modes:');
  out('  (no flags) / --help / -h / --dry-run');
  out('      Print this guided checklist and exit 0; makes zero network calls.');
  out('  --live');
  out('      Run read-only smoke checks against the Omnara API (requires OMNARA_API_KEY).');
  out('      Prints redacted PASS/FAIL/SKIP lines and exits nonzero on failure.');
  out('  --live --allow-mutations');
  out('      Also run the opt-in mutating smoke checks. WARNING: these calls spend model tokens');
  out('      and change account state; cleanup runs in try/finally blocks: the script archives any agent it launches');
  out('      and deletes the memory store it creates plus the test file');
  out('      when the API returns a digest. It also creates a scheduled input one hour ahead and');
  out('      cancels it through the backlog cancel endpoint (try/finally retry), and resolves an');
  out('      interaction only when OMNARA_INTERACTION_ID is set; interaction resolution cannot be undone');
  out('      and may resume the agent and spend tokens. Cleanup failures are reported; Ctrl-C/interrupt may bypass cleanup.');
  out('');
  out('Environment:');
  out('  OMNARA_API_KEY        Required for --live. Auth token or org API key; read from the');
  out('                        environment at runtime and never printed (all output is redacted).');
  out('  OMNARA_API_URL        Optional API base URL; default https://api.omnara.com/v1');
  out('                        (must be https; http is allowed only for loopback local mocks).');
  out('  OMNARA_ORG_ID         Optional org_... ID; otherwise inferred from /me when exactly one');
  out('                        organization is visible.');
  out('  OMNARA_PROJECT_ID     Optional proj_... ID; otherwise the first visible project is used.');
  out('  OMNARA_AGENT_ID       Optional agt_... ID; enables timeline/event/trace/backlog/config/');
  out('                        interaction/SSE read-only checks and schedule/resolve mutations.');
  out('  OMNARA_ARTIFACT_ID    Optional art_... ID; enables the read-only artifact metadata smoke');
  out('                        (also requires OMNARA_AGENT_ID).');
  out('  OMNARA_TURN_ID        Optional trn_... ID for timeline_trace; otherwise the newest turn');
  out('                        from listTurns is used when available.');
  out('  OMNARA_AGENT_CONFIG_ID Optional acfg_... ID for agent_config_get; otherwise the agent');
  out('                        current_config_id is used when present.');
  out('  OMNARA_MACHINE_ID     Optional mch_... ID for the read-only machine get check.');
  out('  OMNARA_MACHINE_POOL_ID Optional mpo_... ID for the read-only machine pool get check.');
  out('  OMNARA_MACHINE_PROVIDER Optional provider name for the read-only machine_pool_check.');
  out('  OMNARA_MACHINE_PROVIDER_SECRET_ID Optional provider auth secret ID for machine_pool_check.');
  out('  OMNARA_INTERACTION_ID Optional int_... ID; under --allow-mutations resolves one interaction.');
  out('  OMNARA_INTERACTION_OPTION_INDEX Optional zero-based option index for resolve (default 0).');
  out('  OMNARA_PROFILE_ID     Optional aprf_... ID; enables the opt-in launch/send/archive smoke');
  out('                        under --allow-mutations.');
  out('  OMNARA_SMOKE_MESSAGE  Optional text message for the opt-in send/schedule smoke.');
  out('');
  out('Guided steps:');
  out('  Read-only (--live):');
  out('    1. auth_status: GET /me (sdk.getCurrentUser) verifies the credential.');
  out('    2. list_projects: list visible projects in the organization.');
  out('    3. list_resources: list machine pools (org) and agent profiles (project).');
  out('    4. list_agents: list project agents (bounded page).');
  out('    5. timeline (optional, OMNARA_AGENT_ID): read a bounded agent event page.');
  out('    6. artifact (optional, OMNARA_ARTIFACT_ID + OMNARA_AGENT_ID): read metadata/digest.');
  out('    7. timeline_event (optional, OMNARA_AGENT_ID): choose one existing saved event and');
  out('       read it with the view: "event" single-sequence window; guided skip when none exist.');
  out('    8. timeline_trace (optional, OMNARA_AGENT_ID + OMNARA_TURN_ID or newest turn): read the');
  out('       read-only turn trace (view: "trace") with bounded span counts; guided skip when no turns.');
  out('    9. backlog_list (optional, OMNARA_AGENT_ID): list queued backlog inputs (bounded page).');
  out('   10. tokens_list: list personal access token metadata/count only (never prints token values;');
  out('       redacted; list only, no revoke).');
  out('   11. agent_config_get (optional, OMNARA_AGENT_ID): read the current agent config via');
  out('       OMNARA_AGENT_CONFIG_ID or the agent current_config_id; guided skip when absent.');
  out('   12. usage_org / usage_project / usage_timeseries (org/project IDs): read-only usage');
  out('       reports (getOrgUsage / getProjectUsage) and org usage timeseries.');
  out('   13. machine_get / machine_pool_get (OMNARA_MACHINE_ID / OMNARA_MACHINE_POOL_ID):');
  out('       read-only machine/pool metadata.');
  out('   14. machine_pool_check (org context via OMNARA_ORG_ID or sole-org inference +');
  out('       OMNARA_MACHINE_PROVIDER + OMNARA_MACHINE_PROVIDER_SECRET_ID):');
  out('       read-only checkMachinePoolConnection probe; guided skip when IDs are absent.');
  out('   15. interactions_project / interactions_agent: read-only project/agent interactions lists.');
  out('   16. sse_probe (optional, OMNARA_AGENT_ID): bounded (time-limited) read-only SSE probe with');
  out('       stream_deltas: false; aborts after one frame or the ~1s bound; never prints payloads.');
  out('       Dry-run covers this probe offline without network calls.');
  out('  Opt-in mutating (--live --allow-mutations; warnings printed first):');
  out('   17. launch: createAgent from OMNARA_PROFILE_ID (spends model tokens when it runs).');
  out('   18. send: createAgentInput message to the launched agent (spends model tokens).');
  out('   19. archive: archiveAgent cleanup for the launched agent (also runs in try/finally).');
  out('   20. memory_create/memory_update: create a uniquely named test store, then update it.');
  out('   21. memory_write/memory_read/memory_delete: write, read, and delete a test file, then');
  out('       delete the test store (cleanup runs in try/finally blocks; Ctrl-C may bypass cleanup).');
  out('   22. schedule/schedule_cancel (OMNARA_AGENT_ID): create an input scheduled one hour');
  out('       ahead, then cancel it through the backlog cancel endpoint; try/finally retries');
  out('       cleanup and prints manual cancel hints on failure.');
  out('   23. resolve_interaction (OMNARA_AGENT_ID + OMNARA_INTERACTION_ID): resolve one');
  out('       interaction with OMNARA_INTERACTION_OPTION_INDEX (default 0); cannot be undone and');
  out('       may resume the agent and spend tokens.');
  out('  Host/dsh manual steps (guided only; the script never runs these or edits credentials):');
  out('    - watch/wait: use omnara_watch_agent and omnara_wait_for_update in a dsh session to');
  out('      verify live SSE watch/wait behavior.');
  out('    - artifact inspect: use omnara_artifact action "get"/"read"/"list_from_timeline" in dsh.');
  out('    - backlog/resolution manual variants: use omnara_agent_backlog and omnara_interactions');
  out('      in dsh for move/promote/demote/resolve flows beyond this script.');
  out('    - logout: run omnara_logout in dsh manually; this script never removes credentials.');
  out('');
  out('Safety:');
  out('  - Manual-only: never invoked by npm test or npm run verify, not wired into docs/ci or');
  out('    any CI workflow, and excluded from the npm package (scripts/ is not in package.json files).');
  out('  - no hardcoded tokens or secrets: OMNARA_API_KEY comes from the environment at runtime;');
  out('    output and errors redact auth tokens, Omnara PAT/org keys, and the API key itself.');
  out('  - Never writes local files or credentials; API calls happen only when --live is passed.');
  out('  - Default/dry-run modes make zero network calls; --live without OMNARA_API_KEY exits nonzero.');
  out('  - tokens_list reads token metadata/count only and never prints token values.');
  out('  - sse_probe is bounded/time-limited and read-only (`stream_deltas: false`), and never prints frames.');
  out('  - cleanup failures are reported as non-fatal FAIL lines with manual cleanup hints.');
  out('  - SDK capability gate for B4: tests/sdk-drift.test.ts is the single source of truth; this script does not duplicate it.');
  out('');
  out('Cleanup guidance:');
  out('  - Under --allow-mutations cleanup runs in try/finally blocks: the script archives any agent it');
  out('    launches, deletes the memory store it creates plus the test file when the API returns a');
  out('    digest, and cancels any scheduled input it creates (manual cancel hints on failure).');
  out('  - Interaction resolution cannot be undone; resolving one may resume the agent and spend tokens.');
  out('  - Ctrl-C/interrupt may bypass finally cleanup; verify nothing remains with omnara_list_agents');
  out('    and omnara_memory_stores, and delete any leftover agent/store/file/input manually.');
  out('  - Use a test organization/project and a least-privilege token; revoke tokens in the Omnara');
  out('    dashboard when finished.');
}
/**
 * @param {unknown} raw
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
function resolveApiBaseUrl(raw) {
  const value = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : DEFAULT_API_URL;
  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: 'OMNARA_API_URL is not a valid URL.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: 'OMNARA_API_URL must use https (loopback http is allowed for local mock servers).' };
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, error: 'OMNARA_API_URL must not embed credentials.' };
  }
  if (url.protocol === 'http:') {
    const host = url.hostname.toLowerCase();
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    if (!loopback) {
      return {
        ok: false,
        error: 'OMNARA_API_URL must use https; http is allowed only for loopback local mock servers.',
      };
    }
  }
  return { ok: true, url: url.toString().replace(/\/$/u, '') };
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function formatError(error) {
  if (error !== null && typeof error === 'object') {
    const candidate = /** @type {{ name?: unknown; status?: unknown; code?: unknown; message?: unknown }} */ (
      error
    );
    const name =
      typeof candidate.name === 'string' && candidate.name.length > 0 ? candidate.name : 'Error';
    const status = typeof candidate.status === 'number' ? ` status=${candidate.status}` : '';
    const code =
      typeof candidate.code === 'string' && candidate.code.length > 0
        ? ` code=${candidate.code}`
        : '';
    const message =
      typeof candidate.message === 'string' ? candidate.message : String(candidate.message);
    return redact(`${name}${status}${code}: ${message}`);
  }
  return redact(String(error));
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} name
 * @returns {string | undefined}
 */
function envString(env, name) {
  const value = env[name];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * @param {unknown} value
 * @returns {number | undefined}
 */
function asFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * @param {unknown} event
 * @returns {number | undefined}
 */
function eventSequence(event) {
  if (event === null || typeof event !== 'object') return undefined;
  return asFiniteNumber(/** @type {{ sequence?: unknown }} */ (event).sequence);
}

/**
 * @param {unknown} report
 * @returns {string}
 */
function usageSummary(report) {
  if (report === null || typeof report !== 'object') return 'usage report read';
  const totals = /** @type {{ totals?: unknown }} */ (report).totals;
  if (totals === null || typeof totals !== 'object') return 'usage report read';
  const calls = asFiniteNumber(/** @type {{ model_calls?: unknown }} */ (totals).model_calls);
  return calls === undefined ? 'usage report read' : `model_calls=${calls}`;
}

/**
 * @param {unknown} trace
 * @returns {number}
 */
function countTraceSpans(trace) {
  if (trace === null || typeof trace !== 'object') return 0;
  const resourceSpans = /** @type {{ resourceSpans?: unknown }} */ (trace).resourceSpans;
  if (!Array.isArray(resourceSpans)) return 0;
  let spanCount = 0;
  for (const resourceSpan of resourceSpans) {
    if (resourceSpan === null || typeof resourceSpan !== 'object') continue;
    const scopeSpans = /** @type {{ scopeSpans?: unknown }} */ (resourceSpan).scopeSpans;
    if (!Array.isArray(scopeSpans)) continue;
    for (const scopeSpan of scopeSpans) {
      if (scopeSpan === null || typeof scopeSpan !== 'object') continue;
      const spans = /** @type {{ spans?: unknown }} */ (scopeSpan).spans;
      if (Array.isArray(spans)) spanCount += spans.length;
    }
  }
  return spanCount;
}

/**
 * Read a bounded number of SSE frames with stream_deltas: false and abort on a timer.
 * @param {import('@omnara/sdk').OmnaraClient} client
 * @param {typeof import('@omnara/sdk').openAgentEventStream} openAgentEventStream
 * @param {{ orgID: string, projectID: string, agentID: string }} path
 * @returns {Promise<{ connected: boolean, frames: number }>}
 */
async function runBoundedSseProbe(client, openAgentEventStream, path) {
  const controller = new AbortController();
  let connected = false;
  let frames = 0;
  let reconnectError;
  const timer = setTimeout(() => controller.abort(), SSE_PROBE_TIMEOUT_MS);
  try {
    const stream = openAgentEventStream({
      client,
      path,
      query: { stream_deltas: false },
      signal: controller.signal,
      onConnectionStateChange: (state) => {
        if (state.state === 'connected') connected = true;
        else reconnectError = state.error;
      },
    });
    for await (const frame of stream) {
      void frame;
      frames += 1;
      break;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  if (!connected && frames === 0) {
    throw (
      reconnectError ??
      new Error(`SSE probe did not connect or receive a frame within ${SSE_PROBE_TIMEOUT_MS}ms`)
    );
  }
  return { connected, frames };
}

/**
 * @param {import('@omnara/sdk').OmnaraClient} client
 * @param {typeof import('@omnara/sdk').sdk} sdk
 * @param {typeof import('@omnara/sdk').openAgentEventStream} openAgentEventStream
 * @param {Record<string, string | undefined>} env
 * @param {boolean} allowMutations
 * @returns {Promise<number>}
 */
async function runLive(client, sdk, openAgentEventStream, env, allowMutations) {
  const stats = { passed: 0, failed: 0, skipped: 0 };
  /** @param {string} step @param {string} [detail] */
  const pass = (step, detail) => {
    stats.passed += 1;
    out(`PASS ${step}${detail ? ` — ${detail}` : ''}`);
  };
  /** @param {string} step @param {string} [detail] */
  const fail = (step, detail) => {
    stats.failed += 1;
    out(`FAIL ${step}${detail ? ` — ${detail}` : ''}`);
  };
  /** @param {string} step @param {string} [detail] */
  const skip = (step, detail) => {
    stats.skipped += 1;
    out(`SKIP ${step}${detail ? ` — ${detail}` : ''}`);
  };

  const agentId = envString(env, 'OMNARA_AGENT_ID');
  const artifactId = envString(env, 'OMNARA_ARTIFACT_ID');
  const profileId = envString(env, 'OMNARA_PROFILE_ID');
  const turnId = envString(env, 'OMNARA_TURN_ID');
  const agentConfigIdEnv = envString(env, 'OMNARA_AGENT_CONFIG_ID');
  const machineId = envString(env, 'OMNARA_MACHINE_ID');
  const machinePoolId = envString(env, 'OMNARA_MACHINE_POOL_ID');
  const machineProvider = envString(env, 'OMNARA_MACHINE_PROVIDER');
  const machineProviderSecretId = envString(env, 'OMNARA_MACHINE_PROVIDER_SECRET_ID');
  const interactionId = envString(env, 'OMNARA_INTERACTION_ID');
  const interactionOptionIndexRaw = envString(env, 'OMNARA_INTERACTION_OPTION_INDEX');
  let orgId = envString(env, 'OMNARA_ORG_ID');
  let projectId = envString(env, 'OMNARA_PROJECT_ID');

  out('Read-only smoke checks (--live):');
  let authOk = false;
  try {
    const response = await sdk.getCurrentUser({ client });
    const user = response.data?.user;
    const orgs = Array.isArray(response.data?.orgs) ? response.data.orgs : [];
    authOk = true;
    pass('auth_status', `GET /me ok (user ${user?.id ?? 'unknown'}, ${orgs.length} organization(s))`);
    if (orgId === undefined && orgs.length === 1 && typeof orgs[0]?.id === 'string') {
      orgId = orgs[0].id;
    }
  } catch (error) {
    fail('auth_status', formatError(error));
  }

  /** @type {import('@omnara/sdk').VisibleProject[]} */
  let projects = [];
  if (orgId === undefined) {
    skip('list_projects', 'set OMNARA_ORG_ID (no single organization was inferred from /me)');
  } else {
    try {
      const response = await sdk.listVisibleProjects({
        client,
        path: { orgID: orgId },
        query: { limit: 10 },
      });
      projects = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('list_projects', `${projects.length} visible project(s) in ${orgId}`);
    } catch (error) {
      fail('list_projects', formatError(error));
    }
  }
  if (projectId === undefined && projects.length > 0 && typeof projects[0]?.id === 'string') {
    projectId = projects[0].id;
  }

  if (orgId === undefined) {
    skip('list_resources', 'set OMNARA_ORG_ID to list machine pools/agent profiles');
  } else {
    try {
      const pools = await sdk.listMachinePools({
        client,
        path: { orgID: orgId },
        query: { limit: 5 },
      });
      const poolCount = Array.isArray(pools.data?.data) ? pools.data.data.length : 0;
      if (projectId === undefined) {
        pass('list_resources', `machine_pools: ${poolCount} (agent_profiles skipped: set OMNARA_PROJECT_ID)`);
      } else {
        const profiles = await sdk.listAgentProfiles({
          client,
          path: { orgID: orgId, projectID: projectId },
          query: { limit: 5 },
        });
        const profileCount = Array.isArray(profiles.data?.data) ? profiles.data.data.length : 0;
        pass('list_resources', `machine_pools: ${poolCount}, agent_profiles: ${profileCount}`);
      }
    } catch (error) {
      fail('list_resources', formatError(error));
    }
  }

  if (orgId === undefined || projectId === undefined) {
    skip('list_agents', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to list project agents');
  } else {
    try {
      const response = await sdk.listAgents({
        client,
        path: { orgID: orgId, projectID: projectId },
        query: { limit: 5 },
      });
      const agents = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('list_agents', `${agents.length} agent(s) in ${projectId}`);
    } catch (error) {
      fail('list_agents', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('timeline', 'set OMNARA_AGENT_ID to read a bounded agent timeline page');
  } else if (orgId === undefined || projectId === undefined) {
    skip('timeline', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to read the agent timeline');
  } else {
    try {
      const response = await sdk.listEvents({
        client,
        path: { orgID: orgId, projectID: projectId, agentID: agentId },
        query: { limit: 5 },
      });
      const events = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('timeline', `${events.length} event(s) for ${agentId}`);
    } catch (error) {
      fail('timeline', formatError(error));
    }
  }

  if (artifactId === undefined) {
    skip('artifact', 'set OMNARA_ARTIFACT_ID (and OMNARA_AGENT_ID) to read artifact metadata');
  } else if (orgId === undefined || projectId === undefined || agentId === undefined) {
    skip(
      'artifact',
      'set OMNARA_ORG_ID, OMNARA_PROJECT_ID, and OMNARA_AGENT_ID to read artifact metadata',
    );
  } else {
    try {
      const response = await sdk.getArtifact({
        client,
        path: { orgID: orgId, projectID: projectId, agentID: agentId, artifactID: artifactId },
      });
      const artifact = response.data;
      pass(
        'artifact',
        `artifactId=${artifact?.id ?? artifactId} digest=${artifact?.digest ?? 'unavailable'} contentType=${artifact?.content_type ?? 'unknown'}`,
      );
    } catch (error) {
      fail('artifact', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('timeline_event', 'set OMNARA_AGENT_ID to read one saved event (view: "event")');
  } else if (orgId === undefined || projectId === undefined) {
    skip('timeline_event', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to read one saved event');
  } else {
    try {
      const page = await sdk.listEvents({
        client,
        path: { orgID: orgId, projectID: projectId, agentID: agentId },
        query: { limit: 1 },
      });
      const events = Array.isArray(page.data?.data) ? page.data.data : [];
      const sequence = eventSequence(events[0]);
      if (sequence === undefined) {
        skip('timeline_event', 'no saved events available for this agent');
      } else {
        const response = await sdk.listEvents({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: agentId },
          query:
            sequence === 0
              ? { before_sequence: 1, limit: 1 }
              : { after_sequence: sequence - 1, limit: 1 },
        });
        const matches = Array.isArray(response.data?.data) ? response.data.data : [];
        const match = matches.find((event) => eventSequence(event) === sequence);
        if (match === undefined) {
          throw new Error(`event #${sequence} was not returned by the event view window`);
        }
        pass('timeline_event', `event sequence=${sequence} (view: "event")`);
      }
    } catch (error) {
      fail('timeline_event', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('timeline_trace', 'set OMNARA_AGENT_ID (and optionally OMNARA_TURN_ID) to read a turn trace');
  } else if (orgId === undefined || projectId === undefined) {
    skip('timeline_trace', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to read a turn trace');
  } else {
    try {
      let resolvedTurnId = turnId;
      if (resolvedTurnId === undefined) {
        const turnsResponse = await sdk.listTurns({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: agentId },
          query: { limit: 1 },
        });
        const turns = Array.isArray(turnsResponse.data?.data) ? turnsResponse.data.data : [];
        const firstTurn = turns[0];
        if (firstTurn !== null && typeof firstTurn === 'object') {
          const candidate = /** @type {{ id?: unknown }} */ (firstTurn).id;
          if (typeof candidate === 'string' && candidate.length > 0) resolvedTurnId = candidate;
        }
      }
      if (resolvedTurnId === undefined) {
        skip(
          'timeline_trace',
          'no turns available for this agent; set OMNARA_TURN_ID to read a turn trace',
        );
      } else {
        const response = await sdk.getTurnTrace({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: agentId, turnID: resolvedTurnId },
        });
        pass(
          'timeline_trace',
          `turnId=${resolvedTurnId} spans=${countTraceSpans(response.data)} (view: "trace")`,
        );
      }
    } catch (error) {
      fail('timeline_trace', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('backlog_list', 'set OMNARA_AGENT_ID to list queued backlog inputs');
  } else if (orgId === undefined || projectId === undefined) {
    skip('backlog_list', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to list queued backlog inputs');
  } else {
    try {
      const response = await sdk.listQueuedBacklogInputs({
        client,
        path: { orgID: orgId, projectID: projectId, agentID: agentId },
        query: { limit: 5 },
      });
      const inputs = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('backlog_list', `${inputs.length} queued input(s) for ${agentId}`);
    } catch (error) {
      fail('backlog_list', formatError(error));
    }
  }

  try {
    const response = await sdk.listPersonalAccessTokens({ client, query: { limit: 5 } });
    const tokens = Array.isArray(response.data?.data) ? response.data.data : [];
    pass(
      'tokens_list',
      `${tokens.length} personal access token(s) listed (metadata/count only; token values never printed)`,
    );
  } catch (error) {
    fail('tokens_list', formatError(error));
  }

  if (agentId === undefined) {
    skip('agent_config_get', 'set OMNARA_AGENT_ID (and optionally OMNARA_AGENT_CONFIG_ID) to read an agent config');
  } else if (orgId === undefined || projectId === undefined) {
    skip('agent_config_get', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to read an agent config');
  } else {
    try {
      let configId = agentConfigIdEnv;
      if (configId === undefined) {
        const agentResponse = await sdk.getAgent({
          client,
          path: { orgID: orgId, projectID: projectId, agentID: agentId },
        });
        const agent = agentResponse.data?.agent;
        if (agent !== null && typeof agent === 'object') {
          const currentConfigId = /** @type {{ current_config_id?: unknown }} */ (agent).current_config_id;
          if (typeof currentConfigId === 'string' && currentConfigId.length > 0) {
            configId = currentConfigId;
          }
        }
      }
      if (configId === undefined) {
        skip(
          'agent_config_get',
          'agent has no current_config_id; set OMNARA_AGENT_CONFIG_ID to read a config',
        );
      } else {
        const response = await sdk.getAgentConfig({
          client,
          path: { orgID: orgId, projectID: projectId, agentConfigID: configId },
        });
        const config = response.data;
        pass(
          'agent_config_get',
          `agentConfigId=${config?.id ?? configId} hash=${config?.effective_definition_hash ?? 'unavailable'}`,
        );
      }
    } catch (error) {
      fail('agent_config_get', formatError(error));
    }
  }

  if (orgId === undefined) {
    skip('usage_org', 'set OMNARA_ORG_ID to read org usage');
  } else {
    try {
      const response = await sdk.getOrgUsage({ client, path: { orgID: orgId } });
      pass('usage_org', usageSummary(response.data));
    } catch (error) {
      fail('usage_org', formatError(error));
    }
  }

  if (orgId === undefined || projectId === undefined) {
    skip('usage_project', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to read project usage');
  } else {
    try {
      const response = await sdk.getProjectUsage({
        client,
        path: { orgID: orgId, projectID: projectId },
      });
      pass('usage_project', usageSummary(response.data));
    } catch (error) {
      fail('usage_project', formatError(error));
    }
  }

  if (orgId === undefined) {
    skip('usage_timeseries', 'set OMNARA_ORG_ID to read org usage timeseries');
  } else {
    try {
      const response = await sdk.getOrgUsageTimeseries({ client, path: { orgID: orgId } });
      const data = response.data;
      const buckets = Array.isArray(data?.bucket_starts) ? data.bucket_starts.length : 0;
      const series = Array.isArray(data?.series) ? data.series.length : 0;
      pass('usage_timeseries', `buckets=${buckets} series=${series}`);
    } catch (error) {
      fail('usage_timeseries', formatError(error));
    }
  }

  if (orgId === undefined) {
    skip('machine_get', 'set OMNARA_ORG_ID and OMNARA_MACHINE_ID to read machine metadata');
  } else if (machineId === undefined) {
    skip('machine_get', 'set OMNARA_MACHINE_ID to read machine metadata');
  } else {
    try {
      const response = await sdk.getMachine({
        client,
        path: { orgID: orgId, machineID: machineId },
      });
      const machine = response.data;
      pass(
        'machine_get',
        `machineId=${machine?.id ?? machineId} lifecycle=${machine?.lifecycle_state ?? 'unknown'}`,
      );
    } catch (error) {
      fail('machine_get', formatError(error));
    }
  }

  if (orgId === undefined) {
    skip('machine_pool_get', 'set OMNARA_ORG_ID and OMNARA_MACHINE_POOL_ID to read machine pool metadata');
  } else if (machinePoolId === undefined) {
    skip('machine_pool_get', 'set OMNARA_MACHINE_POOL_ID to read machine pool metadata');
  } else {
    try {
      const response = await sdk.getMachinePool({
        client,
        path: { orgID: orgId, poolID: machinePoolId },
      });
      const pool = response.data;
      pass(
        'machine_pool_get',
        `poolId=${pool?.id ?? machinePoolId} provider=${pool?.provider ?? 'unknown'}`,
      );
    } catch (error) {
      fail('machine_pool_get', formatError(error));
    }
  }

  if (orgId === undefined) {
    skip(
      'machine_pool_check',
      'set OMNARA_ORG_ID, OMNARA_MACHINE_PROVIDER, and OMNARA_MACHINE_PROVIDER_SECRET_ID to run the read-only machine pool connection check',
    );
  } else if (machineProvider === undefined || machineProviderSecretId === undefined) {
    skip(
      'machine_pool_check',
      'set OMNARA_MACHINE_PROVIDER and OMNARA_MACHINE_PROVIDER_SECRET_ID to run the read-only machine pool connection check',
    );
  } else {
    try {
      await sdk.checkMachinePoolConnection({
        client,
        path: { orgID: orgId },
        body: { provider: machineProvider, provider_auth_secret_id: machineProviderSecretId },
      });
      pass('machine_pool_check', `provider=${machineProvider} connected=true`);
    } catch (error) {
      fail('machine_pool_check', formatError(error));
    }
  }

  if (orgId === undefined || projectId === undefined) {
    skip('interactions_project', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to list project interactions');
  } else {
    try {
      const response = await sdk.listProjectInteractions({
        client,
        path: { orgID: orgId, projectID: projectId },
        query: { limit: 5 },
      });
      const items = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('interactions_project', `${items.length} interaction(s) in ${projectId}`);
    } catch (error) {
      fail('interactions_project', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('interactions_agent', 'set OMNARA_AGENT_ID to list agent interactions');
  } else if (orgId === undefined || projectId === undefined) {
    skip('interactions_agent', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to list agent interactions');
  } else {
    try {
      const response = await sdk.listAgentInteractions({
        client,
        path: { orgID: orgId, projectID: projectId, agentID: agentId },
        query: { limit: 5 },
      });
      const items = Array.isArray(response.data?.data) ? response.data.data : [];
      pass('interactions_agent', `${items.length} interaction(s) for ${agentId}`);
    } catch (error) {
      fail('interactions_agent', formatError(error));
    }
  }

  if (agentId === undefined) {
    skip('sse_probe', 'set OMNARA_AGENT_ID to run a bounded read-only SSE probe (stream_deltas: false)');
  } else if (orgId === undefined || projectId === undefined) {
    skip('sse_probe', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to run the bounded read-only SSE probe');
  } else {
    try {
      const probe = await runBoundedSseProbe(client, openAgentEventStream, {
        orgID: orgId,
        projectID: projectId,
        agentID: agentId,
      });
      pass(
        'sse_probe',
        `stream_deltas=false connected=${String(probe.connected)} frames=${probe.frames}`,
      );
    } catch (error) {
      fail('sse_probe', formatError(error));
    }
  }

  if (allowMutations === true) {
    out('');
    out('WARNING: --allow-mutations is enabled.');
    out('WARNING: Mutating steps spend model tokens and change account state; use a test organization/project.');
    out('WARNING: Cleanup archives any agent this script launches and deletes any memory store/file it creates, even on failure.');
    out('WARNING: It also creates a scheduled input one hour ahead and cancels it via the backlog cancel endpoint in try/finally, and resolves an interaction only when OMNARA_INTERACTION_ID is set; interaction resolution cannot be undone and may resume the agent and spend tokens.');
    out('');

    if (stats.failed > 0 || !authOk) {
      skip(
        'mutating',
        'read-only smoke had failures; fix those before running mutating steps',
      );
    } else if (orgId === undefined || projectId === undefined) {
      skip('mutating', 'set OMNARA_ORG_ID and OMNARA_PROJECT_ID to run mutating smoke checks');
    } else {
      out('Opt-in mutating smoke checks (--allow-mutations):');
      if (profileId === undefined) {
        skip('launch', 'set OMNARA_PROFILE_ID to opt into launching a smoke agent');
        skip('send', 'requires a launched smoke agent (set OMNARA_PROFILE_ID)');
        skip('archive', 'requires a launched smoke agent (set OMNARA_PROFILE_ID)');
      } else {
        let launchedAgentId;
        try {
          try {
            const response = await sdk.createAgent({
              client,
              path: { orgID: orgId, projectID: projectId },
              body: { profile: profileId, name: 'dsh-omnara live smoke' },
              headers: { 'Idempotency-Key': `live-smoke-launch-${Date.now()}-${crypto.randomUUID()}` },
            });
            launchedAgentId = response.data?.agent?.id;
            if (typeof launchedAgentId !== 'string' || launchedAgentId.length === 0) {
              throw new Error('launch response did not include an agent id');
            }
            pass('launch', `agentId=${launchedAgentId}`);
          } catch (error) {
            fail('launch', formatError(error));
          }
          if (launchedAgentId !== undefined) {
            const message =
              envString(env, 'OMNARA_SMOKE_MESSAGE') ??
              'dsh-omnara manual live smoke: no action needed.';
            try {
              const response = await sdk.createAgentInput({
                client,
                path: { orgID: orgId, projectID: projectId, agentID: launchedAgentId },
                body: { content_blocks: [{ type: 'text', text: message }] },
                headers: {
                  'Idempotency-Key': `live-smoke-send-${Date.now()}-${crypto.randomUUID()}`,
                },
              });
              pass('send', `inputId=${response.data?.agent_input?.id ?? 'unknown'}`);
            } catch (error) {
              fail('send', formatError(error));
            }
          }
        } finally {
          if (launchedAgentId !== undefined) {
            try {
              await sdk.archiveAgent({
                client,
                path: { orgID: orgId, projectID: projectId, agentID: launchedAgentId },
              });
              pass('archive', `archived ${launchedAgentId}`);
            } catch (error) {
              fail('archive', `${formatError(error)} (cleanup: archive ${launchedAgentId} manually)`);
            }
          }
        }
      }

      const storeName = `dsh-omnara-live-smoke-${Date.now().toString(36)}`;
      const fileName = 'live-smoke.txt';
      const fileContent = `dsh-omnara live smoke ${new Date().toISOString()}\n`;
      let storeId;
      let digest;
      try {
        try {
          const response = await sdk.createMemoryStore({
            client,
            path: { orgID: orgId, projectID: projectId },
            body: { name: storeName, description: 'dsh-omnara manual live smoke (safe to delete)' },
          });
          storeId = response.data?.id;
          if (typeof storeId !== 'string' || storeId.length === 0) {
            throw new Error('memory store create response did not include a store id');
          }
          pass('memory_create', `storeId=${storeId} name=${storeName}`);
        } catch (error) {
          fail('memory_create', formatError(error));
        }
        if (storeId !== undefined) {
          try {
            await sdk.updateMemoryStore({
              client,
              path: { orgID: orgId, projectID: projectId, memoryStoreID: storeId },
              body: { description: 'dsh-omnara manual live smoke updated (safe to delete)' },
            });
            pass('memory_update', `updated ${storeId}`);
          } catch (error) {
            fail('memory_update', `${formatError(error)} (cleanup: delete store ${storeId} manually if needed)`);
          }
          try {
            const response = await sdk.writeMemoryFile({
              client,
              path: { orgID: orgId, projectID: projectId, memoryStoreID: storeId },
              query: { path: fileName },
              body: new Blob([fileContent], { type: 'application/octet-stream' }),
            });
            const headerDigest = response.response?.headers?.get?.('X-Omnara-File-Digest');
            const dataDigest = response.data?.digest;
            digest = headerDigest ?? dataDigest;
            pass('memory_write', `path=${fileName} digest=${digest ?? 'unavailable'}`);
          } catch (error) {
            fail('memory_write', formatError(error));
          }
          try {
            const response = await sdk.downloadMemoryFile({
              client,
              path: { orgID: orgId, projectID: projectId, memoryStoreID: storeId },
              query: { path: fileName },
              parseAs: 'blob',
            });
            const data = response.data;
            const text = typeof data?.text === 'function' ? await data.text() : '';
            const headerDigest = response.response?.headers?.get?.('X-Omnara-File-Digest');
            if (digest === undefined && typeof headerDigest === 'string') digest = headerDigest;
            pass('memory_read', `bytes=${Buffer.byteLength(text, 'utf8')}`);
          } catch (error) {
            fail('memory_read', formatError(error));
          }
        }
      } finally {
        if (storeId === undefined) {
          skip('memory_write', 'requires a created memory store');
          skip('memory_read', 'requires a written memory file');
          skip('memory_delete', 'requires a created memory store');
        } else {
          try {
            if (typeof digest === 'string' && digest.length > 0) {
              try {
                await sdk.deleteMemoryFile({
                  client,
                  path: { orgID: orgId, projectID: projectId, memoryStoreID: storeId },
                  query: { path: fileName, expected_digest: digest },
                });
                pass('memory_delete', `deleted file ${fileName}`);
              } catch (error) {
                fail(
                  'memory_delete',
                  `${formatError(error)} (cleanup: delete ${fileName} manually if it persists)`,
                );
              }
            } else {
              skip(
                'memory_delete',
                `no sha256 digest was returned for ${fileName}; the file may remain until memory store ${storeId} is deleted; delete ${fileName} manually if it persists`,
              );
            }
          } finally {
            try {
              await sdk.deleteMemoryStore({
                client,
                path: { orgID: orgId, projectID: projectId, memoryStoreID: storeId },
              });
              pass('memory_delete_store', `deleted store ${storeId}`);
            } catch (error) {
              fail(
                'memory_delete_store',
                `${formatError(error)} (cleanup: delete memory store ${storeId} manually)`,
              );
            }
          }
        }
      }

      if (agentId === undefined) {
        skip('schedule', 'set OMNARA_AGENT_ID to create and cancel a scheduled smoke input');
        skip('schedule_cancel', 'requires a scheduled smoke input (set OMNARA_AGENT_ID)');
        skip(
          'resolve_interaction',
          'set OMNARA_AGENT_ID and OMNARA_INTERACTION_ID to resolve an interaction',
        );
      } else {
        const scheduleMessage =
          envString(env, 'OMNARA_SMOKE_MESSAGE') ??
          'dsh-omnara manual live smoke scheduled check: no action needed.';
        let scheduledInputId;
        let scheduleCanceled = false;
        try {
          let scheduledFor;
          try {
            scheduledFor = new Date(Date.now() + SCHEDULE_DELAY_MS).toISOString();
            const response = await sdk.createAgentInput({
              client,
              path: { orgID: orgId, projectID: projectId, agentID: agentId },
              body: {
                content_blocks: [{ type: 'text', text: scheduleMessage }],
                scheduled_for: scheduledFor,
              },
              headers: {
                'Idempotency-Key': `live-smoke-schedule-${Date.now()}-${crypto.randomUUID()}`,
              },
            });
            scheduledInputId = response.data?.agent_input?.id;
            if (typeof scheduledInputId !== 'string' || scheduledInputId.length === 0) {
              throw new Error('schedule response did not include an input id');
            }
          } catch (error) {
            fail('schedule', formatError(error));
          }
          if (scheduledInputId !== undefined && scheduledFor !== undefined) {
            pass('schedule', `inputId=${scheduledInputId} scheduledFor=${scheduledFor}`);
          }
          if (scheduledInputId !== undefined) {
            try {
              await sdk.cancelQueuedBacklogInput({
                client,
                path: { orgID: orgId, projectID: projectId, agentID: agentId, inputID: scheduledInputId },
              });
              scheduleCanceled = true;
              pass('schedule_cancel', `canceled scheduled input ${scheduledInputId}`);
            } catch (error) {
              fail(
                'schedule_cancel',
                `${formatError(error)} (cleanup will retry in finally; otherwise cancel input ${scheduledInputId} manually via omnara_agent_backlog action "cancel")`,
              );
            }
          }
        } finally {
          if (scheduledInputId !== undefined && !scheduleCanceled) {
            try {
              await sdk.cancelQueuedBacklogInput({
                client,
                path: { orgID: orgId, projectID: projectId, agentID: agentId, inputID: scheduledInputId },
              });
              pass('schedule_cleanup', `cleanup canceled scheduled input ${scheduledInputId}`);
            } catch (error) {
              fail(
                'schedule_cleanup',
                `${formatError(error)} (cleanup: cancel scheduled input ${scheduledInputId} manually via omnara_agent_backlog action "cancel")`,
              );
            }
          }
        }

        if (interactionId === undefined) {
          skip(
            'resolve_interaction',
            'set OMNARA_INTERACTION_ID (and optionally OMNARA_INTERACTION_OPTION_INDEX, default 0) to resolve an interaction',
          );
        } else {
          const optionIndex =
            interactionOptionIndexRaw === undefined ? 0 : Number(interactionOptionIndexRaw);
          if (!Number.isInteger(optionIndex) || optionIndex < 0) {
            fail('resolve_interaction', 'OMNARA_INTERACTION_OPTION_INDEX must be a non-negative integer');
          } else {
            try {
              const response = await sdk.resolveAgentInteraction({
                client,
                path: {
                  orgID: orgId,
                  projectID: projectId,
                  agentID: agentId,
                  interactionID: interactionId,
                },
                body: { answers: [{ option_indices: [optionIndex] }] },
              });
              pass(
                'resolve_interaction',
                `interactionId=${interactionId} state=${response.data?.state ?? 'unknown'} (irreversible; agent may resume and spend tokens)`,
              );
            } catch (error) {
              fail(
                'resolve_interaction',
                `${formatError(error)} (interaction ${interactionId} may still be open; resolve it manually if needed)`,
              );
            }
          }
        }
      }
    }
  }

  out('');
  out(
    `Live smoke summary: ${stats.passed} passed, ${stats.failed} failed, ${stats.skipped} skipped (mode: ${allowMutations === true ? 'read-only + opt-in mutations' : 'read-only'}).`,
  );
  return stats.failed > 0 ? 1 : 0;
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @returns {Promise<number>}
 */
async function run(argv, env) {
  const envKey = typeof env.OMNARA_API_KEY === 'string' ? env.OMNARA_API_KEY.trim() : '';
  if (envKey.length > 0) registerSecret(envKey);

  const { flags, unknown } = parseArgs(argv);
  if (unknown.length > 0) {
    err(`Unknown option(s): ${unknown.join(' ')}`);
    err('Run with --help for usage (no network calls were made).');
    return 2;
  }

  if (flags.help || flags.dryRun || !flags.live) {
    printChecklist();
    if (flags.live && flags.dryRun) {
      out('');
      out('Note: --dry-run selected; --live checks were not executed and zero network calls were made.');
    } else if (flags.allowMutations && !flags.live) {
      out('');
      out('Note: --allow-mutations only applies together with --live; no network calls were made.');
    } else if (flags.allowMutations && flags.dryRun) {
      out('');
      out('Note: --allow-mutations was not executed in --dry-run mode; mutating steps spend model tokens and change account state.');
    }
    if (flags.help) {
      out('');
      out('Help requested: no network calls were made.');
    }
    return 0;
  }

  if (envKey.length === 0) {
    err('OMNARA_API_KEY is required for --live (read from the environment at runtime; never hardcoded).');
    err('Run with --help or --dry-run to print the guided checklist and required env/step flags without network calls.');
    return 1;
  }

  const resolved = resolveApiBaseUrl(env.OMNARA_API_URL);
  if (!resolved.ok) {
    err(resolved.error);
    err('No network calls were made.');
    return 2;
  }

  const { bearerToken, createOmnaraClient, openAgentEventStream, sdk } = await import('@omnara/sdk');
  const client = createOmnaraClient({
    baseUrl: resolved.url,
    auth: bearerToken(envKey),
  });
  out(`dsh-omnara manual live smoke against ${resolved.url}`);
  return runLive(client, sdk, openAgentEventStream, env, flags.allowMutations === true);
}

run(process.argv.slice(2), process.env)
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    err(formatError(error));
    err('Live smoke failed unexpectedly (output redacted); verify no agents or memory stores remain.');
    process.exitCode = 1;
  });
