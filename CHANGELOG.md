# Changelog

All notable changes to `dsh-omnara` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html); see [VERSIONING.md](VERSIONING.md)
for the release, tagging, and publish policy.

## [Unreleased]

No unreleased changes yet. Future work is tracked here; `v0.3.0` is the current release.

## [0.3.0] - 2026-12-25

Minor UX release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: adding `pendingLogins` to `omnara_auth_status`'s `output.schema` is a change to tool outputs, and adding `/omnara poll` is a new command option/rendered-text change, so this is a minor bump to `0.3.0` (not `0.2.3`). Fixes the maintainer-reported live UX dead ends on dsh 0.2.2-rc.5: `/omnara login` previously told users to call `omnara_login_poll`, which is blocked when interactive tool approvals are disabled (`ask` auto-denied); `omnara_auth_status` / `/omnara status` did not surface the active in-memory pending login; and hint copy did not explain that a standalone `omnara` CLI login is not read by `dsh-omnara` (it reads only `ctx.credentials`). Tagged `v0.3.0` on `main` (the `v0.2.2` tag at `efe0d9f`, `v0.2.1` tag at `f3f63a4`, `v0.2.0` tag at `a4b76c7`, and `v0.1.0` tag at `4b00de5` remain immutable); not yet published to npm (npm publish remains manual pending explicit maintainer sign-off).

### Added

- **`/omnara poll [loginSessionId]`:** new UI-only command subcommand (hint/help now `status | login | poll [loginSessionId] | logout | watches`) that finishes a pending device login by reusing `service.pollLogin` (abort-safe, single-flight, keeps the session reusable on timeout/abort, persists the PAT via `ctx.credentials.set`, never prints the PAT or `deviceCode`). With `loginSessionId` omitted it prunes expired pending sessions and auto-selects the sole active pending login; with none it returns a crisp `/omnara login` hint; with more than one it lists every opaque `loginSessionId` and ISO `expiresAt` and asks the user to pass one (never guesses). Explicit IDs are trimmed and format-validated; malformed/unknown/expired IDs return a clear redacted error/hint. Results map to bounded redacted text: authenticated (user/orgs/`storedSource` + dashboard revocation note), pending (`nextPollAfterSeconds`/`expiresAt` + retry hint `/omnara poll <sessionId>` or `omnara_login_poll`), `access_denied`/`expired_token`, and errors including single-flight `login_poll_in_flight` as `kind: "error"`.
- **Safe pending-login metadata:** add `DeviceLoginStore.listPending()` / `OmnaraService.listPendingLogins()` returning `{ loginSessionId, expiresAt }` sorted deterministically (soonest expiry, then session ID), pruning expired sessions first, bounded by `maxPendingLogins`, exposing zero `deviceCode`/token fields. `omnara_auth_status` output gains required `pendingLogins` (strict `additionalProperties: false` with required item fields, across every result variant), and both its render and `/omnara status` show the pending login count/session IDs/expiry or `Pending logins: none` (bounded/redacted). `/omnara login` now recommends `/omnara poll <loginSessionId>` (works even when tool approvals are disabled) and mentions `omnara_login_poll` as the tool alternative.
- **Sign-in hint copy:** README, `locale/en.json`, `/omnara` help/status/login/poll text, `src/auth.ts` messages, the 401 tool hint (`src/tool-helpers.ts`), `OmnaraNotAuthenticatedError`, and the unconfigured auth-status message now state that when interactive tool approvals are disabled (`ask` auto-denied), use `/omnara login` → `/omnara poll` (or set `OMNARA_TOKEN` in dsh credentials, or set `permissionMode: allow-all`), and that a standalone `omnara` CLI login is not read by `dsh-omnara` (it reads only `ctx.credentials`).

- **Mobile login formatting:** mobile-friendly bare URI lines — `/omnara login` (and the shared `omnara_login_start` render) now prints `verificationUriComplete` and `verificationUri` each alone on its own line with no label or trailing punctuation, and prints `userCode` alone on its own line under a separate label so mobile chat renderers can single-tap linkify it. Observed by the maintainer in a live Fish Pocket iPhone dsh session; other mobile/device/iPhone/UI checks remain UNVERIFIED. Output stays bounded/redacted, never prints `deviceCode`/PAT, and adds no `child_process`/`client.js`/timer/stream/loopback behavior. Tool descriptions/parameters and tokens remain unchanged (20,929 serialized chars → 5,239 estimated tokens).

### Changed

- **Model-facing token surface unchanged:** tool descriptions/parameters were not changed, and output schemas are excluded from the 19-tool prompt measurement; totals remain **20,929 serialized chars → 5,239 estimated tokens**.
- **Compatibility/metadata unchanged:** dual `engines.dsh`/host peer ranges (`^0.2.2-rc.5 || ^0.3.0-rc.4`), Cordis/Schemastery peers and dev pins, lockfile dependency tree, and package files list are unchanged; only the package/lock version moves to `0.3.0`.

### Verification

- Full suite: **612 tests across 26 files** (new `/omnara poll` selection/mapping/abort/single-flight/redaction tests, `pendingLogins` store/schema/render tests, sign-in hint copy tests, and updated docs-parity/scaffold pins); `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.3.0.tgz`); committed `dist/**` rebuilt and matches HEAD (120 tracked LF files); tokens unchanged 20,929/5,239; `v0.2.2`, `v0.2.1`, `v0.2.0`, and `v0.1.0` release notes below are unchanged.
- pnpm-without-npm proof repeated for the `dsh-omnara-0.3.0.tgz` tarball and a git snapshot of the release head on Node 24.24.0 / pnpm 12.30.1 with `npm`/`tsc` absent from `PATH`; install ran no npm/tsc/build script and `import('dsh-omnara')` exported `Config`, `apply`, `inject`, and `name`.

## [0.2.2] - 2026-12-25

Compatibility patch for the `dsh` `0.2.2-rc.5` and `0.3.0-rc.4` lines: `engines.dsh` `^0.2.2-rc.5 || ^0.3.0-rc.4` accepts `0.2.2-rc.5`/`0.2.2`/later `0.2.x` and `0.3.0-rc.4`/`0.3.0-rc.5`/`0.3.0`/later `0.3.x`; runtime verification was an isolated `0.2.2-rc.5` install plus the `0.3.0-rc.4` dev-pin/pnpm gate (live host activation remains UNVERIFIED). Tagged `v0.2.2` on `main` (the `v0.2.1` tag at `f3f63a4`, `v0.2.0` tag at `a4b76c7`, and `v0.1.0` tag at `4b00de5` remain immutable); not yet published to npm (npm publish remains manual pending explicit maintainer sign-off).

### Fixed

- **dsh `0.2.2-rc.5` compatibility:** widen `engines.dsh` to the dual prerelease-aware range `^0.2.2-rc.5 || ^0.3.0-rc.4` so the `dsh 0.2.2` host accepts the plugin again (previously `^0.3.0-rc.4` made `dsh 0.2.2-rc.5` reject `dsh-omnara@0.2.1` with `Plugin dsh-omnara@0.2.1 is incompatible with dsh 0.2.2-rc.5: requirements {"engines.dsh":"^0.3.0-rc.4"}`). Widen host peer ranges to match: `@deepseek-ai/dsh-{agent,commands,credentials,llm,tools}` `^0.2.2-rc.5 || ^0.3.0-rc.4`, `@deepseek-ai/cordis` `^4.1.0`, `@deepseek-ai/schemastery` `^3.19.0` (the `dsh 0.2.2-rc.5` host ships cordis `~4.1.0`/schemastery `~3.19.0`, which previously triggered pnpm peer warnings against `~4.2.1`/`~3.20.1`). Development pins stay on the tested `0.3.0-rc.4` line (`@deepseek-ai/dsh-*` exact `0.3.0-rc.4`, cordis `~4.2.1`, schemastery `~3.20.1`), `@deepseek-ai/dsh-commands` stays an optional peer in `peerDependenciesMeta`, and `package-lock.json` syncs only the root version/engines/peer ranges/peer meta with no other dependency drift.

### Verification

- **Compatibility check (`0.2.2-rc.5`):** an isolated `/tmp` copy installed `@deepseek-ai/dsh-{agent,commands,credentials,llm,tools}@0.2.2-rc.5`, `@deepseek-ai/cordis@4.1.0`, and `@deepseek-ai/schemastery@3.19.0`; `npm run typecheck` passed cleanly (`tsc --noEmit` and `tsconfig.scripts.json`) and the API/behavior suite passed **529 tests across 24 files** with no source or API changes required (`npm test` in that copy had only the 4 expected stale version/range pin failures in `tests/docs-parity.test.ts`/`tests/scaffold.test.ts`; 570 passed otherwise).
- **pnpm peer-clean installs:** a packed `dsh-omnara-0.2.2.tgz` consumer on the `0.2.2-rc.5` line (`cordis@4.1.0`, `schemastery@3.19.0`, `dsh-*@0.2.2-rc.5`) and a consumer on the `0.3.0-rc.4` line (`cordis@4.2.1`, `schemastery@3.20.1`, `dsh-*@0.3.0-rc.4`) both installed cleanly with `pnpm` and zero peer warnings/errors in `pnpm peers check`; the `pnpm` install with `npm` and `tsc` absent from `PATH` succeeded with no prepare/build scripts and `import('dsh-omnara')` exported `Config`, `apply`, `inject`, and `name`.
- Full suite: **577 tests across 26 files** (including occurrence-aware immutable-tag/dual-range docs pins and executable VERSIONING accept/reject checks); `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.2.2.tgz`); `dist/**` stays 120 tracked LF files and `src/` is unchanged. First-turn model-facing token totals unchanged at **20,929 serialized chars → 5,239 estimated tokens** (19 tools); `v0.2.1`, `v0.2.0`, and `v0.1.0` release notes below are unchanged.

## [0.2.1] - 2026-12-25

Patch release fixing git-hosted installs on hosts that have `pnpm` and `node` but no `npm`. Tagged `v0.2.1` on `main` (the `v0.2.0` tag at `a4b76c7` and the `v0.1.0` tag at `4b00de5` remain immutable); not yet published to npm (npm publish remains manual pending explicit maintainer sign-off).

### Fixed

- **Git-hosted installs without `npm`:** commit the built `dist/**` output to git (remove `dist/` from `.gitignore`) and remove the `"prepack": "npm run build"` script from `package.json`. Previously a git-hosted install such as `dsh plugin --profile web add github:mkarmona/dsh-omnara` via pnpm had no built JS and pnpm's git-hosted prepare hook ran `npm install`, failing with `npm: command not found` (`ERR_PNPM_PREPARE_PACKAGE`) on hosts without `npm` (or hitting pnpm's `allowBuilds` gate even when `npm` exists). Git, local-path, and packed-tarball installs now ship runnable `dist/` and run no npm, tsc, or build step; `package.json` has no `prepack`, `prepare`, `postinstall`, or `preinstall` script.
- **Dist freshness guard:** add `tests/dist-freshness.test.ts`, which compiles `src/` fresh with `tsc -p tsconfig.build.json --outDir .dist-check-${process.pid}` (per-process temporary directory at repo-root depth; `.dist-check*/` gitignored; LF line endings pinned by `tsconfig.build.json` `"newLine": "lf"` and `.gitattributes`), compares file list and bytes against working-tree `dist/`, asserts `dist/` is not git-ignored and every fresh-build file is tracked (`git ls-files dist`), and when `.git` exists verifies working-tree `dist/` equals `HEAD:dist` with no untracked files so stale committed `dist/` fails `npm run verify`. Git-only checks skip only when git is unavailable, the directory is not a git repository, or a vendored/extracted copy has no `.git` of its own even when it sits inside a parent repository; other git failures (e.g. dubious ownership or a mismatched top-level in a checkout that has its own `.git`) throw loudly instead of silently skipping. Git-only check skip is also covered for an extracted tarball, where working-tree freshness is still required.
- **Dev/test scripts and line endings:** remove the `pretest` hook so `npm test` no longer rebuilds or mutates the 120 tracked `dist/**` files (and cannot mask staleness); `verify` runs `typecheck + build + test + pack --dry-run` so `rm -rf dist && npm run verify` still passes from a clean tree. Pin LF line endings with `tsconfig.build.json` `"newLine": "lf"` and `.gitattributes` (`* text=auto eol=lf`, `dist/** text eol=lf`, `*.js.map binary`); rebuild is byte-identical on an LF checkout.
- **Package metadata polish:** add top-level `"icon": "icon.svg"` alongside the `./icon` export, add `repository`, `homepage`, `bugs`, and `keywords`, mark `@deepseek-ai/dsh-commands` as an optional peer (`peerDependenciesMeta`), and widen host `@deepseek-ai/dsh-*` peer ranges to `^0.3.0-rc.4` (dev pins stay exact `0.3.0-rc.4`; `engines.dsh` stays `^0.3.0-rc.4`; no dependency drift).

### Verification

- Full suite: **574 tests across 26 files** (including 6 `tests/dist-freshness.test.ts` tests—fresh build/byte compare, tracked/HEAD/ignore checks, git failure/skip/mismatch tests, and the vendored no-`.git` parent-repository skip—plus updated docs-parity/scaffold pins); `rm -rf dist && npm run verify` green (typecheck main + `scripts/live-smoke.mjs` clean, build, vitest 574/574, `npm pack --dry-run` **129 files**, `dsh-omnara-0.2.1.tgz`). Git-hosted, local-git, and packed-tarball installs were exercised with **pnpm 12.30.1 on Node 24.24.0 with `npm` absent from `PATH`**; install succeeded with zero npm/tsc/prepare/build script execution. Review-round probes Q1–Q5 and earlier v0.2.1 probes remain killed (recorded in the plan log). First-turn model-facing token totals unchanged at **20,929 serialized chars → 5,239 estimated tokens**; `v0.2.0` release notes below are unchanged.

## [0.2.0] - 2026-12-25

Second release. Shipped across Batch 7 (PR #11), Batch 8 (PR #12), and Batch 9 (PR #13) on
`main`; tagged `v0.2.0` on `main` (the `v0.1.0` tag at `4b00de5` remains immutable). Not yet
published to npm.

### Added

- **Batch 7 (PR #11) — versioning, CHANGELOG, and staged CI/release workflows:** add `VERSIONING.md`,
  this `CHANGELOG.md`, and copy-ready workflow templates under `docs/ci/` (`proposed-ci.yml`,
  `proposed-release.yml`, `docs/ci/README.md`) plus README roadmap pointers and docs-parity/pack pins.
  `docs/ci/` and `VERSIONING.md` stay repo-only; `CHANGELOG.md` is packed intentionally (129-file pack
  at v0.2.0; the `v0.1.0` tag packed 124 files).
- **Batch 8 (PR #12) — JSON artifact previews and manual live-smoke script:** `omnara_artifact(action: "read")`
  returns bounded, redacted UTF-8 previews for `application/json` and `+json` artifact content
  (metadata or header-only, case-insensitive, replacing the old rejection because artifact reads always
  request `parseAs: 'blob'`; no SDK blocker remains), with redaction before truncation, `truncated: true`
  + digest, the strict output schema unchanged, and zero local filesystem I/O. Added the opt-in manual
  `scripts/live-smoke.mjs` (manual-only, excluded from the pack, not wired into CI, no hardcoded tokens,
  `--live` read-only checks and `--allow-mutations` opt-in mutating checks, unverified against the live API).
- **Batch 9 (PR #13) — optional `/omnara` command and v0.2.0 release:** add an optional UI-only
  `/omnara status|login|logout|watches` command built on `@deepseek-ai/dsh-commands@0.3.0-rc.4`
  (exact peer/dev pin) when the host provides `ctx.commands`; registration uses a Cordis
  `ctx.inject(['commands'], ...)` optional child fiber and is disposed with the plugin fiber, so headless
  and ACP profiles without a command surface skip it gracefully. The handler reuses the Omnara auth
  and watch flows with bounded redacted text, abort forwarding, and no token/device-code/masked-preview
  leakage; commands never reach the model and add zero model tokens (still 19 tools; 20,929 serialized
  chars / 5,239 estimated tokens). Final release bumps `package.json`/`package-lock.json` to `0.2.0`,
  adds this section, updates README/docs-parity pins, and is tagged `v0.2.0` on `main` after merge;
  npm publish happens only with explicit maintainer sign-off.

### Verification

- Full suite: **564 tests across 25 files** (including 51 new `tests/commands.test.ts` tests and the updated docs-parity pins); `npm run verify` green (typecheck main + `scripts/live-smoke.mjs`, build, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.2.0.tgz`), with the `v0.1.0` tag packed 124 files. First-turn model-facing token totals unchanged at **20,929 serialized chars → 5,239 estimated tokens**.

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
