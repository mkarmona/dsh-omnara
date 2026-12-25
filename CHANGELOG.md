# Changelog

All notable changes to `dsh-omnara` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html); see [VERSIONING.md](VERSIONING.md)
for the release, tagging, and publish policy.

## [Unreleased]

v0.2.0 work in progress under `[Unreleased]`. `package.json` stays at `0.1.0` (the released version) until the final v0.2.0 release
PR bumps it; `v0.2.0` is not released or tagged yet.

### Added

- **Batch 7 (PR #11, merged on `main`) — versioning and staged CI:** add `VERSIONING.md`, this `CHANGELOG.md`, and
  copy-ready workflow templates under `docs/ci/` (`proposed-ci.yml`, `proposed-release.yml`,
  `docs/ci/README.md`) plus the v0.2.0 Batch 7–9 roadmap and docs-parity pins. `docs/ci/` and
  `VERSIONING.md` stay repo-only; `CHANGELOG.md` is now packed intentionally (125-file pack).
- **Batch 8 (PR #12, implemented) — JSON artifact previews and manual live-smoke script:** `omnara_artifact(action: "read")`
  now returns bounded, redacted UTF-8 previews for `application/json` and `+json` artifact content
  (metadata or header-only, case-insensitive, replacing the old rejection because artifact reads always request
  `parseAs: 'blob'`; no SDK blocker remains), redacted before truncation and capped by
  `maxEventTextBytes`/`maxResponseBytes` with `truncated: true` + digest and the strict output schema unchanged,
  zero local filesystem I/O; added the opt-in manual `scripts/live-smoke.mjs` (manual-only, excluded from the
  pack, no CI wiring, no hardcoded tokens, `--live` read-only checks and `--allow-mutations` opt-in mutating
  checks, unverified against the live API here).

### Planned

- **Batch 9 (PR #13) — optional `/omnara` command and v0.2.0 release:** conditional optional
  `/omnara status|login|logout|watches` command built on `@deepseek-ai/dsh-commands@0.3.0-rc.4` when the
  host provides it, then the single `0.2.0` version bump, changelog release section, and annotated
  `v0.2.0` tag. npm publish happens only with explicit maintainer sign-off.

## [0.1.0] - 2026-12-25

First release. Shipped across PR #1–PR #10 (merged on `main`) and tagged `v0.1.0` at `4b00de5`;
not yet published to npm.

### Added

- **19 typed tools** registered through `@deepseek-ai/dsh-tools` (`defineTool`): auth lifecycle, project
  and resource discovery, agent get/launch/send/cancel/archive, `StreamHub` timeline read/watch/wait,
  interaction list/resolve, core `omnara_artifact` reader, and memory store/file tools, each with pure
  `presentCall`/`presentResult` presenters.
- **Auth, credentials, and permission gate:** RFC 8628 OAuth device login using `OMNARA_CLI_OAUTH_CLIENT_ID`
  (`"omnara-cli"`) with single-flight polling, `OMNARA_TOKEN` resolution from `ctx.credentials` on every
  operation (never cached across calls), org API key support, and logout; `tools/pre-execute` permission
  gate enforcing `allow`/`ask` per tool and action (fail-closed when approval support is missing) for
  `ask-mutating`, `ask-all`, and `allow-all` modes.
- **StreamHub, timeline, watch, and wait:** host-side durable SSE hub with `Last-Event-ID` reconnect,
  cleared ephemeral model-output deltas, bounded poll/wait responses, `budget_too_small`, bounded
  errored-watch state, and bounded error text (`MAX_ERROR_TEXT_CHARS`).
- **Interactions and artifact core:** interactions list/resolve with subagent support and 409 conflict
  hints; timeline-derived artifact metadata/digest and bounded UTF-8 previews (binary/unknown content
  stays metadata + digest, zero local filesystem I/O).
- **Memory stores and files:** project/org memory store CRUD and in-memory memory file read/write/delete
  with `MAX_MEMORY_FILE_BYTES` (10 MiB) fail-closed checks, `X-Omnara-File-Digest` handling, and
  destructive delete warnings.
- **Opt-in reactive wake bridge:** `omnara_watch_agent` `notify` (`inject`/`followup`/`steer`, default
  off) delivering debounced, rate-capped, deduped, redacted wake messages to the in-process `dsh` Host
  agent, with disarm on stop/logout/`agent/disposed`/dispose; no daemon, webhook, or Apple APNs push.
- **Verification and docs:** mocked HTTP/SSE end-to-end lifecycle test, secret-leak fuzz suite, first-turn
  prompt token measurement (`20,929` serialized chars → `5,239` estimated tokens via `chars / 4`), docs
  parity tests, and the local CI gate (`npm run verify`). At release: **480 tests across 23 files** and a
  **124-file** `npm pack --dry-run` with tests, internal docs, and secrets excluded.

### Notes

- `v0.1.0` is an immutable annotated tag on `main` at `4b00de5`; see [VERSIONING.md](VERSIONING.md).
- Not yet published to npm; install from git or a local checkout (`README.md`).
- Live `dsh` host install, live Omnara API/OAuth/SSE, rendered Plugin Manager UI, and real iPhone checks
  remain unverified; `1.0.0` waits on them.
