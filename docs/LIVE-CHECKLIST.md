# Live Verification Checklist (v1.0.0 sign-off)

Status: **UNVERIFIED** — every gate below is unchecked until a maintainer records live evidence in the plan log. This file is repo-only and excluded from the npm tarball (`!docs/LIVE-CHECKLIST.md` in `package.json` `files`); `scripts/` and the manual live-smoke script are equally repo-only. No live verification is claimed as done here.

> **SDK capability gate:** see `tests/sdk-drift.test.ts` `B4_MEDIA_REF_GATE` (single source of truth).

All gates remain UNVERIFIED until signed off.

## Gate 1 — Live `dsh` host install, profile/dump-config, Plugin Manager, and rendered cards

**Procedure / commands:**

1. `rm -rf dist && npm run verify` (typecheck, build, tests, `npm pack --dry-run`: 171 files, `dsh-omnara-0.17.0.tgz`, no checklist/scripts).
2. Build the tarball with `npm pack` and install it into a real `dsh` profile: `dsh plugin --profile web add /absolute/path/to/dsh-omnara-0.17.0.tgz` (or the checkout path per README), then run `dsh --profile web --dump-config` and confirm the `dsh-omnara` row/config defaults.
3. Start `dsh` and open the Plugin Manager: verify name, description, icon/detail, links, and permission defaults (including es/zh Plugin Manager metadata fallback where the host locale selects them; English `docs/DETAIL.md` detail fallback).
4. Exercise rendered tool cards for the 26 tools and rendered command cards for `/omnara` commands: `/omnara status`, `/omnara projects`, `/omnara use`, `/omnara poll`, `/omnara agents --subagents --archived --state <running|idle|waiting_on_interaction|archived> --name <glob> --cursor <c>`, `/omnara archive <agentId>`, `/omnara interactions [agentId]`, `/omnara watches`, `/omnara unwatch <agentId>`, and `/omnara help [command]`.
5. Confirm `/omnara login` → approve in browser → `/omnara poll` works on the host and that archive/delete remain approval-gated unless `permissionMode: allow-all` is deliberately set.

**Evidence to capture:** `dsh` version, exact install command/output, `dump-config` snippet, plugin version, Plugin Manager UI/icon/detail screenshots or exact rendered card text, and command outputs for every `/omnara` subcommand.

**Status:**
- [ ] Gate 1 live `dsh` host install and profile/dump-config UNVERIFIED
- [ ] Gate 1 Plugin Manager UI/icon/detail UNVERIFIED
- [ ] Gate 1 rendered tool/command cards UNVERIFIED
- [ ] Gate 1 `/omnara` commands (`status`/`projects`/`use`/`poll`/`agents`/`archive`) UNVERIFIED
- [ ] Gate 1 approval/archive permission behavior in a real host UNVERIFIED
- [ ] Gate 1 v0.9.0 release surface (`/omnara help [command]`, `/omnara agents` flags, `/omnara interactions`, `/omnara unwatch`, es/zh Plugin Manager metadata fallback) UNVERIFIED
- [ ] Gate 1 v0.9.1 wake/pending fixes re-verified in a live host (pending warning clears with zero open interactions, stall wake with buffered-tail hint, clean preview ellipsis) UNVERIFIED
- [ ] Gate 1 v0.9.2 retained-snapshot status and `/omnara watches` active/retained/errored presentation re-verified in a live host (stopped after unwatch/idle, `0 active, 2 retained`, `0 active, 1 retained, 1 errored` grouping, no-open-stream/no-auto-wake and last-stream-errored headings) UNVERIFIED
- [ ] Gate 1 live `dsh-web` Plugin Manager Configure page (9 controls: 5 Core + collapsible 4 Advanced; `en`/`es`/`zh` copy; `allowArchiveWithoutAsk`/`permissionMode` switches/select work and persist to `cordis.patch.yml`; clearing `defaultOrgId`/`defaultProjectId` emits `op: 'unset'` and auto-select applies; 390px/coarse-pointer layout; stale-revision conflict/read-only/absent-form guidance; `dist/ui/client.js` is web-only and `dist/client.js` remains the Host client) UNVERIFIED
- [ ] Gate 1 v0.11.0 local retained cleanup (`/omnara unwatch <agentId> --forget`, `/omnara watches --prune`, `omnara_watch_agent` `stop` `forget: true` / `action: 'prune_retained'`; local retained only, active/errored untouched, server history untouched, future implicit-baseline watch starts from latest) UNVERIFIED
- [ ] Gate 1 v0.11.0 opt-in `watch` on `omnara_send_message`/`omnara_launch_agent` (passive/followup/inject/steer; omitted = no watch; `watchSkipped` failure isolation `max_active_streams`/`no_agent_context`/`watch_error`; baseline latest saved sequence/no replay; already-active untouched with `watchArmedNotify`) UNVERIFIED
- [ ] Gate 1 v0.11.0 `omnara_list_agents` `parentAgentId` + `includeSubagents: true` no-op (`false`/other filters rejected; wire query cursor/limit only) UNVERIFIED
- [ ] Gate 1 v0.12.0 `omnara_agent_profiles` (`list`/`get`/`create` with `configId` or `configSource` 2-step compile/`update` with `expectedCurrentConfigId` + 409 conflict/`rename`/`delete` permanent destructive ask even when `allowArchiveWithoutAsk: true`; no `budgets`; `AgentConfigDefinition.agents` peer messaging preserved verbatim, never silently widened; partial-failure created-config reuse guidance) UNVERIFIED
- [ ] Gate 1 v0.12.0 read-only `omnara_skills` (`list`/`list_project` direct+grant availability/`get` bounded/redacted `skill_md` + files cap/`list_grants`, zero fs/archive fetch) UNVERIFIED
- [ ] Gate 1 v0.12.0 narrow captain-approved admin-boundary override recorded (profiles CRUD + `createAgentConfig` prerequisite + read-only skills only; other admin surfaces remain out of scope) UNVERIFIED
- [ ] Gate 1 v0.12.1 `plugins.bundle.config` inline Configure section on `Plugins → dsh-omnara` (9 controls: 5 Core + 4 Advanced; Save/Reset persist `{ op: 'set'|'unset' }` to `cordis.patch.yml`; `dsh-omnara` namespace; `en`/`es`/`zh` copy) UNVERIFIED
- [ ] Gate 1 v0.12.1 row-detail `plugins.row.config` page reached via the clickable row title / `›` chevron under Parts (no separate labeled "Configure" button; same 9 controls) UNVERIFIED
- [ ] Gate 1 v0.12.1 honest `namespaceMismatch` / `schemaDecodeFailed` diagnostics rendered instead of a silent mismatch or endless "Loading configuration" spinner (`omnara`-matching candidate names only, localized `en`/`es`/`zh`) UNVERIFIED
- [ ] Gate 1 v0.12.1 bundle loads through the `dsh-client-modules` combo route (`/plugins/??...dsh-omnara/client.js...&rev=...`), not a direct `/dist/ui/client.js` request, and `dsh.client` carries no `immediately` flag UNVERIFIED
- [ ] Gate 1 v0.12.2 live wake notice (chat preview/notice title shows `source.summary` = `Omnara · <shortAgentId> · <kind>`; the wake text leads with the tag plus the event kind and bounded snippet inside the first ~120 characters; re-arming a watch after a wake never re-wakes an already-delivered durable sequence; two recoverable `stream_error` retries in one `reconnectEpoch` deliver exactly one wake; optional `notifyEvents: ["model_output", "interaction"]` quiet-watch tip) UNVERIFIED
- [ ] Gate 1 v0.13.0 `omnara_cron_triggers` rendered cards and live tool loop (`list`/`get`/`create`/`update`/`delete`/`run` against a test project; bounded/redacted previews with `messageTemplateTruncated`/`settingsTruncated`; separate `failureReport` vs `lastRun`; `Retry key:` line and `agentIdKind` hints on `create`/`run`; permanent-delete approval copy) UNVERIFIED
- [ ] Gate 1 v0.13.0 Configure UI Advanced `allowCronDeleteWithoutAsk` switch (`5 Core + 5 Advanced = 10` controls on `Plugins → dsh-omnara`, `en`/`es`/`zh` copy, toggle persists `{ op: 'set' }` to `cordis.patch.yml`, stays user-only) UNVERIFIED
- [ ] Gate 1 v0.15.0 `dsh-web` Configure page Advanced `apiBaseUrl`/`issuerUrl` URL fields (`5 Core + 7 Advanced = 12` controls; edit → Save writes the value to `cordis.patch.yml` → reload applies it at the next `apply()`; dirty `https:` validation blocks blank/malformed/non-`https:` values, userinfo accepted; Reset emits `{ op: 'unset' }` and restores the defaults; an unchanged YAML loopback `http://localhost` + `allowInsecureHttp: true` mock still saves unrelated fields; `allowInsecureHttp` stays YAML-only) UNVERIFIED

## Gate 2 — Live Omnara API, OAuth device login, SSE timeline/watch/wake, and v0.3–v0.8 endpoints

**Procedure / commands:**

1. Offline check first: `node scripts/live-smoke.mjs --dry-run` (must print the guided checklist, exit 0, and make zero network calls). Review the env/step guidance, including the bounded `stream_deltas: false` probe plan.
2. Read-only live smoke: `OMNARA_API_KEY=... node scripts/live-smoke.mjs --live` (optional `OMNARA_ORG_ID`, `OMNARA_PROJECT_ID`, `OMNARA_AGENT_ID`, `OMNARA_ARTIFACT_ID`, `OMNARA_TURN_ID`, `OMNARA_AGENT_CONFIG_ID`, `OMNARA_MACHINE_ID`, `OMNARA_MACHINE_POOL_ID`, `OMNARA_MACHINE_PROVIDER`, `OMNARA_MACHINE_PROVIDER_SECRET_ID`; `getMachine` uses `OMNARA_MACHINE_ID`, `getMachinePool` uses `OMNARA_MACHINE_POOL_ID`, and `machine_pool_check` uses org context plus `OMNARA_MACHINE_PROVIDER` + `OMNARA_MACHINE_PROVIDER_SECRET_ID`); record PASS/FAIL/SKIP lines and confirm redaction.
3. Browser/device OAuth: `/omnara login` → approve in browser → `/omnara poll`; verify pending-login metadata (`poll/pending`) and that no token/PAT/device code is printed.
4. Live SSE: use `omnara_watch_agent` / `omnara_wait_for_update` in a `dsh` session (watch/notify + wait, wake on reply), and let the bounded `stream_deltas: false` probe complete in `--live`; verify the v0.9.1 wake/pending fixes live (stale pending note clears when `omnara_interactions` reports zero open, a stalled/reconnecting stream delivers a wake with the `afterSequence` buffered-tail hint, and preview summaries end at a word/sentence boundary with an ellipsis) and the v0.9.2 retained-snapshot fixes (after `/omnara unwatch` or idle eviction, status/wait show `stopped` not `not_started`, and `/omnara watches` separates active, retained stopped, and errored snapshots with the no-open-stream/no-auto-wake and last-stream-errored headings).
5. Opt-in mutations only on a test org/project: `OMNARA_API_KEY=... node scripts/live-smoke.mjs --live --allow-mutations`; verify warnings, scheduled-input cancel cleanup, interaction resolution warning (`OMNARA_INTERACTION_ID`, irreversible), launched agent archive, and memory store/file deletion, including manual cleanup hints on failure.
6. Verify v0.3–v0.8 endpoints live: v0.3–v0.8 endpoints: poll/pending, scopes/use/projects, event/reasoning, config/trace/usage/machine-pool/interactions/archive/backlog/tokens/scheduling. Specifically cover `/omnara poll`, `/omnara projects`/`use`/`status`, timeline `view: "event"` + `includeReasoning`, wake stop-reason/acknowledgement behavior, backlog list/move/promote/demote/cancel, tokens list/revoke (never print values), `scheduledFor`, `getAgentConfig`/`updateAgentConfig` conflicts, `getTurnTrace`, `getOrgUsage`/`getProjectUsage`/`getOrgUsageTimeseries`, `getMachine`/`getMachinePool`/`checkMachinePoolConnection`, `listAgentInteractions`/`listProjectInteractions`, and `/omnara agents`/`archive`.
7. Confirm every secret (API key, PAT/org key, device code, token values) is redacted in output/errors and no local files or credentials are written.

**Evidence to capture:** `--dry-run` output summary, full redacted `--live` and `--live --allow-mutations` PASS/FAIL/SKIP excerpts, OAuth approval/poll outputs, SSE event/wake sequence evidence, each endpoint's observed response summary, and confirmation that no secrets appeared.

**Status:**
- [ ] Gate 2 live Omnara API auth/read-only smoke UNVERIFIED
- [ ] Gate 2 OAuth device login + poll/pending metadata UNVERIFIED
- [ ] Gate 2 SSE timeline/watch/wake + `stream_deltas: false` probe UNVERIFIED
- [ ] Gate 2 v0.9.1 stall/reconnect wake (buffered-tail catch-up hint) and pendingInteraction clearing UNVERIFIED
- [ ] Gate 2 v0.9.2 retained snapshot `connectionState: "stopped"` (not `not_started`) and `/omnara watches` active/retained/errored grouping UNVERIFIED
- [ ] Gate 2 v0.3–v0.5 endpoints (poll/pending, scopes/use/projects, event/reasoning) UNVERIFIED
- [ ] Gate 2 v0.6–v0.7 endpoints (wake stop reasons/acknowledgement, backlog/tokens/scheduling) UNVERIFIED
- [ ] Gate 2 v0.8 endpoints (config/trace/usage/machine-pool/interactions/archive) UNVERIFIED
- [ ] Gate 2 v0.13.0 live cron-trigger endpoints (`listCronTriggers`/`getCronTrigger`/`createCronTrigger`/`updateCronTrigger`/`deleteCronTrigger`/`runCronTrigger` against a test project, including `run` with an integration target returning `agent_id: null` and 404/422 normalization) UNVERIFIED
- [ ] Gate 2 v0.14.0 live integration-target cron `create`/`update` (paired `integrationId` + plain-object `settings` validated against the integration's published schema; `message_template` omitted/rejected for integration targets; 400/422 diagnostics) UNVERIFIED
- [ ] Gate 2 v0.16.0 `omnara_read_timeline` `view: 'messages'` / `eventKinds` / `contains` filters and the bounded multi-page scan against the real API (true server-side latest-page ordering for `before_sequence: 0` on `listEvents`/`listTurnEvents`, `contains` matching against server-shaped redacted projected text, rendered filtered cards with `Latest overall seq:`/`Showing …`/`Filter:` lines, and the single-match full-text render) UNVERIFIED
- [ ] Gate 2 v0.17.0 `omnara_list_agents` `archivedAt` render and `activityState: "archived"` `include_archived: true` implication against the real API (archived rows fold the timestamp into the state, non-archived rows render byte-identical, explicit `includeArchived: false` is honored, and rendered list cards) UNVERIFIED
- [ ] Gate 2 `--live --allow-mutations` cleanup + manual hints UNVERIFIED
- [ ] Gate 2 secret redaction and no-local-file behavior UNVERIFIED

## Gate 3 — Real iPhone / Fish Pocket checks

**Procedure / commands:**

1. Open `dsh` through Fish Pocket on a real iPhone and complete device login from a real iPhone browser; verify the login link/URI renders and linkifies (`linkify`) and record the exact rendered line.
2. Review mobile layout, light/dark theme, readability, and accessibility on the iPhone screen; record any wrapping/truncation issues.
3. Verify wake delivery and watch status in the Fish Pocket session; check that the plugin runs host-side only and that the session has no fs/child_process behavior from plugin code.
4. Exercise suspended/resumed session behavior: lock/background the device or suspend Fish Pocket while a watch/wake is active, resume, and confirm clean reconnect/wake/no crash/no duplicate storms.
5. Confirm approvals-disabled behavior in Fish Pocket remains fail-closed for archive/delete unless the maintainer explicitly sets `permissionMode: allow-all` and reverts it after.

**Evidence to capture:** device/iOS/Fish Pocket versions, screenshots or exact rendered lines (login link, cards, layout), wake/suspend/resume timestamps and logs, and notes on layout/theme/accessibility/linkify.

**Status:**
- [ ] Gate 3 real iPhone device login from a browser and linkify UNVERIFIED
- [ ] Gate 3 Fish Pocket mobile layout/theme/accessibility UNVERIFIED
- [ ] Gate 3 Fish Pocket wake delivery and host-side no fs/child_process boundary UNVERIFIED
- [ ] Gate 3 suspended/resumed session reconnect/wake behavior UNVERIFIED
- [ ] Gate 3 Fish Pocket approvals-disabled fail-closed behavior UNVERIFIED

## Gate 4 — Tokenizer measurement verification

**Procedure / commands:**

1. Run `npx vitest run tests/tool-prompt-budget.test.ts` and record the current `chars / 4` heuristic total `43,452` serialized chars → `10,872` estimated tokens.
2. Measure the same 26 projected tool schemas with a real provider tokenizer (record provider, model, tokenizer version, and per-tool counts) and compare against the heuristic.
3. Only after measurement, update README/plan pins with the measured evidence; do not claim real tokenizer counts before this gate passes.

**Evidence to capture:** tokenizer name/version, per-tool and total counts, comparison to `43,452`/`10,872`, and the exact command output.

**Status:**
- [ ] Gate 4 real provider tokenizer measurement UNVERIFIED

## Gate 5 — CI and pnpm peer proofs

**Procedure / commands:**

1. Confirm the three installed workflows are byte-identical to their templates: `ci.yml` ↔ `docs/ci/proposed-ci.yml`, `release.yml` ↔ `docs/ci/proposed-release.yml`, and `publish.yml` ↔ `docs/ci/proposed-publish.yml` (`git diff --exit-code`).
2. Run `npm run verify` locally and check the GitHub Actions CI run on Node 22 and Node 24 (verify job + pnpm-without-npm job) with recorded run URLs/IDs.
3. Run `pnpm peers check` in the isolated `rc25` (dsh 0.2.2-rc.5), `rc30` (dsh 0.3.0-rc.5), and `rc4` (dsh 0.3.0-rc.4) consumers and confirm `No peer dependency issues found` plus expected export checks.

**Evidence to capture:** CI run URLs/IDs and conclusion, Node 22/24 matrix output, `pnpm peers check` output for all three consumers, export check output, and YAML parse results.

**Status:**
- [ ] Gate 5 CI Node 22/24 and installed-workflow byte-equality proofs UNVERIFIED
- [ ] Gate 5 CI/pnpm peer proofs (`rc25`/`rc30`/`rc4`) UNVERIFIED

## Gate 6 — npm publish manual sign-off

**Procedure / commands:**

1. Wait until Gates 1–5 are checked and the maintainer gives explicit manual sign-off; never automate publishing. The maintainer's `.github/workflows/publish.yml` (PR #34, OIDC trusted publishing in PR #38) is a manual-only `workflow_dispatch` workflow that was not modified by the v0.9.0, v0.9.1, v0.9.2, v0.10.0, v0.11.0, v0.12.0, v0.12.1, v0.12.2, v0.13.0, v0.14.0, v0.15.0, v0.15.1, v0.16.0, or v0.17.0 releases; no publish automation is added.
2. Run `npm run verify` and inspect `npm pack --dry-run` (171 files, `dsh-omnara-0.17.0.tgz`; tests, scripts, internal docs, `docs/ci`, `VERSIONING.md`, `docs/LIVE-CHECKLIST.md`, and secrets excluded; `CHANGELOG.md`, `README.md`, `LICENSE`, `docs/DETAIL.md`, `docs/preview.svg`, and the `en`/`es`/`zh` locale metadata intentionally packed).
3. Confirm the release tag matches the `package.json` version and `CHANGELOG.md` heading; publish manually only after explicit sign-off and record the approver, time, version, tarball sha256, and registry result.

**Evidence to capture:** explicit maintainer sign-off record (approver/time), version/tag pair, tarball sha256, `npm pack --dry-run` list, and npm publish output.

**Status:**
- [ ] Gate 6 npm publish manual sign-off UNVERIFIED (no publish automation)

## Sign-off record

Record completed gate evidence in `docs/superpowers/plans/2026-12-24-dsh-omnara.md` and replace the corresponding `- [ ] ... UNVERIFIED` line with signed-off evidence only after verification. Until then every gate stays UNVERIFIED.
