# dsh-omnara

DeepSeek Harness (`dsh`) Cordis plugin bundle wrapping `@omnara/sdk` for authenticated, permission-gated management of Omnara agents, including durable timeline reads, host-side live event watches, interaction resolution, and bounded artifact reads.

The plugin runs inside the `dsh` host (Node.js ≥ 22). An iPhone/iPad is only a client of `dsh` (Safari/PWA or a companion app): no code from this plugin runs on iOS, and nothing here installs a daemon, listening socket, webhook ingress, or child process.

**Status (live on `main`):** Batch 0 (bundle scaffold, metadata/assets), Batch 1 (credentials, RFC 8628 device login, permission gate, 4 auth tools), Batch 2 (8 discovery/lifecycle tools: list projects/resources/agents, get/launch/send/cancel/archive), and Batch 3 (host-side SSE `StreamHub` plus timeline, watch, and wait tools) are merged on `main`; Batch 4 (interactions list/resolve, core artifact reader, and pure UI presenters) is implemented in this PR (#5). Later batches (Batch 4b memory stores/files; Batch 5 E2E/secret-leak fuzz/final docs; Batch 6 v2 opt-in wake bridge) are **not implemented yet**.

- Design spec: [`docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`](docs/superpowers/specs/2026-12-24-dsh-omnara-design.md)
- Batched TDD plan: [`docs/superpowers/plans/2026-12-24-dsh-omnara.md`](docs/superpowers/plans/2026-12-24-dsh-omnara.md)

## Shipped tools (17 of the planned 19)

| Tool | Concurrency safe | Permission (`ask-mutating`) | What it does |
|---|---|---|---|
| `omnara_auth_status` | yes | allow | Reports credential configuration (`configured`/`source`/`writable` only — never the token or a preview) and checks sign-in. Org API keys that receive `403` on `/me` report `principalKind: "org_key_or_restricted"` instead of logged-out. |
| `omnara_login_start` | no | ask | Begins an RFC 8628 device-code login (`client_id: "omnara-cli"`). Returns `loginSessionId`, `userCode`, `verificationUri`, `verificationUriComplete`, ISO `expiresAt`, and a writability warning when the credential reference is read-only. Never returns `deviceCode` or opens a browser. |
| `omnara_login_poll` | no | ask | Runs one bounded poll (`maxPollWaitMs`) for a pending login. Persists the minted PAT through `ctx.credentials.set` and returns `authenticated`, `pending` (session stays reusable), `access_denied`, or `expired_token`. Never returns the token. |
| `omnara_logout` | no | ask | Removes the locally stored credential (`ctx.credentials.unset`) and clears pending logins. Does not revoke the token remotely — revoke it in the Omnara dashboard or with `revokePersonalAccessToken`. |
| `omnara_list_projects` | yes | allow | Lists visible projects in an organization with access flags and `nextCursor` pagination. Uses an explicit `orgId`, then `defaultOrgId`, then the sole organization visible to the credential. |
| `omnara_list_resources` | yes | allow | Lists `agent_profiles`, `machine_pools`, or project `machines`, with resource-specific filters and `nextCursor` pagination. Pools need only an organization; profiles/machines need a project. |
| `omnara_list_agents` | yes | allow | Lists project agents (filters for name/profile/activity/archived/subagents/sort) or direct subagents via `parentAgentId`, with `nextCursor` pagination. |
| `omnara_get_agent` | yes | allow | Reads one agent with lifecycle/activity state, pending question and permission-request counts, running processes, working subagents, and machine count; optional bounded usage totals via `includeUsage`. |
| `omnara_launch_agent` | no | ask | Launches an agent from an agent profile with optional name and initial message. Sends a per-call `Idempotency-Key` (caller-supplied verbatim or generated) and returns the stable `agentId`, `inputId` when present, and `replayed`. |
| `omnara_send_message` | no | ask | Sends a text message (`queued` or `steering`) to an agent. Sends a per-call `Idempotency-Key` and returns stable `inputId`, `inputState`, `deliveryMode`, `queuedAt`, and `replayed`. |
| `omnara_cancel_agent` | no | ask | Requests cancellation of an agent, or cancels one queued/scheduled backlog input when `inputId` is supplied. Returns the affected/runtime-cancel flags or `{ ok }`. |
| `omnara_archive_agent` | no | ask | Archives an agent and returns its archived state and timestamp. |
| `omnara_read_timeline` | yes | allow | Reads saved events (`events`), turn summaries (`turns`, via `beforeTurnSequence`), or one turn's events (`turn_events`, requires `turnId`) with sequence-based pagination. Truncates oversized event text by UTF-8 bytes (`truncated: true` + `artifactId` pointer for media references) and caps the canonical JSON by `maxResponseBytes`. Durable recovery path after aborts or disconnects. |
| `omnara_watch_agent` | no | allow | Starts, inspects, or stops a host-side live event watch for one agent (`status` is allowed in `ask-mutating`; `start`/`stop` ask for approval). `start` resolves scope, opens one stream with an optional `afterSequence` resume cursor, and is rejected with an actionable stop hint when `maxActiveStreams` is reached. Idle watches are evicted after `streamIdleTtlMs`; `status`/`stop` never call the network. |
| `omnara_wait_for_update` | yes | allow | Waits up to `timeoutMs` (default `defaultWaitTimeoutMs`, hard cap `120000` ms) for a new saved event, a tool-call/interaction update, or a reconnect that needs an authoritative refresh. Wakes immediately on buffered events, settles on timeout or `exec.signal` abort without stopping the shared watch, and returns bounded, redacted JSON plus the `nextSequence` cursor. |
| `omnara_interactions` | list only | list: allow / resolve: ask | Lists Omnara interactions for a project or for one agent including its subagents (agent lists always request subagent interactions) with cursor/limit pagination, or resolves an open interaction with answers mapped to the real resolve request. Resolve is a gated mutation; a `409` conflict reports an actionable redacted already-resolved/canceled hint so the caller refreshes with `omnara_interactions` instead of retrying blindly. |
| `omnara_artifact` | yes | allow | Reads artifact metadata and digest (`get`), a bounded UTF-8 text preview capped by `maxEventTextBytes` and `maxResponseBytes` with `truncated: true` and digest (`read`; binary content returns metadata and digest only and no text is decoded), or timeline-derived artifact references from one bounded agent event scan (`list_from_timeline`; never a global list — the API has no global artifact listing). Zero local filesystem I/O: nothing is written, and no local path is returned. |

Not yet implemented (planned Batches 4b–6): memory stores/files (Batch 4b), the E2E/secret-leak fuzz suite and final prompt-token measurement (Batch 5), and the opt-in v2 wake bridge (Batch 6).

## Configuration

Cordis row `config` keys and defaults (validated on activation; invalid URLs fail activation):

| Key | Default | Notes |
|---|---|---|
| `apiBaseUrl` | `https://api.omnara.com/v1` | Must be `https:` unless `allowInsecureHttp` and a loopback host. |
| `issuerUrl` | `https://app.omnara.com` | OAuth issuer; same HTTPS rule. |
| `credentialRefName` | `OMNARA_TOKEN` | POSIX env-style reference resolved per operation through `ctx.credentials`. |
| `defaultOrgId` / `defaultProjectId` | unset | Optional defaults used when a tool argument omits the ID. An explicit tool argument always overrides these; when no organization ID is available, the sole visible organization is selected, otherwise the call fails with an actionable error. |
| `tokenName` | `dsh-omnara (<host>)` | Device-login token name (max 64 chars), so the token is distinguishable from CLI tokens in the Omnara dashboard. |
| `permissionMode` | `ask-mutating` | `ask-mutating`, `ask-all`, or `allow-all`. |
| `maxEventsPerRead` | `50` | Hard max `200`. |
| `maxEventTextBytes` | `65536` | Per-event text cap. |
| `maxRenderTextChars` | `4096` | Per rendered tool block. |
| `maxResponseBytes` | `131072` | Canonical JSON response cap for timeline reads, waits, interaction lists/resolve, and artifact reads/timeline scans. |
| `maxActiveStreams` | `8` | Maximum concurrent host-side SSE watches. Extra `start` calls fail with a hint to stop an unused watch. |
| `streamIdleTtlMs` | `900000` | Idle watch eviction: a watch with no stream activity for this many milliseconds is stopped and its stream aborted. |
| `defaultWaitTimeoutMs` | `30000` | Hard max `120000`. |
| `maxPollWaitMs` | `30000` | Hard max `120000`; internal login poll window. |
| `maxPendingLogins` | `5` | Hard max `20`; expired sessions evicted first, then oldest. |
| `allowInsecureHttp` | `false` | Test-only opt-in; permits `http:` only for loopback hosts. |

## Auth and permissions

- **Credentials:** resolved on every operation via `ctx.credentials.resolve(credentialRef(config.credentialRefName))`; never cached across calls. Tokens are treated as opaque and never appear in tool results, rendered text, errors, or logs (`redactSecrets` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer …`, and pending device codes).
- **Device login:** RFC 8628 with `OMNARA_CLI_OAUTH_CLIENT_ID = "omnara-cli"` and both `verificationUriComplete` and `verificationUri` returned for a phone browser; no loopback callback listener and no automatic browser launch. Pending sessions live in memory only (never on disk), are capped, and an aborted or timed-out poll keeps the session reusable until `expiresAt` or a terminal outcome. Concurrent polls for one `loginSessionId` are single-flight (the second rejects with `login_poll_in_flight`).
- **Abort behavior:** polling wires `exec.signal` into an abort-aware `sleep` and per-attempt `fetch` (the SDK has no `AbortSignal` option), so cancellation stops polling immediately; a PAT returned in a 200 that races an abort is still persisted.
- **Permission gate:** a `tools/pre-execute` waterfall listener allows read-only tools in `ask-mutating` and asks for auth/mutating tools; `ask-all` asks for every Omnara tool; `allow-all` allows them. Non-Omnara tools pass through. Missing approval support in `dsh` turns `ask` into denial (fail-closed). `omnara_watch_agent` allows `status` in `ask-mutating` but asks for `start` and `stop`; `omnara_interactions` allows `list` and asks for `resolve`; `omnara_artifact` allows `get`, `read`, and `list_from_timeline` (unknown or non-string actions fail closed to `ask`).
- **Interactions and artifacts:** `omnara_interactions` uses `listAgentInteractions` with `include_subagents: true` for agent lists or `listProjectInteractions` for project lists, and `resolveAgentInteraction` with the real `answers: [{ option_indices, text? }]` body. `omnara_artifact` never writes local files: `get` returns metadata + digest; `read` returns a byte-bounded UTF-8 text preview (`maxEventTextBytes`, then `maxResponseBytes`) with `truncated` and digest, while binary/unknown content returns metadata + digest only; `list_from_timeline` scans at most one bounded `listEvents` page (bounded by `maxEventsPerRead`/`maxResponseBytes`) and labels its output `timelineDerived: true` — it never claims a global artifact list because the SDK has no `listArtifacts`.
- **UI presenters:** every tool has pure, deterministic `presentCall`/`presentResult` projections (`src/presentation.ts`) that redact secrets, bound rendered result text by `maxRenderTextChars`, and use compact mobile-friendly generic cards (no I/O, clock, or randomness).
- **Timeline, watch, and wait:** `omnara_watch_agent` `start` is the only action that opens a stream; applying the plugin still opens zero streams and zero timers. Watches resume with `Last-Event-ID`/`afterSequence`, clear ephemeral model-output deltas on `reconnecting` → `connected (reconnected: true)`, and mark `needsAuthoritativeRefresh` on reconnect or `tool_call_update` frames (including interaction updates) because those frames are best-effort. `omnara_wait_for_update` is bounded, honors `exec.signal` without aborting the shared watch, and returns the next saved-event sequence cursor for durable recovery through `omnara_read_timeline`.

## Install (use in dsh)

The plugin is not published to npm yet. Install it into a `dsh` profile from the git repository or a local checkout:

```sh
# git spec (recommended until published to npm)
dsh plugin --profile web add github:mkarmona/dsh-omnara
# or a local checkout path
dsh plugin --profile web add /path/to/dsh-omnara
# once published to npm
dsh plugin --profile web add dsh-omnara
```

Then verify the composed configuration shows the bundle layer (`# == dsh-omnara` / `dsh-omnara` row):

```sh
dsh --profile web --dump-config
```

The bundle's `cordis.patch.yml` inserts the `dsh-omnara` plugin row. The package declares a prerelease-aware `engines.dsh` range (`^0.3.0-rc.4`); when present, `engines.dsh` alone decides compatibility (the dsh host must satisfy it). The plugin is apply-form only and registers no timers, streams, or listeners at load.

Configure a token or log in from a `dsh` session:

- **Existing token:** set the `OMNARA_TOKEN` credential in `dsh` credentials storage (or export `OMNARA_TOKEN` in the host environment; a stored credential takes precedence over the environment fallback). Treat Omnara tokens as opaque.
- **Device login (no token yet):** call `omnara_auth_status` to confirm the credential is missing, `omnara_login_start` to get the code and browser link, approve in the browser on your phone or desktop, then `omnara_login_poll` with the returned `loginSessionId`. `omnara_logout` removes the stored credential locally.

**UNVERIFIED:** live `dsh plugin add`, `dsh --profile … --dump-config`, and plugin activation have not been run in this development environment (no `dsh` CLI is installed here). The bundle manifest, patch row, metadata, and packed file list are verified structurally.

### Zero-code alternative

If you do not need Cordis-native permission gating or the host-side SSE watch hub, `dsh` ships `@deepseek-ai/dsh-mcp-client` and can attach Omnara's hosted MCP endpoint directly:

```yaml
- insert:
    - id: omnara-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: omnara
        transport: streamable-http
        url: https://app.omnara.com/mcp
        failOnStartupError: true
```

## Development install

Requires Node.js ≥ 22 (tests here run on Node 24).

```sh
git clone https://github.com/mkarmona/dsh-omnara.git
cd dsh-omnara
npm install
npm run typecheck
npm test              # vitest; builds dist first via pretest
npm run build
npm pack --dry-run    # verify packed runtime/metadata files (no tests, secrets, or internal docs)
npm run verify        # one-shot gate: typecheck + test + build + pack dry-run
```

To link a local development checkout into a dev `dsh` profile:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-omnara
```

Note (per `dsh-doc`): `files` in `package.json` does not filter a linked local directory — a linked install exposes the checkout's files directly, so keep stray test/secret files out of the working tree and verify with `npm pack --dry-run` before publishing.

## Known limits and unverified items

- **No live dsh host install/activation** has been verified (no `dsh` CLI here).
- **OAuth and API calls are tested with injected fakes**, not the real network; Batch 5 adds a mocked HTTP/SSE end-to-end lifecycle test and secret-leak fuzz suite.
- **Rendered Plugin Manager icon, detail page, and tool cards are UNVERIFIED** (no browser control here); asset bytes, SVG structure, manifest exports/files, and packed file list are verified structurally only.
- **Not yet implemented:** memory stores/files (Batch 4b), E2E/fuzz/docs finalization and first-turn prompt token measurement for the eventual 19-tool surface (Batch 5), and the opt-in v2 wake bridge (Batch 6).
- **Interactions and artifacts are tested with injected fetch fakes**, not a live Omnara API. Covered: agent list `include_subagents: true`, project filters, cursor/limit validation, resolve request body and `409` conflict hint, strict output schemas, redaction, per-operation credentials, abort forwarding, artifact metadata/digest, bounded UTF-8 preview + response budget, binary/unknown content metadata-only (no text decode, zero `fs`), and bounded single-page timeline scans with `timelineDerived: true`.
- **Artifact SDK deltas/limits:** `@omnara/sdk@0.1.67` exposes only `getArtifact` and `getArtifactContent` (no global list/upload/delete). The SDK's auto Content-Type parser is case-sensitive, so `getArtifactContent` is always requested as a Blob and decoded in memory: text-like content types (case-insensitive metadata/header) return a bounded UTF-8 preview; binary/unknown content returns metadata + digest only (no `Blob.text()`); `application/json`/`+json` artifact content is explicitly normalized to a redacted error instead of a preview (recorded as a verified delta/ruling).
- **Agent tools are tested with injected fakes** (mock fetch and fake credentials), not against a live Omnara API; Batch 2 covers default/override ID resolution, cursor/limit pagination, per-call `Idempotency-Key` replay, concurrency flags, strict output schemas, redaction, and normalized API errors.
- **Timeline, watch, and wait tools are tested with injected fake stream generators, fake timers, and mock fetch**, not a live SSE endpoint. Covered: sequence buffering/cursors, reconnect delta clearing and authoritative-refresh flags, `maxActiveStreams`/`streamIdleTtlMs`, fiber/service disposal, bounded waits and abort recovery, byte/response caps, strict output schemas, permissions, and secret redaction.
- **iOS constraints:** nothing runs on iPhone; the plugin creates no daemons/listeners/child processes, keeps secrets on the host, bounds outputs/waits, and does not rely on push notifications or background execution.

## License

MIT
