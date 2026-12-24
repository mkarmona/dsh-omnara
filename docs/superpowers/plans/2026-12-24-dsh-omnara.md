# `dsh-omnara` Implementation Plan (Batched TDD)

> **For agentic workers:** Execute batch-by-batch using isolated worktrees, strict TDD (failing test → minimal code → green test → commit), fresh `atlas_assistant` exact-SHA review per PR, and verification before completion.

**Goal:** Build and ship `dsh-omnara`, a TypeScript DeepSeek Harness (`dsh`) bundle plugin wrapping `@omnara/sdk@0.1.67` with RFC 8628 OAuth Device Login, `ctx.credentials` secret isolation, `tools/pre-execute` permission gating, 19 typed tools (16 agent-management + core read-only artifact tool + memory stores/files tools), and a hybrid durable SSE `StreamHub`.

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
- **Docs & manifest parity on every PR (mandatory, `PR-1`…`PR-7`):** (1) `README.md` updated with live implementation status, exact shipped tool table/count, config keys, auth/permission behavior, and honest `UNVERIFIED`/known limits, and keeps two clearly separate sections — **`## Install (use in dsh)`** (end-user install via `dsh plugin add <package-or-git-or-path>`, note until published to npm use git/local-path spec, verify composition with `dsh --profile <name> --dump-config`, configure `OMNARA_TOKEN` or run device login, prerelease `engines.dsh` note, honest `UNVERIFIED` note if live dsh install wasn't run, plus the zero-code `@deepseek-ai/dsh-mcp-client` alternative) and **`## Development install`** (Node >=22, clone, install deps, typecheck/test/build/pack, linking a local checkout into a dev dsh profile with the `dsh-doc` note that `files` does not filter a linked directory); (2) `docs/DETAIL.md` stays strictly true to what is implemented and verified on that branch — never advertise unimplemented tools; (3) `locale/en.json` `meta.description` updated whenever user-visible capabilities change; (4) this plan has completed batch items checked off and records verified SDK/DSH type deltas and deferred findings per PR; (5) `package.json` `exports`/`files` updated whenever runtime modules, locales, or assets are added and verified with `npm pack --dry-run`; (6) every fresh `atlas_assistant` exact-SHA review explicitly checks `README.md`/`docs/DETAIL.md`/`locale/en.json`/plan/`package.json` `files` parity, not just tests.
- **dsh-doc bundle & metadata compliance (spec §5.4):** mandatory `locale/en.json` (sentence-case `meta.title`, `meta.description`, `meta.detail: "docs/DETAIL.md"`), `docs/DETAIL.md` (exactly one image line) + self-contained text-free `docs/preview.svg` (640×300), original `icon.svg` (36×36, ≤256 KiB), `exports` keeping `"."` plus `"./locale/*.json"` and `"./icon"`, `files` including `dist`/`cordis.patch.yml`/`locale/*.json`/`docs`/`icon.svg`; `engines.dsh` `^0.3.0-rc.4` (present → alone decides compatibility); entry point `apply`+`inject`+`Config` form only (no default-export service class); tool definitions follow `tool-design.md` (behavior not implementation, parameter rules on the parameter, each fact once, bounded outputs with truncation markers, measure first-turn prompt tokens); no fake browser verification and one subagent UI/UX review in Batch 5.
- **iOS/iPhone compatibility (spec §7 R1–R7):** pure in-process Cordis plugin — no `http`/`https`/`http2`/`net`/`tls`/`dgram`/`fs`/`child_process`/`worker_threads`/`cluster`/`dns` imports or servers, no webhooks, no scheduler/cron, no OS daemon, no dynamic `import()`/`createRequire`/`eval`/`Function` in `src/`; `apply()` opens zero streams and zero timers; login via RFC 8628 device grant + user-opened `verificationUriComplete`/`verificationUri` (no loopback callback, no auto-open browser), single-flight polling with abort-aware `sleep`+`fetch` and `maxPollWaitMs`, aborted poll preserves the pending host-side session until `expiresAt`/terminal outcome, 200-race PAT still stored, `maxPendingLogins` cap, no disk persistence of `deviceCode`; `https:` enforced unless `allowInsecureHttp` (loopback test mocks only); bounded waits/render (`maxRenderTextChars`, `maxResponseBytes`); secrets only on host (`describe()` metadata only, never `masked`/substrings); caller-supplied `idempotencyKey` on launch/send.

## Review Focus (Must Be Pinned by Tests)
1. **Token/deviceCode redaction:** an upstream error echoing the bearer header or a login poll returning a PAT must never leak the secret in canonical output, rendered blocks, or thrown error messages.
2. **Read-only credential shadowing:** when `ctx.credentials.describe(ref).writable === false` (e.g., `OMNARA_TOKEN` exported in shell), `omnara_login_start` warns and `omnara_login_poll` surfaces the `set()` refusal clearly without losing the error.
3. **Org API key on `/me`:** `sdk.getCurrentUser` returning `403` for an `omnara_org_v1_…` key reports `authenticated: true, principalKind: 'org_key_or_restricted'` instead of misleadingly telling the user to log in.
4. **SSE reconnect & ephemeral frames:** on `reconnecting` → `connected (reconnected: true)`, `deltaPreviews` are cleared and `needsAuthoritativeRefresh` is set; aborting `exec.signal` in `omnara_wait_for_update` settles promptly without killing the underlying watch stream.
5. **Oversized timeline output:** events exceeding `maxEventTextBytes` truncate cleanly with `truncated: true` + `artifact_id` pointer and valid canonical JSON matching `output.schema`.
6. **Aborted login poll loses the session (iPhone backgrounding):** a poll aborted by `exec.signal` must leave the host-side pending session reusable and complete it on a later poll; `deviceCode` is cleared only on terminal outcomes (`authenticated`, `access_denied`, `expired_token`, logout/shutdown), never on a transient client abort.
7. **No daemon/listener/child_process (iOS):** `src/` must contain no server/listener/shell-out path or OS service assumption (bare or `node:` imports of `http`/`https`/`http2`/`net`/`tls`/`dgram`/`child_process`/`worker_threads`/`cluster`/`dns`/`fs`/`fs/promises`, no dynamic `import()`/`createRequire`/`eval`/`Function`), and `apply(ctx, config)` must register no network listener, no background daemon, and zero active timers/streams, and dispose cleanly.
8. **Device-auth polling races (iPhone backgrounding):** `pollDeviceAuthToken` has no `AbortSignal` option — `exec.signal` must be wired into an abort-aware `sleep` and per-attempt `fetch` so an abort stops polling immediately with no background leak; concurrent polls for one `loginSessionId` must be single-flight; a PAT returned in HTTP 200 that races an abort must still be persisted; a poll timing out/aborting before approval returns `pending` with a reusable session and `maxPollWaitMs`-bounded window.
9. **Opaque token handling & https:** `describe()` exposes only `configured`/`source`/`writable` — never `masked` or any token slice/preview; `apiBaseUrl`/`issuerUrl` reject non-`https:` unless `allowInsecureHttp` is explicitly set for loopback test mocks.
10. **Bundle metadata & display assets (dsh-doc):** `locale/en.json` has sentence-case `meta.title`, behavior/usage `meta.description`, and `meta.detail: "docs/DETAIL.md"`; `docs/DETAIL.md` exists, is exactly one image line, < 1 MiB; `docs/preview.svg` is self-contained 640×300 with no `<text>`/scripts/foreignObject; `icon.svg` is valid 36×36, self-contained, ≤ 256 KiB; every `exports` target and `files` entry exists and `npm pack --dry-run` includes `dist/`, `cordis.patch.yml`, `locale/*.json`, `docs/`, `icon.svg`, README/LICENSE and no test/secret files. A malformed or missing detail must fail the test rather than silently fall back to README.
11. **Entry export form & tool-definition discipline:** `src/index.ts` exports only the `apply` form (+ optional `inject`, `Config`, `name`) and no default-export service class; tool definitions describe behavior not implementation, carry parameter rules on the parameter, state each fact once, and return bounded outputs with explicit truncation markers + locators (`tool-design.md`). Batch 5 records first-turn prompt token count for the 19-tool surface.
12. **Docs/manifest parity:** every PR updates `README.md` with two separate sections — `## Install (use in dsh)` (install spec, dump-config check, token/device-login setup, `engines.dsh` note, honest `UNVERIFIED`, zero-code MCP alternative) and `## Development install` (Node >=22, clone/install/typecheck/test/build/pack, local-link note) — plus live status, exact shipped tool table/count, config keys, auth/permissions, honest limits, keeps `docs/DETAIL.md` true to implemented+verified behavior (never advertises unimplemented tools), updates `locale/en.json` `meta.description` when user-visible capabilities change, checks off completed plan items and records verified deltas/deferred findings, updates `package.json` `exports`/`files` for new runtime modules/assets, and passes `npm pack --dry-run`; the fresh reviewer explicitly checks this parity.
13. **Memory file size fail-closed:** `omnara_memory_files` `write` above `MAX_MEMORY_FILE_BYTES` must be refused before any SDK/network call with an actionable redacted error; `read` must return a byte-bounded UTF-8 preview (`truncated: true`) with the `FILE_DIGEST_HEADER` digest, and binary files return metadata + digest only; zero `fs` I/O in `src/`.
14. **Artifact limits & no fabricated global list:** `omnara_artifact` exposes `get`/`read`/`list_from_timeline` only (`list_from_timeline` explicitly labeled timeline-derived and bounded; no claim of a global list); `read` is byte-bounded with `truncated: true`, binary metadata + digest only, no local file writes.
15. **Memory action permissions & destructive delete:** `omnara_memory_stores` (`list`/`list_org`/`get` allow, `create`/`update`/`delete` ask) and `omnara_memory_files` (`list`/`read` allow, `write`/`delete` ask) are classified per action with explicit destructive warnings on delete, concurrency-safe true for reads/false for mutations, and covered by the permission matrix tests across all modes.

---

## Batch Map (7 PR-Sized Batches: PR-1…PR-7)

| Batch | PR | Scope | Depends On | Exit Gate |
|---|---|---|---|---|
| **Batch 0** | `PR-1` | Repo scaffold, bundle manifest + display metadata (`locale/en.json`, `docs/DETAIL.md`+`preview.svg`, `icon.svg`), config schema, `dsh` type verification | — | `tsc --noEmit`, `vitest`, `build`, clean manifest/metadata/asset tests |
| **Batch 1** | `PR-2` | `ctx.credentials` auth, RFC 8628 Device Login, client factory, `tools/pre-execute` gate, 4 auth tools | Batch 0 | All auth/permission/redaction tests green + mutation review |
| **Batch 2** | `PR-3` | Discovery & agent lifecycle tools (`projects`, `resources`, `list/get/launch/send/cancel/archive`) | Batch 1 | All 8 tool tests + idempotency + concurrency flags green |
| **Batch 3** | `PR-4` | `StreamHub` (`openAgentEventStream`) + timeline/watch/wait tools | Batch 1–2 | Reconnect/abort/backpressure/eviction tests green |
| **Batch 4** | `PR-5` | Interactions (`list`/`resolve`) + core read-only `omnara_artifact` (`get`/`read`/`list_from_timeline`) + `presentCall`/`presentResult` UI views | Batch 2–3 | Interaction/artifact/UI-projection tests green |
| **Batch 4b** | `PR-6` | Memory stores & files tools (`omnara_memory_stores`, `omnara_memory_files`) + permission matrix + presenters | Batch 4 | Memory CRUD/file tests, `MAX_MEMORY_FILE_BYTES` fail-closed, digest, zero-fs and permission tests green |
| **Batch 5** | `PR-7` | E2E mocked-HTTP/SSE lifecycle test (incl. artifacts + memory), secret-leak fuzz suite, `npm pack` dry-run, complete `README.md` | Batch 0–4b | Full suite + `tsc` + `build` + pack check + 19-tool token count + exact-SHA review |

---

### Batch 0 — Scaffold, Bundle Manifest & Type Check (`PR-1`)

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `cordis.patch.yml`, `src/config.ts`, `src/index.ts`, `src/redact.ts`, `locale/en.json`, `docs/DETAIL.md`, `docs/preview.svg`, `icon.svg`
- Test: `tests/scaffold.test.ts`, `tests/redact.test.ts`

**Config defaults (spec §5.1, all pinned in `tests/scaffold.test.ts`):** `apiBaseUrl` `https://api.omnara.com/v1`, `issuerUrl` `https://app.omnara.com`, `credentialRefName` `OMNARA_TOKEN`, `permissionMode` `ask-mutating`, `maxEventsPerRead` 50, `maxEventTextBytes` 65536, `maxRenderTextChars` 4096, `maxResponseBytes` 131072, `maxActiveStreams` 8, `streamIdleTtlMs` 900000, `defaultWaitTimeoutMs` 30000, `maxPollWaitMs` 30000, `maxPendingLogins` 5, `allowInsecureHttp` false, optional `defaultOrgId`/`defaultProjectId`/`tokenName`.

**Steps:**
- [x] **Step 1:** Verify installed `@deepseek-ai/dsh-tools@0.3.0-rc.4` + `@deepseek-ai/dsh-credentials` + `@omnara/sdk@0.1.67` exact type exports (`ToolRunContext`, `ToolOutputDefinition`, `PreToolDecision`, `Credentials`). Read the official `dsh-doc` rules from `@deepseek-ai/dsh-agent-preset@0.3.0-rc.5` (`skills/dsh-doc/references/{host-plugin,dsh-version,tool-design,plugin-details,artwork,verification}.md`). Record any delta in `package.json` `engines.dsh` and PR body. Use `engines.dsh: "^0.3.0-rc.4"` (when present it alone decides compatibility).
- [x] **Step 2:** Write failing `tests/scaffold.test.ts` asserting `package.json` declares `type: "module"`, `dsh.bundle.patch: "./cordis.patch.yml"`, prerelease-aware `engines.dsh`, `engines.node >=22`, `cordis.patch.yml` inserts `dsh-omnara`, and `Config` schema defaults match §5.1 of the spec. Write failing `tests/redact.test.ts` asserting `redactSecrets(text)` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer *`, and registered ephemeral `deviceCode` values. Also assert by static scan of `src/**` that no file imports (bare or `node:` specifier) `http`, `https`, `http2`, `net`, `tls`, `dgram`, `child_process`, `worker_threads`, `cluster`, `dns`, `fs`, `fs/promises`, and that `src/**` contains no dynamic `import()`, `createRequire`, `eval`, or `Function` (spec §7 R1); assert `apply(ctx, config)` on a minimal fake context registers no listener, opens zero timers/streams, and returns/disposes cleanly. **dsh-doc metadata/asset checks (spec §5.4):** assert `locale/en.json` has sentence-case `meta.title` (`Omnara agents`), a non-empty capability/usage `meta.description`, and `meta.detail: "docs/DETAIL.md"`; `docs/DETAIL.md` exists, is < 1 MiB, and is exactly one image line with meaningful alt text; `docs/preview.svg` exists, is self-contained SVG with `width="640"`/`height="300"` and no `<text>`, `<script>`, `<style>`, `<image>`, `<foreignObject>`, event handlers or animation; `icon.svg` exists, is valid self-contained SVG with `width="36"`/`height="36"`, no text/scripts/styles/images/foreignObject, and ≤ 256 KiB; `package.json` `exports` maps `"."`, `"./locale/*.json"`, and `"./icon"`; every target exists; `files` includes `dist`, `cordis.patch.yml`, `locale/*.json`, `docs`, `icon.svg`; and `src/index.ts` uses only the `apply` form (+ optional `inject`/`Config`/`name`) with no default-export service class.
- [x] **Step 3:** Implement minimal `package.json`, `cordis.patch.yml`, `src/config.ts`, `src/redact.ts`, `src/index.ts` exporting only `name`, `inject`, `Config`, `apply(ctx, config)` (apply form, no mixed default export), `locale/en.json`, `docs/DETAIL.md` (single feature-image line), text-free self-contained `docs/preview.svg`, and an original self-contained `icon.svg`. The original artwork is a simple, recognizable Omnara-agent motif (no brand mark copied, no text).
- [x] **Step 4:** Verify `npm test`, `npm run typecheck`, `npm run build`, and `npm pack --dry-run` (package file list includes `dist/`, `cordis.patch.yml`, `locale/en.json`, `docs/DETAIL.md`, `docs/preview.svg`, `icon.svg`, `README.md`; no tests/secrets). Commit.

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
- [x] **Step 1:** Write failing tests covering: unconfigured status, valid PAT status (`describe()` exposes only `configured`/`source`/`writable` — zero token slice/preview/`masked`), `403` org-key status (`principalKind: 'org_key_or_restricted'`), `401` expired/revoked status, `startDeviceAuth` with `OMNARA_CLI_OAUTH_CLIENT_ID` returning both URIs + `userCode` + ISO `expiresAt`, non-writable ref warning, `pollDeviceAuthToken` saving PAT via `ctx.credentials.set` **without returning PAT**, `DeviceAuthError` (`access_denied`, `expired_token`) clearing `deviceCode`, **abort-aware `sleep`+`fetch` stopping polling immediately on `exec.signal` with no background leak**, `exec.signal` abort during `omnara_login_poll` leaving the pending session reusable until `expiresAt`/terminal outcome (later poll completes it), **single-flight lock rejecting/coalescing concurrent polls on one `loginSessionId`**, **a PAT returned in HTTP 200 that races an abort still persisted**, `maxPollWaitMs` bounded window returning `pending`, `maxPendingLogins` eviction (expired first then oldest), `https:` enforcement on `apiBaseUrl`/`issuerUrl` (and explicit loopback test opt-in via `allowInsecureHttp`), `logout` calling `unset` (noting dashboard revocation), per-op re-resolution after `credentials` changes (no stale caching!), and `tools/pre-execute` matrix across `'ask-mutating'`, `'ask-all'`, `'allow-all'`.
- [x] **Step 2:** Implement `src/redact.ts` wiring, `src/client.ts`, `src/auth.ts`, `src/permissions.ts`, `src/service.ts`, and `src/tools/auth.ts`.
- [x] **Step 3:** Review the new tool definitions against `tool-design.md` (behavior not implementation; parameter rules on the parameter; each fact once; bounded outputs with truncation markers + locators) and keep `presentCall`/`presentResult` projections compact and consistent on mobile cards. Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 2 — Discovery & Agent Lifecycle Tools (`PR-3`)

**Files:**
- Create: `src/tools/projects.ts`, `src/tools/agents.ts`, `src/tool-helpers.ts`
- Modify: `src/index.ts`
- Test: `tests/tools-projects.test.ts`, `tests/tools-agents.test.ts`

**Tools:** `omnara_list_projects`, `omnara_list_resources`, `omnara_list_agents`, `omnara_get_agent`, `omnara_launch_agent`, `omnara_send_message`, `omnara_cancel_agent`, `omnara_archive_agent`.

**Steps:**
- [x] **Step 1:** Inspect exact `@omnara/sdk@0.1.67` `.d.ts` request/response types for every `sdk.*` call used in this batch (never guess field names!).
- [x] **Step 2:** Write failing tests using mocked SDK client verifying: default `orgID`/`projectID` fallback vs. explicit override, pagination cursor passthrough, `Idempotency-Key` passed per call on `launch`/`send` (never globally) with optional caller-supplied `idempotencyKey`, stable `agent_id`/`input_id` in results for mobile-resume retry safety (note verified API delta: the input response has **no `sequence`** — see Batch 2 log), `isConcurrencySafe` flags (`true` on reads, `false` on mutations), `ApiError` normalized + secret-redacted, and canonical output schema validation.
- [x] **Step 3:** Implement `src/tool-helpers.ts`, `src/tools/projects.ts`, `src/tools/agents.ts`, register in `src/index.ts`.
- [x] **Step 4:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 3 — Hybrid Durable SSE `StreamHub` & Timeline Tools (`PR-4`)

**Files:**
- Create: `src/stream-hub.ts`, `src/tools/events.ts`
- Modify: `src/service.ts`, `src/index.ts`
- Test: `tests/stream-hub.test.ts`, `tests/tools-events.test.ts`

**Tools:** `omnara_read_timeline`, `omnara_watch_agent`, `omnara_wait_for_update`.

**Steps:**
- [ ] **Step 1:** Write failing tests with injectable fake `openAgentEventStream` covering: saved event buffering & cursor filtering (`afterSequence`), `deltaPreviews` cleared on `reconnecting` → `connected(reconnected: true)`, `tool_call_update` setting `needsAuthoritativeRefresh`, `maxActiveStreams` cap, idle TTL eviction, Cordis fiber dispose aborting all streams cleanly, `omnara_wait_for_update` waking immediately on new saved event / `interaction_update` / bounded `timeoutMs` / caller `exec.signal` abort **without killing the shared watch**, durable cursor recovery via `omnara_read_timeline` after an aborted wait, `maxResponseBytes` cap on timeline reads with clean `truncated` flags, `maxEventTextBytes` truncation preserving `artifact_id`, and `output.render()` capped at `maxRenderTextChars` with plain tappable URLs (no wide ASCII tables).
- [ ] **Step 2:** Implement `src/stream-hub.ts` and `src/tools/events.ts`, wire into `OmnaraService` disposal.
- [ ] **Step 3:** Verify `npm test`, `npm run typecheck`, `npm run build` pass. Commit.

---

### Batch 4 — Interactions, Core Artifact Reader & UI Presentation (`PR-5`)

**Files:**
- Create: `src/tools/interactions.ts`, `src/tools/artifacts.ts`, `src/presentation.ts`
- Modify: `src/index.ts`, `src/permissions.ts`, `src/tools/auth.ts`, `src/tools/agents.ts`, `src/tools/events.ts`
- Test: `tests/tools-interactions.test.ts`, `tests/tools-artifacts.test.ts`, `tests/presentation.test.ts`, `tests/permissions.test.ts` (artifact row)

**Tools:** `omnara_interactions` (`list` | `resolve`), `omnara_artifact` (**core**, `isConcurrencySafe: true`, `allow` in `ask-mutating`; actions `get` | `read` | `list_from_timeline`).

**Steps:**
- [ ] **Step 1:** Inspect exact installed `@omnara/sdk@0.1.67` types for `sdk.getArtifact`, `sdk.getArtifactContent`, `sdk.listEvents` (and confirm only `getArtifact`/`getArtifactContent` exist — there is no `listArtifacts`, `uploadArtifact`, or `deleteArtifact`). Write failing tests covering: `list` including subagents (`include_subagents: true`), `resolve` permission (`ask`), conflict handling (`409` already resolved), `omnara_artifact` actions — `get` returns metadata + digest; `read` returns a UTF-8 text preview capped by `maxEventTextBytes`/`maxRenderTextChars` with `truncated: true` and digest, while binary content returns metadata + digest only (no local `fs` writes); `list_from_timeline` performs a bounded `sdk.listEvents` scan, labels results timeline-derived (never a global list), and handles missing/oversized content cleanly; strict output schemas with negative extra-secret-field tests; pure `presentCall`/`presentResult` projections with secret redaction; permissions classification for artifact actions.
- [ ] **Step 2:** Implement interactions, core artifact reader, and pure UI presenters; update `src/permissions.ts` and `src/index.ts` (16 tools registered after this batch). Keep zero `fs` imports and zero timers/streams at `apply`.
- [ ] **Step 3:** Review new tool definitions against `tool-design.md` (behavior not implementation; parameter rules on parameters; each fact once; bounded outputs with truncation markers + locators) and keep `presentCall`/`presentResult` compact on mobile cards. Verify `npm run verify` passes and docs parity rule satisfied (README tool table/count 16, locale description, plan log, pack). Commit.

---

### Batch 4b — Memory Stores & Files (`PR-6`)

**Files:**
- Create: `src/tools/memory.ts`
- Modify: `src/index.ts`, `src/permissions.ts`, `src/presentation.ts`
- Test: `tests/tools-memory.test.ts`, `tests/permissions.test.ts` (memory rows), `tests/presentation.test.ts` (memory views)

**Tools:** `omnara_memory_stores` (`action: "list" | "list_org" | "get" | "create" | "update" | "delete"`), `omnara_memory_files` (`action: "list" | "read" | "write" | "delete"`).

**Interfaces:**
- `src/tools/memory.ts`: `registerMemoryTools(ctx, config, service)` (or equivalent following Batch 2/4 patterns), with action-discriminated argument/output schemas and typed error mapping.
- `src/permissions.ts`: add `omnara_memory_stores` (`list`/`list_org`/`get` → allow; `create`/`update`/`delete` → ask) and `omnara_memory_files` (`list`/`read` → allow; `write`/`delete` → ask) to `classifyPermission`; delete actions carry an explicit destructive warning.

**Steps:**
- [ ] **Step 1:** Inspect the exact installed `@omnara/sdk@0.1.67` types/signatures for all 10 memory functions (`listMemoryStores`, `listOrgMemoryStores`, `getMemoryStore`, `createMemoryStore`, `updateMemoryStore`, `deleteMemoryStore`, `listMemoryFiles`, `downloadMemoryFile`, `writeMemoryFile`, `deleteMemoryFile`) plus `MAX_MEMORY_FILE_BYTES` and `FILE_DIGEST_HEADER` (`"X-Omnara-File-Digest"`); record route/param/body deltas (including whether `writeMemoryFile` accepts `expected_digest`, digest headers, and how binary vs text content is returned). Do not guess field names.
- [ ] **Step 2:** Write failing tests with mocked SDK/fetch covering: `omnara_memory_stores` all actions (org/project/store ID resolution consistent with Batch 2; pagination cursors for list/list_org; `create`/`update`/`delete` permission `ask` and destructive warning on delete); `omnara_memory_files` all actions; `write` UTF-8 text in memory only (no `fs` I/O), **fail-closed refusal before any SDK call when the payload exceeds `MAX_MEMORY_FILE_BYTES`** (and boundary at exactly the cap), optimistic `expected_digest` passthrough when supported; `read` bounded UTF-8 text preview capped at `maxEventTextBytes`/`maxRenderTextChars` with `truncated: true` + `FILE_DIGEST_HEADER` digest, and binary content metadata + digest only; `delete` file/store confirmation/permission; strict output schemas with negative extra-secret-field tests; `isConcurrencySafe` true for reads, false for mutations; error normalization + redaction (no PAT/memory payload leakage); render bounded/redacted/mobile-friendly; permission matrix across all 3 modes for both tools; no `fs` imports and zero timers/streams at `apply`; 18 tools registered after this batch.
- [ ] **Step 3:** Implement `src/tools/memory.ts`, wire into `src/index.ts` and `src/permissions.ts`, add pure `presentCall`/`presentResult` views. Follow `tool-design.md`; verify `npm run verify` passes; update docs parity (README 18-tool table, locale description for memory, plan Batch 4b checked + delta log, pack) and commit.

---

### Batch 5 — Integration Suite, Secret-Leak Fuzzing, Bundle Check & Docs (`PR-7`)

**Files:**
- Create: `tests/e2e-mock-server.test.ts`, `tests/secret-leak-fuzz.test.ts`
- Modify: `README.md`

**Steps:**
- [ ] **Step 1:** Write an end-to-end test booting a local `node:http` mock Omnara API + OAuth device + SSE server, mounting the plugin on a minimal Cordis `Context` with an in-memory `Credentials` provider, and running the full cycle: `auth_status` (unauthenticated) → `login_start` → `login_poll` → `launch_agent` → `watch_agent(start)` → `send_message` → `wait_for_update` (saved event + `tool_call_update` + reconnect) → `interactions(resolve)` → `read_timeline` → `artifact(get/read/list_from_timeline)` → `memory_stores(list/get/create/update/delete)` → `memory_files(write/list/read/delete)` + `MAX_MEMORY_FILE_BYTES` refusal → `archive_agent` → `logout` → fiber dispose (zero dangling timers/sockets/open handles, and no listening server was ever opened).
- [ ] **Step 2:** Write `tests/secret-leak-fuzz.test.ts` injecting sentinel PAT, org key, `deviceCode`, artifact payloads, and memory file payloads across headers, JSON bodies, SSE errors, and HTTP 401/403/500 responses and asserting zero occurrences in any tool result, rendered text, or UI view.
- [ ] **Step 3:** Run `npm pack --dry-run` (verifying `dist/`, `cordis.patch.yml`, `locale/en.json`, `docs/DETAIL.md`, `docs/preview.svg`, `icon.svg`, `README.md`, `LICENSE` included and zero test/secret files packaged). Complete `README.md` (install via `dsh plugin add`, auth/OAuth + org-key + self-hosted config, permission modes, zero-code alternative using the built-in `@deepseek-ai/dsh-mcp-client` with `{ serverName, transport: 'streamable-http', url, failOnStartupError: true }`, and the honest unverified `dsh` CLI live-install check). **Measure first-turn prompt token count for the 19-tool surface** and record it in the PR (tool-definition discipline, `tool-design.md`). **Run one UI/UX expert review via a subagent** covering discoverability, main flow, feedback, and mobile/card consistency; fix substantiated issues in scope. Verification honesty: do not launch a browser from shell, alter `HOME`, inspect personal browser profiles, or extract SVGs to fake screenshots; with no live browser attached, report rendered icon/detail/UI as **UNVERIFIED** and verify only manifest/resources/asset bytes. (Note: the E2E test's local `node:http` mock server is test-only and allowed; the R1 static scan covers `src/**` only.)
- [ ] **Step 4:** Full `npm run verify`, exact-SHA review (spec + code quality), merge.

---

## Verified Deltas, Rulings & Deferred Findings Log (per merged PR)

### Batch 0 — PR #1, merged `bfb8b53` (head `b90ac42`)
- **Verified API/type facts:** `@deepseek-ai/dsh-credentials@0.3.0-rc.4`: event is `credentials/reference-updated`; `resolve()` returns `{ value, source } | undefined`; `describe()` returns `{ configured, source?, writable, masked? }` (`masked` deliberately never exposed). `@deepseek-ai/dsh-tools@0.3.0-rc.4`: `defineTool` uses the implicit open-object parameter DSL with `required: true`; `PreToolDecision` is a `kind`-tagged union (`allow`/`ask`/`deny`/`cancel`). `Config` uses `.default({})` so Cordis passes defaults; cross-field HTTPS check moved to `apply()` via `assertSecureUrls` so Standard Schema returns structured issues. `engines.dsh: "^0.3.0-rc.4"` (present → alone decides compatibility). Tiered `files` negation `!docs/superpowers` excludes internal docs while retaining `docs/DETAIL.md` + `docs/preview.svg`.
- **Rulings:** MIT license; `tsconfig.build.json` + `pretest`/`prepack` build so `exports` targets exist; packlist test asserts real `npm pack --dry-run --json` output; redaction handles quoted/JSON/escaped Bearer values, case-insensitive + URL-encoded tokens, and non-string input fail-closed; icon guard rejects rect/path/`%`/`px` full-canvas backgrounds.
- **Review rounds:** 4 (12 findings fixed; 35 tests green at merge).
- **Deferred / unverified:** live `dsh plugin add` / `--dump-config` (no dsh CLI); rendered icon/detail/UI (no browser); Node 22 runtime (tested on Node 24).
- **Docs parity at merge:** README (status/tool count = 0 at PR-1), `locale/en.json`, `docs/DETAIL.md`, plan checkboxes/deltas updated retroactively in `main` docs commit (parity rule added after PR-1/PR-2 merged).

### Batch 1 — PR #2, merged `c742d80` (head `31b6248`)
- **Verified API/type facts:** `sdk.getCurrentUser` lives on the `sdk` namespace (not a top-level export) and returns `{ data, request, response }`. `pollDeviceAuthToken` options are `{ tokenEndpoint, clientId, deviceCode, intervalSeconds, fetch?, sleep? }` with **no `AbortSignal`**. `DeviceAuthError.code` is `access_denied | expired_token`. `tools/pre-execute` listener receives `(exec, next)` with `exec.name`, `exec.arguments`, `exec.signal`. `ctx.credentials.describe()` only `configured`/`source`/`writable` exposed.
- **Rulings:** single-flight concurrent poll rejects with `OmnaraAuthError` code `login_poll_in_flight` (lock released in `finally`); tool timeouts 15 s status, 20 s login start, 15 s logout, `maxPollWaitMs + 5 s` poll; `OmnaraService` internal, mounted via `ctx.provide('omnara', service)` with `ctx.effect` cleanup; default token name `dsh-omnara (<os.hostname()>)` (not CLI-branded `cliLoginTokenName`); `credential_store_failed` keeps pending session; logout pre-abort rejects before `unset`/clearing, post-`unset` abort clears pending logins then rejects; upstream profile fields redacted in canonical output and render; `additionalProperties: false` pinned by negative schema tests.
- **Review rounds:** 2 (7 findings fixed; 103 tests green at merge; all 4 surviving mutations killed).
- **Deferred / unverified:** live dsh host install/activation; real network OAuth/API (fakes only; Batch 5 E2E mock server); rendered tool cards/`presentCall`/`presentResult` (Batch 4).

### Batch 2 — in progress (`batch-2/agents`)
- **Verified API/type facts (`@omnara/sdk@0.1.67`):** Batch 2 operations are on the `sdk` namespace: `getCurrentUser`, `listVisibleProjects`, `listAgentProfiles`, `listMachinePools`, `listVisibleProjectMachines`, `listAgents`, `listAgentSubagents`, `getAgent`, `getAgentUsage`, `createAgent`, `createAgentInput`, `cancelAgent`, `cancelQueuedBacklogInput`, `archiveAgent`. Path params: `listVisibleProjects`/`listMachinePools` require `orgID`; `listAgentProfiles`/`listVisibleProjectMachines`/`listAgents`/`getAgent`/`getAgentUsage`/`createAgent`/`createAgentInput`/`cancelAgent`/`archiveAgent` require `orgID`+`projectID`; `listAgentSubagents`/`cancelQueuedBacklogInput`/`archiveAgent` etc. also require `agentID` (plus `inputID` for `cancelQueuedBacklogInput`). All list endpoints accept `query: { limit (int 1..100, default 50), cursor (max 1024) }` and return `{ data: [...], next_cursor: string | null }`; `listAgents` adds name/agent_profile_id/parent_agent_id/include_subagents/include_archived/activity_state/include_usage/sort; `listAgentSubagents` supports only limit/cursor. `createAgent` and `createAgentInput` take per-call `headers: { 'Idempotency-Key': string }`; the SDK rejects client-wide `Idempotency-Key` headers with a `TypeError`. `createAgent` returns 201 `LaunchAgentResponse` (`{ agent, agent_config, machine_bindings, agent_input? }`) or 200 `CurrentAgentResponse` (`{ agent }`) on replay. **API delta vs plan/spec:** `createAgentInput` returns `AgentInputEnvelope.agent_input` with `id`, `agent_id`, `state` (`scheduled|received|resolved|canceled`), `delivery_mode` (`queued|steering|immediate`), `queued_at`, `input_kind`, and optional `input_idempotency_key`; **there is no `sequence` field on the input response** (`sequence` exists only on durable `AgentEvent` frames, Batch 3). `cancelAgent` returns `{ event: AgentEvent | null, runtime_cancel_requested, affected, actor_id? }`; `cancelQueuedBacklogInput` returns `{ ok }`; `archiveAgent` returns `{ agent }`; `getAgent` returns `{ agent, managed, machine_ids, mcp_connections, ancestors? }` with `agent.activity.open_interactions.{question_count,permission_request_count}`, `running_processes`, and `working_subagents`; `getAgentUsage` returns `UsageReport.totals`. The SDK validates every response at runtime with generated Zod schemas (unknown enums relaxed), so malformed fixtures surface as `ZodError` normalized/redacted like any other failure. `@omnara/sdk` request retries default to 2 for idempotent/keyed requests; 401/403/404/409 are not retried and non-keyed POSTs (cancel) are not retried.
- **Rulings:** ID resolution is explicit tool argument → configured `defaultOrgId`/`defaultProjectId` → (organization only) `getCurrentUser` auto-selects when exactly one organization is visible; multiple/zero visible organizations throw `OmnaraMissingIdError` (`omnara_missing_org_id`, actionable message listing visible organizations). Missing project throws `OmnaraMissingIdError` (`omnara_missing_project_id`). Invalid documented ranges reject before any request with `OmnaraInvalidArgumentError` (`omnara_invalid_argument`): `limit` outside 1..100, empty/>1024 `cursor`, `idempotencyKey` outside 1..255 chars. `omnara_cancel_agent` arg shape is `{ agentId, inputId? }`: with `inputId` it calls `cancelQueuedBacklogInput`, otherwise `cancelAgent`; output is discriminated by `target: 'agent' | 'backlog_input'`. Tool timeouts: reads 15 000 ms, mutations 20 000 ms, all forward `exec.signal` and short-circuit a pre-aborted signal with `AbortError`. Idempotency keys: caller-supplied used verbatim; otherwise `dsh-omnara-<randomUUID>` per call from `OmnaraService.nextIdempotencyKey()`; attached only to that call's headers and returned (redacted) in the result so a resumed client can retry the same key; `launch`/`send` report `replayed: true` on HTTP 200 and stable `agentId`/`inputId`. All `ApiError`/transport failures go through `normalizeToolError` → `redactSecrets`; `409` becomes `OmnaraApiError` preserving status/code/retryAfterMs with an actionable hint (`idempotency_key_conflict` → retry original args/new key; otherwise refresh with `omnara_get_agent`); 401/403/404/500 preserved with redacted server detail. `isConcurrencySafe`: `true` for list_projects/list_resources/list_agents/get_agent, `false` for launch/send/cancel/archive. Output schemas are strict (`additionalProperties: false`) with camelCase fields mapped from SDK snake_case; `nextCursor` is `string | null`; `render()` yields redacted, bounded bullet lines (`maxRenderTextChars`, `[truncated]` marker) with `More results: call <tool> with cursor <cursor> (nextCursor).` and no ASCII tables. README/locale updated for parity (12-tool surface; `## Shipped tools (12 of the planned 19)`, install/development sections preserved, `UNVERIFIED` limits kept); `locale/en.json` advertises Batch 2 discovery/lifecycle only and no unimplemented tools; `docs/DETAIL.md` alt stays neutral; package `exports`/`files` needed no change (new modules are inside `dist`, pack total 52 files, no tests/internal docs/secrets). `npm run verify` (typecheck + test + build + pack dry-run) is the quality gate and `tests/docs-parity.test.ts` pins the exact 12-of-19 shipped table (no unimplemented tool rows), truthful `Status (live on main)` wording, and locale exclusions for timeline/watch/interaction/artifact/memory. In-flight abort tests pin `exec.signal` forwarding into the SDK request signal (`signal.aborted === true`) across all 8 Batch 2 tools; cursor boundary tests pin rejection of empty/>1024 cursors before any request plus 1024-character cursor passthrough. The no-`sequence` input-response delta is reflected in spec §5.2 row 10 and Batch 2 Step 2 (merged from `main` @ `539d1eb`).
- **Deferred / unverified:** Review status: round 1 findings S1–S5 addressed (in-flight abort tests, cursor boundary tests, extended docs-parity contract, truthful README status wording, no-`sequence` delta noted in spec/plan); exact-SHA re-review pending; live Omnara API network calls and live `dsh` plugin install remain unverified (injected fakes only); `getAgentUsage` totals are included only when `includeUsage: true` and not per-subagent breakdown; first-turn prompt token measurement for the full 19-tool surface is deferred to Batch 5; Batch 3+ tools (timeline/watch/wait, interactions, core artifact, memory stores/files) intentionally not implemented; GitHub Actions CI workflow is deferred (the GitHub App token available here lacks `workflows` permission), so the local `npm run verify` gate is the evidence source.

### Batch 3 — pending (`PR-4`)
- (To be filled at PR #4 review/merge.)

### Batch 4 — pending (`PR-5`)
- (To be filled at PR #5 review/merge; core artifact actions get/read/list_from_timeline, no global list.)

### Batch 4b — pending (`PR-6`)
- (To be filled at PR #6 review/merge; memory stores/files, MAX_MEMORY_FILE_BYTES fail-closed, digest, zero fs.)

### Batch 5 — pending (`PR-7`)
- (To be filled at PR #7 review/merge; 19-tool token count, E2E incl. artifacts+memory, fuzz, pack, UI/UX review.)
