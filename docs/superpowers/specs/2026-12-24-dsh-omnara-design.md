# `dsh-omnara` — DeepSeek Harness Plugin Wrapping `@omnara/sdk` (Design Spec)

**Date:** 2026-12-24
**Repository:** `https://github.com/mkarmona/dsh-omnara` (empty at design time)
**Author:** Pan (senior advisor), for Atlas (coordinator) and the maintainer
**Status:** Proposed design + batched plan ready for implementation

---

## 1. Intent & Why

DeepSeek Harness (`dsh`) is a Cordis-based plugin runtime where capabilities are registered as typed tools via `ctx.tools.register(defineTool({...}))`, secrets are resolved per operation through `ctx.credentials`, and installable plugins are distributed as npm bundles declaring `dsh.bundle.patch`. Omnara exposes a full TypeScript SDK (`@omnara/sdk@0.1.67`, Node 22+) with built-in RFC 8628 OAuth 2.0 Device Authorization Grant helpers (`startDeviceAuth`, `pollDeviceAuthToken`), auto-reconnecting SSE event streaming (`openAgentEventStream`), retry/deadline policies, and typed `sdk.*` REST operations.

`dsh-omnara` bridges the two natively so a `dsh` agent or user can:
1. Check login state immediately without leaking tokens, and complete browser-approved OAuth Device Login when unauthenticated (with explicit user consent and durable storage via `ctx.credentials`).
2. Launch, inspect, message, cancel, archive, and resolve interactions on Omnara agents cleanly through typed, permission-gated tools.
3. Follow agent progress efficiently via a **hybrid durable SSE hub + bounded pull/wait tools** that respects `dsh`'s single-value `ToolDefinition.execute` contract, cancellation signals, and reconnection safety.

---

## 2. Verified Upstream Facts (Checked 2026-12-24)

### 2.1 `@omnara/sdk@0.1.67` (npm tarball + official docs)
- **Runtime:** Node.js `>=22`; dependencies `zod@^4.6.7`, `yaml@^2.9.1`, `jsonc-parser@^3.3.1`, `standardwebhooks@1.4.2`; Apache-2.0.
- **Entry points:** `@omnara/sdk` (Node client, auth, streaming), `./browser`, `./tanstack`, `./zod`, `./config-source`.
- **Client & resilience:** `createOmnaraClient({ baseUrl?, auth, maxRetries?, timeoutMs? })` defaults to 2 retries on network/408/429/500/502/503/504 (replay-safe operations only), honors `Retry-After` (up to 60 s), rejects global `Idempotency-Key` headers (pass per call!).
- **Auth & OAuth Device Grant (`docs.omnara.com/api/authentication` + `dist/index.d.ts`):**
  - Token types: personal API key `omnara_pat_v1_…` (user roles, `/me` user-only) and org API key `omnara_org_v1_…` (service principal). Treat bearer tokens as opaque.
  - Built-in RFC 8628 helpers:
    - `OMNARA_CLI_OAUTH_CLIENT_ID = "omnara-cli"` *(hard constraint: only `"omnara-cli"` is currently registered as a public client!)*
    - `OAUTH_DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"`
    - `startDeviceAuth({ issuerUrl, clientId, tokenName?, fetch? }): Promise<DeviceAuthStart>` (returns `deviceCode`, `userCode`, `verificationUri`, `verificationUriComplete`, `expiresInSeconds`, `intervalSeconds`, `tokenEndpoint`, `clientId`).
    - `pollDeviceAuthToken({ tokenEndpoint, clientId, deviceCode, intervalSeconds, fetch?, sleep? }): Promise<string>` (returns an `omnara_pat_v1_…` PAT that does **not** expire automatically; throws `DeviceAuthError` with `'access_denied' | 'expired_token'`).
  - Default hosted URLs: API `https://api.omnara.com/v1`; OAuth issuer/metadata `https://app.omnara.com` (`/.well-known/oauth-authorization-server`). Self-hosted uses `<origin>/api/v1` and `<origin>`.
- **Streaming (`docs.omnara.com/events/streaming` + `dist/index.d.ts`):**
  - `openAgentEventStream({ client, path, query, headers, signal, onConnectionStateChange }): AsyncGenerator<AgentEventStreamFrame>` auto-reconnects on transient HTTP/transport/`service_unavailable` errors using `Last-Event-ID`.
  - Saved SSE events (`sequence` as `id`): `agent_input`, `model_output`, `tool_result`, `context_checkpoint`.
  - Ephemeral SSE frames (not replayed): `model_output_delta` (preview only — replace with `model_output`; clear on reconnect), `tool_call_update` (includes subagent frames from any depth — treat as a signal to query authoritative `listAgentInteractions` / `listToolCalls`).
  - `error` frame closes response; only `service_unavailable` is retried.
- **Verified `sdk.*` operations (from `dist/chunk-3AL52H34.js`, 113 matched names):**
  - Identity/projects: `getCurrentUser`, `listVisibleProjects`
  - Resources: `listAgentProfiles`, `listMachinePools`, `listVisibleMachines`, `listVisibleProjectMachines`, `listAgentConfigs`, `getAgentConfig`, `createAgentConfig`
  - Agents: `listAgents`, `listOrgAgents`, `listAgentSubagents`, `getAgent`, `getAgentUsage`, `createAgent`, `cancelAgent`, `archiveAgent`
  - Inputs/backlog: `createAgentInput`, `listQueuedBacklogInputs`, `cancelQueuedBacklogInput`
  - Timeline/turns: `listEvents`, `listTurns`, `listTurnEvents`, `getTurnTrace`, `streamEvents`
  - Interactions/tool calls: `listAgentInteractions`, `listProjectInteractions`, `resolveAgentInteraction`, `listToolCalls`, `listProjectToolCalls`, `getToolCall`, `submitToolCallResult`
  - Artifacts: **only** `getArtifact` and `getArtifactContent` exist in `@omnara/sdk@0.1.67` — there is **no** `listArtifacts`, `uploadArtifact`, or `deleteArtifact`; never claim a global artifact list (timeline-derived references only).
  - Memory: all 10 functions exist — stores (`listMemoryStores`, `listOrgMemoryStores`, `getMemoryStore`, `createMemoryStore`, `updateMemoryStore`, `deleteMemoryStore`) and files (`listMemoryFiles`, `downloadMemoryFile`, `writeMemoryFile`, `deleteMemoryFile`). Exported constants: `MAX_MEMORY_FILE_BYTES`, `FILE_DIGEST_HEADER = "X-Omnara-File-Digest"`.
  - Personal tokens: `listPersonalAccessTokens`, `revokePersonalAccessToken`

### 2.2 DeepSeek Harness (`dsh`) (npm tarballs + official docs)
- **Dist-tags checked:** `@deepseek-ai/dsh` `latest = 0.3.0-rc.4` (`next = 0.3.0-rc.5`, `alpha = 0.4.0-alpha.1`). `@deepseek-ai/dsh-tools` `0.3.0-rc.4` exists; `@deepseek-ai/dsh-credentials` `0.0.1-rc.1` (`next = 0.3.0-rc.5`); `@deepseek-ai/dsh-commands` `0.0.1-rc.1` (`next = 0.3.0-rc.5`); `@deepseek-ai/dsh-user-questions` `0.0.1-rc.3` (`next = 0.3.0-rc.5`).
- **Bundle manifest:** `package.json` with `"type": "module"`, `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`, `"engines": { "dsh": "^0.3.0-rc.4" }` (official `dsh-doc` rule: copy the running/tested version exactly as the prerelease lower bound; when `engines.dsh` is present **it alone decides compatibility** and `@deepseek-ai/dsh*` peer ranges are ignored; never `workspace:`, empty, or invalid), host-shared deps in both `peerDependencies` and `devDependencies`.
- **Cordis plugin shape:** exports `name`, optional `inject` (e.g., `['tools', 'credentials']`), optional `Config` (`@deepseek-ai/schemastery`), and `apply(ctx, config)` — **apply form only**, never mixed with the alternative default-export service-class form (official `dsh-doc` `host-plugin.md` rule). Register every resource inside `apply` via `ctx.effect`/`ctx.on`/`ctx.tools.register(...)` returning cleanup; `OmnaraService` is an internal Cordis service mounted by `apply`, not the package default export.
- **Tool contract (`@deepseek-ai/dsh-tools`):**
  - `ctx.tools.register(defineTool({ name, description, parameters, output: { schema, render, presentationMeta? }, execute(args, exec), timeoutMs?, isConcurrencySafe?(args), presentCall?, presentResult? }))`.
  - `execute` must return a **canonical lossless-JSON value** matching `output.schema`, honor `exec.signal`, and settle cleanly before returning.
  - `isConcurrencySafe(args)` defaults to exclusive unless returning strictly `true`.
  - `tools/pre-execute` waterfall allows returning `allow` / `deny` / `ask` (missing approval support turns `ask` into denial).
- **Host-side agent wake APIs (verified in `@deepseek-ai/dsh-agent@0.3.0-rc.4` `lib/types/runtime-types.d.ts:204-237`; `UserMessage` in `@deepseek-ai/dsh-llm/lib/types/message.d.ts`):** an agent exposes `send(message: UserMessage, target: InboxTarget, wakeup: boolean)`, `followup(message: UserMessage)` (queues an ordinary follow-up turn and wakes the driver), `steer(message: UserMessage)` (nearest-step steering; opens a turn when idle), and `inject(message: UserMessage)` (silent context, never wakes an idle driver). The plugin can use these in-process from tool execution (`exec.agent`) for an **opt-in v2 wake bridge** — no daemon, webhook, or OS push involved.
- **Credentials seam (`@deepseek-ai/dsh-credentials`):**
  - `credentialRef('OMNARA_TOKEN')` (POSIX env-var identifier).
  - `ctx.credentials.resolve(ref)` *(per-operation — never cache across operations!)*, `describe(ref)` (`{ configured, source?, writable }` — safe for UI, never exposes secret), `set(ref, value)` *(rejects if shadowed by a read-only source such as ambient `process.env`!)*, `unset(ref)`, event `'credentials/updated'`.

### 2.3 Explicitly Unverified Items (Must Verify in Batch 0/1)
1. Exact `@deepseek-ai/dsh-tools@0.3.0-rc.4` minor type deltas vs. `0.0.1-rc.1` (`ToolRunContext`, `ToolOutputDefinition`, `PreToolDecision`). Verify with `tsc --noEmit` in Batch 0.
2. Exact request/response body schemas of `sdk.createAgent`, `sdk.createAgentInput`, `sdk.resolveAgentInteraction`, `sdk.listAgents`, `sdk.listAgentInteractions`, `sdk.getArtifactContent` inside `@omnara/sdk@0.1.67`'s installed `.d.ts`. Verify in Batches 2–4.
3. Exact behavior of `dsh-credentials` writable storage backend in a real `dsh` profile (e.g., whether `set()` writes to user-env/file when `OMNARA_TOKEN` is unset vs. throws when exported in shell). Handle both gracefully and test.
4. `dsh plugin add` + `dsh --profile <name> --dump-config` live test requires a local `dsh` CLI install (document exact command if absent in CI).
5. `omnara` CLI credential-file path on disk (e.g., `~/.omnara/...`): **deliberately do NOT depend on parsing undocumented CLI internal files**; use `ctx.credentials` + `OMNARA_TOKEN` + RFC 8628 Device Login instead.

---

## 3. Goals, Non-Goals, & Anti-Goals

### Goals
1. Native Cordis `dsh` bundle (`dsh-omnara`) installable via `dsh plugin add` and loadable via `cordis.patch.yml`.
2. Zero-leak auth lifecycle: login check (`omnara_auth_status`), RFC 8628 OAuth Device Login (`omnara_login_start` + `omnara_login_poll`) using `@omnara/sdk`'s native helpers, logout (`omnara_logout`), and per-operation `ctx.credentials` resolution.
3. Explicit permission gating via `dsh`'s `tools/pre-execute` waterfall (`ask` by default for auth mutations, agent launch/cancel/archive, and interaction resolution; configurable policy).
4. Reliable, efficient agent communication cycle using a **Cordis `Service` (`ctx.omnara`)** hosting an in-process **hybrid durable SSE hub (`openAgentEventStream`) + bounded cursor pull/wait tools**.
5. Strict TDD across every batch (unit + mocked SSE/HTTP integration + secret-leak fuzz tests).
6. (v2, Batch 6/PR-8) An **opt-in, default-OFF reactive wake bridge** that can wake the `dsh` Host agent loop in-process when a watched Omnara agent produces a meaningful event, with debounce, rate cap, deduplication, prompt-injection tagging, and immediate disarm on stop/logout/dispose.

### Non-Goals
- Building a custom OAuth server, PKCE flow, or undocumented client ID (Omnara only registers `client_id: "omnara-cli"` for device auth).
- Building a public webhook ingress HTTP server (`verifyEventWebhook` requires public HTTPS).
- Modifying `omnara-ai/omnara` or `deepseek-ai/deepseek-harness`.
- Reading/scraping undocumented `omnara` CLI internal config/keychain files.
- Implementing full admin CRUD (billing, org invitations, secrets/skills/model-provider management, daemon bootstrap) in v1.
- Any local filesystem read/write for artifacts or memory files (no `fs`; HTTP/UTF-8 text in memory only; no global artifact listing since `@omnara/sdk@0.1.67` has no `listArtifacts`).
- Any daemon, webhook ingress, or Apple APNs push for wake/notifications; the v2 wake bridge wakes only the in-process `dsh` Host agent loop (`agent.followup`/`steer`/`inject`) while the Host runs.

### Anti-Goals (Failure Conditions Even If Tests Pass)
- Ever returning, logging, serializing, or rendering a bearer token (`omnara_pat_v1_…` / `omnara_org_v1_…`) or `deviceCode` in any tool output, error message, or UI card.
- Caching a resolved credential string across tool calls (violates `ctx.credentials` contract).
- Silently opening a browser or initiating login without explicit user/tool consent.
- Returning unbounded event streams or giant raw artifacts that blow up the `dsh` model context.
- Retrying non-idempotent writes without a caller-supplied or stable `Idempotency-Key`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. Native Cordis `dsh` plugin wrapping `@omnara/sdk` + hybrid SSE hub** | TypeScript ESM bundle (`dsh.bundle.patch`), `ctx.credentials` for secrets, native `startDeviceAuth`/`pollDeviceAuthToken`, `tools/pre-execute` permission gate, `ctx.omnara` service owning `openAgentEventStream` ring buffers + bounded `wait_for_update` / `read_timeline` tools. | Best integration, zero scraping, survives reconnects via `Last-Event-ID`, clean `AbortSignal` & fiber cleanup, full replayable UI views. Moderate code (~1.2–1.8k LoC TS). | **PICKED** |
| **2. Thin wrapper spawning `omnara` CLI v1.0.66** | Shell out to `npx omnara ...` and parse stdout/JSON. | Fast prototype, reuses CLI login state — but fragile stdout parsing, slow cold starts, awkward `AbortSignal` & streaming, bypasses `ctx.credentials` & `tools/pre-execute`. | Rejected |
| **3. Attach `https://app.omnara.com/mcp` directly to `dsh` through its built-in `@deepseek-ai/dsh-mcp-client`** | Zero plugin code; add a patch row `{ id, name: '@deepseek-ai/dsh-mcp-client', config: { serverName, transport: 'streamable-http', url: 'https://app.omnara.com/mcp', failOnStartupError: true } }` and rely on remote MCP server + MCP OAuth. | Zero maintenance for basic chat — but loses Cordis-native `tools/pre-execute` permissions, custom `presentCall`/`presentResult` cards, persistent SSE ring buffers/`wait_for_update`, and `ctx.credentials` control. | Documented as zero-code alternative, not this repo |

### Why Hybrid Durable SSE + Bounded Pull/Wait Beats Polling and Webhooks
- **Polling** wastes API calls, adds turn-completion and approval latency, and still needs a cursor loop.
- **Webhooks** fail on local/desktop `dsh` runs behind NAT without a public HTTPS endpoint.
- **Pure unbounded streaming inside a tool call** violates `dsh`'s `ToolDefinition.execute` contract (must settle and return one canonical JSON value within `timeoutMs`).
- **Hybrid SSE hub + `omnara_wait_for_update` / `omnara_read_timeline`** gives **sub-second wake-up** on saved events and `tool_call_update` frames (including subagent approvals/questions!), automatic `Last-Event-ID` reconnect, zero public endpoint, bounded JSON payloads, and clean disposal on fiber teardown.

---

## 5. Architecture

```mermaid
flowchart LR
  DSH["dsh Agent / User"] --> PRE["tools/pre-execute\nPermission Gate\n(allow / ask / deny)"]
  PRE --> TOOLS["19 Registered Tools\n(defineTool + output.schema)"]
  TOOLS --> SVC["ctx.omnara Service\n(Cordis lifecycle & disposal)"]
  SVC --> AUTH["Auth & Credentials\nctx.credentials (per-op resolve)\nRFC 8628 startDeviceAuth / poll"]
  SVC --> CLI["@omnara/sdk Client\ncreateOmnaraClient + sdk.*"]
  SVC --> HUB["StreamHub (per agentID)\nopenAgentEventStream (SSE)\nLast-Event-ID + ring buffer\n+ pending interaction flag"]
  AUTH --> OMNARA_AUTH["Omnara OAuth\napp.omnara.com"]
  CLI --> OMNARA_API["Omnara API\napi.omnara.com/v1"]
  HUB --> OMNARA_API
```

### 5.1 Auth, Login Check, & Permission Model
- **Config (`Schema`):**
  - `apiBaseUrl`: string, default `'https://api.omnara.com/v1'`
  - `issuerUrl`: string, default `'https://app.omnara.com'`
  - `credentialRefName`: string, default `'OMNARA_TOKEN'` (validated via `credentialRef(...)`)
  - `defaultOrgId?`, `defaultProjectId?`: optional strings
  - `tokenName?`: optional string (max 64 chars; default `dsh-omnara (<hostname>)` via `cliLoginTokenName`). Because `client_id: "omnara-cli"` is shared with the Omnara CLI, a distinct name lets users identify and revoke the plugin's token in the dashboard.
  - `permissionMode`: `'ask-mutating' | 'ask-all' | 'allow-all'`, default `'ask-mutating'`
  - `maxEventsPerRead`: integer, default `50` (hard max `200`)
  - `maxEventTextBytes`: integer, default `65_536`
  - `maxRenderTextChars`: integer, default `4_096` (per `output.render()` block)
  - `maxResponseBytes`: integer, default `131_072` (canonical JSON response cap for timeline/artifact reads)
  - `maxActiveStreams`: integer, default `8`
  - `streamIdleTtlMs`: integer, default `900_000` (15 min)
  - `defaultWaitTimeoutMs`: integer, default `30_000` (hard max `120_000`)
  - `maxPollWaitMs`: integer, default `30_000` (bounded single-poll window; hard max `120_000`)
  - `maxPendingLogins`: integer, default `5` (hard max `20`; expired sessions evicted first, then oldest)
  - `allowInsecureHttp`: boolean, default `false` (explicit opt-in for loopback test mocks only; `apiBaseUrl`/`issuerUrl` must be `https:` by default)
  - **Batch 6 / v2 wake-bridge keys (added when Batch 6 lands):** `notifyDebounceMs`: integer, default `1_500`; `maxAutoWakesPerHour`: integer, default `30` (config-bounded hard cap)
- **Login check (`omnara_auth_status`):** calls `ctx.credentials.describe(ref)` + (if configured) `ctx.credentials.resolve(ref)` → `sdk.getCurrentUser({ client })` (note: Org API keys get `403` on `/me` — handle explicitly by reporting `principalKind: 'org_key_or_restricted'` rather than falsely claiming logged-out!). Expose only `configured`/`source`/`writable` from `describe()`; never return `masked` or any substring of the token (Omnara treats bearer tokens as opaque: store and send the complete value without parsing, slicing, or previewing it), and never echo the token value.
- **OAuth Device Login flow (2 explicit steps — zero silent browser launch):**
  1. `omnara_login_start` calls `startDeviceAuth({ issuerUrl, clientId: OMNARA_CLI_OAUTH_CLIENT_ID, tokenName })` (wrapping `fetch` with `exec.signal`), stores the pending `{ deviceCode, tokenEndpoint, clientId, intervalSeconds, expiresAt }` **strictly in plugin memory** keyed by an opaque `loginSessionId` (**never returning `deviceCode` to the model, never persisting it to disk**; capped by `maxPendingLogins`, evicting expired sessions first then oldest). It returns `{ loginSessionId, userCode, verificationUri, verificationUriComplete, expiresAt (ISO), expiresInSeconds, intervalSeconds, writable }` — **both** `verificationUriComplete` **and** `verificationUri` plus a plain copyable `userCode`, so a mobile SSO/WebView that drops query params still works. If `!info.writable` (e.g., read-only env var shadows the ref), warn upfront before the user approves in the browser. Minted PATs do **not** expire automatically; the result notes that revocation happens in the dashboard or via `revokePersonalAccessToken`.
  2. `omnara_login_poll` accepts `{ loginSessionId }` and runs at most one poll: a **single-flight lock per `loginSessionId`** rejects/coalesces concurrent polls (concurrent mobile taps must never double-poll `/device/token`), and a bounded `maxPollWaitMs` window prevents mobile HTTP/WS proxies from timing out the tool call. Because `pollDeviceAuthToken` has **no `AbortSignal` option** (`@omnara/sdk@0.1.67` options are `{ tokenEndpoint, clientId, deviceCode, intervalSeconds, fetch?, sleep? }`), wire `exec.signal` into **both** an abort-aware `sleep` and a per-attempt `fetch` signal so an abort stops polling immediately with no background leak. On timeout/abort before approval, return `{ status: 'pending', loginSessionId, nextPollAfterSeconds, expiresAt }` and **keep the pending session reusable** until `expiresAt` or a terminal outcome. **Race rule:** if an HTTP 200 carrying the PAT arrives just as abort fires, still persist it via `ctx.credentials.set(ref, pat)` and report `authenticated` — never drop a minted PAT. Handle `DeviceAuthError` `'access_denied' | 'expired_token'` cleanly as terminal outcomes; only terminal outcomes (`authenticated`, `access_denied`, `expired_token`, logout/shutdown) clear `deviceCode` from memory. Success returns `{ status: 'authenticated', user?, orgs?, storedSource }` — **never returning the token string**.
- **Permission gate (`tools/pre-execute`):**
  - Read-only (`allow` in `'ask-mutating'`): `omnara_auth_status`, `omnara_list_projects`, `omnara_list_resources`, `omnara_list_agents`, `omnara_get_agent`, `omnara_read_timeline`, `omnara_watch_agent` (`status`), `omnara_wait_for_update`, `omnara_interactions` (`list`), `omnara_artifact` (`get`/`read`/`list_from_timeline`), `omnara_memory_stores` (`list`/`list_org`/`get`), `omnara_memory_files` (`list`/`read`).
  - Mutating / external / auth (`ask` in `'ask-mutating'`): `omnara_login_start`, `omnara_login_poll`, `omnara_logout`, `omnara_launch_agent`, `omnara_send_message`, `omnara_cancel_agent`, `omnara_archive_agent`, `omnara_interactions` (`resolve`), `omnara_memory_stores` (`create`/`update`/`delete`), `omnara_memory_files` (`write`/`delete`). Destructive `delete` actions carry an explicit warning.
  - *(Note: missing approval support in `dsh` turns `ask` into denial automatically — safe fail-closed default!)*

### 5.2 Complete v1 Tool Surface (19 Tools: 16 Agent-Management + Core Artifact + Memory Stores/Files)

| # | Tool | Concurrent Safe | Permission (`ask-mutating`) | SDK Backing |
|---|---|---|---|---|
| 1 | `omnara_auth_status` | `true` | `allow` | `ctx.credentials.describe` + `sdk.getCurrentUser` |
| 2 | `omnara_login_start` | `false` | `ask` | `startDeviceAuth` (`clientId: OMNARA_CLI_OAUTH_CLIENT_ID`) |
| 3 | `omnara_login_poll` | `false` | `ask` | `pollDeviceAuthToken` + `ctx.credentials.set` |
| 4 | `omnara_logout` | `false` | `ask` | `ctx.credentials.unset` *(notes dashboard revocation)* |
| 5 | `omnara_list_projects` | `true` | `allow` | `sdk.getCurrentUser` + `sdk.listVisibleProjects` |
| 6 | `omnara_list_resources` | `true` | `allow` | `sdk.listAgentProfiles`, `listMachinePools`, `listVisibleProjectMachines` |
| 7 | `omnara_list_agents` | `true` | `allow` | `sdk.listAgents` / `sdk.listAgentSubagents` |
| 8 | `omnara_get_agent` | `true` | `allow` | `sdk.getAgent` (+ optional `getAgentUsage` / pending interaction count) |
| 9 | `omnara_launch_agent` | `false` | `ask` | `sdk.createAgent` (with `Idempotency-Key`; optional caller `idempotencyKey`; returns stable `agent_id`) |
| 10 | `omnara_send_message` | `false` | `ask` | `sdk.createAgentInput` (with `Idempotency-Key`; optional caller `idempotencyKey`; returns stable `input_id` + `inputState`/`deliveryMode`/`queuedAt`; **no `sequence`** on the input response — see plan Batch 2 log API delta) |
| 11 | `omnara_cancel_agent` | `false` | `ask` | `sdk.cancelAgent` / `sdk.cancelQueuedBacklogInput` |
| 12 | `omnara_archive_agent` | `false` | `ask` | `sdk.archiveAgent` |
| 13 | `omnara_read_timeline` | `true` | `allow` | `sdk.listTurns` / `sdk.listTurnEvents` / `sdk.listEvents` |
| 14 | `omnara_watch_agent` | `false` | `status: allow`; `start`/`stop`: `ask` (Batch 6: `notify !== "off"` also `ask`) | `StreamHub` (`start` / `status` / `stop`) wrapping `openAgentEventStream`; Batch 6 adds opt-in `notify?: "off" \| "inject" \| "followup" \| "steer"` (default `"off"`) and `notifyEvents?` |
| 15 | `omnara_wait_for_update` | `true` | `allow` | `StreamHub` bounded wait (`afterSequence`, `timeoutMs`, `exec.signal`) |
| 16 | `omnara_interactions` | `args.action === 'list'` | `list: allow` / `resolve: ask` | `sdk.listAgentInteractions` / `sdk.resolveAgentInteraction` |
| 17 | `omnara_artifact` *(core)* | `true` | `allow` | actions `get`/`read`/`list_from_timeline`: `sdk.getArtifact`, `sdk.getArtifactContent`, bounded `sdk.listEvents` scan (no `listArtifacts` exists) |
| 18 | `omnara_memory_stores` | `action in list/list_org/get` | `list/list_org/get: allow` / `create/update/delete: ask` | `sdk.listMemoryStores`, `listOrgMemoryStores`, `getMemoryStore`, `createMemoryStore`, `updateMemoryStore`, `deleteMemoryStore` |
| 19 | `omnara_memory_files` | `action in list/read` | `list/read: allow` / `write/delete: ask` | `sdk.listMemoryFiles`, `downloadMemoryFile`, `writeMemoryFile`, `deleteMemoryFile` (UTF-8 text in memory; `MAX_MEMORY_FILE_BYTES` fail-closed; `FILE_DIGEST_HEADER` digest) |

**Artifact/memory invariants:** `@omnara/sdk@0.1.67` exposes no global artifact list (`listArtifacts` does not exist), so `omnara_artifact(action: "list_from_timeline")` performs a bounded `sdk.listEvents` scan and is explicitly labeled timeline-derived — never a global list. `omnara_artifact(action: "read")` returns a bounded UTF-8 text preview (`truncated: true`) and, for binary content, metadata + digest only. Memory files are handled purely as UTF-8 text in memory with **zero `fs` I/O** (iOS R1/R5); `write` enforces `MAX_MEMORY_FILE_BYTES` fail-closed before any SDK call and passes optimistic `expected_digest` when the installed signature supports it; `read` returns a bounded UTF-8 text preview with `truncated: true` and the `FILE_DIGEST_HEADER` digest, or metadata + digest only for binary content. `delete` actions are destructive and require explicit `ask` permission.

### 5.3 StreamHub Behavior & Reconnect Discipline
- Tracks per-`agentID` state: `{ lastSavedSequence, connectionState, deltaPreviews (cleared on reconnect!), events (bounded ring buffer), pendingInteractionFlag, lastActivityAt, abortController, subscriberCount }`.
- On `connected` (especially `reconnected: true`): clear `deltaPreviews` and mark `needsAuthoritativeRefresh = true` (triggering `listAgentInteractions` / `listToolCalls` check before reporting clean idle state!).
- On `tool_call_update`: record wake signal and set `needsAuthoritativeRefresh = true` (never trust ephemeral lifecycle frames alone — they can arrive out of order or drop!).
- Idle eviction after `streamIdleTtlMs`; hard cap `maxActiveStreams` (rejects new stream cleanly with actionable hint to stop an unused watch); aborts all streams on Cordis fiber disposal.
- Bounded JSON projection truncates oversized text blocks beyond `maxEventTextBytes` with `truncated: true` + `artifact_id` pointer instead of dumping megabytes into the model context; timeline/artifact canonical JSON enforces `maxResponseBytes`, and every `output.render()` block enforces `maxRenderTextChars`.
- `apply(ctx, config)` registers **zero streams and zero timers**; `StreamHub` creates a watch connection/timer only after an explicit `omnara_watch_agent(start)` call.

### 5.4a Opt-In Host-Side Reactive Wake Bridge (Batch 6 / v2 — after v1 closes)

- **Strict opt-in, default OFF:** `omnara_watch_agent(action: "start")` accepts `notify?: "off" | "inject" | "followup" | "steer"` (default `"off"`) and `notifyEvents?: Array<"model_output" | "interaction" | "turn_error" | "stream_error">`. Enabling `notify !== "off"` returns `ask` in `ask-mutating` mode because it authorizes background turn wake-ups and token spend.
- **Exact mapping:** `"inject"` → `agent.inject(msg)`, `"followup"` → `agent.followup(msg)`, `"steer"` → `agent.steer(msg)`; the wake message is tagged clearly as **untrusted external Omnara data**, bounded to `maxRenderTextChars`, and includes a locator (`afterSequence`) to read full detail via `omnara_read_timeline`.
- **Anti-loop & safety guardrails (all pinned by TDD tests):** coalesce with `notifyDebounceMs` (default 1,500 ms) and hard rate cap `maxAutoWakesPerHour` (default 30; auto-pauses with a diagnostic notice when hit); dedupe on `(agentID, sequence)` for saved events and `(interactionID, state)` for interaction updates so SSE reconnect replay never double-wakes; filter to meaningful events only (`model_output` — never `model_output_delta`; `interaction_update`; failed/denied `tool_result`; terminal `error`), never heartbeats/deltas/echoes of our own `omnara_send_message`; disarm immediately on `omnara_watch_agent(stop)`, `omnara_logout`, target-agent disposal, or Cordis fiber dispose (zero dangling callbacks/timers).
- **iOS R3 boundary (honest):** this wakes the **in-process `dsh` Host agent loop** — no daemon, no webhook, no Apple APNs push. A suspended iPhone receives no push notification; when the phone resumes, the Host session already holds the woken turn's update.

### 5.4 Bundle Metadata, Packaging, Tool-Definition & Verification Rules (official `dsh-doc`)

Verified against `@deepseek-ai/dsh-agent-preset@0.3.0-rc.5` (`skills/dsh-doc/references/{host-plugin,dsh-version,tool-design,plugin-details,artwork,verification}.md` and `templates/mcp/`):

- **Display metadata (`locale/en.json`, mandatory):** `{ "meta": { "title": "Omnara agents", "description": "<what the plugin does, how to use it with exact UI labels, essential limitations/risks>", "detail": "docs/DETAIL.md" } }`. Title in **sentence case** (`Omnara agents`, not `Omnara Agents`). Add other locales only when translated cleanly; other locales may omit `meta.detail` to fall back to English. Display metadata is read by Plugin Manager without activating the plugin.
- **Detail document + feature image:** `docs/DETAIL.md` must be **exactly one image line** with meaningful alt text, e.g. `![Omnara agent timeline and approval card](preview.svg)`, paired with a self-contained `docs/preview.svg` (`width="640" height="300" viewBox="0 0 640 300"`, text-free illustration, no `<text>`/fonts/remote resources/scripts/event handlers/animation/stylesheets/`foreignObject`; `<image>` only for an unchanged redistribution-permitted brand asset as a base64 data URL; readable in light and dark themes). Functionality/usage belongs in `meta.description`, not below the image. A malformed `meta.detail`, missing file, or document > 1 MiB shows a **Retry** failure instead of falling back to README — so the declared path must exist and stay small. Keep per-image size well under the 5 MiB `detailImageMaxBytes` default.
- **Icon (`icon.svg`, mandatory):** original artwork, `width="36" height="36" viewBox="0 0 36 36"`, self-contained (no scripts, event handlers, `<style>`, animation, `<image>`, `foreignObject`; lettering as paths not `<text>`), ≤ 256 KiB, inside the package, no external symlinks/URLs. No tile/background; Plugin Manager draws the tile. Compare against installed plugin icons; verify it decodes.
- **Manifest exports/files:** `exports` must keep the runtime `"."` entry plus `"./locale/*.json": "./locale/*.json"` and `"./icon": "./icon.svg"` (a top-level `icon` path is the alternative; do not rely on README fallback). `files` must contain `dist`, `cordis.patch.yml`, `locale/*.json`, `docs`, `icon.svg` (plus `README.md`/`LICENSE`). Verify the **actual packed file list** with `npm pack --dry-run` (linked directory installs bypass `files`).
- **`engines.dsh` exclusivity:** `^0.3.0-rc.4` is the tested range (matches `0.3.0-rc.4`, `0.3.0-rc.5`, `0.3.0`, not `0.4.0`). When present it alone decides compatibility; do not rely on `peerDependencies` ranges for version gating.
- **Tool-definition discipline (Batches 1–4b):** describe **behavior, not implementation**; delete constraints the model learns from results; put defaults/ranges/pairing rules **on the parameter**; say each fact **once** (no duplication between description, parameter text, and guidance); keep outputs bounded with explicit truncation markers + locators; include a bounded amount of adjacent context where it saves follow-up calls. **Measure** first-turn prompt tokens for the 19-tool surface in Batch 5 (and before/after any definition change).
- **Verification honesty (Batch 5):** never launch a browser from shell, alter `HOME`, inspect personal browser profiles, or extract SVGs to fake screenshots. Run **one UI/UX expert review** via a subagent (discoverability, main user flow, feedback, visual/mobile-card consistency) with the user goal, plugin location, and available running-UI evidence; fix substantiated issues in scope. Without live browser control, verify manifest/resources/asset bytes and report rendered icon/detail/UI as **UNVERIFIED** — installation alone is not visual success.
- **Zero-code MCP alternative:** `dsh` ships `@deepseek-ai/dsh-mcp-client` (`transport: streamable-http`), so the README documents attaching `https://app.omnara.com/mcp` with a patch row `{ id, name: '@deepseek-ai/dsh-mcp-client', config: { serverName, transport: 'streamable-http', url, failOnStartupError: true } }` for users who do not need Cordis permission gating or the SSE hub.

---

## 6. What Is Left to the Builder (`talos_assistant`)
- Exact internal helper names and modular file splits inside `src/`.
- Exact `output.render()` formatting (concise, scannable, secret-redacted, capped by `maxRenderTextChars`).
- Exact original icon/preview artwork (self-contained, text-free, within the dsh-doc constraints in §5.4).
- `engines.dsh` is fixed to `^0.3.0-rc.4` unless the implementer verifies a different running dsh version (copy the exact version incl. prerelease suffix).
- Optional `ctx.commands` `/omnara` shortcut (status/login) if cleanly supported by `@deepseek-ai/dsh-commands` — nice-to-have in Batch 4b/5, NOT required for MVP.

---

## 7. iOS / iPhone Compatibility Constraints (Non-Negotiable)

**Deployment model:** `dsh-omnara` runs inside the `dsh` Host (macOS/Linux/Windows desktop or server, Node.js >= 22 per `@omnara/sdk` engines). An iPhone/iPad is a **client** of `dsh` (Safari/PWA or a DSH mobile companion app). The plugin never executes code on iOS and must not assume it does. If a `dsh` Host is ever run on iOS via an embedded/emulated environment, the constraints below still apply.

- **R1 - No daemons, listeners, or child processes.** iOS forbids background daemons and long-lived services. The plugin is a pure in-process Cordis plugin: no `http`/`https`/`http2`/`net`/`tls`/`dgram` servers, no webhook ingress, no scheduler/cron, no OS service registration (`launchd`/`systemd`/`omnarad`), no `child_process`/shell-outs/fork/exec, no `worker_threads`/`cluster`/`dns`/`fs`/`fs/promises`, and no dynamic `import()`/`createRequire`/`eval`/`Function` in `src/` (bare and `node:` specifiers alike). All streams, timers, and connections are owned by the Cordis fiber and disposed when it unloads; `apply(ctx, config)` opens **zero streams and zero timers**.
- **R2 - Login works without a loopback OAuth callback.** RFC 8628 Device Authorization Grant with `OMNARA_CLI_OAUTH_CLIENT_ID` (`omnara-cli`) and `verificationUriComplete` opened by the human in Safari/WebView. No localhost redirect listener, no custom URL scheme, no popup window. The host never auto-opens a browser (opening a browser on the host would not help a phone user). Pending login state (`deviceCode`, token endpoint) lives in host memory keyed by an opaque `loginSessionId`, so a client disconnect, app switch, or backgrounding never loses it. Aborting `omnara_login_poll` (e.g., the phone backgrounds and the client aborts the call) **must not discard** the pending session; it remains reusable until `expiresAt` or a terminal outcome (`authenticated`, `access_denied`, `expired_token`, logout/shutdown). Only terminal outcomes clear the stored `deviceCode`. Polling is single-flight per `loginSessionId`, bounded by `maxPollWaitMs`, and wires `exec.signal` into both an abort-aware `sleep` and a per-attempt `fetch` because the SDK has no `AbortSignal` option; a PAT minted in a 200 response that races an abort is still persisted. Pending sessions are in-memory only (never written to disk), capped by `maxPendingLogins`. Always return both `verificationUriComplete` and `verificationUri`, a copyable `userCode`, and ISO `expiresAt`; enforce `https:` on `apiBaseUrl`/`issuerUrl` unless `allowInsecureHttp` is explicitly enabled for loopback test mocks. Minted PATs do not expire automatically, so surface dashboard/`revokePersonalAccessToken` revocation and use a distinct `tokenName`.
- **R3a - v2 wake bridge boundary (Batch 6):** the opt-in wake bridge only calls the in-process `dsh` Host agent loop (`agent.followup`/`steer`/`inject`) while the Host runs. It adds no daemon, listener, webhook, or Apple APNs push; a suspended iPhone is not woken directly and sees the woken turn's update on resume.
- **R3 - No client-side background execution or push.** The iPhone cannot keep a WebSocket/SSE connection or timers alive while suspended, and the plugin has no APNs path. The plugin must not rely on background sync, polling loops between user actions, or push notifications. Host-side `StreamHub` watches are fine (the Host is a desktop/server), but every model-visible wait is bounded: `omnara_wait_for_update` honors `exec.signal` and a finite `timeoutMs` (<= `defaultWaitTimeoutMs`, hard cap 120 s), returns promptly on timeout/abort, and never holds a turn open indefinitely; aborting a wait must not kill the shared watch. After any disconnect or app resume, durable recovery is `omnara_read_timeline` (saved events/turns) plus the `afterSequence` cursor, never ephemeral deltas alone.
- **R4 - Secrets stay on the Host.** The PAT is stored and resolved only through `ctx.credentials` on the Host. A phone client receives only `describe()` status metadata (`configured`, `source`, `writable`); never return `masked`, a prefix/suffix preview, or any substring of a bearer token (Omnara treats tokens as opaque), and bearer tokens/`deviceCode` never appear in tool results, rendered blocks, errors, logs, or UI cards/presenters.
- **R5 - No unsupported iOS capabilities.** No Keychain/Secure Enclave access, no assumptions about `~/.config/omnara` or other filesystem paths, no local network listener, no background fetch, no arbitrary file writes on the client. Artifact/timeline/memory reads are byte-bounded UTF-8 text previews with `truncated: true` + locator (`artifact_id` or digest); binary artifacts/files return metadata + digest only. Artifacts and memory operate purely over HTTP/UTF-8 text in memory with **zero `fs` I/O** in `src/`; memory `write` refuses payloads above `MAX_MEMORY_FILE_BYTES` fail-closed before calling the SDK.
- **R6 - Mobile-friendly surfaces.** `output.render()` stays concise and scannable (each render block capped by `maxRenderTextChars`, default 4,096), with `verificationUriComplete`/`verificationUri` as plain URLs a mobile UI can make tappable; canonical JSON stays bounded by `maxEventsPerRead`/`maxEventTextBytes` and, for timeline/artifact reads, `maxResponseBytes`; avoid wide ASCII tables or giant unbroken strings; `presentCall`/`presentResult` remain pure (no I/O, no clock/random). No giant payloads or megabytes of timeline text into the model context or WebView.
- **R7 - Tests pin these constraints.** Batch 0 asserts `src/` imports no forbidden bare/`node:` specifiers (`http`, `https`, `http2`, `net`, `tls`, `dgram`, `child_process`, `worker_threads`, `cluster`, `dns`, `fs`, `fs/promises`, dynamic `import()`/`createRequire`/`eval`/`Function`) and that `apply(ctx, config)` registers no listeners and zero active timers/streams. Batch 1 asserts: an aborted poll stops background polling immediately (abort-aware `sleep`+`fetch`) and preserves the pending session for a later poll; single-flight rejects/coalesces concurrent polls; a PAT returned in a 200 that races an abort is still stored; `maxPendingLogins` eviction; `https:` enforcement; `describe()` exposes no token slice/preview; terminal outcomes clear `deviceCode`. Batch 3 asserts bounded wait timeout/abort, durable cursor recovery after abort, `maxResponseBytes` enforcement, clean `truncated` flags, and tappable plain URLs. Batch 4b asserts memory `write` above `MAX_MEMORY_FILE_BYTES` is refused before any SDK call, memory read is byte-bounded with digest + binary metadata-only fallback, and memory store/file read vs. mutating/deletion actions follow the allow/ask matrix with destructive warnings. Batch 6 asserts wake bridge default OFF, debounce/rate cap/auto-pause, reconnect dedupe, event filtering (no deltas/heartbeats/own echoes), untrusted-data tagging/bounded content, `ask` permission when `notify !== "off"`, and disarm on stop/logout/dispose with zero dangling timers. Batch 5 asserts no dangling timers/sockets/open handles after fiber disposal and no background poll after abort.
