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
 * Status: UNVERIFIED against the live Omnara API from this repository; only
 * the offline modes are covered by tests.
 */

const DEFAULT_API_URL = 'https://api.omnara.com/v1';
const REDACTION_MASK = '[REDACTED]';
const OMNARA_TOKEN_PATTERN = /omnara_(?:pat|org)_v1_[A-Za-z0-9._~+=\/%-]+/gi;
const BEARER_PATTERN = /\bBearer\s+(?:"[^"]*"|'[^']*'|["']?[^\s"',;)\[\]\\}<>]+)/gi;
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
  out('      when the API returns a digest. Cleanup failures are reported; Ctrl-C/interrupt may bypass cleanup.');
  out('');
  out('Environment:');
  out('  OMNARA_API_KEY        Required for --live. Auth token or org API key; read from the');
  out('                        environment at runtime and never printed (all output is redacted).');
  out('  OMNARA_API_URL        Optional API base URL; default https://api.omnara.com/v1');
  out('                        (must be https; http is allowed only for loopback local mocks).');
  out('  OMNARA_ORG_ID         Optional org_... ID; otherwise inferred from /me when exactly one');
  out('                        organization is visible.');
  out('  OMNARA_PROJECT_ID     Optional proj_... ID; otherwise the first visible project is used.');
  out('  OMNARA_AGENT_ID       Optional agt_... ID; enables the read-only timeline smoke.');
  out('  OMNARA_ARTIFACT_ID    Optional art_... ID; enables the read-only artifact metadata smoke');
  out('                        (also requires OMNARA_AGENT_ID).');
  out('  OMNARA_PROFILE_ID     Optional aprf_... ID; enables the opt-in launch/send/archive smoke');
  out('                        under --allow-mutations.');
  out('  OMNARA_SMOKE_MESSAGE  Optional text message for the opt-in send smoke.');
  out('');
  out('Guided steps:');
  out('  Read-only (--live):');
  out('    1. auth_status: GET /me (sdk.getCurrentUser) verifies the credential.');
  out('    2. list_projects: list visible projects in the organization.');
  out('    3. list_resources: list machine pools (org) and agent profiles (project).');
  out('    4. list_agents: list project agents (bounded page).');
  out('    5. timeline (optional, OMNARA_AGENT_ID): read a bounded agent event page.');
  out('    6. artifact (optional, OMNARA_ARTIFACT_ID + OMNARA_AGENT_ID): read metadata/digest.');
  out('  Opt-in mutating (--live --allow-mutations; warnings printed first):');
  out('    7. launch: createAgent from OMNARA_PROFILE_ID (spends model tokens when it runs).');
  out('    8. send: createAgentInput message to the launched agent (spends model tokens).');
  out('    9. archive: archiveAgent cleanup for the launched agent (also runs in try/finally).');
  out('   10. memory_create/memory_update: create a uniquely named test store, then update it.');
  out('   11. memory_write/memory_read/memory_delete: write, read, and delete a test file, then');
  out('       delete the test store (cleanup runs in try/finally blocks; Ctrl-C may bypass cleanup).');
  out('  Host/dsh manual steps (guided only; the script never runs these or edits credentials):');
  out('    - watch/wait: use omnara_watch_agent and omnara_wait_for_update in a dsh session to');
  out('      verify live SSE watch/wait behavior.');
  out('    - artifact inspect: use omnara_artifact action "get"/"read"/"list_from_timeline" in dsh.');
  out('    - logout: run omnara_logout in dsh manually; this script never removes credentials.');
  out('');
  out('Safety:');
  out('  - Manual-only: never invoked by npm test or npm run verify, not wired into docs/ci or');
  out('    any CI workflow, and excluded from the npm package (scripts/ is not in package.json files).');
  out('  - no hardcoded tokens or secrets: OMNARA_API_KEY comes from the environment at runtime;');
  out('    output and errors redact auth tokens, Omnara PAT/org keys, and the API key itself.');
  out('  - Never writes local files or credentials; API calls happen only when --live is passed.');
  out('  - Default/dry-run modes make zero network calls; --live without OMNARA_API_KEY exits nonzero.');
  out('  - cleanup failures are reported as non-fatal FAIL lines with manual cleanup hints.');
  out('');
  out('Cleanup guidance:');
  out('  - Under --allow-mutations cleanup runs in try/finally blocks: the script archives any agent it');
  out('    launches and deletes the memory store it creates plus the test file when the API returns a');
  out('    digest; cleanup failures are reported with manual cleanup hints.');
  out('  - Ctrl-C/interrupt may bypass finally cleanup; verify nothing remains with omnara_list_agents');
  out('    and omnara_memory_stores, and delete any leftover agent/store/file manually.');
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
 * @param {import('@omnara/sdk').OmnaraClient} client
 * @param {typeof import('@omnara/sdk').sdk} sdk
 * @param {Record<string, string | undefined>} env
 * @param {boolean} allowMutations
 * @returns {Promise<number>}
 */
async function runLive(client, sdk, env, allowMutations) {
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

  if (allowMutations === true) {
    out('');
    out('WARNING: --allow-mutations is enabled.');
    out('WARNING: Mutating steps spend model tokens and change account state; use a test organization/project.');
    out('WARNING: Cleanup archives any agent this script launches and deletes any memory store/file it creates, even on failure.');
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

  const { bearerToken, createOmnaraClient, sdk } = await import('@omnara/sdk');
  const client = createOmnaraClient({
    baseUrl: resolved.url,
    auth: bearerToken(envKey),
  });
  out(`dsh-omnara manual live smoke against ${resolved.url}`);
  return runLive(client, sdk, env, flags.allowMutations === true);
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
