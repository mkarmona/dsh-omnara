# `dsh-omnara` Implementation Plan (Batched TDD)

> **For agentic workers:** Execute batch-by-batch using isolated worktrees, strict TDD (failing test → minimal code → green test → commit), fresh `atlas_assistant` exact-SHA review per PR, and verification before completion.

**Goal:** Build and ship `dsh-omnara`, a TypeScript DeepSeek Harness (`dsh`) bundle plugin wrapping `@omnara/sdk@0.1.67` with RFC 8628 OAuth Device Login, `ctx.credentials` secret isolation, `tools/pre-execute` permission gating, 16 typed agent-management tools (+ optional read-only artifact tool), and a hybrid durable SSE `StreamHub`.

**Architecture:** One Cordis plugin bundle (`package.json` with `dsh.bundle.patch -> ./cordis.patch.yml`) providing `ctx.omnara` (`OmnaraService`) and registering typed tools via `ctx.tools.register(defineTool({...}))`. All credentials resolve per call from `ctx.credentials` (`credentialRef('OMNARA_TOKEN')`). Live events flow through `StreamHub` (`openAgentEventStream` with `Last-Event-ID` reconnect, cleared deltas, and bounded wait/pull).

**Tech Stack:** TypeScript (ESM, Node `>=22`), `@omnara/sdk@0.1.67`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-credentials`, `@deepseek-ai/cordis`, `@deepseek-ai/schemastery`, `vitest`.

**Spec:** `docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`

---

## Global Constraints
- **Zero secret leaks:** never emit, log, or include bearer tokens (`omnara_pat_v1_…` / `omnara_org_v1_…`) or `deviceCode` in tool outputs, errors, `render()` text, or UI cards.
- **Per-operation credential resolution:** call `ctx.credentials.resolve(ref)` on every operation; never cache secret strings across calls.
- **OAuth client constraint:** `startDeviceAuth` / `pollDeviceAuthToken` use `OMNARA_CLI_OAUTH_CLIENT_ID` (`"omnara-cli"`).
- **Idempotency:** pass `Idempotency-Key` per call on `createAgent` / `createAgentInput` (never in client-wide headers!).
- **Cancellation & timeouts:** every async tool honors `exec.signal` and declares a finite `timeoutMs`.
- **TDD & review:** failing test first for every behavior; fresh `atlas_assistant` review naming exact commit SHA + mutation probes before merging each PR.
- **iOS/iPhone compatibility (spec §7 R1–R7):** pure in-process Cordis plugin — no `node:http`/`node:net`/`node:http2` listeners, no webhooks, no scheduler/cron, no `child_process`/CLI shell-outs, no OS daemon; login via RFC 8628 device grant + user-opened `verificationUriComplete` (no loopback callback, no auto-open browser); an aborted `omnara_login_poll` preserves the pending host-side session until `expiresAt`/terminal outcome; all waits bounded by `timeoutMs`/`exec.signal`; secrets only on the host; mobile-safe render/UI payloads.

## Review Focus (Must Be Pinned by Tests)
1. **Token/deviceCode redaction:** an upstream error echoing the bearer header or a login poll returning a PAT must never leak the secret in canonical output, rendered blocks, or thrown error messages.
2. **Read-only credential shadowing:** when `ctx.credentials.describe(ref).writable === false` (e.g., `OMNARA_TOKEN` exported in shell), `omnara_login_start` warns and `omnara_login_poll` surfaces the `set()` refusal clearly without losing the error.
3. **Org API key on `/me`:** `sdk.getCurrentUser` returning `403` for an `omnara_org_v1_…` key reports `authenticated: true, principalKind: 'org_key_or_restricted'` instead of misleadingly telling the user to log in.
4. **SSE reconnect & ephemeral frames:** on `reconnecting` → `connected (reconnected: true)`, `deltaPreviews` are cleared and `needsAuthoritativeRefresh` is set; aborting `exec.signal` in `omnara_wait_for_update` settles promptly without killing the underlying watch stream.
5. **Oversized timeline output:** events exceeding `maxEventTextBytes` truncate cleanly with `truncated: true` + `artifact_id` pointer and valid canonical JSON matching `output.schema`.
6. **Aborted login poll loses the session (iPhone backgrounding):** a poll aborted by `exec.signal` must leave the host-side pending session reusable and complete it on a later poll; `deviceCode` is cleared only on terminal outcomes (`authenticated`, `access_denied`, `expired_token`, logout/shutdown), never on a transient client abort.
7. **No daemon/listener/child_process (iOS):** `src/` must contain no server/listener/shell-out path or OS service assumption, and `apply(ctx, config)` must register no network listener or background daemon and dispose cleanly.

---

## Batch Map (5 PR-Sized Batches + Optional Artifact Add-On)

| Batch | PR | Scope | Depends On | Exit Gate |
|---|---|---|---|---|
| **Batch 0** | `PR-1` | Repo scaffold, bundle manifest, config schema, `dsh` type verification | — | `tsc --noEmit`, `vitest`, `build`, clean bundle manifest test |
| **Batch 1** | `PR-2` | `ctx.credentials` auth, RFC 8628 Device Login, client factory, `tools/pre-execute` gate, 4 auth tools | Batch 0 | All auth/permission/redaction tests green + mutation review |
| **Batch 2** | `PR-3` | Discovery & agent lifecycle tools (`projects`, `resources`, `list/get/launch/send/cancel/archive`) | Batch 1 | All 8 tool tests + idempotency + concurrency flags green |
| **Batch 3** | `PR-4` | `StreamHub` (`openAgentEventStream`) + timeline/watch/wait tools | Batch 1–2 | Reconnect/abort/backpressure/eviction tests green |
| **Batch 4** | `PR-5` | Interactions (`list`/`resolve`) + optional read-only `omnara_artifact` + `presentCall`/`presentResult` UI views | Batch 2–3 | Interaction/artifact/UI-projection tests green |
| **Batch 5** | `PR-6` | E2E mocked-HTTP/SSE lifecycle test, secret-leak fuzz suite, `npm pack` dry-run, complete `README.md` | Batch 0–4 | Full suite + `tsc` + `build` + pack check + exact-SHA review |

---

### Batch 0 — Scaffold, Bundle Manifest & Type Check (`PR-1`)

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `cordis.patch.yml`, `src/config.ts`, `src/index.ts`, `src/redact.ts`
- Test: `tests/scaffold.test.ts`, `tests/redact.test.ts`

**Steps:**
- [ ] **Step 1:** Verify installed `@deepseek-ai/dsh-tools@0.3.0-rc.4` + `@deepseek-ai/dsh-credentials` + `@omnara/sdk@0.1.67` exact type exports (`ToolRunContext`, `ToolOutputDefinition`, `PreToolDecision`, `Credentials`). Record any delta in `package.json` `engines.dsh` and PR body.
- [ ] **Step 2:** Write failing `tests/scaffold.test.ts` asserting `package.json` declares `type: "module"`, `dsh.bundle.patch: "./cordis.patch.yml"`, prerelease-aware `engines.dsh`, `engines.node >=22`, `cordis.patch.yml` inserts `dsh-omnara`, and `Config` schema defaults match §5.1 of the spec. Write failing `tests/redact.test.ts` asserting `redactSecrets(text)` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer *`, and registered ephemeral `deviceCode` values. Also assert by static scan of `src/**` that no file imports `node:http`, `node:http2`, `node:net`, or `node:child_process` (spec §7 R1), and that `apply(ctx, config)` on a minimal fake context registers no listener and returns cleanly.
- [ ] **Step 3:** Implement minimal `package.json`, `cordis.patch.yml`, `src/config.ts`, `src/redact.ts`, and `src/index.ts` exporting `name`, `inject`, `Config`, `apply(ctx, config)`.
- [ ] **Step 4:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 1 — Auth, Credentials, Client Factory & Permission Gate (`PR-2`)

**Files:**
- Create: `src/auth.ts`, `src/client.ts`, `src/permissions.ts`, `src/tools/auth.ts`, `src/service.ts`
- Modify: `src/index.ts`
- Test: `tests/auth.test.ts`, `tests/permissions.test.ts`, `tests/tools-auth.test.ts`

**Interfaces:**
- `src/client.ts`: `createClientForToken(config, token) -> OmnaraClient`, `resolveScopedClient(ctx, config) -> Promise<{ client, source }>` (per-call resolution; throws typed `OmnaraNotAuthenticatedError` if missing).
- `src/auth.ts`: `DeviceLoginStore` (in-memory only, TTL-evicted, `clear()` on dispose), `startLoginFlow(...)`, `pollLoginFlow(...)`, `checkAuthStatus(...)`, `logout(...)`.
- `src/permissions.ts`: `classifyPermission(toolName, args, mode) -> 'allow' | 'ask'`, `registerPermissionGate(ctx, config)`.
- Tools: `omnara_auth_status`, `omnara_login_start`, `omnara_login_poll`, `omnara_logout`.

**Steps:**
- [ ] **Step 1:** Write failing tests covering: unconfigured status, valid PAT status, `403` org-key status (`principalKind: 'org_key_or_restricted'`), `401` expired/revoked status, `startDeviceAuth` with `OMNARA_CLI_OAUTH_CLIENT_ID`, non-writable ref warning, `pollDeviceAuthToken` saving PAT via `ctx.credentials.set` **without returning PAT**, `DeviceAuthError` (`access_denied`, `expired_token`), `exec.signal` abort during `omnara_login_poll` leaving the pending session reusable until `expiresAt` or a terminal outcome (a later poll completes it) while terminal outcomes clear `deviceCode`, `logout` calling `unset`, per-op re-resolution after `credentials` changes (no stale caching!), and `tools/pre-execute` matrix across `'ask-mutating'`, `'ask-all'`, `'allow-all'`.
- [ ] **Step 2:** Implement `src/redact.ts` wiring, `src/client.ts`, `src/auth.ts`, `src/permissions.ts`, `src/service.ts`, and `src/tools/auth.ts`.
- [ ] **Step 3:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 2 — Discovery & Agent Lifecycle Tools (`PR-3`)

**Files:**
- Create: `src/tools/projects.ts`, `src/tools/agents.ts`, `src/tool-helpers.ts`
- Modify: `src/index.ts`
- Test: `tests/tools-projects.test.ts`, `tests/tools-agents.test.ts`

**Tools:** `omnara_list_projects`, `omnara_list_resources`, `omnara_list_agents`, `omnara_get_agent`, `omnara_launch_agent`, `omnara_send_message`, `omnara_cancel_agent`, `omnara_archive_agent`.

**Steps:**
- [ ] **Step 1:** Inspect exact `@omnara/sdk@0.1.67` `.d.ts` request/response types for every `sdk.*` call used in this batch (never guess field names!).
- [ ] **Step 2:** Write failing tests using mocked SDK client verifying: default `orgID`/`projectID` fallback vs. explicit override, pagination cursor passthrough, `Idempotency-Key` passed per call on `launch`/`send` (never globally), `isConcurrencySafe` flags (`true` on reads, `false` on mutations), `ApiError` normalized + secret-redacted, and canonical output schema validation.
- [ ] **Step 3:** Implement `src/tool-helpers.ts`, `src/tools/projects.ts`, `src/tools/agents.ts`, register in `src/index.ts`.
- [ ] **Step 4:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 3 — Hybrid Durable SSE `StreamHub` & Timeline Tools (`PR-4`)

**Files:**
- Create: `src/stream-hub.ts`, `src/tools/events.ts`
- Modify: `src/service.ts`, `src/index.ts`
- Test: `tests/stream-hub.test.ts`, `tests/tools-events.test.ts`

**Tools:** `omnara_read_timeline`, `omnara_watch_agent`, `omnara_wait_for_update`.

**Steps:**
- [ ] **Step 1:** Write failing tests with injectable fake `openAgentEventStream` covering: saved event buffering & cursor filtering (`afterSequence`), `deltaPreviews` cleared on `reconnecting` → `connected(reconnected: true)`, `tool_call_update` setting `needsAuthoritativeRefresh`, `maxActiveStreams` cap, idle TTL eviction, Cordis fiber dispose aborting all streams cleanly, `omnara_wait_for_update` waking immediately on new saved event / `interaction_update` / bounded `timeoutMs` / caller `exec.signal` abort **without killing the shared watch**, durable cursor recovery via `omnara_read_timeline` after an aborted wait, and `maxEventTextBytes` truncation preserving `artifact_id`.
- [ ] **Step 2:** Implement `src/stream-hub.ts` and `src/tools/events.ts`, wire into `OmnaraService` disposal.
- [ ] **Step 3:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 4 — Interactions, Optional Artifact Reader & UI Presentation (`PR-5`)

**Files:**
- Create: `src/tools/interactions.ts`, `src/tools/artifacts.ts`, `src/presentation.ts`
- Modify: `src/index.ts`, `src/tools/auth.ts`, `src/tools/agents.ts`, `src/tools/events.ts`
- Test: `tests/tools-interactions.test.ts`, `tests/tools-artifacts.test.ts`, `tests/presentation.test.ts`

**Tools:** `omnara_interactions` (`list` | `resolve`), `omnara_artifact` (`get` | `read`, bounded text preview).

**Steps:**
- [ ] **Step 1:** Write failing tests covering: `list` including subagents (`include_subagents: true`), `resolve` permission (`ask`), conflict handling (`409` already resolved), `omnara_artifact` byte-bounded text preview & binary metadata-only fallback, and pure `presentCall`/`presentResult` projections with secret redaction.
- [ ] **Step 2:** Implement interactions, artifact reader, and pure UI presenters.
- [ ] **Step 3:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 5 — Integration Suite, Secret-Leak Fuzzing, Bundle Check & Docs (`PR-6`)

**Files:**
- Create: `tests/e2e-mock-server.test.ts`, `tests/secret-leak-fuzz.test.ts`
- Modify: `README.md`

**Steps:**
- [ ] **Step 1:** Write an end-to-end test booting a local `node:http` mock Omnara API + OAuth device + SSE server, mounting the plugin on a minimal Cordis `Context` with an in-memory `Credentials` provider, and running the full cycle: `auth_status` (unauthenticated) → `login_start` → `login_poll` → `launch_agent` → `watch_agent(start)` → `send_message` → `wait_for_update` (saved event + `tool_call_update` + reconnect) → `interactions(resolve)` → `read_timeline` → `archive_agent` → `logout` → fiber dispose (zero dangling timers/sockets/open handles, and no listening server was ever opened).
- [ ] **Step 2:** Write `tests/secret-leak-fuzz.test.ts` injecting sentinel PAT, org key, and `deviceCode` strings across headers, JSON bodies, SSE errors, and HTTP 401/403/500 responses and asserting zero occurrences in any tool result, rendered text, or UI view.
- [ ] **Step 3:** Run `npm pack --dry-run` (verifying `dist/`, `cordis.patch.yml`, `README.md`, `LICENSE` included and zero test/secret files packaged). Complete `README.md` (install via `dsh plugin add`, auth/OAuth + org-key + self-hosted config, zero-code MCP alternative note, permission modes, unverified `dsh` CLI live-install check).
- [ ] **Step 4:** Full `npm test`, `npm run typecheck`, `npm run build`, exact-SHA review, merge.
