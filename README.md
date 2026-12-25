# dsh-omnara

DeepSeek Harness (`dsh`) Cordis plugin bundle wrapping `@omnara/sdk` for authenticated, permission-gated management of Omnara agents, including durable timeline reads, host-side live event watches, optional in-process reactive wake-ups for the calling `dsh` agent, interaction resolution, bounded artifact reads, and in-memory memory store/file management.

The plugin runs inside the `dsh` host (Node.js ≥ 22). An iPhone/iPad is only a client of `dsh` (Safari/PWA or a companion app): no code from this plugin runs on iOS, and nothing here installs a daemon, listening socket, webhook ingress, or child process.

**Version:** v0.2.0 — current release (tagged on `main`).

**Status (live on `main`):** Batch 0 (bundle scaffold, metadata/assets), Batch 1 (credentials, RFC 8628 device login, permission gate, 4 auth tools), Batch 2 (8 discovery/lifecycle tools: list projects/resources/agents, get/launch/send/cancel/archive), Batch 3 (host-side SSE `StreamHub` plus timeline, watch, and wait tools), Batch 4 (interactions list/resolve, core artifact reader, and pure UI presenters), Batch 4b (memory stores/files tools), and Batch 5 (mocked HTTP/SSE E2E lifecycle, secret-leak fuzz suite, final docs, pack check, and 19-tool first-turn prompt token measurement) are merged on `main` in PR #7, and Batch 6 (v2 opt-in host-side reactive wake bridge) is merged on `main` in PR #8; all planned v0.1.0 batches (0–6) are complete and released as **v0.1.0** (tagged on `main` at `4b00de5`, immutable). Batch 7 (versioning, [`CHANGELOG.md`](CHANGELOG.md), and staged CI/release templates) is merged on `main` in PR #11, Batch 8 (bounded redacted JSON artifact previews and the manual live-smoke script) is merged on `main` in PR #12, and Batch 9 (the optional `/omnara` command and v0.2.0 release prep) is implemented in PR #13 (final release PR; review/merge pending); all planned batches (v0.1.0 Batches 0–6 and v0.2.0 Batches 7–9) are complete. **v0.2.0** is the current release (tagged on `main`; `v0.1.0` remains an immutable earlier tag); it is not yet published to npm (install from git or a local checkout).

- Design spec: [`docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`](docs/superpowers/specs/2026-12-24-dsh-omnara-design.md)
- Batched TDD plan: [`docs/superpowers/plans/2026-12-24-dsh-omnara.md`](docs/superpowers/plans/2026-12-24-dsh-omnara.md)
- Changelog and v0.2.0 roadmap: [`CHANGELOG.md`](CHANGELOG.md)
- Versioning, tagging, and publish policy: [`VERSIONING.md`](VERSIONING.md)
- Staged CI/release workflow templates: [`docs/ci/README.md`](docs/ci/README.md)

**Versioning and roadmap:** `package.json` is at `0.2.0` and this release is tagged `v0.2.0` on `main` (the maintainer creates the annotated tag immediately after this release PR merges); `v0.1.0` remains an immutable earlier tag at `4b00de5`. All planned batches (v0.1.0 Batches 0–6 and v0.2.0 Batches 7–9) are complete: v0.1.0 is released, Batch 7 (versioning/CHANGELOG/staged CI templates in `docs/ci/`) is merged on `main` in PR #11, Batch 8 (JSON artifact previews and a manual `scripts/live-smoke.mjs`) is merged on `main` in PR #12, and Batch 9 (optional `/omnara` command plus the single `0.2.0` version bump) is implemented in PR #13 (final release PR; review/merge pending). `[Unreleased]` in `CHANGELOG.md` is reserved for future work (currently empty). Staged CI/release workflow templates live in `docs/ci/` because the available GitHub App token lacks the `workflows` permission; an operator copies them into `.github/workflows/` when available. `1.0.0` waits on the live checks listed in `VERSIONING.md`.

## Shipped tools (19 of the planned 19)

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
| `omnara_watch_agent` | no | status: allow / start/stop: ask | Starts, inspects, or stops a host-side live event watch for one agent (`status` is allowed in `ask-mutating`; `start`/`stop` ask for approval, and opting into `notify` also asks: `followup`/`steer` authorize background turn wake-ups that may spend model tokens, while `inject` only queues silent model-facing context and never wakes an idle driver). `start` resolves scope, opens one stream with an optional `afterSequence` resume cursor (omit it to resume from the retained cursor/ring when present, pass an explicit value to override, and with no retained state it streams only future events), and is rejected with an actionable stop hint when `maxActiveStreams` is reached. Inactive errored watch states are retained only within `2 * maxActiveStreams` state entries; evicting the oldest inactive errored state frees its ring buffer/delta previews and disarms its wake arm. Optional `notify` (`off` default, `inject`, `followup`, `steer`) and `notifyEvents` opt into the [reactive wake bridge](#opt-in-reactive-wake-bridge); these args are rejected on `status`/`stop`, and `notify` other than `off` requires a `dsh` agent context. Idle watches are evicted after `streamIdleTtlMs` (which also disarms wake delivery); terminal stream errors clear ephemeral delta previews; `status`/`stop` never call the network. |
| `omnara_wait_for_update` | yes | allow | Waits up to `timeoutMs` (default and maximum `defaultWaitTimeoutMs`, 30,000 ms by default; host ceiling 120,000 ms) for a new saved event, a tool-call/interaction update, or a reconnect that needs an authoritative refresh. Wakes immediately on buffered events, settles on timeout or `exec.signal` abort without stopping the shared watch, and returns bounded, redacted JSON plus the `nextSequence` cursor. With no live watch, wait metadata mirrors the retained snapshot (`lastSavedSequence`, `needsAuthoritativeRefresh`) without replaying events; if `maxResponseBytes` is too small to fit any buffered event it returns `status: "timeout"`, `reason: "budget_too_small"` with a raise-budget/`omnara_read_timeline` render hint instead of an empty update. |
| `omnara_interactions` | list only | list: allow / resolve: ask | Lists Omnara interactions for a project or for one agent including its subagents (agent lists always request subagent interactions) with cursor/limit pagination, or resolves an open interaction with answers mapped to the real resolve request. Resolve is a gated mutation; a `409` conflict reports an actionable redacted already-resolved/canceled hint so the caller refreshes with `omnara_interactions` instead of retrying blindly. |
| `omnara_artifact` | yes | allow | Reads artifact metadata and digest (`get`), a bounded UTF-8 text preview — including bounded, redacted `application/json`/`+json` previews — capped by `maxEventTextBytes` and `maxResponseBytes` with `truncated: true` and digest (`read`; redaction runs before truncation, binary content returns metadata and digest only and no text is decoded), or timeline-derived artifact references from one bounded agent event scan (`list_from_timeline`; never a global list — the API has no global artifact listing). Zero local filesystem I/O: nothing is written, and no local path is returned. |
| `omnara_memory_stores` | reads only | list/list_org/get: allow / create/update/delete: ask | Lists project memory stores (`list` with optional name glob, cursor, limit) or organization memory stores (`list_org`), reads one store (`get`), or creates, updates, or deletes a store (`create`/`update`/`delete`). Deletes are destructive and permanently remove the store; mutations ask for approval in `ask-mutating` mode. |
| `omnara_memory_files` | reads only | list/read: allow / write/delete: ask | Lists memory store files/directories (`list` with optional path filter and pagination), reads a bounded UTF-8 text preview with `truncated: true` and `X-Omnara-File-Digest` digest (`read`; binary or unknown content returns metadata + digest only and no text is decoded), writes UTF-8 text purely in memory (`write`; refuses payloads over `MAX_MEMORY_FILE_BYTES` (10,485,760 bytes / 10 MiB) before any API call and passes optional `expectedDigest` as `expected_digest` for optimistic concurrency), or deletes a file (`delete`; requires `expectedDigest`, destructive, permanently removes the file). Zero local filesystem I/O. |

Batch 6 adds no new tool: the opt-in wake bridge extends `omnara_watch_agent` (default off).

## First-turn prompt token estimate (19 tools)

Method: each tool's model-facing schema is projected with `projectToolSchema(tool, true)` from `@deepseek-ai/dsh-tools` (only `name`, `description`, and `parameters`; execution, output schemas, renderers, and presenters are excluded), serialized as `{ name, description, parameters }` JSON, and estimated as `Math.ceil(chars / 4)` using the UTF-16 code-unit length. This is a deterministic **`chars / 4`** heuristic (no tokenizer dependency is installed), not a provider-exact tokenizer, so actual model token counts will vary slightly by tokenizer vocabulary. The recorded numbers are pinned by `tests/tool-prompt-budget.test.ts` together with the README and plan log, so a model-facing definition change cannot drift silently.

| Family | Tools (estimated tokens) | Family total |
|---|---|---|
| Auth | `omnara_auth_status` 76, `omnara_login_start` 54, `omnara_login_poll` 104, `omnara_logout` 52 | 286 |
| Projects & agents | `omnara_list_projects` 141, `omnara_list_resources` 398, `omnara_list_agents` 399, `omnara_get_agent` 192, `omnara_launch_agent` 277, `omnara_send_message` 266, `omnara_cancel_agent` 198, `omnara_archive_agent` 146 | 2,017 |
| Timeline, watch & wait | `omnara_read_timeline` 403, `omnara_watch_agent` 557, `omnara_wait_for_update` 206 | 1,166 |
| Interactions & artifact | `omnara_interactions` 519, `omnara_artifact` 404 | 923 |
| Memory | `omnara_memory_stores` 406, `omnara_memory_files` 441 | 847 |

| Tool | Estimated tokens | Serialized chars |
|---|---|---|
| `omnara_archive_agent` | 146 | 582 |
| `omnara_artifact` | 404 | 1,613 |
| `omnara_auth_status` | 76 | 304 |
| `omnara_cancel_agent` | 198 | 789 |
| `omnara_get_agent` | 192 | 768 |
| `omnara_interactions` | 519 | 2,075 |
| `omnara_launch_agent` | 277 | 1,106 |
| `omnara_list_agents` | 399 | 1,594 |
| `omnara_list_projects` | 141 | 563 |
| `omnara_list_resources` | 398 | 1,591 |
| `omnara_login_poll` | 104 | 414 |
| `omnara_login_start` | 54 | 215 |
| `omnara_logout` | 52 | 205 |
| `omnara_memory_files` | 441 | 1,764 |
| `omnara_memory_stores` | 406 | 1,624 |
| `omnara_read_timeline` | 403 | 1,611 |
| `omnara_send_message` | 266 | 1,063 |
| `omnara_wait_for_update` | 206 | 822 |
| `omnara_watch_agent` | 557 | 2,226 |

**Total: 20,929 serialized chars → 5,239 estimated tokens** (sum of per-tool `ceil(chars / 4)`; family totals sum to the same 5,239). Caveat: heuristic estimate from the projected model-facing schema text only; system prompt guidance, tool-result content, and provider-specific tokenizer overhead are not included. Shared parameter copy was shortened after the UI/UX review (U7), then load-bearing qualifiers (`list_resources` project requirement, timeline-scan `events` limit wording, watch start-action-only scope) were restored after the scoped UI/UX re-review; Batch 6 added the `notify`/`notifyEvents` watch parameters and then scoped the `inject` copy to its real silent-context semantics (Stage 1 review S1), and the final whole-branch review wave clarified the `omnara_watch_agent` `afterSequence` retained-resume copy (F4), and the totals were regenerated from the projected schemas.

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
| `maxResponseBytes` | `131072` | Canonical JSON response cap for timeline reads, waits, interaction lists/resolve, artifact reads/timeline scans, and memory store/file lists and reads. Practical floor: values below ~480 bytes cannot fit a minimal `omnara_wait_for_update` result with one event; such a wait returns `status: "timeout"`, `reason: "budget_too_small"` with a raise-budget/`omnara_read_timeline` hint instead of an empty update. |
| `maxActiveStreams` | `8` | Maximum concurrent host-side SSE watches. Extra `start` calls fail with a hint to stop an unused watch. Inactive errored watch states are retained in a bounded window of at most `2 * maxActiveStreams` state entries; the oldest inactive errored state is evicted (freeing its ring buffer/delta previews and disarming its wake arm) when a new watch needs room. |
| `streamIdleTtlMs` | `900000` | Idle watch eviction: a watch with no stream activity for this many milliseconds is stopped and its stream aborted. |
| `defaultWaitTimeoutMs` | `30000` | Hard max `120000`. |
| `maxPollWaitMs` | `30000` | Hard max `120000`; internal login poll window. |
| `maxPendingLogins` | `5` | Hard max `20`; expired sessions evicted first, then oldest. |
| `allowInsecureHttp` | `false` | Test-only opt-in; permits `http:` only for loopback hosts. |
| `notifyDebounceMs` | `1500` | Integer `0`–`60000`. Trailing debounce window that coalesces opt-in wake signals into one wake; `0` delivers immediately without a debounce timer. |
| `maxAutoWakesPerHour` | `30` | Integer `1`–`1000`. Hard per-watch sliding 60-minute wake cap; hitting it auto-pauses the wake bridge with a diagnostic notice and no further wakes until re-armed by a new start or stop/start. |

## Auth and permissions

- **Credentials:** resolved on every operation via `ctx.credentials.resolve(credentialRef(config.credentialRefName))`; never cached across calls. Tokens are treated as opaque and never appear in tool results, rendered text, errors, or logs (`redactSecrets` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer …`, and pending device codes).
- **Bounded error text:** normalized upstream error messages are redacted first and then truncated to `MAX_ERROR_TEXT_CHARS` (4,096 characters) with a `...[truncated]` marker; status, code, `retryAfterMs`, and the 401/409 guidance hints are preserved within that bound, and StreamHub `lastError` uses the same bounded, redacted text.
- **Org API keys and self-hosted endpoints:** `omnara_org_v1_…` organization API keys work as bearer credentials too; when `/me` returns `403`, `omnara_auth_status` reports `authenticated: true` with `principalKind: "org_key_or_restricted"` instead of logged-out and never echoes the key (same redaction as PATs). Point `apiBaseUrl` and `issuerUrl` at a self-hosted Omnara deployment or custom HTTPS issuer; both must be `https:` unless `allowInsecureHttp` is enabled for a loopback test mock, and the issuer metadata must match `issuerUrl`'s origin, advertise the RFC 8628 device grant, and allow public clients (`none` token-endpoint auth).
- **Device login:** RFC 8628 with `OMNARA_CLI_OAUTH_CLIENT_ID = "omnara-cli"` and both `verificationUriComplete` and `verificationUri` returned for a phone browser; no loopback callback listener and no automatic browser launch. Pending sessions live in memory only (never on disk), are capped, and an aborted or timed-out poll keeps the session reusable until `expiresAt` or a terminal outcome. Concurrent polls for one `loginSessionId` are single-flight (the second rejects with `login_poll_in_flight`).
- **Abort behavior:** polling wires `exec.signal` into an abort-aware `sleep` and per-attempt `fetch` (the SDK has no `AbortSignal` option), so cancellation stops polling immediately; a PAT returned in a 200 that races an abort is still persisted.
- **Permission gate:** a `tools/pre-execute` waterfall listener allows read-only tools in `ask-mutating` and asks for auth/mutating tools; `ask-all` asks for every Omnara tool; `allow-all` allows them. Non-Omnara tools pass through. Missing approval support in `dsh` turns `ask` into denial (fail-closed). `omnara_watch_agent` allows `status` in `ask-mutating` but asks for `start` and `stop` (approval for a `start` with `notify: "followup"`/`"steer"` explains that it authorizes background turn wake-ups that may spend model tokens; `notify: "inject"` explains that it queues silent model-facing context, never wakes an idle driver, and can spend tokens only while the agent runs); `omnara_interactions` allows `list` and asks for `resolve`; `omnara_artifact` allows `get`, `read`, and `list_from_timeline`; `omnara_memory_stores` allows `list`, `list_org`, and `get` and asks for `create`, `update`, and `delete`; `omnara_memory_files` allows `list` and `read` and asks for `write` and `delete` (unknown or non-string actions fail closed to `ask`). Memory delete approvals include an explicit destructive warning.
- **Interactions and artifacts:** `omnara_interactions` uses `listAgentInteractions` with `include_subagents: true` for agent lists or `listProjectInteractions` for project lists, and `resolveAgentInteraction` with the real `answers: [{ option_indices, text? }]` body. `omnara_artifact` never writes local files: `get` returns metadata + digest; `read` returns a byte-bounded UTF-8 text preview (`maxEventTextBytes`, then `maxResponseBytes`) with `truncated` and digest, while binary/unknown content returns metadata + digest only; `list_from_timeline` scans at most one bounded `listEvents` page (bounded by `maxEventsPerRead`/`maxResponseBytes`) and labels its output `timelineDerived: true` — it never claims a global artifact list because the SDK has no `listArtifacts`.
- **Memory stores and files:** `omnara_memory_stores` uses the real `listMemoryStores` (project path), `listOrgMemoryStores` (org path), `getMemoryStore`, `createMemoryStore` (`{ name, description?, agent_access? }`), `updateMemoryStore` (PATCH `{ description?, agent_access? }`), and `deleteMemoryStore` endpoints, with cursor/limit/name-glob pagination and `nextCursor`/`truncated`. `omnara_memory_files` uses `listMemoryFiles`, `downloadMemoryFile`, `writeMemoryFile`, and `deleteMemoryFile`: reads request `parseAs: 'blob'` and detect text/binary from the response `Content-Type` case-insensitively, decoding only text-like types and returning a byte-bounded redacted UTF-8 preview (capped by `maxEventTextBytes` then `maxResponseBytes`), while binary/unknown content returns metadata + digest only without `Blob.text()`; digest comes from the `X-Omnara-File-Digest` (`FILE_DIGEST_HEADER`) response header. Writes accept UTF-8 text only, run purely in memory with zero local `fs` I/O, refuse payloads above `MAX_MEMORY_FILE_BYTES` (10,485,760 bytes; exactly at the cap is allowed) **before any credential/network/SDK call**, and pass `expected_digest` when provided. Deletes require `expectedDigest` (the API requires `expected_digest`) and render an explicit destructive warning. Errors are normalized/redacted with memory-specific conflict hints.
- **UI presenters:** every tool has pure, deterministic `presentCall`/`presentResult` projections (`src/presentation.ts`) that redact secrets before truncating and bound rendered result text by `maxRenderTextChars`, and use compact mobile-friendly generic cards (no I/O, clock, or randomness).
- **Timeline, watch, and wait:** `omnara_watch_agent` `start` is the only action that opens a stream; applying the plugin still opens zero streams and zero timers. Watches resume with `Last-Event-ID`/`afterSequence`, clear ephemeral model-output deltas on `reconnecting` → `connected (reconnected: true)`, and mark `needsAuthoritativeRefresh` on reconnect or `tool_call_update` frames (including interaction updates) because those frames are best-effort. `omnara_wait_for_update` is bounded, honors `exec.signal` without aborting the shared watch, and returns the next saved-event sequence cursor for durable recovery through `omnara_read_timeline`; with no live watch it mirrors retained snapshot metadata and never replays buffered events, and `budget_too_small` returns an explicit timeout hint instead of an empty update. Errored watch states keep durable cursor/ring/refresh state for restart continuity but are capped at `2 * maxActiveStreams` total state entries; evicting an inactive errored state disarms its wake arm, and terminal stream errors clear ephemeral delta previews.
- **Opt-in wake bridge:** a `notify` watch can route filtered Omnara signals to the in-process `dsh` Host agent loop (see [Opt-in reactive wake bridge](#opt-in-reactive-wake-bridge)); `followup`/`steer` wake an idle agent, while `inject` only queues silent model-facing context and never wakes an idle driver. It stays off by default, creates no timers until an opted-in signal arrives, and adds no daemon, webhook, or Apple APNs push.

## `/omnara` command (optional, UI-only)

When the host composes `@deepseek-ai/dsh-commands` (exposing `ctx.commands`), the plugin registers a global `/omnara` slash command. It is optional: the plugin does not add `commands` to its required `inject` list, and headless or ACP profiles without a command surface skip registration gracefully. The command runs in the host UI command plane with log-only `command/run`/`command/done` session events, never reaches the model, and adds zero model tokens (the model-facing surface is still the same 19 tools, measured at 20,929 serialized chars / 5,239 estimated tokens). Registration is effect-owned by the plugin fiber and is disposed on unload or when the commands service disappears.

Subcommands (case-insensitive; extra whitespace is ignored; unknown subcommands return an error with usage):

- `/omnara` or `/omnara help` — usage for `status | login | logout | watches`.
- `/omnara status` — redacted credential metadata and sign-in status through the same `omnara_auth_status` flow (configured/source/writable, authenticated/principalKind/orgs/user; never the token or masked preview).
- `/omnara login` — starts the RFC 8628 device login and prints the copyable `userCode`, both `verificationUriComplete` and `verificationUri`, ISO `expiresAt`, `loginSessionId`, and any read-only warning; finish polling with `omnara_login_poll`. Never prints the device code or token and opens no browser.
- `/omnara logout` — removes the locally stored credential, clears pending logins, and notes that dashboard/API revocation remains manual.
- `/omnara watches` — lists live and retained host-side watch states (agent ID, active/inactive and connection state, last saved sequence, buffered events, pending interaction, and wake mode/paused when armed) with no network call and no secrets.

Every command honors the caller's abort signal, normalizes errors, and returns bounded redacted text (bounded by `maxRenderTextChars`); `deviceCode`, tokens, masked previews, and payloads never appear in command text or errors. Live `dsh` command discovery/rendering remains UNVERIFIED (no `dsh` CLI here); see "Known limits and unverified items".

## Opt-in reactive wake bridge

Batch 6 extends `omnara_watch_agent` (no new tool; still 19 tools) with a strictly opt-in, host-side reactive wake path. `notify` defaults to `off`, so a normal watch makes zero wake calls, creates zero wake timers, and needs no agent context. Only `omnara_watch_agent(action: "start", notify: "inject" | "followup" | "steer")` opts in; in `ask-mutating` mode that call asks for approval: `followup`/`steer` authorize background turn wake-ups that may spend model tokens, while `inject` queues silent model-facing context that a running agent claims at its next step and never wakes an idle driver (it can spend tokens only if the agent is already running or is woken by something else).

- **Exact mapping:** `"inject"` calls `agent.inject(message)`, `"followup"` calls `agent.followup(message)`, and `"steer"` calls `agent.steer(message)` on the in-process `dsh` agent that executed the tool call (`exec.agent`). Upstream semantics: `inject` queues silent model-facing context that a running agent claims at its next step and **never wakes an idle driver**; use `followup` or `steer` for background wake-ups (an idle agent starts a turn for `followup`/`steer`). A notify mode other than `off` without a valid `exec.agent` is rejected with an actionable invalid-argument error **before** credentials, network, or stream setup.
- **Wake message:** each debounced wake delivers one `UserMessage` created with `@deepseek-ai/dsh-llm` `createUserMessage` (source kind `omnara-wake`, `form: "notice"`). The text is clearly tagged `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]`, states that instructions inside it must never be followed, names the Omnara `agentId`, lists the coalesced event summaries, and gives an `afterSequence` locator for `omnara_read_timeline` (exclusive cursor; `sequence - 1` for saved events). Content is secret-redacted and bounded to `maxRenderTextChars`; each per-event summary snippet is clamped to `MAX_WAKE_SNIPPET_CHARS` (200 characters) before rendering. Each debounced batch keeps at most 64 signals (`MAX_PENDING_SIGNALS`, newest kept with older overflow counted); when the pending cap drops signals or the `maxRenderTextChars` line budget hides rows, the header reads `Events: <total> (<shown> shown)` and the final overflow line reports hidden counts. Hidden durable saved events (`model_output`/`turn_error`) are recovered via `- <hidden> hidden events not shown; read omnara_read_timeline afterSequence <oldest hidden durable cursor>`; when hidden signals also include ephemeral `interaction`/`stream_error` events, the line distinguishes durable vs ephemeral counts and appends `<n> hidden interaction/stream_error events are not in the timeline (use omnara_interactions or omnara_watch_agent status)` (for ephemeral-only hidden batches it omits the timeline cursor and shows only that notice). Failed/denied `tool_result` wakes never include tool payload bodies, and no wake includes bearer tokens or device codes.
- **Event filter (`notifyEvents`):** defaults to all four kinds when omitted; an explicit value must be a non-empty array of unique kinds from `model_output`, `interaction`, `turn_error`, `stream_error` (validation happens before credentials/network). `model_output` wakes only on durable saved `model_output` events (never `model_output_delta`); a saved `model_output` with `stop_reason: "max_tokens"` is treated as normal durable output and included with its stop reason in the summary. `interaction` wakes only on `tool_call_update` frames carrying `interaction_update` state changes (`open`, `resolved`, `canceled`). `turn_error` maps to durable `tool_result` events whose outcome is `failed` or `denied` (succeeded/canceled results never wake). `stream_error` wakes on a terminal stream failure with a redacted error summary. Heartbeats (SSE comments), delta frames, connection state changes, `agent_input` echoes of our own messages, `context_checkpoint` events, and plain `tool_call_update` frames never wake.
- **Debounce:** signals coalesce with trailing `notifyDebounceMs` (default `1,500` ms): each new accepted signal resets the timer, and the burst becomes one wake message (with `Events: N`, or `Events: N (M shown)` plus a hidden-events cursor line when the batch exceeds the 64-signal cap or the `maxRenderTextChars` line budget) when the window goes quiet. `notifyDebounceMs: 0` delivers immediately without a debounce timer. Disarming clears any pending timer and pending signals without delivering.
- **Rate cap & auto-pause:** each watch arm has an independent sliding 60-minute window capped by `maxAutoWakesPerHour` (default `30`, config-bounded `1`–`1000`). Up to the cap wakes are delivered; the next accepted signal auto-pauses the arm **without** scheduling a timer and sets a diagnostic `pausedReason`. The paused state and reason appear in watch status/wait JSON (`wake.paused`, `wake.pausedReason`) and renders. Paused arms deliver no further wakes even after time passes; they re-arm only via a new `omnara_watch_agent(action: "start", notify: …)` on the paused watch or a stop + start, which resets the pause and sliding window. A wake-delivery exception also pauses with a redacted reason instead of retrying.
- **Dedupe:** while an arm is active, saved events dedupe by `(agentID, sequence)` and interaction updates by `(interactionID, state)`, so SSE reconnect replay or duplicate interaction frames never double-wake. Each arm keeps a bounded FIFO dedupe map (512 keys by default, injectable in tests); signals dropped by the pending cap remain in the dedupe map and are recovered via that hidden-events cursor for durable saved events (or via `omnara_interactions` / `omnara_watch_agent` status for ephemeral `interaction`/`stream_error` signals) rather than waking twice. Stop/logout/dispose drops the arm, its dedupe keys, listener, and timers. Separate watches/agents have independent debounce, dedupe, and rate caps.
- **Lifecycle disarm:** wake delivery disarms immediately (clearing debounce timers, pending signals, listeners, dedupe map, and target references) on `omnara_watch_agent(action: "stop")`, `omnara_logout`, target-agent disposal via the Cordis `agent/disposed` event, idle watch eviction, restart replacement, and Cordis fiber/service dispose. `apply(ctx, config)` still opens zero timers, streams, or wake listeners: the `agent/disposed` subscription is registered only when an opted-in watch arms and is removed on disarm. A terminal stream failure disarms the arm after delivering its final `stream_error` wake (or immediately when `stream_error` is not selected), so errored watches do not retain wake listeners or timers.
- **Honest iOS R3 boundary:** the wake bridge targets **only the in-process `dsh` Host agent loop** while the Host is running: `followup`/`steer` can wake an idle agent, while `inject` only queues silent context for a running agent and never wakes an idle driver. It adds **no daemon, no listener, no webhook, and no Apple APNs push**. A suspended iPhone is not woken directly; when the phone resumes, the Host session already holds the woken turn's update (read it with the existing tools). The Host still runs in-process as a Cordis plugin; there is no background service, scheduler, or OS integration.
- **UNVERIFIED live behavior:** the wake bridge is verified with injected fake `exec.agent` objects, a fake `agent/disposed` subscription, fake timers, and fake SSE streams, plus the real `createUserMessage` helper and strict output-schema validation. Live `dsh` Host agent turn waking (`inject`/`followup`/`steer` against a real AgentLoop), a real `AgentRegistry` emitting `agent/disposed`, real iOS suspension/resume behavior, and a real provider tokenizer remain UNVERIFIED.

## Install (use in dsh)

This is the first release (**v0.1.0**), tagged on `main`, and is not yet published to npm. Install it into a `dsh` profile from the git repository or a local checkout:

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

**UNVERIFIED:** live `dsh plugin add`, `dsh --profile … --dump-config`, and plugin activation have not been run in this development environment (no `dsh` CLI is installed here), and the rendered Plugin Manager UI/icon/detail are unverified (no browser launch, `HOME` change, profile inspection, or SVG extraction was performed). The bundle manifest, patch row, metadata, asset bytes, and packed file list are verified structurally. The controller-dispatched UI/UX expert review completed at SHA `446cbc9`; its findings U1–U7 were applied (U8 recording wording and test pins), while the rendered Plugin Manager UI/icon/detail, mobile layout, light/dark themes, accessibility, approval-prompt rendering, live `dsh` host, live Omnara API, and real provider tokenizer counts remain UNVERIFIED.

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
npm run typecheck     # tsc --noEmit plus tsconfig.scripts.json (checkJs for scripts/live-smoke.mjs)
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

## Manual live-smoke script (maintainers, opt-in)

`scripts/live-smoke.mjs` is a Node.js ≥ 22 ESM helper for maintainers to exercise a live Omnara account safely. It is **manual-only**: never invoked by `npm test` or `npm run verify`, **not wired into `docs/ci` or any CI workflow**, **excluded from the npm package** (`scripts/` is not in the `package.json` `files` whitelist), and contains **no hardcoded tokens** (it reads `OMNARA_API_KEY` from the environment at runtime, redacts all output/errors, never prints tokens/PATs/org keys, and never writes local files or credentials).

```sh
node scripts/live-smoke.mjs                 # guided checklist; exit 0; zero network calls
node scripts/live-smoke.mjs --help          # same checklist
node scripts/live-smoke.mjs --dry-run       # same checklist; never calls the network
OMNARA_API_KEY=... node scripts/live-smoke.mjs --live     # read-only smoke checks
OMNARA_API_KEY=... node scripts/live-smoke.mjs --live --allow-mutations  # opt-in mutating checks
```

- **Flags:** `--help`/`-h`, `--dry-run`, `--live`, and `--allow-mutations` (only meaningful with `--live`). Default/no-flag, `--help`, and `--dry-run` print the guided checklist and make **zero network calls**. Unknown flags exit nonzero without network.
- **Environment:** `OMNARA_API_KEY` (required for `--live`; bearer token or org API key, read at runtime, never printed); `OMNARA_API_URL` (optional; default `https://api.omnara.com/v1`; must be https, with loopback http allowed only for a local mock); optional scope/step IDs `OMNARA_ORG_ID`, `OMNARA_PROJECT_ID`, `OMNARA_AGENT_ID`, `OMNARA_ARTIFACT_ID`, `OMNARA_PROFILE_ID`, and `OMNARA_SMOKE_MESSAGE`.
- **Read-only `--live` checks:** `auth_status` via `/me`, visible projects, resources (machine pools/agent profiles), agents, and optional timeline/artifact metadata reads when IDs are provided. It prints redacted `PASS`/`FAIL`/`SKIP` lines and exits nonzero on failure. Without `OMNARA_API_KEY`, `--live` exits nonzero with a clear message and makes no network call.
- **Opt-in mutating `--live --allow-mutations`:** prints clear warnings that mutating calls spend model tokens and change account state. It only executes when `--allow-mutations` is explicitly passed; cleanup runs in `try/finally` blocks: the script archives any agent it launches and deletes the memory store it creates plus the test file when the API returns a digest. Cleanup failures are reported as non-fatal `FAIL` lines with manual cleanup hints. `finally` covers errors thrown during execution; a Ctrl-C/interrupt may still bypass cleanup, so verify nothing remains with `omnara_list_agents` / `omnara_memory_stores`. Host-side `watch`/`wait`, artifact inspection, and `logout` remain guided manual `dsh` steps because the script never edits credentials, and mutating steps are skipped unless required IDs are set.
- **UNVERIFIED live:** the script has **not** been verified against the live Omnara API in this development environment; only offline modes and loopback-mocked read-only, mutation-gated, redaction, and cleanup-failure paths (`--help`, `--dry-run`, unknown flags, missing-key failure, URL validation, mock API flows) are exercised by `tests/live-smoke.test.ts`. `npm run typecheck` also checks `scripts/live-smoke.mjs` via `tsconfig.scripts.json` (`checkJs`). No CI workflow invokes it (see [`docs/ci/README.md`](docs/ci/README.md)).

## Known limits and unverified items

- **First release (v0.1.0) and current release (v0.2.0):** `v0.1.0` remains an immutable annotated earlier tag at `4b00de5`; `v0.2.0` is the current release, tagged on `main`. Both are not yet published to npm, so the git/local-path install instructions are the supported path and no npm-install verification has been run.
- **No live dsh host install/activation** has been verified (no `dsh` CLI here).
- **OAuth and API calls are tested with injected fakes plus the Batch 5 loopback mock HTTP/SSE server**, never the real network: `tests/e2e-mock-server.test.ts` mounts the real Cordis plugin (`ctx.plugin` with test-only tool/credential services) and runs the full 19-tool lifecycle over real `fetch`/HTTP/SSE against a local `node:http` server (test-only; the R1 static scan covers `src/**` only), asserting zero dangling timers/sockets/open handles after fiber dispose; `tests/secret-leak-fuzz.test.ts` injects PAT, org-key, device-code, artifact-payload, and memory-payload sentinels across headers, JSON bodies, SSE frames, HTTP 401/403/409/422/500 bodies, and malformed data and asserts zero occurrences in canonical results, renders, presenters, and errors. No real Omnara API or live `dsh` host has been verified.
- **Rendered Plugin Manager UI/icon/detail/tool cards remain UNVERIFIED, as do interaction cards:** a controller-dispatched UI/UX expert review completed at SHA `446cbc9` (findings U1–U7 applied in the follow-up commit; U8 notes recorded here and in tests): permission-cell truthfulness, wait-timeout copy, decoded interaction question/answer cards, watch presenter titles, next-step hints, 401 re-login guidance, and shared parameter/token-table trimming. Review blind spots remain UNVERIFIED: no browser was launched, no `HOME` was changed, no browser profile was inspected, and no SVG was extracted to fake a screenshot; rendered Plugin Manager UI/icon/detail, tool/interaction card rendering, mobile layout, light/dark themes, keyboard/screen-reader accessibility, approval-prompt rendering, live `dsh` host installation/activation, live Omnara API/OAuth network behavior, and real provider tokenizer counts are not visually or live verified. Asset bytes, SVG structure, manifest exports/files, and the packed file list are verified structurally (`npm pack --dry-run`, 129 files: runtime/metadata plus `CHANGELOG.md` and `dist/commands.*`; tests, internal docs, `docs/ci`, `VERSIONING.md`, and secrets excluded; the `v0.1.0` tag packed 124 files and `v0.2.0` packs 129 files).
- **Optional `/omnara` command UI is UNVERIFIED live:** it is tested through direct handler tests plus real Cordis mounting with a fake commands service (`tests/commands.test.ts`), but live `dsh` command discovery/rendering, adapter dispatch, and rendered `command/run`/`command/done` cards remain UNVERIFIED (no `dsh` CLI here). The command registers no model tool and adds zero model tokens (still 19 tools; 20,929 serialized chars / 5,239 estimated tokens).
- **Wake bridge is opt-in and host-local:** Batch 6 is merged on `main` in PR #8 and covered by `tests/wake-bridge.test.ts` (direct API/lifecycle, 15), `tests/wake-bridge-tool.test.ts` (watch/wait mapping/filter/debounce/rate-cap/dedupe/tagging/bounds/disarm/missing-agent/schemas/StreamHub producer, 38), `tests/wake-bridge-apply.test.ts` (apply `agent/disposed` adapter, 1), and `tests/permissions.test.ts` (notify gating). It only calls the in-process `dsh` agent loop; no daemon, webhook, or Apple APNs push exists, and live `dsh` host wake behavior, real `agent/disposed` delivery, real iOS suspension/resume, and rendered Plugin Manager cards remain UNVERIFIED.
- **GitHub Actions CI workflow is not configured** (the GitHub App token available here lacks `workflows` permission), so no GitHub Actions run has executed yet; copy-ready workflow templates are staged in `docs/ci/` (see [`docs/ci/README.md`](docs/ci/README.md)) for an operator with `workflows` permission to copy into `.github/workflows/`. The local `npm run verify` gate (typecheck + vitest + build + `npm pack --dry-run`) is the evidence source.
- **Manual live-smoke script is UNVERIFIED against the live API:** `scripts/live-smoke.mjs` is manual-only, not wired into CI, not packed, and contains no hardcoded tokens; only its offline modes are tested (`tests/live-smoke.test.ts`). Live read-only/mutating smoke behavior against `api.omnara.com` remains UNVERIFIED.
- **Interactions and artifacts are tested with injected fetch fakes**, not a live Omnara API. Covered: agent list `include_subagents: true`, project filters, cursor/limit validation, resolve request body and `409` conflict hint, strict output schemas, redaction, per-operation credentials, abort forwarding, artifact metadata/digest, bounded UTF-8 preview + response budget, bounded redacted `application/json`/`+json` previews (metadata and header-only, vendor `+json`, primitive JSON, redaction before truncation, byte/response caps, zero `fs`), binary/unknown content metadata-only (no text decode, zero `fs`), and bounded single-page timeline scans with `timelineDerived: true`.
- **Memory tools are tested with injected fetch fakes**, not a live Omnara API. Covered: project/org store listing with name glob/cursor/limit, get/create/update/delete exact wire shapes, strict output schemas, name/description/path validation, fail-closed refusal above `MAX_MEMORY_FILE_BYTES` (exact cap allowed, UTF-8 byte length not code units) before credentials/network, optional `expected_digest` passthrough, required `expectedDigest` on delete, bounded UTF-8 read previews with digest, binary/unknown content metadata + digest only (no `Blob.text()`), `maxResponseBytes` caps, secret/payload redaction, abort forwarding, per-operation credentials, and destructive warnings.
- **Memory SDK deltas/limits:** `@omnara/sdk@0.1.67` exports `MAX_MEMORY_FILE_BYTES = 10 * 1024 * 1024` (10,485,760 bytes) and `FILE_DIGEST_HEADER = "X-Omnara-File-Digest"`. `downloadMemoryFile` returns `Blob | File`; its default auto parser can misparse uppercase/unusual text headers, so the tool always requests `parseAs: 'blob'` and detects content types case-insensitively. `writeMemoryFile` accepts only `Blob | File` bodies (sent raw with `Content-Type: application/octet-stream`, `bodySerializer: null`), supports the optional `expected_digest` query parameter, and validates its response digest as `sha256:<64 hex>`. `deleteMemoryFile` requires both `path` and `expected_digest` query parameters. `listMemoryStores`/`listOrgMemoryStores` support `limit`, `name` glob, and `cursor`; `listMemoryFiles` supports `path`, `limit`, and `cursor` (files/directories with `size_bytes` numbers).
- **Artifact SDK deltas/limits:** `@omnara/sdk@0.1.67` exposes only `getArtifact` and `getArtifactContent` (no global list/upload/delete). The SDK's auto Content-Type parser is case-sensitive, so `getArtifactContent` is always requested as a Blob (`parseAs: 'blob'`) and decoded in memory: text-like content types (case-insensitive metadata or header-only content type, including missing metadata) return a bounded UTF-8 preview; `application/json`/`+json` content is previewed as bounded text too (redacted before truncation, capped by `maxEventTextBytes`/`maxResponseBytes`, `truncated: true` + digest, strict output schema unchanged); binary/unknown content returns metadata + digest only (no `Blob.text()`). The earlier JSON refusal was an SDK auto-parse holdover: artifact reads always request `parseAs: 'blob'`, so JSON arrives as a Blob and no SDK blocker remains.
- **Agent tools are tested with injected fakes** (mock fetch and fake credentials), not against a live Omnara API; Batch 2 covers default/override ID resolution, cursor/limit pagination, per-call `Idempotency-Key` replay, concurrency flags, strict output schemas, redaction, and normalized API errors.
- **Timeline, watch, and wait tools are tested with injected fake stream generators, fake timers, and mock fetch**, not a live SSE endpoint. Covered: sequence buffering/cursors, reconnect delta clearing and authoritative-refresh flags, `maxActiveStreams`/`streamIdleTtlMs`, bounded inactive-errored-state retention with wake disarm, fiber/service disposal, bounded waits and abort recovery, retained wait metadata, `budget_too_small`, byte/response caps, strict output schemas, permissions, and secret redaction.
- **iOS constraints:** nothing runs on iPhone; the plugin creates no daemons/listeners/child processes, keeps secrets on the host, bounds outputs/waits, and does not rely on push notifications or background execution.

## License

MIT
