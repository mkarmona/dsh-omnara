# dsh-omnara

DeepSeek Harness (`dsh`) Cordis plugin bundle wrapping `@omnara/sdk` for authenticated, permission-gated management of Omnara agents.

The plugin runs inside the `dsh` host (Node.js ≥ 22). An iPhone/iPad is only a client of `dsh` (Safari/PWA or a companion app): no code from this plugin runs on iOS, and nothing here installs a daemon, listening socket, webhook ingress, or child process.

**Status (live on `main`):** Batch 0 (bundle scaffold, metadata/assets) and Batch 1 (credentials, RFC 8628 device login, permission gate, 4 auth tools) are implemented and merged. Batch 2 (discovery/lifecycle tools) and later batches (SSE `StreamHub`, interactions/artifacts, E2E/secret-leak fuzz) are **not implemented yet**.

- Design spec: [`docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`](docs/superpowers/specs/2026-12-24-dsh-omnara-design.md)
- Batched TDD plan: [`docs/superpowers/plans/2026-12-24-dsh-omnara.md`](docs/superpowers/plans/2026-12-24-dsh-omnara.md)

## Shipped tools (4 of the planned 16 + 1)

| Tool | Concurrency safe | Permission (`ask-mutating`) | What it does |
|---|---|---|---|
| `omnara_auth_status` | yes | allow | Reports credential configuration (`configured`/`source`/`writable` only — never the token or a preview) and checks sign-in. Org API keys that receive `403` on `/me` report `principalKind: "org_key_or_restricted"` instead of logged-out. |
| `omnara_login_start` | no | ask | Begins an RFC 8628 device-code login (`client_id: "omnara-cli"`). Returns `loginSessionId`, `userCode`, `verificationUri`, `verificationUriComplete`, ISO `expiresAt`, and a writability warning when the credential reference is read-only. Never returns `deviceCode` or opens a browser. |
| `omnara_login_poll` | no | ask | Runs one bounded poll (`maxPollWaitMs`) for a pending login. Persists the minted PAT through `ctx.credentials.set` and returns `authenticated`, `pending` (session stays reusable), `access_denied`, or `expired_token`. Never returns the token. |
| `omnara_logout` | no | ask | Removes the locally stored credential (`ctx.credentials.unset`) and clears pending logins. Does not revoke the token remotely — revoke it in the Omnara dashboard or with `revokePersonalAccessToken`. |

Not yet implemented (planned Batches 2–4): listing/launching/messaging/cancelling/archiving agents, reading timelines, SSE watch/wait, interactions, artifacts.

## Configuration

Cordis row `config` keys and defaults (validated on activation; invalid URLs fail activation):

| Key | Default | Notes |
|---|---|---|
| `apiBaseUrl` | `https://api.omnara.com/v1` | Must be `https:` unless `allowInsecureHttp` and a loopback host. |
| `issuerUrl` | `https://app.omnara.com` | OAuth issuer; same HTTPS rule. |
| `credentialRefName` | `OMNARA_TOKEN` | POSIX env-style reference resolved per operation through `ctx.credentials`. |
| `defaultOrgId` / `defaultProjectId` | unset | Optional defaults for future agent tools. |
| `tokenName` | `dsh-omnara (<host>)` | Device-login token name (max 64 chars), so the token is distinguishable from CLI tokens in the Omnara dashboard. |
| `permissionMode` | `ask-mutating` | `ask-mutating`, `ask-all`, or `allow-all`. |
| `maxEventsPerRead` | `50` | Hard max `200`. |
| `maxEventTextBytes` | `65536` | Per-event text cap. |
| `maxRenderTextChars` | `4096` | Per rendered tool block. |
| `maxResponseBytes` | `131072` | Canonical JSON response cap for future timeline/artifact reads. |
| `maxActiveStreams` | `8` | Future SSE hub cap. |
| `streamIdleTtlMs` | `900000` | Future SSE idle eviction. |
| `defaultWaitTimeoutMs` | `30000` | Hard max `120000`. |
| `maxPollWaitMs` | `30000` | Hard max `120000`; internal login poll window. |
| `maxPendingLogins` | `5` | Hard max `20`; expired sessions evicted first, then oldest. |
| `allowInsecureHttp` | `false` | Test-only opt-in; permits `http:` only for loopback hosts. |

## Auth and permissions

- **Credentials:** resolved on every operation via `ctx.credentials.resolve(credentialRef(config.credentialRefName))`; never cached across calls. Tokens are treated as opaque and never appear in tool results, rendered text, errors, or logs (`redactSecrets` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer …`, and pending device codes).
- **Device login:** RFC 8628 with `OMNARA_CLI_OAUTH_CLIENT_ID = "omnara-cli"` and both `verificationUriComplete` and `verificationUri` returned for a phone browser; no loopback callback listener and no automatic browser launch. Pending sessions live in memory only (never on disk), are capped, and an aborted or timed-out poll keeps the session reusable until `expiresAt` or a terminal outcome. Concurrent polls for one `loginSessionId` are single-flight (the second rejects with `login_poll_in_flight`).
- **Abort behavior:** polling wires `exec.signal` into an abort-aware `sleep` and per-attempt `fetch` (the SDK has no `AbortSignal` option), so cancellation stops polling immediately; a PAT returned in a 200 that races an abort is still persisted.
- **Permission gate:** a `tools/pre-execute` waterfall listener allows read-only tools in `ask-mutating` and asks for auth/mutating tools; `ask-all` asks for every Omnara tool; `allow-all` allows them. Non-Omnara tools pass through. Missing approval support in `dsh` turns `ask` into denial (fail-closed).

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

If you do not need Cordis-native permission gating or the planned SSE hub, `dsh` ships `@deepseek-ai/dsh-mcp-client` and can attach Omnara's hosted MCP endpoint directly:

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
- **Not yet implemented:** agent discovery/lifecycle tools (Batch 2), SSE `StreamHub`/timeline/wait tools (Batch 3), interactions/artifacts/UI presenters (Batch 4), E2E/fuzz/docs finalization (Batch 5).
- **iOS constraints:** nothing runs on iPhone; the plugin creates no daemons/listeners/child processes, keeps secrets on the host, bounds outputs/waits, and does not rely on push notifications or background execution.

## License

MIT
