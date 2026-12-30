# Changelog

All notable changes to `dsh-omnara` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html); see [VERSIONING.md](VERSIONING.md)
for the release, tagging, and publish policy.

## [Unreleased]

No unreleased changes yet. Future work is tracked here; `v0.17.0` is the current release.

## [0.17.0] - 2026-12-30

Minor release per [`VERSIONING.md`](VERSIONING.md):27 pre-1.0 rules and the `0.5.0` precedent: since `v0.16.0`, #53 changes **wire behavior** (`include_archived: true` is sent when `activityState === 'archived'` and `includeArchived` is omitted, while an explicit `includeArchived: false` is honored) and changes the **model-facing tool schema** (`activityState` description; `omnara_list_agents` 470 → 491 estimated tokens, `Projects & agents` family 3,999 → 4,020, total 43,368 → 43,452 across 26 tools), #52 changes **rendered output** (`archivedAt` in the `omnara_list_agents` list row: folded into an `archived` state, or appended as an inline `· archived <timestamp>` suffix without an archived state; non-archived rows byte-identical), and #51 corrects false README npm-latest/v0.16.0 tag/GitHub Release claims (re-pointing the matching docs-parity pins). Under the pre-1.0 rules this is **`0.17.0`** (not `0.16.2` and not `1.0.0`; `1.0.0` still waits on the full live checklist) because changes to tool schemas, wire behavior, or rendered text require a minor release — a patch stays reserved for changes that do not change schemas or wire behavior (`VERSIONING.md`:27; contrast `0.15.1`'s description-only patch). There is **no new tool** (still **26 → 26 tools**), no permission-classification, config, slash-command, or new output-schema-field change (`/omnara help` stays **`4,031`** chars). B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Fixed

- **`archivedAt` in the `omnara_list_agents` render (#52, `f2c64eb`; `src/tools/agent-mappers.ts`):** `renderAgentList` folds `agent.archivedAt` into the archived state line (`- <name> (<id>) — archived <timestamp>`) and appends an inline ` · archived <timestamp>` suffix when `archivedAt` is present while the state is not `archived`; non-archived rows render byte-identical, and the 156-char render-budget test pins truncation dropping the tail while the archived row survives. This surfaces the archive timestamp the tool already returned, avoiding a follow-up `omnara_get_agent` call.
- **`activityState: "archived"` implies `include_archived: true` (#53, `d717c39`; `src/tools/agents-read.ts`):** when `activityState: "archived"` is sent and `includeArchived` is omitted, the wire body now includes `include_archived: true`; an explicit `includeArchived: false` is passed through and honored, never overridden (unlike `/omnara agents --state archived`, which uses `||`). The `activityState` parameter description states the rule precisely (`Return only agents whose current activity state matches; archived implies includeArchived: true unless includeArchived is passed explicitly.`), and the README `omnara_list_agents` block documents the behavior.
- **README docs-truth corrections (#51, `a2c39ef`):** replaced false README claims that `0.12.1` was npm `latest` and that `v0.16.0` had no tag and no GitHub Release with the live facts: `v0.16.0` tagged `326be5f` is npm `latest` (published 2026-12-30T06:18:20Z, gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (2026-12-30, no assets); historical "at PR time" records are untouched, and matching docs-parity pins were re-pointed.

### Changed

- **Version bump, tokens, and docs sync:** `package.json` and `package-lock.json` (root and `packages[""].version` entries only, no other lockfile drift) move `0.16.0` → `0.17.0` with no engines/peers/dev/dependency drift; **no `src/**` change in this release PR** and `dist/**` stays untouched at **160 tracked LF files** (0 CRLF; `dist/client.js` untouched) — the feature commits rebuilt `dist/tools/agent-mappers.*` and `dist/tools/agents-read.*`; first-turn prompt tokens are now **43,452 serialized chars / 10,872 estimated tokens** across **26 tools** (up from `v0.16.0`'s 43,368 / 10,851: `omnara_list_agents` 1,963 chars / 491 estimated tokens, up from 1,879 / 470; `Projects & agents` family 4,020; `Timeline, watch & wait` 1,629; other families unchanged); `/omnara help` unchanged **4,031 chars** (`OMNARA_COMMAND_USAGE` and `src/commands.ts` untouched); descriptions **272/272**; `README.md` updates the version/status lines, release table (`v0.17.0` current minor row, `v0.16.0` previous minor row with immutable tag facts), previous-release bullets, install guidance (`0.17.0` unpublished at PR time from git or a local checkout/tarball; `npm install dsh-omnara@0.16.0` is npm `latest`), the `omnara_list_agents` `archivedAt`/`include_archived` docs, the token table/total, and known limits; README metric at this v0.17.0 bump: `240,889 chars / 1,383 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry verbatim; `VERSIONING.md` adds the `0.17.0` minor rationale, the archived-list/`include_archived` record, the immutable `v0.16.0` record (tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`, published 2026-12-30T06:18:20Z as npm `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets), and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **171 files** `dsh-omnara-0.17.0.tgz`, appends `v0.17.0` to the Gate 6 release list, and adds one unchecked Gate 2 item for live `archivedAt` render/`activityState: "archived"` `include_archived` verification with **46 unchecked / 0 checked** items while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.17.0` record at the end.
- **Tests, dist, and gates:** full suite **1337 tests across 37 files**; `npm pack --dry-run` **171 files** `dsh-omnara-0.17.0.tgz`; committed `dist/**` **160 tracked LF files** (0 CRLF); first-turn prompt tokens **43,452 / 10,872** (26 tools; `omnara_list_agents` 1,963 chars / 491 estimated tokens; `Projects & agents` family 4,020); `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, not automated):** `dsh-omnara@0.16.0` (gitHead `326be5f`, 171 files) was published to npm 2026-12-30T06:18:20Z as `latest` via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.16.0` (no assets), and `v0.16.0` stays at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`); registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1","0.16.0"]` with `dist-tags.latest = "0.16.0"`; `0.17.0` is unpublished at PR time with no GitHub Release and no `v0.17.0` tag on this branch (the annotated `v0.17.0` tag is applied post-merge); live archived-list filtering/render behavior and every other live host/API/UI/iPhone/tokenizer check remain UNVERIFIED.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `npm run verify` green (typecheck main + scripts clean, build clean, **1337/1337 tests across 37 files**, `npm pack --dry-run` **171 files** `dsh-omnara-0.17.0.tgz`); committed `dist/**` **160 tracked LF files** (0 CRLF, identical to a fresh build; `dist/**` untouched by this release PR); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.17.0.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.17.0`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens **43,452 serialized chars / 10,872 estimated tokens** across **26 tools** (`omnara_list_agents` 1,963 chars / 491 tokens; `Projects & agents` family 4,020) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/config.ts`, `src/index.ts`, `src/ui/client.ts`, `src/commands.ts`, `src/permissions.ts`, `src/client.ts`, `src/auth.ts`, and every `src/tools/**` file) show an empty diff vs `d717c39ebaa19955437e50a186b7168bd00a7c11` (`git diff --name-only d717c39 -- src` is empty); live `api.omnara.com` archived-list filtering and rendered `archivedAt` lines remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.16.0] - 2026-12-30

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it extends `omnara_read_timeline` with **`view: 'messages'`** (a conversation preset: `agent_input` + `model_output`), optional **`eventKinds`** and **`contains`** filters, and a **bounded client-side multi-page scan** over `@omnara/sdk@0.1.67` `listEvents`/`listTurnEvents`, so one call can return the last `N` conversation messages or find a text match without paging through tool-result-heavy turns. Under the pre-1.0 rules this is **`0.16.0`** (not `0.15.2` and not `1.0.0`; `1.0.0` still waits on the full live checklist) because it adds a new `view` enum value, new optional tool inputs, new additive output fields (scan metadata), and new rendered text; there is **no new tool** (still **26 → 26 tools**), no `/omnara` command change (`/omnara help` stays **`4,031`** chars), and no config or permission classification change (`omnara_read_timeline` stays allow/allow). B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Added

- **`view: 'messages'` conversation preset (`src/tools/timeline.ts`, `src/tools/timeline-filter.ts`):** `validateTimelineFilterArgs` materializes the preset `eventKinds: ['agent_input', 'model_output']`; when neither `beforeSequence` nor `afterSequence` is supplied the message read scans **backward from the newest page** (`before_sequence: 0`), so `limit: 1` returns the latest conversation message in one call and `limit: 10` returns the last ten messages in one call. An explicit `eventKinds` with `view: 'messages'` is rejected pre-network (`eventKinds is not supported with the messages view; use the events view for custom eventKinds.`).
- **Optional `eventKinds` / `contains` filters:** `eventKinds` (non-empty array of unique `agent_input`/`model_output`/`tool_result`/`context_checkpoint` values) is accepted on `events` and `turn_events`; `contains` (non-empty after trimming, **1–200 characters**) is accepted on `events`, `turn_events`, and `messages` and matched case-insensitively. Both are rejected pre-network on `turns`, `event`, and `trace`, and every filter rejection is non-echoing (the rejected value, including a secret-bearing `contains` needle, is not interpolated into the message) and re-raised in the tool as the typed `OmnaraInvalidArgumentError`.
- **Bounded multi-page scan (`scanTimelineBounded`):** filtered reads (and `view: 'messages'`) run one bounded client-side scan with `MAX_SCAN_PAGES = 10`, `MAX_SCAN_EVENTS = 500`, `MAX_EVENTS_PER_SCAN_PAGE = 100` (page request `limit = min(100, remaining scan budget)`), a shared `READ_TIMEOUT_MS` (`30_000` ms) deadline checked before each fetch, and `assertNotAborted(signal)` before and after every fetch with the caller's `signal` forwarded to the SDK request. Backward scans walk from the newest events, forward scans (`afterSequence`) from the oldest, and matched events are returned **chronologically** (newest last).
- **Honest scan metadata with gap-free continuation cursors:** results carry `latestOverallSequence` (highest sequence observed on the newest page when scanning backward from `before_sequence: 0`; `null` when unknown), `scannedEvents`, `scannedPages`, `partial`, and `stopReason` (`limit_reached`, `end_of_log`, `scan_cap`, `timeout_budget`, `byte_budget`, or `cursor_stalled`). `nextBeforeSequence`/`nextAfterSequence` point at the inspected boundary (a byte-trimmed scan re-includes dropped matched events in the cursor; a forward `end_of_log` returns `nextAfterSequence: null`), and a non-advancing, repeated, or empty-but-advertised cursor stops the scan with `cursor_stalled` instead of looping.
- **Single-match full-text render and filtered summary (`src/tools/timeline.ts`, `src/presentation.ts`):** the filtered render leads with `Latest overall seq: <N>` (when known), `Showing <M> (scanned <K> events across <P> page(s)[, partial — continue with beforeSequence/afterSequence <C>])`, and `Filter: …`, then event lines; a single matched event renders its full text bounded by `maxEventTextBytes` (Pan-approved, mirroring the unfiltered single-event render), while multi-match lists keep the compact `renderEventLine` previews and the `maxRenderTextChars` bound. The call presenter appends a redacted `[messages; eventKinds: …; contains: "…"]` suffix; the echoed `contains` is `redactSecrets`-masked, whitespace-collapsed, and clipped to 64 characters on a surrogate-safe boundary.

### Changed

- **Security contract — `contains` is not a secret oracle:** matching runs strictly **after** `projectAgentEvent()`, which redacts every surfaced field with `redactSecrets()`, so `contains` is matched only against already-redacted projected `event.text` — and against `event.reasoning` only when `includeReasoning: true`. Raw SDK blocks are not matched, so a `contains` needle derived from a redacted secret cannot confirm the secret; pinned by negative tests in `tests/timeline-filter.test.ts` (`never treats contains as a secret oracle on already-redacted projected text`, `never matches contains against raw unredacted event content during a scan`, `isolates reasoning unless includeReasoning is true`) and `tests/tools-events.test.ts` (`only matches hidden reasoning with contains when includeReasoning is true`).
- **Unfiltered reads keep the single-request fast path:** plain `view: 'events'`/`view: 'turn_events'` reads with neither `eventKinds` nor `contains` execute the existing single SDK request with the same output fields and no scan metadata (`tests/tools-events.test.ts` `keeps unfiltered events and turn_events on the single-request fast path with no scan metadata`).
- **F5 hoist (`src/response-budget.ts`):** `dropEventReasoning` and `shrinkTimelineEventToFit` moved from `src/tools/timeline.ts` into `src/response-budget.ts` so the scanner and the tool share one implementation; both modules import them and `src/tools/timeline-filter.ts` stays Cordis/SDK-free (`tests/timeline-filter.test.ts` `response-budget hoist of reasoning drop and event shrink (F5)`).
- **Version bump, tokens, and docs sync:** `package.json` and `package-lock.json` (root and `packages[""].version` entries, no other lockfile drift) move `0.15.1` → `0.16.0` with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **160 tracked LF files** (0 CRLF; rebuilt from `src/` with no `dist/` file change in this bump — the four new `dist/tools/timeline-filter.js|.d.ts|.map` files landed with the feature commits — and `dist/client.js` untouched); first-turn prompt tokens move from **42,894 serialized chars / 10,733 estimated tokens** to **43,368 serialized chars / 10,851 estimated tokens** across **26 tools** (`omnara_read_timeline` 2,700 chars / 675 estimated tokens, `+474` chars / `+118` tokens; `Timeline, watch & wait` family 1,629; other families unchanged); `/omnara help` unchanged **4,031 chars** (`OMNARA_COMMAND_USAGE` and `src/commands.ts` untouched); `README.md` documents `view: 'messages'`, `eventKinds`, `contains`, the scan caps/stop reasons/cursors, the fast-path note, the single-match full-text render, the redacted matching rule, the token table/total, current/previous release facts (`v0.15.1` tagged at `a8304bf`, unpublished on npm; `0.12.1` still npm `latest`), the `v0.16.0` release-summary row, the `v0.15.1` previous-patch row, and known limits; README metric at this v0.16.0 bump: `237,141 chars / 1,369 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry verbatim; `VERSIONING.md` adds the `0.16.0` minor rationale, the secret-oracle/scan-bound record, the immutable/tagged `v0.15.1` note, and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **171 files** `dsh-omnara-0.16.0.tgz`, moves the Gate 4 tokenizer comparison to `43,368`/`10,851`, appends `v0.16.0` to the Gate 6 release list, and adds one unchecked Gate 2 item for live `view: 'messages'`/`eventKinds`/`contains`/multi-page scan verification with **45 unchecked / 0 checked** items while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.16.0` record at the end.
- **Tests, dist, and gates:** full suite **1333 tests across 37 files**; `npm pack --dry-run` **171 files** `dsh-omnara-0.16.0.tgz`; committed `dist/**` **160 tracked LF files** (0 CRLF); first-turn prompt tokens **43,368 / 10,851** (26 tools); `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1333/1333 tests across 37 files**, `npm pack --dry-run` **171 files** `dsh-omnara-0.16.0.tgz`); committed `dist/**` **160 tracked LF files** (0 CRLF, identical to a fresh build); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.16.0.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.16.0`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens **43,368 serialized chars / 10,851 estimated tokens** across **26 tools** (`omnara_read_timeline` 2,700 chars / 675 tokens) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/config.ts`, `src/index.ts`, `src/ui/client.ts`, `src/commands.ts`, `src/permissions.ts`, `src/client.ts`, `src/auth.ts`, and every `src/tools/**` file other than the T1/T2 `src/tools/timeline.ts` and `src/tools/timeline-filter.ts`) show an empty diff vs `a8304bf459de5d8cb4267f253618bdcb208e2507` for this release (`git diff --name-only a8304bf -- src` is exactly `src/presentation.ts`, `src/response-budget.ts`, `src/tools/timeline-filter.ts`, and `src/tools/timeline.ts`); live `api.omnara.com` `view: 'messages'`/filter/multi-page scan behavior remains UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.15.1] - 2026-12-29

Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: `omnara_read_timeline`'s `beforeSequence` and `beforeTurnSequence` parameter descriptions previously omitted that **`0` means the latest/newest page**, so models could page forward or binary-search for the end of the timeline instead of reading backward from the latest events. Both descriptions now document `0 = latest/newest` (verified against `@omnara/sdk@0.1.67` type docs and the tool's own wire behavior) and are pinned by tests; there is **zero runtime/behaviour change** (no schema/type/validation change, no new tools, no `/omnara` command change, no config/permission change; still **26 → 26 tools**), so this is **`0.15.1`** (not `0.16.0` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Fixed

- **`omnara_read_timeline` boundary-`0` descriptions (`src/tools/timeline.ts`):** `beforeSequence` now reads `"Exclusive boundary: older events before this sequence (chronological within page); pass 0 for latest (turn_events also accepts omitting it); events and turn_events views only."` and `beforeTurnSequence` now reads `"Exclusive turn-sequence boundary: older turns before this sequence; omit or pass 0 for newest turns; turns view only."` (previously both omitted that `0` selects the latest/newest page). Verified runtime behavior at HEAD: `parseNonNegativeSequence` accepts `0` (rejects `< 0`), and the wire builders use `!== undefined` checks, so `beforeSequence: 0` reaches `listEvents` as `before_sequence: 0` for the `events` view and `listTurnEvents` as `before_sequence: 0` for the `turn_events` view, while `beforeTurnSequence: 0` reaches `listTurns` as `before_turn_sequence: 0` for the `turns` view; nothing strips falsy `0`. **SDK documentation (`@omnara/sdk@0.1.67`):** `listEvents` documents `before_sequence` as "Pass 0 for the latest events" and "chronological within the page", with `next_before_sequence` walking backward (`dist/sdk.gen-h0DJOX-c.d.ts` docstring `:22564`, field `:15832`); `listTurnEvents` documents it as "Omit or pass 0 for the latest events in the turn" (ordered chronologically within the page; docstring `:22552`, field `:15676`); `listTurns` documents `before_turn_sequence` as "Omit or pass 0 for the newest turns" (`:15594`); these server-side latest/newest semantics and the within-page chronological ordering remain UNVERIFIED against `api.omnara.com`. `tests/tools-events.test.ts` pins both exact description strings and the explicit `before_sequence: 0` / `before_turn_sequence: 0` query values for the `events`, `turn_events`, and `turns` views. The `events`/`turn_events`-only and `turns`-only validation claims match the existing rejection checks.
- **Zero runtime change:** no tool schema/type/validation/behaviour change, no config/permission change, no new tool (`26 → 26`), no `/omnara` command change (`/omnara help` stays `4,031` chars; `OMNARA_COMMAND_USAGE` untouched); `src/` changes are limited to the two description strings in `src/tools/timeline.ts`.

### Changed

- **Version bump, tokens, and docs sync:** `package.json` and `package-lock.json` (root and `packages[""].version` entries, no other lockfile drift) move `0.15.0` → `0.15.1` with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **156 tracked LF files** (0 CRLF; `dist/tools/timeline.js` and its map move, `dist/client.js` untouched); first-turn prompt tokens move from **42,775 serialized chars / 10,703 estimated tokens** to **42,894 serialized chars / 10,733 estimated tokens** across **26 tools** (`omnara_read_timeline` 2,226 chars / 557 estimated tokens, `+119` chars / `+30` tokens; `Timeline, watch & wait` family 1,511; other families unchanged); descriptions **272/272**; `README.md` updates the token table/total, current/previous release and npm facts (`v0.15.0` tagged at `890520f`, unpublished on npm; `0.12.1` still npm `latest`), install guidance (`0.15.1` from git or a local checkout/tarball), the `v0.15.1` release-summary row, the `v0.15.0` previous-minor row, and known limits; README metric at this v0.15.1 bump: `231,928 chars / 1,347 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry verbatim; `VERSIONING.md` adds the `0.15.1` patch rationale, the timeline boundary description record, an immutable/tagged `v0.15.0` note, and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **167 files** `dsh-omnara-0.15.1.tgz` with **44 unchecked / 0 checked** items while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.15.1` record at the end.
- **Tests, dist, and gates:** full suite **1243 tests across 36 files**; `npm pack --dry-run` **167 files** `dsh-omnara-0.15.1.tgz`; committed `dist/**` **156 tracked LF files** (0 CRLF); first-turn prompt tokens **42,894 / 10,733** (26 tools); `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1243/1243 tests across 36 files**, `npm pack --dry-run` **167 files** `dsh-omnara-0.15.1.tgz`); committed `dist/**` **156 tracked LF files** (0 CRLF, identical to a fresh build); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.15.1.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.15.1`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens **42,894 serialized chars / 10,733 estimated tokens** across **26 tools** (`omnara_read_timeline` 2,226 chars / 557 tokens) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/config.ts`, `src/index.ts`, `src/ui/client.ts`, `src/commands.ts`, `src/permissions.ts`, `src/client.ts`, `src/auth.ts`, and every `src/tools/**` file other than `src/tools/timeline.ts`) show an empty diff vs `890520f245430a78fba70f1b8b14750c2ab9c0e8` (`git diff --name-only 890520f -- src` is exactly `src/tools/timeline.ts`); live `api.omnara.com` `0`-latest semantics remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.15.0] - 2026-12-29

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it exposes **`apiBaseUrl`** (default `'https://api.omnara.com/v1'`) and **`issuerUrl`** (default `'https://app.omnara.com'`) as editable fields in the `dsh-web` Plugin Manager **Configure** page (**Advanced** group, **5 Core + 7 Advanced = 12 controls**), with no new tool and no new `/omnara` command (**26 → 26 tools**; tool schemas, first-turn prompt tokens, and `/omnara help` unchanged). Exposing them required the Captain-approved **Option A** change: both fields became `.volatile()` in the `src/config.ts` schema so `dsh-settings` (`dsh-web`) exposes and writes them, while `apply()` reads **one boot-time plain-string snapshot** (`readLiveConfigValue`), validates it with `assertSecureUrls`, and passes a frozen plain config downstream — so a saved change persists to `cordis.patch.yml` and takes effect on the **next reload** (backend switching stays reload-gated; `src/client.ts` and `src/auth.ts` are unchanged). Because the config schema's volatility changes (two fields move from patch-only to `.volatile()`) while the tool surface does not, under the pre-1.0 rules this is **`0.15.0`** (not `0.14.1` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Added

- **Configure UI URL fields (Advanced, `5 Core + 7 Advanced = 12` controls):** `apiBaseUrl` and `issuerUrl` render as text inputs in the collapsible **Advanced** group with localized `en`/`es`/`zh` labels, hints (stating that **changes require a plugin reload/restart**, that the value must use `https:`, and that loopback `http:` test mocks need `allowInsecureHttp: true` in `cordis.patch.yml`), and `https://...` placeholders; Core keeps the 5 existing fields.
- **Dirty-only `https:` validation mirroring `assertSecureUrl`:** a changed `apiBaseUrl`/`issuerUrl` must parse as an absolute URL with the `https:` protocol; blank, malformed, and non-`https:` values show a localized inline `en`/`es`/`zh` `role="alert"` error and block Save. Userinfo is accepted (matching `assertSecureUrl` in `src/config.ts`, which does not reject it), and an unchanged YAML loopback `http://localhost:…` paired with `allowInsecureHttp: true` never blocks saving unrelated fields.
- **Reset restores the defaults:** per-field Reset on both URL fields emits `{ op: 'unset', path: [field] }` and falls back to `https://api.omnara.com/v1` / `https://app.omnara.com` (from `CONFIG_FALLBACKS`); the `defaultOrgId`/`defaultProjectId` `op: 'unset'` semantics are unchanged.
- **Two new pins:** config-level userinfo parity (`assertSecureUrls` accepts userinfo `https:` URLs and rejects non-`https:`/non-loopback userinfo — `tests/config-live.test.ts`) and bundle defaults tied to `CONFIG_FALLBACKS` (rendered defaults and Reset fallbacks for both URL fields — `tests/ui-client.test.ts`).

### Changed

- **Option A config/reload contract (`src/config.ts`, `src/index.ts`):** `apiBaseUrl`/`issuerUrl` are now `.volatile()` schema fields (`z.string().default(CONFIG_FALLBACKS.<field>).volatile()`) with `CONFIG_FALLBACKS` holding both defaults; `Config` stays the plain downstream shape, a new `LiveConfig` type is accepted by `apply()`, and `assertSecureUrls` takes a plain `UrlSnapshot`. `apply()` captures one boot-time snapshot via `readLiveConfigValue(...) ?? CONFIG_FALLBACKS.<field>`, validates it with `assertSecureUrls`, freezes `{ ...config, apiBaseUrl, issuerUrl }`, and passes that plain object to `OmnaraService`, the tool registrars, `/omnara`, `src/client.ts`, and `src/auth.ts`; `src/index.ts:40` is now compiler-enforced (`apply(ctx, config: LiveConfig)` with the boot snapshot typed as plain `ConfigType`, cast removed). `allowInsecureHttp` stays **YAML-only** (not exposed in the UI), `dist/client.js` is untouched, and `apply()` with the boot snapshot is covered by `tests/config-live.test.ts` and `tests/scaffold.test.ts`.
- **Version bump and docs sync:** `package.json` and `package-lock.json` (root + `packages[""].version` only) move `0.14.0` → `0.15.0`; `README.md` documents the two URL fields in the Configure UI (`5 Core + 7 Advanced = 12` controls, defaults, reload/restart required, `https:` required, `allowInsecureHttp` YAML-only, the Option A volatile-schema/boot-snapshot contract, dirty-only validation, `{ op: 'unset' }` Reset), the config table's **12 `.volatile()` live fields** / **10 strictly patch-only fields** split, current/previous release and npm facts (`v0.14.0` tagged on `main` at `7f86a35`, unpublished on npm; `0.12.1` still npm `latest`), install guidance (`0.15.0` from git or a local checkout/tarball), the `v0.15.0` release-summary row, and known limits; README metric at this v0.15.0 bump: `229,024 chars / 1,336 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry verbatim; `VERSIONING.md` adds the `0.15.0` minor rationale, the volatile-schema/reload-applied record, an immutable/tagged `v0.14.0` note, and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **167 files** `dsh-omnara-0.15.0.tgz` and adds an unchecked v0.15.0 Configure-UI URL-fields + reload item while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.15.0` record at the end.
- **Tests, dist, and gates:** full suite **1241 tests across 36 files**; `npm pack --dry-run` **167 files** `dsh-omnara-0.15.0.tgz`; committed `dist/**` **156 tracked LF files** (0 CRLF; `dist/client.js` untouched); tool surface unchanged at **26 tools / 42,775 serialized chars / 10,703 estimated tokens** (`omnara_cron_triggers` 2,534 chars / 634 estimated tokens, description 170 chars / 1 sentence); descriptions **272/272**; `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, not automated):** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` and has GitHub Release `v0.12.1` (no assets) plus annotated tag `v0.12.1` (object `afdfb0c44e5260a428b455b2807e832651f57545`) on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620`; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; `0.15.0` is unpublished at PR time with no GitHub Release and no `v0.15.0` tag on this branch (the annotated `v0.15.0` tag is applied post-merge); the rendered Configure URL fields, the saved-change reload behaviour, and every other live UI/API/iOS/tokenizer check remain UNVERIFIED (no browser or live API launched).

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1241/1241 tests across 36 files**, `npm pack --dry-run` **167 files** `dsh-omnara-0.15.0.tgz`); committed `dist/**` **156 tracked LF files** (0 CRLF, identical to a fresh build); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.15.0.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.15.0`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens unchanged at **42,775 serialized chars / 10,703 estimated tokens** across **26 tools** (`omnara_cron_triggers` 2,534 chars / 634 tokens, description 170 chars / 1 sentence) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/client.ts`, `src/auth.ts`, `src/permissions.ts`, `src/commands.ts`, `src/tools/**`) show an empty diff vs `7f86a3541d79104e32fbd65101ec41d700dcc4c0`, and U2 moves no `src/` files; the rendered `dsh-web` Configure URL fields and reload behaviour remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.14.0] - 2026-12-29

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it extends the existing `omnara_cron_triggers` tool (still **26 → 26 tools**; no new tool and no new `/omnara` command) so `create` and `update` accept **`type: 'integration'` targets** (`integrationId` plus a plain-object `settings` object) under a **narrow captain-approved boundary override for integration-target cron writes** (integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope), fixes **`#1` surrogate-safe truncation** in `omnara_skills` previews (`sliceCharsSafe` at the three preview sites), and hardens own `__proto__` key handling (`setOwn` in `redactDeep`/`normalizeForJson`/`redactJsonValue`/`redactValue`) that closed a 65,536-byte `settings` cap bypass. Because tool schemas change — first-turn prompt tokens move to **42,775 serialized chars / 10,703 estimated tokens** across **9 families** (`Cron triggers` family `634`, `omnara_cron_triggers` 2,534 chars / 634 estimated tokens, description 170 chars / 1 sentence), with cron parameter copy updated: the new `settings` parameter plus 10 clarified pre-existing descriptions (`integrationId`, `messageTemplate`, `enabled`, `deliveryMode`, `sort`, `cronTriggerId`, `cron`, `timezone`, `name`, and `idempotencyKey`) — and a boundary override is recorded, under the pre-1.0 rules this is **`0.14.0`** (not `0.13.1` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`). Package and lockfile versions move in a single version bump `0.13.0` → `0.14.0` (`package.json` and `package-lock.json` root/package version entries) with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **156 tracked LF files** (0 CRLF; `dist/client.js` unchanged); `/omnara help` stays **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96** (`OMNARA_COMMAND_USAGE` untouched); `locale/**` descriptions stay **272/272**; `5 Core + 5 Advanced = 10 controls` and `allowCronDeleteWithoutAsk` remain unchanged.

### Added

- **`omnara_cron_triggers` integration-target writes (narrow captain-approved boundary override):** `create` accepts `agent`, `profile`, or `integration` targets; an integration target requires `integrationId` matching `^itg_[a-z2-7]{26}$` (`INTEGRATION_ID_PATTERN`) and a plain JSON-object `settings` (`parseIntegrationSettings`; array/`null`/non-object rejected; serialized max 65,536 bytes via `jsonByteLength` against `MAX_INTEGRATION_SETTINGS_BYTES`). Invalid IDs, missing/extra target IDs, `settings` without `integrationId`, `messageTemplate`, and `deliveryMode` on an integration target are rejected before credentials/network (`OmnaraInvalidArgumentError`). The create wire body sends `target: { type: 'integration', integration_id, settings }` with `message_template` omitted, still resolves/sends/echoes `'Idempotency-Key'` and renders `Retry key:`. `update` accepts paired `integrationId` + `settings` as `{ type: 'integration', integration_id, settings }` (both required together), keeps target type/ID immutable under the existing GET-then-PATCH guard (`matchesIntegration` rejects retargeting before any update call), rejects `messageTemplate`/`deliveryMode` with an integration target and rejects `idempotencyKey` on `update`. Integration `settings` previews are redacted before JSON serialization and bounded to 512 UTF-8 bytes (`redactedSettingsPreview`, `MAX_SETTINGS_PREVIEW_BYTES`; `settingsPreview`/`settingsTruncated`) in output, `presentCall`, and `presentResult`, and `400`/`409`/`422` server schema-validation errors forward through `normalizeToolError` with redacted/bounded `issues` (20 issues, 256-char paths, 512-char messages). Integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks stay permanently out of scope; no `omnara_integrations` tool is added.
- **`__proto__` own-key hardening:** `setOwn` (own enumerable data property via `Object.defineProperty`) is used in `redactDeep` (`src/tool-helpers.ts`), `normalizeForJson` (`src/event-projection.ts`), and `redactJsonValue`/`redactValue` (`src/presentation.ts`) so an own `__proto__` key in integration `settings` stays an own enumerable key instead of mutating the prototype and being dropped; `jsonByteLength(settings)` therefore measures the outbound JSON body and the 65,536-byte cap also covers own `__proto__` payloads, and redacted previews keep the key with nested secrets redacted.

### Fixed

- **Surrogate-safe `omnara_skills` truncation (`#1`):** `sliceCharsSafe` from `src/event-projection.ts` replaces bare `.slice(0, ...)` at the three preview sites in `src/tools/skills.ts` — unknown argument keys (`redactSecrets(key)` at 64 code units, line 178), skill file paths (`MAX_SKILL_FILE_PATH_CHARS = 512`, line 354), and grant target project names (`MAX_TARGET_PROJECT_NAME_CHARS = 256`, line 403) — so an emoji/4-byte character straddling the boundary stays intact instead of being split into a lone surrogate; redaction still runs before truncation and no schema/wire behavior changes.
- **`__proto__` settings cap bypass closed:** own `__proto__` `settings` keys now count toward the 65,536-byte outbound cap (see the Added hardening entry) and stay present in redacted previews.

### Changed

- **Version bump and docs sync:** `package.json` and `package-lock.json` (root and `packages[""].version` entries) move `0.13.0` → `0.14.0`; `README.md` consolidates `omnara_cron_triggers` integration-target `create`/`update` behavior (`integrationId` + plain-object `settings`, `MAX_INTEGRATION_SETTINGS_BYTES`, `messageTemplate` omitted/rejected for integration targets, `deliveryMode` agent-target behavior, paired update fields, immutable target, GET-then-PATCH guard, no `idempotencyKey` on update, redacted/bounded previews and 400/409/422 diagnostics), surrogate-safe `omnara_skills` previews, the extended narrow boundary-override record, current/previous release and npm facts (`v0.13.0` tagged on `main` at `9db3abb`, unpublished on npm; `0.12.1` still npm `latest`), install guidance (`0.14.0` from git or a local checkout/tarball; `npm install dsh-omnara@0.12.1` is npm `latest`), the `v0.14.0` release-summary row, and known limits; README metric at this v0.14.0 bump: `222,925 chars / 1,311 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry verbatim; `VERSIONING.md` adds the `0.14.0` minor rationale, the narrow integration-write override record, an immutable/tagged `v0.13.0` note, and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **167 files** `dsh-omnara-0.14.0.tgz` and adds an unchecked Gate 2 v0.14.0 live integration-target cron create/update item while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.14.0` record at the end.
- **Tests, dist, and gates:** full suite **1230 tests across 36 files**; `npm pack --dry-run` **167 files** `dsh-omnara-0.14.0.tgz`; committed `dist/**` **156 tracked LF files** (0 CRLF); first-turn prompt tokens **42,775 / 10,703** (26 tools); descriptions **272/272**; `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, not automated):** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` and has GitHub Release `v0.12.1` (no assets) plus annotated tag `v0.12.1` (object `afdfb0c44e5260a428b455b2807e832651f57545`) on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620`; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; `0.14.0` is unpublished at PR time with no GitHub Release and no `v0.14.0` tag on this branch (the annotated `v0.14.0` tag is applied post-merge); live integration-target endpoints, rendered cards, and the rendered Configure switch remain UNVERIFIED (no browser or live API launched).

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1230/1230 tests across 36 files**, `npm pack --dry-run` **167 files** `dsh-omnara-0.14.0.tgz`); committed `dist/**` **156 tracked LF files** (0 CRLF, identical to a fresh build); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.14.0.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.14.0`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens **42,775 serialized chars / 10,703 estimated tokens** across **26 tools** (`omnara_cron_triggers` 2,534 chars / 634 tokens, description 170 chars / 1 sentence) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/commands.ts`, `src/config.ts`, `src/permissions.ts`, `src/ui/client.ts`) show an empty diff vs `9db3abb400b6b00643cad893f34702d0cf3084a9`, and F3 moves no `src/` files; live integration-target endpoints, rendered cards, and the rendered Configure switch remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.13.0] - 2026-12-29

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it adds **one new tool** — `omnara_cron_triggers` with the full six-action SDK surface (`list`, `get`, `create`, `update`, `delete`, `run`) — moving the shipped surface from **25 → 26 tools** under a **narrow captain-approved boundary override for project-scoped `cron-triggers`**, while every other admin surface (org/RBAC/billing/budgets/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls`) stays out of scope. It adds the live user-only **`allowCronDeleteWithoutAsk`** boolean (`default: false`, `.volatile()`) with a collapsible Configure UI **Advanced** switch (**5 Core + 5 Advanced = 10 controls**) and the cron-delete-only `CRON_DELETE_APPROVALS_GUIDANCE` (`DESTRUCTIVE_APPROVALS_GUIDANCE` and `allowArchiveWithoutAsk` are unchanged). Because new tools, a new config field, and new permission classifications are added, under the pre-1.0 rules this is **`0.13.0`** (not `0.12.3` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`). Package and lockfile versions move in a single version bump `0.12.2` → `0.13.0` (`package.json` and `package-lock.json` root/package version only) with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **156 tracked LF files** (0 CRLF; `dist/client.js` unchanged); first-turn prompt tokens move to **42,712 serialized chars / 10,687 estimated tokens** across **9 families** (new `Cron triggers` family `618`; `omnara_cron_triggers` 2,471 chars / 618 estimated tokens, description 170 chars / 1 sentence); `/omnara help` stays **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96** (`OMNARA_COMMAND_USAGE` untouched); `locale/**` descriptions stay **272/272**.

### Added

- **`omnara_cron_triggers` (narrow captain-approved boundary override, project-scoped `cron-triggers` only):** six SDK-exact actions — `list`, `get`, `create`, `update`, `delete`, and `run` — mapped to `listCronTriggers`, `getCronTrigger`, `createCronTrigger`, `updateCronTrigger`, `deleteCronTrigger`, and `runCronTrigger`; it does not wrap org/RBAC/billing/budgets/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls`.
- **Pre-network validation and bounds:** unknown actions and cross-action arguments reject before any credentials read or network call and without echoing input; `create` requires `name` (SDK `ResourceName` policy: 1-64 code points before and after NFC normalization, returned NFC-normalized, ordinary spaces only — no edge Unicode whitespace, invisible/control/format/default-ignorable/U+2800 characters, or U+FFFD), `cron` (9-256 chars, `TZ=`/`CRON_TZ=` prefixes rejected), and `messageTemplate` (max 65,536 chars) with optional `timezone` (max 64 chars), `enabled` (default `true`), `deliveryMode`, and `idempotencyKey` (1-255 chars); `update` requires `cronTriggerId` (`^cron_[a-z2-7]{26}$`) plus at least one mutable field, reads the trigger first and rejects retargeting before any update call, and omits `delivery_mode` unless provided; `list` maps `name` (case-insensitive glob, 1-200 chars), `agentId`, `agentProfileId`, `integrationId`, `sort`, `cursor`, and `limit` (1-100, default 50); `get` requires a `^cron_[a-z2-7]{26}$` id.
- **Integration target policy:** `list`/`get` map all three target types (`agent` with optional `deliveryMode`, `profile`, and `integration` with a redacted settings preview) while `create`/`update` reject `type: 'integration'` pre-network; `run` is allowed for integration targets and reports `agentId: null` honestly.
- **Idempotency:** `create`/`run` resolve an `Idempotency-Key` (caller-supplied verbatim or generated), send it, echo it as `idempotencyKey`, and render a `Retry key:` line; `update`/`delete` reject `idempotencyKey` because the SDK exposes no headers for them.
- **Honest `run` result:** `run` returns `{ agentId, agentIdKind, idempotencyKey }` — a string `agent_id` maps to `agentIdKind: "agent"` with a follow-up hint that `omnara_watch_agent`/`omnara_read_timeline` can follow the launched agent, an explicit `agent_id: null` maps to `"integration"` and renders `no agent was launched (agentId is null)`, and both branches render a `Retry key:` line with no watch started automatically; a bodyless or non-JSON 200 (or a 204) maps to `"unknown"` with a confirm-via-`omnara_list_agents`-before-re-running hint, and a JSON-content-type body whose `agent_id` is missing or malformed fails closed in the SDK response schema with no hint or `Retry key:`.
- **Bounded, redacted previews:** `messageTemplatePreview` and integration `settingsPreview` are redacted before truncation and capped at 512 UTF-8 bytes with `messageTemplateTruncated`/`settingsTruncated` flags; `failureReport` and `lastRun` stay separate fields and unrecognized/future `last_run.state` values map to `lastRun: null` rather than being fabricated as `failed`; unrecognized/malformed targets map to `{ type: "unknown" }`.
- **`maxResponseBytes` behaviour:** list rows are trimmed by `trimToBudget` against `maxResponseBytes` (default 131,072) after the 512-byte preview cap, shrink detection compares preview/failure content rather than object identity so `truncated: true` implies strictly shorter content, and when a single row cannot fit the list fails with the same typed `maxResponseBytes` error as `get` (both `list` and `get` also re-check the post-redaction byte size before returning).
- **`allowCronDeleteWithoutAsk` (live, user-only):** `LiveConfigValue<boolean>`, `default: false`, `.volatile()`, strict boolean, read live on every gate call; `true` flips `omnara_cron_triggers(action: 'delete')` from `ask` to `allow` under `permissionMode: 'ask-destructive'` and does not apply under `ask-mutating`/`ask-all`; `allowArchiveWithoutAsk` stays archive-only, and no LLM tool or `/omnara` command flips either switch.
- **Cron permissions and guidance:** `list`/`get` are `allow`/`allow` in `ask-destructive`/`ask-mutating` (and `ask` in `ask-all`, `allow` in `allow-all`); `create`/`update`/`run` are `allow` under `ask-destructive` and `ask` under `ask-mutating`/`ask-all` with a spend-cost `displayReason` (asking explains that `run` can launch an agent and spend model tokens); `delete` is `ask`/`ask`/`ask` with `isDestructiveAction = true` and renders `CRON_DELETE_APPROVALS_GUIDANCE` on denial; unknown/missing/non-string actions fail closed to `ask`.
- **Configure UI Advanced switch:** the `dsh-web` Configure page gains the `allowCronDeleteWithoutAsk` switch in the collapsible Advanced group (**5 Core + 5 Advanced = 10 controls**, `en`/`es`/`zh`), with `dist/ui/client.js` rebuilt and `dist/client.js` unchanged.

### Changed

- **Version bump and docs sync:** `package.json` and `package-lock.json` (root + `packages[""].version` only) move `0.12.2` → `0.13.0`; `README.md` documents `omnara_cron_triggers` (six actions, bounds, pre-network validation, `agentIdKind`, `idempotencyKey`/`Retry key:`, `lastRun` vs `failureReport`, truncation flags, `maxResponseBytes` behaviour), the narrow project-scoped `cron-triggers` boundary override, the exhaustive 26-tool permission matrix with the cron rows and `allowCronDeleteWithoutAsk` notes, the `allowCronDeleteWithoutAsk` config-table row with a commented `cordis.patch.yml` example and the `5 Core + 5 Advanced = 10` control count, the compact token table with the `Cron triggers` family, a `scheduledFor` (one-shot ≤90 days) cross-reference against recurring cron triggers, current/previous release and npm facts (`0.12.2` tagged on `main` at `fac957f`, unpublished on npm; `0.12.1` still npm `latest`), install guidance (`0.13.0` from git or a local checkout/tarball; `npm install dsh-omnara@0.12.1` is npm `latest`), the `v0.13.0` release-summary row, and known limits; README metric at this v0.13.0 bump: `215,688 chars / 1,285 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry; `VERSIONING.md` adds the `0.13.0` minor rationale, the new config-key/UI-control records, and the current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **167 files** `dsh-omnara-0.13.0.tgz` and adds unchecked v0.13.0 cron-surface and Configure-switch items while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.13.0` record at the end.
- **Tests, dist, and gates:** full suite **1214 tests across 36 files**; `npm pack --dry-run` **167 files** `dsh-omnara-0.13.0.tgz`; committed `dist/**` **156 tracked LF files** (0 CRLF); first-turn prompt tokens **42,712 / 10,687** (26 tools); descriptions **272/272**; `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, never automated):** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` and has GitHub Release `v0.12.1` (no assets) plus annotated tag `v0.12.1` (object `afdfb0c44e5260a428b455b2807e832651f57545`) on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620`; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; `0.13.0` is unpublished at PR time with no GitHub Release and no `v0.13.0` tag on this branch (the annotated `v0.13.0` tag is applied post-merge); live cron-trigger endpoints, rendered cards, and the rendered Configure switch remain UNVERIFIED (no browser or live API launched).

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1214/1214 tests across 36 files**, `npm pack --dry-run` **167 files** `dsh-omnara-0.13.0.tgz`); committed `dist/**` **156 tracked LF files** (0 CRLF, identical to a fresh build); `rc25`/`rc4`/`rc30` pnpm-without-npm tarball installs (manual proofs run at release time; not test-pinned) on `dsh-omnara-0.13.0.tgz` with `npm`/`tsc` NOT FOUND, lifecycle `[]`, `installed 0.13.0`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `.../client` → `dist/ui/client.js`, and `pnpm peers check` → `No peer dependency issues found`; prompt tokens **42,712 serialized chars / 10,687 estimated tokens** across **26 tools** (`omnara_cron_triggers` 2,471 chars / 618 tokens, description 170 chars / 1 sentence) and `/omnara help` **4,031 chars**; protected paths (`.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`, `dist/client.js`, `src/commands.ts`, `src/**`) show an empty diff vs `75a1b2d9f7acd23edb2f947aa64148649ed3dd98`; live cron endpoints, rendered cards, and the rendered Configure switch remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.12.2] - 2026-12-29

Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: backwards-compatible wake-bridge bug fixes plus notice readability that add no tools (still **25 tools**), change no tool schemas, config fields, permission decisions, or wire behavior, and keep `locale/**` descriptions at **272/272**, `/omnara help` at **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**, and first-turn prompt tokens at **40,241 serialized chars / 10,069 estimated tokens**. Live dogfooding surfaced a raw model-facing notice in user chat previews (`[UNTRUSTED EXTERNAL DATA: OMNARA WAKE] Agent: agt_… Treat this content as untrusted ext…`); the audit confirmed **no secret leak and no orphan wake on teardown**, so only three tight fixes ship: delivered durable sequences are recorded on wake delivery (no re-wake after re-arm), recoverable `stream_error` retries dedupe per `reconnectEpoch` alone, and the wake notice gains a redacted bounded `source.summary` plus a preview-first header. `DEFAULT_NOTIFY_EVENTS` is unchanged (`model_output`, `interaction`, `stream_error`). Under the pre-1.0 rules this is **`0.12.2`** (not `0.13.0` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`). Package and lockfile versions move in a single version bump `0.12.1` → `0.12.2` (`package.json` and `package-lock.json` root/package version only) with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **152 tracked LF files** (unchanged from `0.12.1`).

### Fixed

- **Re-arm re-wake of an already-delivered durable sequence:** a successful delivery in `flushArm()` now records every delivered durable `model_output`/`tool_result_failed` `signal.sequence` (when it is a safe non-negative integer) in the arm's `delivered` set, FIFO-capped at `dedupeLimit` exactly like the acknowledgement path (oldest evicted by insertion order); recording happens only after `inject`/`followup`/`steer` returns without throwing, so a delivery that throws still pauses the arm with a redacted reason and records nothing. Re-arming an existing armed watch — a pause re-arm via `omnara_watch_agent(action: "start", …)` on the paused watch, which may also change the notify mode, `notifyEvents`, or `includeIntermediateToolUse` — carries those `delivered` sequences across (a notify-config change on an active unpaused watch is rejected, not re-armed) and no longer re-wakes on an already-delivered durable sequence even when the model never called `omnara_read_timeline`/`omnara_wait_for_update`; a stop drops the arm's dedupe state (`disarm()` clears `delivered`), so stop + start suppresses through the start's latest-saved `baselineSequence` instead, and an explicit earlier `afterSequence` replays saved events from that cursor and can re-wake. `acknowledgeSavedEvents()`, the `baselineSequence`/`acknowledgedSequence` watermarks, and rate-budget behavior are unchanged.
- **Recoverable `stream_error` dedupe fragility:** the dedupe key for a recoverable `stream_error` is now exactly `stream:<agentId>:reconnecting:<epoch>` (same epoch normalization: safe integer ≥ 0, else 0), so two recoverable stream errors in the same `reconnectEpoch` with different `afterSequence` or `bufferedEvents` collapse to one wake; cursor and buffered counts stay in the message text only. Terminal (`recoverable !== true`) `stream_error` keys are unchanged (`stream:<agentId>:<afterSequence>:error`), independent outage epochs still wake separately, and `normalizeSignal()` still drops signals whose dedupe key is undefined.
- **Wake notice readability:** `WakeMessageInput` gains a deterministic, secret-redacted, bounded `summary` (capped at 72 chars) shaped `Omnara · <shortAgentId> · <kind>` with a 12-character-plus-`…` agent id (for example `agt_aaaaaaaa…`) and the kind label `model_output`/`interaction`/`tool_result_failed`, `stream reconnecting` for a recovered stream error, `stream error` for a terminal one, or `multiple events` for a mixed batch; `defaultCreateWakeMessage` uses it as the notice `source.summary` instead of the static `'Omnara agent wake'` (injected `createMessage` factories keep working and receive `input.summary`). `buildWakeMessageText()` now orders the normal header preview-first: `WAKE_UNTRUSTED_TAG` stays verbatim on line 1, immediately followed by a compact preview line carrying the event kind and the first bounded snippet, then the `Events:` accounting line, the per-event lines (unchanged text, including `Summary: …`), and only then the `Agent:` line, the untrusted-data warning, and the `Read full detail:` cursor guidance — so the event kind and snippet land inside the first ~100–120 characters; the preview always describes the whole delivered batch so its kind label agrees with `source.summary` (`multiple events` for a mixed batch) even when the budget hides every event line (`Events: N (0 shown)`), and it is redacted and clamped to `MAX_WAKE_SNIPPET_CHARS` at its own source. When `maxRenderTextChars` is too small to fit even that zero-shown render, the `truncateText` fallback instead leads with the tag, the untrusted-data warning, the `Read full detail:` cursor, `Events: N (0 shown)`, and the hidden-events cursor line (dropping the preview and per-event lines), so no later content can push that prefix out; when the budget is below that prefix (~285 characters with a 30-character agent id) `truncateText` still cuts its tail and marks it with `[truncated]`; the `maxRenderTextChars` bound, overflow/cursor lines, whole-text `redactSecrets`, and `Events: N (M shown)` accounting are unchanged.

### Changed

- **Version bump and docs sync:** `package.json` and `package-lock.json` (root + `packages[""].version` only) move `0.12.1` → `0.12.2`; `README.md` documents the notice `source.summary` shape, the preview-first wake header, the delivery-recorded `delivered` set, the epoch-only recoverable `stream_error` dedupe, the `notifyEvents: ["model_output", "interaction"]` quiet-watch tip, current/previous release and live npm facts (`0.12.1` published 2026-12-28T08:56:30Z as `latest` with GitHub Release `v0.12.1`, gitHead `2d08c33`, 163 files), install guidance (`0.12.2` from git or a local checkout/tarball; `npm install dsh-omnara@0.12.1` is npm `latest`), the `v0.12.2` release-summary row, and known limits; README metric at this v0.12.2 bump: `202,263 chars / 1,225 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry; `VERSIONING.md` adds only minimal `0.12.2` patch rationale and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **163 files** `dsh-omnara-0.12.2.tgz` and adds an unchecked Gate 1 v0.12.2 live wake-notice item while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.12.2` record at the end.
- **Tests, dist, and gates:** full suite **1166 tests across 35 files** (13 new regression tests in `tests/wake-bridge.test.ts`, including the fix-round-1/2/3 review pins); `npm pack --dry-run` **163 files** `dsh-omnara-0.12.2.tgz`; committed `dist/**` **152 tracked LF files** (0 CRLF, unchanged from `0.12.1`); first-turn prompt tokens unchanged **40,241 / 10,069** (25 tools); descriptions **272/272**; `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, never automated):** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` and has GitHub Release `v0.12.1` (no assets) plus annotated tag `v0.12.1` (object `afdfb0c44e5260a428b455b2807e832651f57545`) on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620`; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `v0.12.0` stays at `15766411` (published 2026-12-27T19:59:41Z, no GitHub Release); GitHub Releases exist for `v0.12.1` and `v0.9.0`; `0.12.2` is unpublished at PR time with no GitHub Release and no `v0.12.2` tag on this branch (the annotated `v0.12.2` tag is applied post-merge); live chat-preview/notice-pill rendering remains UNVERIFIED (no host UI launched).

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1166/1166 tests across 35 files**, `npm pack --dry-run` **163 files** `dsh-omnara-0.12.2.tgz`); committed `dist/**` **152 tracked LF files** (0 CRLF); `rc25`/`rc4`/`rc30` pnpm-without-npm installs with lifecycle `[]`, expected exports, and `pnpm peers check` → `No peer dependency issues found`; targeted wake-bridge suites green (`tests/wake-bridge.test.ts` 47, `tests/wake-bridge-tool.test.ts` 68, `tests/wake-bridge-apply.test.ts` 1) with each new regression test failing before the fix; rendered live notice/preview and live `stream_error` stall behavior remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.12.1] - 2026-12-27

Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: backwards-compatible fixes and docs sync that add no tools (still **25 tools**), change no tool schemas, permission decisions, or wire behavior, and keep `locale/**` descriptions at **272/272**, `/omnara help` at **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**, and first-turn prompt tokens at **40,241 serialized chars / 10,069 estimated tokens**. It fixes the `dsh-web` Plugin Manager Configure bundle: `plugins.bundle.config` renders the 9 live config fields inline on `Plugins → dsh-omnara` while the `plugins.row.config` row-detail page is retained, the `dsh.client.immediately` stage-one flag is removed because it throws under `@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation, `dsh.client.inject` is aligned to `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, and `@deepseek-ai/dsh-client-ui-plugin-manager` (matching `dsh-client-ui-settings-shell@0.2.2-rc.5`), the module `inject` adds `configForms`, and the page reports honest `schemaDecodeFailed` / `namespaceMismatch` diagnostics in `en`/`es`/`zh`. Under the pre-1.0 rules this is **`0.12.1`** (not `0.13.0` and not `1.0.0`; `1.0.0` still waits on the full live checklist), and B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`). Package and lockfile versions move in a single version bump `0.12.0` → `0.12.1` (`package.json` and `package-lock.json` root/package version only) with no engines/peers/dev/dependency drift; `dist/**` is rebuilt LF with **152 tracked LF files** (unchanged from `0.12.0`; zero source edits beyond the C1 bundle/UI fix already committed on this branch).

### Fixed

- **`plugins.bundle.config` inline Configure page on `Plugins → dsh-omnara`:** `apply` registers `BundleConfigPage` under `plugins.bundle.config` keyed `dsh-omnara` (rendering the 9-field configuration inline in `<section data-plugin-config>`), subscribes to the shared controller from `ctx.configForms.get('dsh-omnara')`, re-renders on store updates, and unsubscribes on unmount, never calling the shared controller's `.dispose()` (on unmount it only invokes the subscription disposer returned by `subscribe`, a function or `{ dispose() }` object); the `plugins.row.config` row-detail page keyed `dsh-omnara#dsh-omnara` (`RowConfigPage`) is retained and reached via the clickable row title / `›` chevron under **Parts** in the Plugin Manager (there is no separate labeled "Configure" button).
- **`dsh.client` bundle configuration:** removed `immediately` (the stage-one flag throws under `@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation) and set `inject` to `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, and `@deepseek-ai/dsh-client-ui-plugin-manager` (matching `dsh-client-ui-settings-shell@0.2.2-rc.5`); the bundle stays `platform: "web"` and is never loaded by CLI, headless, or Fish Pocket profiles. Module `inject` adds `configForms`.
- **Honest diagnostics instead of silent/endless loading:** `schemaDecodeFailed` (a non-definitive loading hint shown when the expected namespace is listed in the describe mirror and the form reports `loading` — the signature of a decode failure that leaves it stuck; its `{ns}` text says the configuration is still loading and to check host `@deepseek-ai/schemastery` compatibility if it persists, no longer "could not be decoded"; instead of an endless "Loading configuration" spinner) and `namespaceMismatch` (the expected `dsh-omnara` namespace is missing; lists only `omnara`-matching namespace candidates, capped at 5 and ≤80 chars each, never unrelated plugin namespaces), localized in `en`/`es`/`zh`.

### Changed

- **Version bump and docs sync:** `package.json` and `package-lock.json` (root + `packages[""].version` only) move `0.12.0` → `0.12.1`; `README.md` documents the bundle/row Configure slots, `dsh.client` facts, diagnostics, the combo-route debugging note, current/previous release and npm facts, install guidance (`0.12.1` from git or a local checkout/tarball; `npm install dsh-omnara@0.12.0` is npm `latest`), the `v0.12.1` release-summary row, and known limits; README metric at this v0.12.1 bump: `194,622 chars / 1,193 lines`; `CHANGELOG.md` adds this entry and keeps every historical entry; `VERSIONING.md` adds only minimal `0.12.1` patch rationale and current-release/publish addenda (historical text intact); `docs/LIVE-CHECKLIST.md` updates pack refs to **163 files** `dsh-omnara-0.12.1.tgz` and adds unchecked Gate 1 v0.12.1 Configure/bundle-slot/diagnostic/combo-route items while every gate stays unchecked UNVERIFIED; the plan log appends the `v0.12.1` record at the end.
- **Tests, dist, and gates:** full suite **1152 tests across 35 files**; `npm pack --dry-run` **163 files** `dsh-omnara-0.12.1.tgz`; committed `dist/**` **152 tracked LF files** (0 CRLF, unchanged from `0.12.0`); first-turn prompt tokens unchanged **40,241 / 10,069** (25 tools); descriptions **272/272**; `/omnara help` unchanged **4,031 chars / 65-char headroom / longest line 93 / detailed views max line 96**; B4 gate unchanged.
- **Live npm facts (recorded, never automated):** `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published to npm 2026-12-27T19:59:41Z as `latest` via maintainer-dispatched OIDC trusted publishing with no GitHub Release; `v0.12.0` is tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`); registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]` with `dist-tags.latest = "0.12.0"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time; GitHub Releases exist only for `v0.9.0`; `0.12.1` is unpublished at PR time with no GitHub Release and no `v0.12.1` tag on this branch (the annotated `v0.12.1` tag is applied post-merge); live UI/Configure/bundle-slot behavior remains UNVERIFIED (no browser launched).

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts` reports the exact status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, **1152/1152 tests across 35 files**, `npm pack --dry-run` **163 files** `dsh-omnara-0.12.1.tgz`); committed `dist/**` **152 tracked LF files** (0 CRLF); `rc25`/`rc4`/`rc30` pnpm-without-npm installs with lifecycle `[]`, expected exports, and `pnpm peers check` → `No peer dependency issues found`; C2 module-graph no-cycle, `parseDshClient` `immediately: undefined` on `0.2.2-rc.5` and `0.3.0-rc.5`, isolation guard PASS, and schemastery `3.20.1`↔`3.19.0` round-trip VALID; mutation probes 25/25 killed with 0 survivors for C1 at `6c22075f`, plus an independent PR #44 review round 1 matrix of 19 applied / 18 killed / 1 survived whose single surviving truncation-bound mutation was pinned in tests by `c1dab6b`, and a review round 2 matrix of 17 applied / 15 killed / 2 survived whose diagnostic-gating survivors were pinned in tests by `80bbe6f` (ledger in the plan log); rendered live UI/Configure/bundle-slot/diagnostics and live Omnara API/OAuth/SSE/command cards remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.12.0] - 2026-12-27

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it adds **two new tools** —
`omnara_agent_profiles` (agent profile CRUD plus the `createAgentConfig` compile prerequisite) and
read-only `omnara_skills` — moving the shipped surface from **23 → 25 tools** (the first release since
`v0.9.0` with new tools) under the captain-approved **narrow admin-boundary override** (profiles +
config compile prerequisite + read-only skills only; org/RBAC/billing/budgets/cron/webhooks/integrations/
model-providers/MCP/OTel/secrets/`omnara_tool_calls` remain permanently out of scope). Because new tools
and tool schemas/permission classifications are added, under the pre-1.0 rules this is **`0.12.0`**
(not `0.11.1` and not `1.0.0`; `1.0.0` still waits on the full live checklist). It keeps `locale/**`
descriptions at **272/272**, keeps the **9 `.volatile()` live config fields**, `allowArchiveWithoutAsk`,
the `dsh-web` Configure UI, the retained watch cleanup/opt-in `watch`/`includeSubagents` behavior
unchanged from `v0.10.0`/`v0.11.0`, and keeps the user-only config boundary intact. First-turn prompt
tokens move to **40,241 serialized chars / 10,069 estimated tokens** across **8 families** (new
`Profiles & skills` family `1,303`; `Projects & agents` `3,999`; `omnara_agent_profiles` 797,
`omnara_skills` 506); `/omnara help` stays **4,031 chars / 65-char headroom / longest line 93 /
detailed views max line 96**. Package and lockfile versions move in a single version bump
`0.11.0` → `0.12.0` (`package.json` and `package-lock.json` root/package version only) with no
engines/peers/dev/dependency drift, and `dist/**` is rebuilt LF (**152 tracked LF files**).

### Added

- **`omnara_agent_profiles` (narrow admin-boundary override, profiles only):** `list`, `get`, `create`,
  `update`, `rename`, and `delete` one agent profile; never wraps org/RBAC/billing/budgets/cron/webhooks/
  integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls`. `list` maps `name` (case-insensitive
  glob), `includeStats`, `statsSince`, `sort`, `limit`, and `cursor`; `get` reads one `aprf_...` profile
  with a bounded, redacted `currentConfig` summary. `create`/`update` accept `configId` (`acfg_…`) or
  inline `configSource` compiled first via `createAgentConfig` (no `budgets` ever sent;
  `createAgentConfig` has no Idempotency-Key in `@omnara/sdk@0.1.67`, so `Idempotency-Key` is sent only
  on `createAgentProfile`); a partial failure keeps the created `acfg_…` id and tells the caller to
  reuse `configId "<id>"` without recompiling. `update` requires `expectedCurrentConfigId` and preserves
  `409` conflict hints plus `currentDigest`/`issues` and `422` field diagnostics. `delete` is strictly
  `ask` in both approval modes and is never loosened by `allowArchiveWithoutAsk: true` (which loosens
  only `omnara_archive_agent`). Permissions: `list`/`get` allow/allow/ask/allow, `create`/`update`/
  `rename` allow/ask/ask/allow, `delete` ask/ask/ask/allow. Read-only `usage` is omitted because
  `omnara_usage` target `agent_profile` covers it. Peer messaging lives in
  `AgentConfigDefinition.agents` (`all_project_agents?`, `agent_ids?`, `agent_profile_ids?`) passed
  verbatim via `configSource` — never silently injects `all_project_agents: true`; outbound uses
  the new profile's `config.agents`, inbound uses the calling peer's `config.agents`, and direct
  `omnara_send_message` works with user credentials.
- **`omnara_skills` (captain-approved read-only skills surface):** `list` (org skills: `name`,
  `ownerKind` → `owner_kind`, `ownerProjectId` → `owner_project_id`, `sort`, `limit`, `cursor`),
  `list_project` (project-available skills with `availability` `direct`/`grant`; no `owner_project_id`
  wire field), `get` (bounded/redacted `skill_md` preview via `maxEventTextBytes` + `skillMdTruncated`,
  files capped at 200 with each `path` ≤512 chars + `filesTruncated`, zero filesystem reads and no
  archive-byte fetch), and `list_grants` (grant + target project mapping). Permissions are all
  allow/allow/ask/allow; skill CRUD and grant mutations are deferred out of scope.

### Changed

- **Docs, help, and release consolidation:** `README.md` documents all v0.12.0 surfaces, the
  captain-approved narrow admin-boundary override record, peer-messaging semantics, and the read-only
  skills surface honestly; `/omnara help` remains **4,031 chars / 65-char headroom / longest line 93 /
  detailed views max line 96**; descriptions remain **272/272**; README metric at this v0.12.0 bump: `188,541 chars / 1,173 lines`; full test suite **1106 tests across 35 files** at P2 head
  `9568a6cb3afdb19e964ec3b1583afefa4a13c307` and **1110 tests across 35 files** after the final partial-failure error-bound fix (`dec157b9`, +4 tests); `npm pack --dry-run` **163 files**
  `dsh-omnara-0.12.0.tgz`; committed `dist/**` **152 tracked LF files** (0 CRLF); all gates in
  `docs/LIVE-CHECKLIST.md` remain unchecked with new v0.12.0 Gate 1 items; `1.0.0` still waits on the
  live checklist; B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on
  @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Release facts

- **Immutable previous release record:** `v0.11.0` is tagged on `main` at commit `82a6ef81…` (tag object
  `d3d82ebf…`; full commit `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6`) and `0.11.0` is unpublished on
  npm at PR time. `v0.10.0` remains immutable at `a3c74347` (tag object
  `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`); `v0.9.2` stays at `3280884` (tag object
  `3107978cb24684f2a240122f2330b3968f7a127e`); earlier tags remain immutable. There is no `v0.12.0`
  tag on this release branch — the controller applies the annotated `v0.12.0` tag on the release commit
  on `main` post-merge — and `0.12.0` is unpublished with no GitHub Release at PR time.
- **Live npm truth:** `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published
  2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release;
  `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z the same way;
  `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run `51967483701`.
  npm `latest` remains `0.9.2`; registry versions are
  `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`; `0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR
  time; GitHub Releases exist only for `v0.9.0`. No automation or bot publish occurs: the publish
  workflow stays manual `workflow_dispatch`-only OIDC trusted publishing, zero `.github/**` edits are
  made this release, and the protected paths (`docs/ci/proposed-*.yml`,
  `docs/superpowers/specs/**`, `locale/**`) are untouched.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run
  tests/sdk-drift.test.ts` → exact status line
  `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`.
  B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build
  clean, **1110/1110 tests across 35 files** (`1106` at P2 head + 4 partial-failure error-bound tests in `dec157b9`), `npm pack --dry-run` **163 files**
  `dsh-omnara-0.12.0.tgz`); committed `dist/**` **152 tracked LF files**; pnpm-without-npm proofs for
  `rc25`/`rc30`/`rc4` green (`pnpm peers check` → `No peer dependency issues found`); mutation probes
  killed with 0 survivors (ledger in the plan log); rendered live `dsh` host/Plugin Manager/live
  Omnara API/OAuth/SSE/rendered command cards/configured UI remain UNVERIFIED
  (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.11.0] - 2026-12-27

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it adds new `/omnara` flags
(`unwatch <agentId> [--forget]`, `watches [--prune]`), a new `omnara_watch_agent` parameter
(`forget?: boolean` on `stop`) and new action (`prune_retained`; `allow` under `ask-destructive`,
`ask` under `ask-mutating`/`ask-all`), a new opt-in `watch` parameter on `omnara_send_message` and
`omnara_launch_agent` (omitted = no watch; never defaults `notify`; failure isolation via
`watchSkipped: 'max_active_streams' | 'no_agent_context' | 'watch_error'`; baseline latest saved
sequence with no replay; already-active watches untouched with `watchArmedNotify`), and relaxes the
`omnara_list_agents` `includeSubagents` rule (`true` is a no-op with `parentAgentId`; `false` and
unsupported filters are still rejected; wire query remains `cursor`/`limit` only). It adds **no new
tool** (still **23 tools**), keeps `locale/**` descriptions at **272/272**, keeps the **9
`.volatile()` live config fields** and `allowArchiveWithoutAsk` unchanged from `v0.10.0`, and keeps
the user-only config boundary intact. First-turn prompt tokens move to **35,030 serialized chars /
8,766 estimated tokens** (`omnara_list_agents` 470, `Projects & agents` 3,999) because the
`parentAgentId` description now matches the no-op rule; `README.md` token tables/status/known-limits
are updated. Package and lockfile versions move in a single version bump `0.10.0` → `0.11.0`
(`package.json` and `package-lock.json` root/package version only) with no engines/peers/dev/dependency
drift, and `dist/**` is rebuilt LF (**144 tracked LF files**). Because it adds options/actions/flags
and relaxes parameter validation, under the pre-1.0 rules this is **`0.11.0`** (not `0.10.1` and not
`1.0.0`; `1.0.0` still waits on the full live checklist).

### Added

- **Local-only retained cleanup (E1):** `/omnara unwatch <agentId> [--forget]` and `/omnara watches
  [--prune]` plus `omnara_watch_agent` `stop` `forget?: boolean` and action `prune_retained`
  (`OmnaraService.forgetRetainedWatch`/`pruneRetainedWatches` over `StreamHub.forgetRetained`/
  `pruneRetained`). `--forget`/`--prune`/`forget`/`prune_retained` remove ONLY local retained
  stopped snapshots/cursor/buffer — server history is untouched, active and live errored watch
  states stay untouched, and they never call `cancelAgent` or a server unsubscribe; a future
  implicit-baseline watch starts from the latest saved event.
- **Opt-in `watch` on send/launch (E2):** `omnara_send_message` and `omnara_launch_agent` accept
  `watch: { notify, notifyEvents?, includeIntermediateToolUse? }`; omitted = no watch, `notify` is
  required and never defaults to `followup`, and `notify: "off"` is passive while
  `followup`/`inject`/`steer` arm the wake bridge. A watch-start failure never fails the
  send/launch (`watchStarted`, `watchNotify`, `watchArmedNotify`, `watchAlreadyActive`,
  `watchBaselineSequence`, `watchSkipped`, `watchHint`); the baseline resolves the latest saved-event sequence
  with one bounded `listEvents` lookup and history is never replayed; an already-active
  watch and its wake arm stay unchanged with `watchArmedNotify` reporting the actually armed mode.
  Under `ask-mutating`/`ask-all` a non-off `watch.notify` adds the same wake-cost approval wording as
  `omnara_watch_agent` start and never changes an `ask` decision to `allow`.
- **Relaxed `omnara_list_agents` `parentAgentId` rule (E3):** `includeSubagents: true` is accepted as
  a redundant no-op with `parentAgentId`, `false` and the unsupported filters still reject before
  credentials/network, and the `parentAgentId` parameter description matches the same no-op rule
  (E3 review F1 fix folded into E4); without `parentAgentId`, `includeSubagents` still passes through
  as `include_subagents`. Still 23 tools, no new tool, and `locale/**` unchanged (272/272).

### Changed

- **Docs, help, and release consolidation:** `README.md` documents all v0.11.0 surfaces, the
  local-only retained cleanup honesty, opt-in `watch` semantics, and the `includeSubagents` no-op
  rule; `/omnara help` remains bounded unchanged at **4,031 chars / 65-char headroom / longest line
  93 / detailed views max line 96**; descriptions remain **272/272**; README metric at this E4 bump: `176,825 chars / 1,121 lines`; full test
  suite **1064 tests
  across 33 files** at E3 head `163eba282cf03b1fa74333b37d5d5d19c96fa174` and **1064 tests across 33
  files** at this E4 bump (no test-count change); `npm pack --dry-run` **155 files**
  `dsh-omnara-0.11.0.tgz`; committed `dist/**` **144 tracked LF files** (0 CRLF); all gates in
  `docs/LIVE-CHECKLIST.md` remain unchecked with new v0.11.0 Gate 1 items; `1.0.0` still waits on the
  live checklist; B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on
  @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).

### Release facts

- **Previous immutable release record:** `v0.10.0` is an immutable annotated tag on `main` at commit
  `a3c7434704800bec28e2c7c57708caf761b0ed76` (tag object
  `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`); `0.10.0` is unpublished on npm at PR time. `v0.9.2`
  stays at `3280884` (tag object `3107978cb24684f2a240122f2330b3968f7a127e`); earlier tags remain
  immutable. There is no `v0.11.0` tag on this release branch — the controller applies the annotated
  `v0.11.0` tag on the release commit on `main` post-merge — and `0.11.0` is unpublished with no
  GitHub Release at PR time.
- **Live npm truth:** `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published
  2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release;
  `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z the same way;
  `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run `51967483701`.
  npm `latest` remains `0.9.2`; registry versions are
  `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`; GitHub Releases exist only for `v0.9.0`. No automation
  or bot publish occurs: `.github/workflows/publish.yml` stays manual `workflow_dispatch`-only OIDC
  trusted publishing, zero `.github/**` edits are made this release, and the protected paths
  (`docs/ci/proposed-*.yml`, `docs/superpowers/specs/**`, `locale/**`) are untouched.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run
  tests/sdk-drift.test.ts` → exact status line
  `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`.
  B4 stays blocked; no SDK bump.
- **Tests and proofs:** `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build
  clean, **1064/1064 tests across 33 files**, `npm pack --dry-run` **155 files**
  `dsh-omnara-0.11.0.tgz`); committed `dist/**` **144 tracked LF files**; pnpm-without-npm proofs for
  `rc25`/`rc30`/`rc4` green (`pnpm peers check` → `No peer dependency issues found`); mutation probes
  killed with 0 survivors (ledger in the plan log); rendered live `dsh` host/Plugin Manager/live
  Omnara API/OAuth/SSE/rendered command cards/configured UI remain UNVERIFIED
  (`docs/LIVE-CHECKLIST.md` all gates unchecked).

## [0.10.0] - 2026-12-27

Minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it adds a new opt-in config key
`allowArchiveWithoutAsk`, expands the config schema surface by making **9 fields `.volatile()` live**
(`allowArchiveWithoutAsk`, `permissionMode`, `defaultOrgId`, `defaultProjectId`, `streamDeltas`,
`maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, `maxAutoWakesPerHour`), and adds a
new package/browser client surface — the `dsh-web` Plugin Manager Configure page bundle
`dist/ui/client.js` (classic script exported as `./client`) — so under the pre-1.0 clause ("new
options ... config schema, or package metadata that could affect a host") this is **`0.10.0`** (not
`0.9.3` and not `1.0.0`; `1.0.0` still waits on the full live checks in `VERSIONING.md`). It adds no new tools
(still 23), no tool input/output schema or wire-protocol changes, and no prompt-token
change (32,077 serialized chars / 8,027 estimated tokens); B4 remains blocked on `@omnara/sdk@0.1.67`
(`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).
Package and lockfile versions move in a single version bump `0.9.2` → `0.10.0` (`package.json` and
`package-lock.json` root/package version only) with no engines/peers/dev/dependency drift. `v0.9.2` is
tagged on `main` at `3280884fd05fb6aee9ee1480a5832735ecef67d8` (annotated tag object
`3107978cb24684f2a240122f2330b3968f7a127e`) and was published to npm 2026-12-26T21:46:19Z via
maintainer-dispatched OIDC trusted publishing (gitHead `3280884`, 151 files, no GitHub Release);
earlier tags `v0.9.1` (`7f095a2`, tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`), `v0.9.0`
(`628f271`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`), `v0.8.0` (`5e4b330`), and all
earlier release tags remain immutable. The v0.10.0 release branch created no tag of its own; the
immutable annotated `v0.10.0` tag was applied on the release commit on `main` post-merge (commit `a3c74347`, tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`), and no npm publish or GitHub Release has been created for `0.10.0` at PR time. Live npm truth: `npm view
dsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]` with `dist-tags.latest = "0.9.2"`; `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via
maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret) with no GitHub Release; `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z the same
way; `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run
`51967483701` using the pre-#38 workflow; GitHub Releases exist only for `v0.9.0`; the `0.0.0-stage`
placeholder stub is also listed; earlier releases remain unpublished. `0.10.0` is unpublished to npm
at PR time. The current `.github/workflows/publish.yml` from PR #38 (`bd8d0bd`) remains manual
`workflow_dispatch`-only OIDC trusted publishing with no repository secret; this release makes no `.github/**` edits. Branch live record: **1018 tests across 33 files** at B3 head `24a782a2`, **155
files** in `dsh-omnara-0.10.0.tgz`, and **144 tracked LF files** in `dist/**`. Permanently out of
scope by maintainer decision: `omnara_tool_calls` / `createCustomToolWorker` (custom tool worker),
inline media attachments, and admin surfaces.

### Added

- **Opt-in `allowArchiveWithoutAsk` config key (`src/config.ts`, `src/permissions.ts`):** Boolean,
  default `false`. When `true` under `permissionMode: ask-destructive` it allows only
  `omnara_archive_agent`; `ask-mutating` and `ask-all` still ask, and memory delete, token revoke, and
  unknown/unlisted tools remain `ask`. Archive is one-way — `@omnara/sdk@0.1.67` has no unarchive API
  (no unarchive endpoint; archived history stays readable via `include_archived`/`--archived`).
  **User-only:** no LLM tool or `/omnara` command flips `allowArchiveWithoutAsk` or `permissionMode`.
- **`dsh-web` Plugin Manager Configure page (`src/ui/client.ts` → `dist/ui/client.js`):** browser
  bundle shipped as a classic script (no ESM/CJS syntax) exported as `./client`, with `dsh.client`
  `{ platform: "web", immediately: true, inject: ["@deepseek-ai/dsh-client-ui-plugin-manager"] }`. It
  registers `plugins.row.config` keyed `dsh-omnara#dsh-omnara` and `en`/`es`/`zh` dictionaries via
  `ctx.locale.register`, renders **5 Core** fields (`allowArchiveWithoutAsk`, `permissionMode`,
  `defaultOrgId`, `defaultProjectId`, `streamDeltas`) plus a collapsible **4 Advanced** numeric fields
  (`maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, `maxAutoWakesPerHour`) with
  `role="switch"`/`aria-checked` for booleans, `<select>` for `permissionMode`, and inline range validation, offers Save + per-field Reset to default, emits `{ op: "set", path: [field], value }` for
  booleans/numbers (including `0`)/enum and `{ op: "unset", path: [field] }` (never `null`/`""`) when
  clearing optional strings (`defaultOrgId`/`defaultProjectId`), handles absent `form`,
  `loading`/`unavailable`, `writable: false` (read-only), stale-`revision` refusal, and
  transport-failure guidance honestly, uses `--dsw-alias-*` CSS tokens only with a 390px/coarse-pointer
  responsive layout, and adds zero new runtime dependencies. `tsconfig.build.json` sets
  `moduleDetection: "legacy"` so the bundle stays a classic script; **`dist/client.js` remains the Host
  Omnara API client** (`src/client.ts`), distinct from this browser-only bundle. The rendered live
  Configure UI remains **UNVERIFIED** here (no browser was launched; rendered live Configure UI remains **UNVERIFIED**).

### Changed

- **9 `.volatile()` live config fields (`src/config.ts` and Host consumers):**
  `allowArchiveWithoutAsk`, `permissionMode`, `defaultOrgId`, `defaultProjectId`, `streamDeltas`,
  `maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, and `maxAutoWakesPerHour` are read
  live via `.get()` helpers by Host consumers (`permissions.ts`, `tool-helpers.ts`, `commands.ts`,
  `stream-hub.ts`, `wake-bridge.ts`, and `tools/{watch,timeline,artifacts}.ts`) with plain-value-safe
  fallbacks; the **12 patch-only fields** are unchanged and still take effect only from the config
  file on reload. `readOptionalString` trims configured values and treats blank/whitespace-only as
  unset so the Host never forwards `orgID: ""`.
- **`/omnara archive` help note and consolidated docs:** the archive help note covers the
  `allowArchiveWithoutAsk` archive-only opt-in (`ask-destructive` only, one-way, user-only) while full
  `/omnara help` stays bounded (4,031 chars / 65-char headroom / longest line 93 / detailed views max
  line 96, ≤ 4,096); `README.md` consolidates the 21 config keys, 4-level scope precedence, and
  155-file pack.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts`
  → passed plus the verbatim status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests & verification:** full suite **1018 tests across 33 files**; `rm -rf dist && npm run verify`
  green (typecheck main + scripts clean, build clean, vitest 1018/1018, `npm pack --dry-run` **155 files**,
  `dsh-omnara-0.10.0.tgz`, no checklist/scripts/docs-ci); committed `dist/**` **144 tracked LF files**
  (including 4 `dist/ui/**` files; dist-freshness green); tokens unchanged **32,077/8,027**;
  `locale/en.json` descriptions **272/272**; protected diff vs `3280884fd05fb6aee9ee1480a5832735ecef67d8`
  empty for `.github/**`, `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, and
  `locale/**`; installed `.github/workflows/ci.yml`/`release.yml` byte-identical to
  `docs/ci/proposed-{ci,release}.yml` and installed `publish.yml` byte-identical to
  `docs/ci/proposed-publish.yml`; tags `v0.1.0`–`v0.9.2` intact (`v0.9.2` object
  `3107978cb24684f2a240122f2330b3968f7a127e` → `3280884`) and no `v0.10.0` tag on this branch; no
  `.github/**` edits; pnpm-without-npm rc25/rc30/rc4 install/export/`pnpm peers check` proofs green
  (`No peer dependency issues found`); rendered live Configure UI, Plugin Manager UI, live Omnara API,
  and rendered command cards remain UNVERIFIED (`docs/LIVE-CHECKLIST.md` all gates unchecked); `1.0.0`
  still waits on the full live checklist; `dsh-omnara@0.9.2` is npm `latest` and `0.10.0` is unpublished
  at PR time.

## [0.9.2] - 2026-12-26

Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: two v0.9.1 live-repro
correctness/presentation consistency fixes for retained watch snapshots — a `/omnara watches`
contradiction where retained stopped snapshots reported `connectionState: "not_started"` after
`/omnara unwatch` while unwatch correctly said no active host-side watch exists, and `/omnara watches`
listing active and retained rows without separating them or stating that retained snapshots hold no
open stream/auto-wake. It adds no new tools, actions, inputs, outputs, options, config keys, permission classification changes, or wire-protocol changes (`StatusConnectionState` already includes
`'stopped'`; no schema widening); the only rendered-text changes are the bug-fix restoration of
honest retained-snapshot status plus the `/omnara watches` active/retained/errored grouping/summary, the
stopped-snapshot render suffix on watch status/stop/wait paths, and the watches help note, so it is
**`0.9.2`** (not a `0.9.1` re-release or `0.10.0`); under the pre-1.0 rendered-text clause this is
treated as bug-fix consistency/restoration of documented behavior and the controller/Pan may
reclassify to a minor release before merge if they read that clause as absolute. `1.0.0` still waits
on the full live checks in `VERSIONING.md`; B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`).
Package and lockfile versions move in a single version bump `0.9.1` → `0.9.2` (`package.json` and
`package-lock.json` root/package version only) with no engines/peers/dev/dependency drift; earlier
tags `v0.9.1` (`7f095a2`, tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`), `v0.9.0` (`628f271`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`), `v0.8.0` (`5e4b330`), and all
earlier release tags remain immutable; there is no `v0.9.2` tag on this release branch (the controller
applies the annotated tag on the release commit on `main` post-merge), and no npm publish or GitHub Release has been created for `0.9.2` at PR time. Live npm truth: `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret) with no GitHub Release; `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow, and GitHub Release `v0.9.0` exists (immutable); the `0.0.0-stage` placeholder stub is also listed; registry versions are `["0.0.0-stage","0.9.0","0.9.1"]` with `dist-tags.latest = "0.9.1"`, earlier releases remain unpublished, and `0.9.2` has not been published to npm at PR time. The current
`.github/workflows/publish.yml` from PR #38 (`bd8d0bd`) is manual `workflow_dispatch`-only OIDC trusted publishing with no repository secret (see the `VERSIONING.md` publish policy). Permanently
out of scope by maintainer decision: `omnara_tool_calls` / `createCustomToolWorker` (custom tool
worker), inline media attachments, and admin surfaces.

### Fixed

- **Retained snapshot connection state (`src/stream-hub.ts`, `src/tools/watch.ts`):** `StreamHub.status(agentId)`
  hardcoded `connectionState: 'not_started'` whenever `this.states.get(agentId)` was `undefined`, even
  when `this.retained.get(agentId)` held a stopped snapshot — so after `/omnara unwatch` stopped both
  watches, `/omnara unwatch <agentId>` correctly reported no active host-side watch while `/omnara
  watches` contradicted it with `connection: not_started`. `status()` now returns
  `connectionState: 'stopped'` whenever a retained snapshot exists and reserves `'not_started'`
  strictly for agents present in neither `this.states` nor `this.retained`. Wait results mirror the
  retained snapshot with `connectionState: 'stopped'` (instead of `'not_started'`) without replaying
  events; live errored states stay in `states` with `connectionState: 'error'` until stopped, and
  stop-after-error retains a stopped snapshot (`stopped`), while evicted inactive errored states,
  disposed snapshots, and never-watched agents remain `not_started`. No schema/enum widening was needed
  (`'stopped'` is already in `StatusConnectionState` and the tool output enums); `omnara_watch_agent`
  status/stop and `omnara_wait_for_update` render a bounded `(stopped snapshot retained; no open stream or auto-wake)` suffix when the retained state is `stopped` (errors keep `(last stream errored)`).
- **`/omnara watches` active vs retained/errored presentation (`src/commands.ts`):** the summary separates
  watches as `Omnara watches (<N active, <M retained>):` (empty output starts with `Omnara watches (0):`
  plus the existing no-watches hint; `, <E> errored` is appended only when errored watches exist, e.g.
  `Omnara watches (0 active, 1 retained, 1 errored):`) and groups rows under `Active:`, `Retained snapshots (no open stream or auto-wake):`, and `Errored watches (no open stream; last stream errored):`, keeping copy-friendly `agentId`, `active`/`retained`/`errored` labels, `connection: ...` (including `connection: error`), `lastSavedSequence` cursor, `bufferedEvents` count, `pendingInteraction`, and wake mode/paused fields. Active watches are `watch.active`; retained rows are `!active && connectionState === 'stopped'`; errored rows are `!active && connectionState !== 'stopped'`, so errored watches (`connection: error`) are never mislabeled retained under the no-open-stream/no-auto-wake heading. Output stays bounded/redacted with zero model tokens, zero network, zero credential reads, zero fs/timers, and English-only phone-width text; `/omnara help watches` now says `List host-side watch states.` and notes `/omnara watches/unwatch host-side only; retained: no stream/auto-wake; errored: last error.` in lockstep with `OMNARA_SUBCOMMANDS` (full help 4,028 chars / 68-char headroom, longest line 93 ≤ 96, never truncated).

### Changed

- **Regression coverage:** added focused v0.9.2 regressions in `tests/stream-hub.test.ts` (retained
  `stopped` after stop vs `not_started` never-watched; idle-stop/terminal-error/stop-after-error
  origins; wait results `stopped` vs `not_started`), `tests/commands.test.ts` (`Omnara watches (0 active,
  2 retained):` grouping/fields/honesty note; mixed `1 active, 1 retained`; empty `(0)`; unwatch then
  retained listing + repeated unwatch honesty), and `tests/tools-events.test.ts` (status/stop/wait
  `stopped` surfaces and renders, stop-after-error, never-watched `not_started`, zero network/credential
  calls); updated existing retained-status expectations without weakening semantics; added
  `tests/commands.test.ts` mixed active/retained/errored and errored-only grouping assertions plus
  `tests/tools-events.test.ts` stop-with-no-active-watch and errored-status render suffix assertions.
  `README.md`, `VERSIONING.md`, `docs/ci/README.md`, `docs/LIVE-CHECKLIST.md`,
  `tests/scaffold.test.ts`, and `tests/docs-parity.test.ts` are updated for `v0.9.2` with historical
  `v0.9.1`/B8 metrics kept scoped and truthful live npm facts (`v0.9.1` published via
  maintainer-dispatched OIDC, no GitHub Release; `v0.9.2` unpublished/no release at PR time);
  `dist/**` is rebuilt LF (140 tracked files); suite **970 tests across 31 files**.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts`
  → 6 passed plus the verbatim status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests & verification:** full suite **970 tests across 31 files**; `rm -rf dist && npm run verify`
  green (typecheck main + scripts clean, build clean, vitest 970/970, `npm pack --dry-run` **151 files**,
  `dsh-omnara-0.9.2.tgz`, no checklist/scripts/docs-ci); committed `dist/**` **140 tracked LF files**
  (dist-freshness green); tokens unchanged **32,077/8,027**; `locale/en.json` descriptions **272/272**;
  `node scripts/live-smoke.mjs --dry-run` clean with the deliberate B4 skip; protected diff vs
  `7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d` empty for `.github/**`,
  `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`; installed
  `.github/workflows/{ci,release}.yml` byte-identical to `docs/ci/proposed-{ci,release}.yml` and
  installed `publish.yml` byte-identical to `docs/ci/proposed-publish.yml` (blob
  `f91aa2c73975f804a138adb78c046688f684e0ab`, sha256
  `b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5`); tags `v0.1.0`–`v0.9.1` intact
  (`v0.9.1` object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7` → `7f095a2`, `v0.9.0` object
  `bc06ef53e58c8c4528a0e961629936db20652e4b` → `628f271`) and no `v0.9.2` tag on this branch; no
  `.github` edits; `0.9.1` was published via maintainer-dispatched OIDC (no GitHub Release), and no npm
  publish or GitHub Release was created for `0.9.2` at PR time.
- **pnpm-without-npm proofs (manual):** node+pnpm-only `PATH=/tmp/nonpm-bin:/usr/bin:/bin` (`npm`/`tsc`
  `NOT FOUND`) installed `dsh-omnara-0.9.2.tgz` (151 files) with `pnpm add` exit 0 (`+ dsh-omnara 0.9.2`),
  lifecycle `[]`, exports `["Config","apply","inject","name"]`, `import.meta.resolve('dsh-omnara')` →
  installed `dist/index.js`, `pnpm peers check` → `No peer dependency issues found`; consumers `rc25`
  (`0.2.2-rc.5`, cordis 4.1.0, schemastery 3.19.0), `rc30` (`0.3.0-rc.5`, cordis 4.2.1, schemastery
  3.20.1), and `rc4` (`0.3.0-rc.4`, cordis 4.2.1, schemastery 3.20.1) all green; temp cleaned.
- **Probes (manual, in-place mutate → targeted/full tests → exact restore, hash-checked):** **94/94 killed, 0 survivors** (ledger in the plan v0.9.2 log) covering retained→not_started regression,
  never-watched wrongly stopped, active watch state drift, idle/error retained origin, `/omnara watches`
  summary active/retained/errored/empty/mixed, dropped retained/errored honesty notes, repeat unwatch
  message drift, stop/errored render suffix removal/swap, help/registry alignment/render budget,
  bounded/redacted/no-token/no-fs, v0.9.1 live-publish facts and old false-claim restoration, current
  release bullet targeted pack/test drift, version/lock/CHANGELOG/VERSIONING/README/LIVE-CHECKLIST/plan/
  pack/dist/engines-peers-dev/protected/OIDC/B4 gate/live-smoke/README metrics/test pins; fix-round-2 probes **49/49 killed, 0 survivors** covered equal-length stale 2-bucket README/CHANGELOG lines, errored heading/suffix/labels pins, historical v0.9.1 npm scoping and v0.9.0/v0.9.2 facts, plan metric/head, retained/errored watches/stop-error suffix, live npm facts/current-release pin, and release/protected/OIDC/B4/live-smoke pins; temp files removed.
- **UNVERIFIED / deferred:** live Omnara API/OAuth/SSE behavior, live `dsh` host install, Plugin Manager
  UI, translated es/zh Plugin Manager UI, rendered `/omnara watches`/command cards, and real provider
  tokenizer counts remain UNVERIFIED (`docs/LIVE-CHECKLIST.md`, every gate still unchecked); B4 remains
  blocked on `@omnara/sdk@0.1.67`; `v0.9.2` tag is applied post-merge, not on this branch; `v0.9.1`
  has no GitHub Release and `v0.9.2` is unpublished with no GitHub Release at PR time.

## [0.9.1] - 2026-12-26

Patch release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: three live-dogfooding correctness bug
fixes that restore documented/expected watch, wake, and preview behavior — a stale `pendingInteraction`
flag that kept printing `Open interaction pending: check interactions or agent state before assuming
idle.` while `omnara_interactions` reported zero open interactions, a silent `Agent event stream stalled`
reconnect whose `stream_error` wake never fired (and could be dropped by a stop inside the debounce
window) while buffered saved events went undelivered, and wake preview snippets cut mid-word without an
ellipsis. It adds no new tools, actions, inputs, options, permission classification changes, config keys, or
wire-protocol changes; the only rendered-text changes are the bug-fix restorations of that existing
watch/wake copy plus the buffered-tail catch-up hint, so it is **`0.9.1`** (not a `0.9.0` re-release or
`0.10.0`). `1.0.0` still waits on the full live checks in `VERSIONING.md`; B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`). Package and lockfile versions move in a single version bump
`0.9.0` → `0.9.1` (`package.json` and `package-lock.json` root/package version only) with no
engines/peers/dev/dependency drift; earlier tags `v0.9.0` (`628f271`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`), `v0.8.0` (`5e4b330`), and all earlier release tags remain
immutable; there is no `v0.9.1` tag on this release branch (the controller applies the annotated tag
on the release commit on `main` post-merge), and no npm publish or GitHub Release had been created for
`0.9.1` at release time. npm state at v0.9.1 release time: only `dsh-omnara@0.9.0` had been published
manually by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow,
plus the `0.0.0-stage` placeholder stub; earlier releases remain unpublished; GitHub Release `v0.9.0` exists (immutable); `dsh-omnara@0.9.1` itself was later published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release (see the `[0.9.2]` entry). The
current `.github/workflows/publish.yml` from PR #38 (`bd8d0bd`) is manual `workflow_dispatch`-only
OIDC trusted publishing with no repository secret (see the `VERSIONING.md` publish policy). Permanently
out of scope by maintainer decision: `omnara_tool_calls` / `createCustomToolWorker` (custom tool
worker), inline media attachments, and admin surfaces.

### Fixed

- **Stale `pendingInteraction` flag (`src/stream-hub.ts`, `src/tools/interactions.ts`):** the flag is now
  derived from bounded `openInteractions` (explicit `interaction_update` ids mapped to their owning
  tool_call_id) plus `awaitingToolCalls` (tool calls in `awaiting_permission`/`awaiting_authorization`
  mapped to their owning agent_id) instead of a one-way latch that only an `interaction_update`
  resolved/canceled frame could clear. An `interaction_update` resolved/canceled frame, the owning tool
  call's durable `tool_result` (never a parallel tool call), a non-awaiting `tool_call_update` or durable
  `model_output` progress scoped to its owning agent (never clearing another agent's awaiting latch or
  an explicit open interaction), a clean stop, and a complete subagent-inclusive agent-scope
  `omnara_interactions` open list (cursor-free, no next page, `includeSubagents: true`) or successful
  resolve now clear stale latches; authoritative lists reconcile explicit open ids only (never wiping
  id-less awaiting latches), carry each entry's `tool_call_id` ownership, are guarded by a per-watch
  `pendingRevision` that bumps only when tracked pending entries actually change (no-op progress does
  not invalidate an in-flight snapshot; same-size id/owner swaps still bump), and a list captured
  before any watch existed passes `expectedRevision: null` so it applies only to a watch whose
  `pendingRevision` is still 0 (a watch started in flight is never wiped by a stale empty snapshot);
  a resolve clears the id and tool call across every live watch (so resolving a subagent interaction
  clears the parent watch); genuinely open interactions stay flagged across plain tool-call updates,
  reconnect, and errored watches (pending-id tracking is bounded to 256 ids, oldest evicted). Watch
  status/wait render the `Open interaction pending: …` note only while genuinely pending.
- **Silent stream stalls and suppressed terminal `stream_error` wakes (`src/stream-hub.ts`, `src/wake-bridge.ts`):**
  SDK retryable failures (including the 35 s `Agent event stream stalled` transport timeout) are retried
  inside `@omnara/sdk@0.1.67` and never reached `failState`, so no `stream_error` wake ever fired for a
  stall. Entering `reconnecting` from a non-reconnecting state now emits one recoverable `stream_error`
  wake per outage with the buffered-tail `afterSequence` cursor (earliest retained buffered sequence
  minus one, falling back to the watch baseline when ring eviction dropped post-baseline events) and the
  retained buffered event count; reconnecting also marks
  `needsAuthoritativeRefresh`, and a healthy reconnect clears the stale `lastError` banner without
  disarming the wake arm. Terminal `stream_error` wakes flush immediately (never parked in
  `notifyDebounceMs`) so a stop, idle eviction, or disarm inside the debounce window cannot drop them;
  terminal failures keep disarming the arm and recoverable stalls keep it armed. A per-watch
  `reconnectEpoch` incremented only on entry into `reconnecting` is carried on recoverable signals and
  included in the dedupe scope, so retries within one outage still dedupe while independent outages
  separated by a healthy reconnect wake again at the same cursor/buffered count. Wake lines carry the
  scope (`stream reconnecting` / `terminal stream failure`), buffered-tail count, and a
  `read with omnara_read_timeline afterSequence <N>` catch-up hint; dedupe keys are scoped per
  reconnect epoch/buffered count or terminal state so a terminal failure after a stall at the same
  cursor still wakes.
- **Mid-word wake preview truncation (`src/event-projection.ts`, `src/stream-hub.ts`, `src/wake-bridge.ts`):**
  preview summaries (producer `model_output`/`stream_error` summaries and wake-bridge `boundSnippet`)
  now use `trimSnippetToBoundary` to trim on the latest word or sentence/clause boundary inside `MAX_WAKE_SNIPPET_CHARS` (200) and
  append an explicit `…`; short text is verbatim, boundary-free text hard-cuts on a safe code-point
  boundary, and decimals/versions are not split as sentence boundaries. Redaction runs before bounding,
  `UNTRUSTED` tagging and strict caps are preserved (never over 200 code units, never splits surrogate
  pairs, CJK punctuation safe).

### Changed

- **Regression coverage:** added `tests/event-projection.test.ts` boundary-trimming cases,
  `tests/tools-interactions.test.ts` authoritative reconciliation cases, and
  `tests/stream-hub.test.ts` / `tests/tools-events.test.ts` / `tests/wake-bridge.test.ts` /
  `tests/wake-bridge-tool.test.ts` pending/stall/catch-up/preview regressions; existing wake tests were
  updated to the immediate `stream_error` and recoverable-reconnect behavior. `README.md`,
  `VERSIONING.md`, `docs/LIVE-CHECKLIST.md`, and the plan log are updated for `v0.9.1` with the B8
  README metric recomputed; `dist/**` is rebuilt LF (140 tracked files); suite **963 tests across 31 files**.

### Verification

- **B4 mandatory gate check:** `npm view @omnara/sdk version` → `0.1.67`; `npx vitest run tests/sdk-drift.test.ts`
  → 6 passed plus the verbatim status line `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing
  media_ref, list/upload/delete artifact endpoints)`. B4 stays blocked; no SDK bump.
- **Tests & verification:** full suite **963 tests across 31 files**; `rm -rf dist && npm run verify`
  green (typecheck main + scripts clean, build clean, vitest 963/963, `npm pack --dry-run` **151 files**,
  `dsh-omnara-0.9.1.tgz`, no checklist/scripts); committed `dist/**` **140 tracked LF files**
  (dist-freshness green); tokens unchanged **32,077/8,027**; descriptions **272/272**;
  `node scripts/live-smoke.mjs --dry-run` clean with the deliberate B4 skip; protected diff vs
  `fbe6cb73fd54a74c2d04cb8b2ee5f063a025dff5` empty for `.github/**`,
  `docs/ci/proposed-{ci,release,publish}.yml`, `docs/superpowers/specs/**`, `locale/**`; installed
  `.github/workflows/{ci,release}.yml` byte-identical to `docs/ci/proposed-{ci,release}.yml` and
  installed `publish.yml` byte-identical to `docs/ci/proposed-publish.yml` (blob
  `f91aa2c73975f804a138adb78c046688f684e0ab`, sha256
  `b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5`); tags `v0.1.0`–`v0.9.0` intact
  and no `v0.9.1` tag on this branch; no npm publish or GitHub Release for `0.9.1`.
- **pnpm-without-npm proofs (manual):** `/tmp/nonpm-bin` symlinks `node` (v24.24.0) and `pnpm` (12.30.1)
  only; `PATH=/tmp/nonpm-bin:/usr/bin:/bin` proves `npm` **NOT FOUND** and `tsc` **NOT FOUND** before
  and after installs. Packed `dsh-omnara-0.9.1.tgz` (151 files) `pnpm add` exit 0 (`+ dsh-omnara 0.9.1`, pnpm
  v12.30.1), lifecycle `[]`, exports `["Config","apply","inject","name"]`,
  `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, `pnpm peers check` → `No peer
  dependency issues found` (exit 0). Consumers `rc25` (`0.2.2-rc.5`, cordis 4.1.0, schemastery 3.19.0),
  `rc30` (`0.3.0-rc.5`, cordis 4.2.1, schemastery 3.20.1), and `rc4` (`0.3.0-rc.4`, cordis 4.2.1,
  schemastery 3.20.1) all install exit 0, lifecycle `[]`, exports/resolve green, `pnpm peers check` →
  `No peer dependency issues found`.
- **Probes (manual, in-place mutate → targeted/full tests → exact restore, hash-checked):** **94/94 killed, 0 survivors** (ledger in the plan v0.9.1 log) covering the pending/stall/preview fixes plus fix-round-1 outage epoch, awaiting-latch ownership, authoritative-list revision/ownership/cross-watch resolve, fix-round-2 no-watch revision guard and revision-bump precision, version/lock/docs/pack/dist drift, protected files, B4 gate/live-smoke skip/checklist pointer, OIDC workflow/proposed equality, README structural/metrics pins, and test-pin weakening; temp tarballs/probe dirs removed.
- **UNVERIFIED / deferred:** live Omnara API/OAuth/SSE behavior, live `dsh` host install, Plugin Manager
  UI, translated es/zh Plugin Manager UI, rendered command cards, and real provider tokenizer counts
  remain UNVERIFIED (`docs/LIVE-CHECKLIST.md`, every gate still unchecked); B4 remains blocked on
  `@omnara/sdk@0.1.67`.

## [0.9.0] - 2026-12-26

Final pre-1.0 release consolidation per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it consolidates
the v0.9.0 batch work — housekeeping and the dsh 0.3.0-rc.5 matrix plus prompt-token trim (B1), the
extended manual live-smoke, repo-only live checklist, and hardened B4 SDK drift gate (B3), `/omnara
agents` flags (B2a), host-side `/omnara unwatch` and `/omnara interactions` (B2b), the declarative
`OMNARA_SUBCOMMANDS` registry and `/omnara help [command]` (B7), and localized es/zh Plugin Manager
metadata (B6) — and changes slash-command inputs/rendered help text and package locale metadata, so it
is **`0.9.0`** (not `0.8.1`; patch is reserved for changes that do not change tool schemas, permission
decisions, rendered text, config/wire behavior, or package metadata that could affect a host). `1.0.0`
still waits on the full live checks in `VERSIONING.md`; B4 remains blocked on `@omnara/sdk@0.1.67`.
Package and lockfile versions move in a single version bump `0.8.0` → `0.9.0` (`package.json` and
`package-lock.json` root/package version only) with no dependency/engines/peers/dev-pin drift; earlier
tags `v0.8.0` (`5e4b330`, tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`), `v0.7.0`
(`fccf2a7`, tag object `d10ae15c768e0bab1c14022a972e7b845452547c`), and all earlier release tags
remain immutable; at release-PR merge time the `v0.9.0` tag was not yet on this release branch (the
controller applies the annotated tag on the release commit on `main` post-merge), and no npm publish or
GitHub Release had been created (npm publish remained manual pending explicit maintainer sign-off; see
the post-release addendum below for the completed tag, GitHub Release, and manual publish), while the
maintainer-merged `.github/workflows/publish.yml` from external PR #34 (`a9a755a`) is a manual
`workflow_dispatch`-only workflow that was not modified by this release. Permanently out of scope by
maintainer decision: `omnara_tool_calls` / `createCustomToolWorker` (custom tool worker), inline media
attachments, and admin surfaces.

**Post-release addendum (2026-12-26):** The annotated `v0.9.0` tag (object
`bc06ef53e58c8c4528a0e961629936db20652e4b`) was created on `main` at `628f271`, and GitHub Release
`v0.9.0` was created (immutable). `dsh-omnara@0.9.0` was published to npm manually by the maintainer via
`Publish to npm` run `51967483701` using the then-current pre-#38 workflow (`workflow_dispatch`,
`environment: npm`, secret name `DSH_OMNARA_NPMJS` only; never any secret value); earlier releases remain unpublished.
PR #38 (`bd8d0bd`) later switched `publish.yml` to OIDC trusted publishing (no `registry-url`,
no `NODE_AUTH_TOKEN` env, no repository secret). The npm registry also lists the `0.0.0-stage`
placeholder stub.

### Added

- **B2a `/omnara agents` flags (`src/commands.ts`):** the UI-only `/omnara agents` command now accepts
  `--subagents` (`include_subagents: true`), `--archived` (`include_archived: true`), `--state
  <running|idle|waiting_on_interaction|archived>` (`activity_state`, exact lowercase enum),
  `--name <glob>` (single-token, case-insensitive, unquoted glob passed verbatim, ≤256 chars), and
  `--cursor <c>` (opaque single token ≤512 chars); defaults stay `limit: 50`,
  `include_subagents: false`, and `include_archived: false`. `--state archived` includes archived rows
  even without `--archived` and sends `include_archived: true` with `activity_state: archived`; the
  client defends with `--state`/archived filtering while keeping rows with unknown activity. Values
  must be separate tokens (`--state idle`, not `--state=idle`), duplicates/unknown flags/malformed or
  trailing arguments are rejected with usage before any credential or network call without echoing
  malformed values, and output keeps concise bounded/redacted lines plus a copyable next-page hint
  carrying active flags in deterministic order (`--subagents`, `--archived`, `--state`, `--name`) and
  `--cursor <nextCursor>` (redacted or invalid/unusable cursors print a non-copyable note pointing to
  `omnara_list_agents`).
- **B2b `/omnara unwatch <agentId>` and `/omnara interactions [agentId] [--state <open|resolved|canceled>]
  [--cursor <c>]` (`src/commands.ts`, `src/service.ts`):** `OmnaraService.stopWatch(agentId)` is
  host-side only (`service.stopWatch`) — it captures `wakeWasArmed` before `StreamHub.stopWatch` (SSE abort, idle timer
  cleared, retained `'stopped'` snapshot, waiters woken), disarms any still-armed wake arm
  (`wakeBridge.disarm`), and reports `watchStopped`/`wakeDisarmed`; it sends **zero network requests**,
  calls **no server-side watch/unwatch endpoint** (verified `@omnara/sdk@0.1.67` has none), and
  **never calls `cancelAgent`**. Every affirmative `/omnara unwatch` confirmation says it stopped only
  the host-side SSE watch / auto-wake and that agent execution on Omnara continues unaffected; when
  nothing is active (including retained-only `'stopped'` snapshots or repeated unwatch) it prints
  `No active host-side watch for <agentId>.` rather than faking success. `/omnara interactions` lists
  project open-only interactions without an `agentId` (project endpoint has no state filter; defensive
  client-side open filter; `--state resolved|canceled` rejected pre-network as resolved/canceled are
  agent-scope only) and agent-scope interactions with `state` always sent (default `open`,
  `include_subagents: true`, `limit: 50`, optional `cursor`); both accept separate-token `--state`/
  `--cursor`, reject malformed inputs without network/credential calls or echo, print copy-friendly
  bounded/redacted lines and coherent page-scoped hints, and never resolve interactions or bypass LLM
  permissions. Both commands use zero fs/timers/ask-gate/model tokens and honor abort signals.
- **B7 declarative `/omnara` subcommand registry and `/omnara help [command]` (`src/commands.ts`):**
  exports the single `OMNARA_SUBCOMMANDS` descriptor table (12 specs: `help`, `status`, `login`, `poll`,
  `projects`, `use`, `agents`, `archive`, `interactions`, `watches`, `unwatch`, `logout`) with `name`,
  `usage`, `summary`, typed `params`, optional honesty `note`, and `handler`; it drives dispatch lookup,
  `COMMAND_INPUT_HINT`, full `/omnara help` / empty `/omnara` (`renderOmnaraHelp`), and detailed
  `/omnara help <command>` (`renderOmnaraSubcommandHelp`). Unknown subcommands/help topics return a
  compact, budget-safe, non-echoing error listing valid subcommand names instead of prepending full
  help; full help is 4,021 chars with 75-char headroom under the default 4,096-char render budget,
  longest rendered line 91 chars, detailed views max line 96 chars, never truncating. Help is plain
  text with no ANSI or wide tables, phone-width short lines, English-only in v0.9.0, with concise
  honesty caveats (no `/omnara watch`; watches start via `omnara_watch_agent(action: "start")`;
  unwatch is host-side only; archive server-side with LLM `omnara_archive_agent` strictly `ask`).
- **B6 localized Plugin Manager metadata (`locale/es.json`, `locale/zh.json`):** adds Spanish
  (`meta.title` `Agentes de Omnara`, 17 chars) and Simplified Chinese (`meta.title` `Omnara 智能体`,
  10 chars) Plugin Manager metadata only; descriptions are Spanish 297 chars / 2 sentences and Chinese
  128 chars / 2 sentences (≤300 chars / ≤2 sentences), `meta.detail` is omitted in both so the
  documented fallback chain resolves to English `docs/DETAIL.md`, `locale/en.json` is untouched
  (272/272 descriptions), and the exact locale set is `en`/`es`/`zh` (not `zh-CN`). Runtime tool
  results, `/omnara` command/help output, and model-facing descriptions remain English-only in v0.9.0;
  rendered Plugin Manager UI translations and live `dsh` locale selection remain UNVERIFIED.

### Changed

- **B1 housekeeping, dsh 0.3.0-rc.5 matrix, and prompt-token trim:** dev pins move to the tested
  `0.3.0-rc.5` line (`@deepseek-ai/dsh-*` `0.3.0-rc.5`, cordis `~4.2.1`, schemastery `~3.20.1`) with
  `engines.dsh` and peers unchanged; installed `.github/workflows/ci.yml`/`release.yml` stay
  byte-identical to `docs/ci/proposed-{ci,release}.yml`; model-facing tool descriptions trim redundant
  wording while preserving safety cues, lowering the projected first-turn budget from **36,578
  serialized chars → 9,154 estimated tokens** to **32,077 serialized chars → 8,027 estimated tokens**
  (tokens unchanged by B2a/B2b/B5/B6/B7).
- **B3 extended manual live-smoke and live checklist:** extends `scripts/live-smoke.mjs` read-only
  coverage (v0.5.0–v0.8.0 events/traces/backlog/tokens/config/usage/machine-pool/interactions and a
  bounded `stream_deltas: false` SSE probe) with guided SKIPs, adds repo-only pack-excluded
  `docs/LIVE-CHECKLIST.md` with a single pointer to `tests/sdk-drift.test.ts` as the SDK gate source of
  truth, hardens `B4_MEDIA_REF_GATE` against SDK version/export/method drift, and clarifies README
  machine/pool environment wording; the manual script remains UNVERIFIED against the live API.
- **B5 release consolidation:** `package.json`/`package-lock.json` bump once `0.8.0` → `0.9.0`;
  `CHANGELOG.md` consolidates all shipped v0.9.0 work; `README.md` documents v0.9.0 as the current
  release (tag applied on `main` post-merge by the controller, not on this branch) with **907 tests
  across 31 files**, **151 files** in `dsh-omnara-0.9.0.tgz`, **140 tracked LF files** in `dist/**`,
  and **272/272** descriptions; `VERSIONING.md` adds the `0.9.0` minor ruling; `docs/LIVE-CHECKLIST.md`
  pack references move to `dsh-omnara-0.9.0.tgz` with all `[ ]` live gates still UNVERIFIED; the plan
  records the B5 log. `engines.dsh`, peer ranges, `@omnara/sdk@0.1.67`, and dev pins are unchanged.

### Fixed

- **B4 blocked (SDK capability gate):** `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing
  media_ref, list/upload/delete artifact endpoints)` — `npm view @omnara/sdk version` returns
  `0.1.67` and `npx vitest run tests/sdk-drift.test.ts` passes 6 tests while logging that exact status
  line. `media_ref` and artifact list/upload/delete remain unavailable, `omnara_artifact` exposes only
  `getArtifact`/`getArtifactContent`, and no `artifactIds`/`media_ref` forwarding or inline base64
  substitution is added; B4 stays blocked until a newer SDK exposes the create-input `media_ref`
  capability and artifact write surface.
- **B4 gate self-surfacing:** `tests/sdk-drift.test.ts` owns `B4_MEDIA_REF_GATE` as the single source
  of truth, `scripts/live-smoke.mjs` deliberately skips B4 and duplicates no SDK version/blocker
  details, and `docs/LIVE-CHECKLIST.md` keeps exactly one pointer line to `tests/sdk-drift.test.ts`.

### Verification

- **B4 mandatory gate check (before the version bump):** `npm view @omnara/sdk version` → `0.1.67`;
  `npx vitest run tests/sdk-drift.test.ts` → `6 passed` plus the verbatim status line
  `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`.
  `npx vitest run tests/sdk-drift.test.ts` output: `Test Files 1 passed (1)`, `Tests 6 passed (6)`.
- **Tests & verification:** full suite **907 tests across 31 files** (including `tests/scaffold.test.ts`
  30 and `tests/docs-parity.test.ts` 37); `rm -rf dist && npm run verify` green (typecheck main +
  `scripts/live-smoke.mjs` clean, build clean, vitest 907/907, `npm pack --dry-run` **151 files**,
  `dsh-omnara-0.9.0.tgz` with `locale/en.json`/`es.json`/`zh.json`, checklist/scripts excluded);
  committed `dist/**` stays **140 tracked LF files** (dist-freshness green); package/lock versions
  **0.9.0**; tokens unchanged **32,077/8,027**; descriptions **272/272**; YAML parse of workflows/
  proposed templates/cordis passes (external `publish.yml` parses and stays manual
  `workflow_dispatch`-only); protected diff vs `bd88769`: `.github/**` (including `publish.yml` vs
  `a9a755a`), `docs/ci/proposed-{ci,release}.yml`, `docs/superpowers/specs/**`, `locale/**` empty;
  tags `v0.1.0`–`v0.8.0` intact; the `v0.9.0` tag, npm publish, and GitHub Release had not yet been
  created at release-PR merge time (see the post-release addendum below).
- **pnpm-without-npm proofs (manual):** `/tmp/nonpm-bin` contains only `node`/`pnpm` symlinks;
  `PATH=/tmp/nonpm-bin:/usr/bin:/bin` proves `command -v npm` **NOT FOUND** and `command -v tsc`
  **NOT FOUND** with `node v24.24.0` and `pnpm 12.30.1`. Installing the packed `dsh-omnara-0.9.0.tgz`
  via `pnpm add` exits 0 with `+ dsh-omnara 0.9.0`, lifecycle `[]` (no npm/tsc/prepare), exports
  `["Config","apply","inject","name"]`, and `import.meta.resolve('dsh-omnara')` resolves to installed
  `dist/index.js`. Peer consumers `rc25` (`0.2.2-rc.5`, `@deepseek-ai/cordis@4.1.0`,
  `@deepseek-ai/schemastery@3.19.0`, dsh `@0.2.2-rc.5`), `rc30` (`0.3.0-rc.5`,
  `@deepseek-ai/cordis@4.2.1`, `@deepseek-ai/schemastery@3.20.1`, dsh `@0.3.0-rc.5`), and `rc4`
  (`0.3.0-rc.4`, cordis 4.2.1, schemastery 3.20.1, dsh `@0.3.0-rc.4`) all install with exit 0 and
  report `pnpm peers check` → `No peer dependency issues found`, exports/resolve green.
- **Probes (manual, in-place mutate → targeted/full tests → restore, hash-checked):** **31/31 killed, 0
  survivors** (ledger in the plan B5 log) covering version drift, pack filename/count,
  dist line endings/freshness, B4 gate/live-smoke skip/LIVE-CHECKLIST one-pointer and no-duplicate
  SDK details, engines/peers/dev drift, protected paths, stale `[Unreleased]`, tag-reference mutation,
  B6/B7 pins drift, README/CHANGELOG/VERSIONING stale current release, plan B5 log/gate/pnpm-proof
  drift, and `publish.yml` mutation. Temp probe files/directories cleaned up.
- **UNVERIFIED / deferred:** live Omnara API/SSE/OAuth behavior, live `dsh` host install and Plugin
  Manager UI, translated Plugin Manager UI (es/zh), and rendered command cards (including `/omnara`
  command cards) remain UNVERIFIED (see `docs/LIVE-CHECKLIST.md`, every gate still unchecked); B4
  remains blocked on `@omnara/sdk@0.1.67`; npm publish and GitHub Release had not yet been created at
  release-PR merge time (see the post-release addendum below).

## [0.8.0] - 2026-12-26

Minor config/usage/trace/inspection and slash-command release per [`VERSIONING.md`](VERSIONING.md)
pre-1.0 rules: it adds config/trace/usage capabilities and new tools/actions/options
(`omnara_agent_config`, `omnara_usage`, `omnara_launch_agent`
`config`/`configSource`/`tools`/`budgets`/`initialInput`, `omnara_read_timeline` `view: "trace"` /
`traceVariant`, `omnara_list_agents` `includeUsage`, `omnara_get_agent`
`includeAncestors`/`since`/`until`/`includeSubagents`/`currentConfigId`, `omnara_list_resources`
`statsSince`/machine+pool `get`/`check_connection`, `omnara_interactions` `includeSubagents`), changes
tool output schemas and rendered text, and adds UI-only slash commands `/omnara agents` and
`/omnara archive <agentId>`, so it is **`0.8.0`** (not `0.7.1`; patch is reserved for changes that do
not change schemas, permission decisions, or wire behavior). `1.0.0` still waits on the full live
checks in `VERSIONING.md`. Package and lockfile versions move to `0.8.0` with no
dependency/engines/peers/dev-pin drift; the `v0.8.0` tag is not created on this branch (controller
post-merge); earlier tags `v0.7.0` (`fccf2a7`, tag object
`d10ae15c768e0bab1c14022a972e7b845452547c`), `v0.6.0` (`37a7394`, tag object
`dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`), `v0.5.1` (`26e8b90`), `v0.5.0` (`e9ef0d4`), `v0.4.0`
(`1a97fdb`), `v0.3.0` (`1c8ba53`), `v0.2.2` (`efe0d9f`), `v0.2.1` (`f3f63a4`), `v0.2.0` (`a4b76c7`),
and `v0.1.0` (`4b00de5`) remain immutable; not published to npm (npm publish remains manual pending
explicit maintainer sign-off). `omnara_tool_calls` / `createCustomToolWorker` (custom tool worker),
inline media attachments, and admin surfaces remain permanently out of scope by maintainer decision.

### Added

- **`omnara_agent_config` tool (`src/tools/agent-config.ts`, `src/tools/config-mappers.ts`):**
  `action: "get" | "update"` mapped to verified `@omnara/sdk@0.1.67` `getAgentConfig` (`GET
  /orgs/{orgID}/projects/{projectID}/agent-configs/{agentConfigID}` → `AgentConfig`) and
  `updateAgentConfig` (`POST /orgs/{orgID}/projects/{projectID}/agents/{agentID}/config`, body
  `UpdateAgentConfigRequest { source, source_format: 'yaml'|'json', expected_current_config_id? }`,
  optional `Idempotency-Key` header → `{ agent_config, agent_input, event_id }`). `get` returns a
  strict, bounded, redacted summary (`agentConfigId`, `sourceFormat`, `effectiveDefinitionHash`,
  `instructionHash`, model metadata, compiled `toolCount`/`toolNames` capped at 50 with
  `omittedTools`, `createdAt`, and a redacted source preview capped at 8,192 bytes with
  `sourceBytes`/`sourceTruncated`); `update` validates complete `source` + `sourceFormat` (YAML/JSON
  text or JSON object with `json`; max 1 MiB), sends a per-call `Idempotency-Key` (caller or
  generated), maps optional `expectedCurrentConfigId` to `expected_current_config_id`, and returns the
  new config/input/event IDs. `409` conflicts render an actionable recovery hint (re-read with
  `omnara_agent_config(action: "get")` or `omnara_get_agent(currentConfigId)`, then retry with the
  fresh `expectedCurrentConfigId`) plus preserved, redacted `currentDigest`/`issues`; `422` field
  issues preserve `path`/`message`/`line`/`column` via `OmnaraApiError`; cross-action/blank arguments
  reject before credentials/network. `get` is concurrency-safe; `update` is `allow` in
  `ask-destructive` and `ask` in `ask-mutating`.
- **`omnara_launch_agent` config/tools/budgets/initialInput options:** verified `CreateAgentRequest`
  requires one of `profile`/`config`/`config_source`, so the tool accepts mutually exclusive `profile`,
  `config`, or `configSource: { source, sourceFormat }` (mapped to `config_source: { source,
  source_format }`; JSON objects only with `sourceFormat: "json"`; max 1 MiB), optional integration
  `tools` map (`int__<integration>__<operation>` or `list_interaction_handlers`/
  `set_interaction_handler` keys, validated `AgentConfigDefinitionTool` fields; max 1 MiB), optional
  `budgets` array mapped to `budgets: [{ interval, amount_usd }]` (one per
  `day`/`week`/`month`/`lifetime`, positive decimal `amountUsd`, max 4), and optional text-only
  `initialInput: { text }` mapped to `initial_input: { content_blocks: [{ type: "text", text }] }`
  (`AgentLaunchInitialInput` accepts `TextContentBlock[]` only; unknown fields rejected; mutually
  exclusive with `message`; 1 MiB UTF-8 cap). Outputs add optional `agentConfigId`,
  `currentConfigId`, `configSourceFormat`, `toolCount`/`toolNames`/`omittedTools`,
  `budgetCount`/`budgetIntervals`; server 422 config diagnostics flow through `ApiError.issues`;
  per-call idempotency (`Idempotency-Key`, `replayed`) and existing `allow / ask` permissions are
  preserved.
- **`omnara_usage` tool (`src/tools/usage.ts`):** compact read-only, concurrency-safe `allow / allow`
  tool over verified SDK methods `getProjectUsage`, `getOrgUsage`, `getAgentProfileUsage`,
  `getAgentUsage`, and `getOrgUsageTimeseries`. `target` selects `project`/`org`/`agent_profile`/
  `agent`; whole-UTC-hour `since`/`until` (`until` later than `since`) validate the timeseries window;
  `includeSubagents` maps to `include_subagents` for profile/agent reports (and timeseries requires
  `agentProfileIds`); org `projectIds` map to `include_project_ids` for reports and `project_ids` for
  timeseries; timeseries-only `timezone` (validated IANA), `interval` (`hour`/`day`/`week`/`month`),
  `metric` (`sum_tokens`/`sum_input_tokens`/`sum_output_tokens`/`sum_cost`/`count_model_calls`),
  `groupBy` (`model`/`profile`), and `groupLimit` (1–100, requires `groupBy`) reject on reports.
  Reports return bounded/redacted totals and ≤50 per-model rows (`omittedModels`); timeseries returns
  bucket-aligned series capped at ≤50 (`omittedSeries`) and trims trailing buckets under
  `maxResponseBytes` (`omittedBuckets`/`truncated`); org targets resolve only the organization.
- **`omnara_read_timeline` `view: "trace"`:** mapped to verified `getTurnTrace` (`GET
  /orgs/{orgID}/projects/{projectID}/agents/{agentID}/turns/{turnID}/trace`, query `variant?` from
  optional `traceVariant` `otel`/`langfuse`/`braintrust`/`langsmith` → `OtelTrace { resourceSpans }`).
  Requires `turnId`; incompatible args (`sequence`, cursors, `limit`, `includeReasoning`, or
  `traceVariant` on other views) reject before credentials/network. Returns strict, bounded, redacted
  `trace` JSON (redaction before truncation, capped by `maxEventTextBytes` then `maxResponseBytes`)
  with defensive `resourceSpanCount`/`spanCount` and `truncated`.
- **Read/inspection additions:** `omnara_list_agents` `includeUsage` → `include_usage` with bounded
  per-agent usage totals (rejected with `parentAgentId`); `omnara_get_agent` `includeAncestors` →
  `include_ancestors` (bounded ancestor chain), `currentConfigId` from `agent.current_config_id`, and
  verified `getAgentUsage` filters `since`/`until`/`includeSubagents` (whole UTC hours, `until` later
  than `since`; all require `includeUsage: true`); `omnara_list_resources` `statsSince` →
  `stats_since` for `agent_profiles` with `includeStats: true`, `action: "get"` for org-scoped
  machines (`getMachine`) and machine pools (`getMachinePool`) exposing safe fields only (no
  env/secret_env/provider_config/metadata/provider auth secret ID), and `action:
  "check_connection"` for machine pools (`checkMachinePoolConnection`, body `{ provider,
  provider_auth_secret_id, provider_config?, default_machine_provider_options? }`, 204 →
  `connected: true`; 422/424 normalized/redacted), all allow/allow and concurrency-safe;
  `omnara_interactions` optional `includeSubagents` (default `true` for backwards compatibility;
  `false` excludes subagents; `include_subagents` mapped; rejected for project-wide lists and
  resolve).
- **UI-only slash commands (`src/commands.ts`):** `/omnara agents` lists top-level, non-archived
  agents in the active scope via verified `listAgents` (`limit: 50`, `include_subagents: false`,
  `include_archived: false`) with concise copy-friendly `agentId`, `name`, `activityState`, open
  interaction counts (`question_count`/`permission_request_count`), and `hasMore`/truncated notes;
  `/omnara archive <agentId>` validates `^agt_[a-z2-7]{26}$` without echoing malformed input, resolves
  standard scope precedence, calls `archiveAgent` honoring `invocation.signal`, handles `404` and
  already-archived responses with clear redacted confirmations, and returns bounded redacted text.
  Usage/help/hint now list `status | login | poll [loginSessionId] | projects | use <projectId>
  [orgId] | use clear | agents | archive <agentId> | logout | watches`. Both commands are
  human-initiated with zero model tokens, zero fs I/O, and zero ask-gate calls; the LLM
  `omnara_archive_agent` tool remains strictly `ask` under `ask-destructive`.
- **SDK drift guard additions:** `tests/sdk-drift.test.ts` now also pins
  `getOrgUsageTimeseries` and `getMachinePool` as callable required methods alongside the existing
  surface.

### Changed

- **23-tool surface and explicit permissions:** README tool table and an exhaustive 23-tool/action ×
  4-mode permission matrix now cover `omnara_agent_config` (`get`: allow/allow; `update`: allow in
  `ask-destructive`, ask in `ask-mutating`), `omnara_usage` (allow/allow), `omnara_list_resources`
  `list`/`get`/`check_connection` (allow/allow), the new read options, and `omnara_archive_agent`
  remaining `ask`/`ask` under `ask-destructive`/`ask-mutating`; `ask-destructive` still explicitly
  enumerates every shipped tool/action and asks only for archive, memory deletes, token revoke, and
  unknown/unlisted `omnara_*` tools/actions.
- **Model-facing token totals:** `omnara_agent_config` (478/1,909), `omnara_usage` (755/3,020), and
  the new launch/timeline/list/get/resource/interaction options raise the projected first-turn budget
  from **27,061 serialized chars → 6,774 estimated tokens** to **36,578 serialized chars → 9,154
  estimated tokens** (family totals: Auth 286, Projects & agents 3,838, Timeline/watch/wait 1,576,
  Interactions & artifact 1,035, Backlog & tokens 746, Memory 918, Usage 755); README, plan, and
  `tests/tool-prompt-budget.test.ts` pins were regenerated from `projectToolSchema`.
- **Documentation/bookkeeping:** README version/status/install lines state `v0.8.0` is the current
  release whose tag is created on `main` at merge (not on this branch), with `v0.7.0` tagged at
  `fccf2a7` and immutable earlier tags preserved; README documents launch/config, `omnara_agent_config`,
  `omnara_usage`, trace, list/get/resource/interaction additions, the exhaustive permission matrix,
  the new slash commands, the verified `media_ref` SDK limitation, and truthful known limits;
  `VERSIONING.md` adds the `0.8.0` minor ruling and the immutable `v0.7.0 @ fccf2a7` tag record; the
  plan records v0.7.0 released/tagged at squash merge
  `fccf2a7da94173267ce37f5b1dfff238f26f45ae` (tag object
  `d10ae15c768e0bab1c14022a972e7b845452547c`), the v0.8.0 log, and corrected stale pending wording;
  `locale/en.json`/package description unchanged (272 characters, ≤2 sentences); `dist/**` rebuilt
  (140 tracked LF files); npm pack is 149 files (`dsh-omnara-0.8.0.tgz`).

### Fixed

- **Verified `media_ref` SDK limitation (no unsupported artifact forwarding):** a verified `@omnara/sdk@0.1.67` limitation was confirmed in `sdk.gen-h0DJOX-c.d.ts:3241-3296`: `CreateAgentInputContentBlock` is
  `text | media` only (no `media_ref`/`artifact_id`), `AgentLaunchInitialInput.content_blocks` is
  `TextContentBlock[]` only, and `media_ref` exists only in persisted/read unions. v0.8.0 therefore
  does not add `artifactIds`/`media_ref` forwarding to `send_message`/`launch_agent` and does not substitute inline base64 media; the limitation and out-of-scope-until-SDK-support wording are
  documented in README/CHANGELOG/plan, and `omnara_artifact` keeps the explicit honesty note that
  `0.1.67` exposes only `getArtifact` + `getArtifactContent` (no global list/upload/delete).
- **Plan stale pending wording:** corrected the v0.7.0 plan heading/status/release-tag record from
  pending to released/tagged on `main` at squash merge
  `fccf2a7da94173267ce37f5b1dfff238f26f45ae` (tag object
  `d10ae15c768e0bab1c14022a972e7b845452547c`), and updated the current-release status line to v0.8.0.

### Verification

- **Tests & verification:** full suite **836 tests across 31 files** (new `tests/tools-agent-config.test.ts` 11 and `tests/tools-usage.test.ts` 10; expanded `tests/tools-agents.test.ts` 54, `tests/permissions.test.ts` 31, `tests/docs-parity.test.ts` 31, plus agent/project/timeline/interaction/command coverage; per-file counts in the plan log); `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, vitest, `npm pack --dry-run` **149 files**, `dsh-omnara-0.8.0.tgz`); committed `dist/**` rebuilt (**140 tracked LF files**; dist-freshness green); **Total: 36,578 serialized chars → 9,154 estimated tokens** (from 27,061/6,774); descriptions 272/272; YAML parse of existing workflows/proposed templates unchanged; `.github/**`, `docs/DETAIL.md`, `docs/superpowers/specs/**`, and `docs/ci/**` untouched; no `node:fs`/`child_process`/http beyond SDK; no timers/streams/loopback at apply; pnpm-without-npm proof repeated on `/tmp/nonpm-bin` (node v24.24.0, pnpm 12.30.1; `npm`/`tsc` NOT FOUND): `+ dsh-omnara 0.8.0`, lifecycle `[]`, both rc5 (`@deepseek-ai/cordis@4.1.0`, `@deepseek-ai/schemastery@3.19.0`, dsh `0.2.2-rc.5`) and rc4 (`@deepseek-ai/cordis@4.2.1`, `@deepseek-ai/schemastery@3.20.1`, dsh `0.3.0-rc.4`) consumers resolve installed `dist/index.js`, export `["Config","apply","inject","name"]`, and report `pnpm peers check` `No peer dependency issues found` (peer-clean on both); scratch probes in clone `/tmp/probe-v080` **53/53 killed, 0 survivors** (ledger in the plan log) covering launch config/configSource/tools/budgets/initialInput, agent_config get/update/conflict/issues, timeline trace, list_agents includeUsage, get_agent ancestors/usage filters, resources statsSince/machine/pool get/connection check, usage params/bounds, interactions includeSubagents default true, slash agents/archive filters/validation/404/already-archived/abort/LLM archive ask, media_ref non-shipping, docs/schema/token/version/tag/VERSIONING/plan pins, dist drift, lifecycle hooks, and engines/peers/dev/lock drift; no `v0.8.0` tag created on this branch (tag created on `main` at merge); live Omnara config/usage/trace/machine-pool/archive-command endpoints and rendered slash-command cards remain UNVERIFIED.

## [0.7.0] - 2026-12-25

Minor core-collaboration and hardening release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it
adds tools/actions/options (`omnara_agent_backlog`, `omnara_tokens`, `omnara_send_message`
`scheduledFor`/`cancelOpenInteractions`, `streamDeltas` config), changes wake signal kind/filtering and
default `notifyEvents` (`turn_error` → `tool_result_failed`; tool-result failures are opt-in; default
wakes are `model_output`, `interaction`, `stream_error`), changes permission classification (unknown or
unlisted `omnara_*` tools/actions fail closed to `ask` in `ask-destructive`; `omnara_tokens(action:
"revoke")` asks in `ask-destructive` as destructive/irreversible), and changes error/rendered text
(preserved, redacted, bounded `ApiError.issues`/`currentDigest`/`retryAfterMs` plus field-issue render
text and tightened watch wake-defaults copy), so it is **`0.7.0`** (not `0.6.1`; patch is reserved for
changes that do not change schemas, permission decisions, or wire behavior). `1.0.0` still waits on the
full live checks in `VERSIONING.md`. Package and lockfile versions move to `0.7.0` with no
dependency/engines/peers/dev-pin drift; the `v0.7.0` tag is not created on this branch (controller
post-merge); earlier tags `v0.6.0` (`37a7394`, tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`)
through `v0.1.0` (`4b00de5`) remain immutable; not published to npm (npm publish remains manual pending
explicit maintainer sign-off). `omnara_tool_calls` / `createCustomToolWorker` (custom tool worker), inline
media attachments, and admin surfaces are permanently out of scope by maintainer decision.

### Added

- **`omnara_agent_backlog` tool (`src/tools/agent-backlog.ts`):** `action: "list" | "move" | "promote" |
  "demote" | "cancel"` mapped to the verified `@omnara/sdk@0.1.67` methods
  `listQueuedBacklogInputs` (path
  `/orgs/{orgID}/projects/{projectID}/agents/{agentID}/inputs/backlog`, `limit`/`cursor` query →
  `{ data: AgentInput[], next_cursor }`), `moveQueuedBacklogInput` (`POST
  …/inputs/{inputID}/move`, body `{ position: "front"|"back"|"before"|"after", anchor_input_id? }`),
  `promoteQueuedInputToSteering` (`POST …/inputs/{inputID}/promote_to_steering`, optional body
  `{ cancel_open_interactions? }`), `demoteSteeringInputToQueued` (`POST
  …/inputs/{inputID}/demote_to_queued`), and `cancelQueuedBacklogInput` (`POST
  …/inputs/{inputID}/cancel`), all returning `OkResponse { ok }` for mutations. `list` validates
  cursor/limit, maps only whitelisted redacted fields (`id`, `state`, `deliveryMode`, `inputKind`,
  `queuedAt`, optional `scheduledFor`, bounded redacted `text`), caps canonical output by
  `maxResponseBytes` (`truncated: true`), and is concurrency-safe; mutations validate action-specific
  arguments before any credential/network call (`before`/`after` require `anchorInputId`, `front`/`back`
  forbid it, `promote` accepts optional boolean `cancelOpenInteractions`, unsupported cross-action args
  reject), render bounded/redacted text, and use strict output schemas + UI presenters.
- **`omnara_tokens` tool (`src/tools/tokens.ts`):** `action: "list" | "revoke"` mapped to verified
  `listPersonalAccessTokens` (`GET /personal-access-tokens`, `limit`/`cursor` →
  `{ data: PersonalAccessToken[], next_cursor }`) and `revokePersonalAccessToken` (`POST
  /personal-access-tokens/{tokenID}/revoke` → `PersonalAccessToken`). Only non-secret whitelisted
  metadata is ever returned (zero token values ever returned) (`id`, `tokenId` display identifier from `token_id`, `name`, `createdAt`,
  optional `lastUsedAt`/`revokedAt`; no token/secret/hash/value field is read, echoed, or rendered),
  every string is redacted, list output is bounded by `maxResponseBytes`/`truncated`, schemas/presenters
  are strict, `list` is concurrency-safe, and `revoke` is classified `ask` in `ask-destructive` (and
  `ask-mutating`/`ask-all`) with an explicit destructive/irreversible warning. Fixed the dangling
  `revokePersonalAccessToken` hint in `src/auth.ts`/`TOKEN_REVOCATION_NOTE` to point to
  `omnara_tokens(action: "revoke")` (or the dashboard).
- **`omnara_send_message` options:** optional `scheduledFor` (strict ISO 8601 timestamp with timezone,
  validated before any credential/network call as a valid future time at most 90 days ahead, mapped to
  SDK `scheduled_for`, returned/rendered as `scheduledFor`) and optional `cancelOpenInteractions`
  (boolean, mapped to `cancel_open_interactions`; enforced before the API call as valid only when
  `deliveryMode: "steering"` and `scheduledFor` is omitted).
- **`config.streamDeltas` (default `false`):** optional boolean config passed as `stream_deltas` on the
  SDK `openAgentEventStream` query (`StreamEventsData['query']`). With the default `false`,
  `stream_deltas: false` is sent and delta frames are ignored with no delta preview buffer allocated;
  setting `true` sends `stream_deltas: true` and retains the existing bounded delta-preview buffering.
- **Structured `ApiError` preservation:** `OmnaraApiError` now preserves SDK `ApiError.issues`
  (`AgentConfigErrorIssue { path, message, line?, column? }`, verified against
  `sdk.gen-h0DJOX-c.d.ts`), `currentDigest`, and `retryAfterMs` (including `ApiError.fromBody`
  `current_digest`/`issues` and `ApiError.fromResponse` `Retry-After` handling); every field is redacted
  before exposure, issues are bounded to 20 entries with paths ≤256 and messages ≤512 chars, digest ≤256
  chars, 1-based line/column integers are retained, bounded issue/digest detail is appended to the
  normalized error message when present, 401/409 re-wrapping keeps the fields, and non-`ApiError`
  normalization is unchanged.
- **SDK drift test (`tests/sdk-drift.test.ts`):** pins installed `@omnara/sdk` `0.1.67` to the
  `package.json` dependency, asserts the required exports (`ApiError`, `AgentEventStreamError`,
  `openAgentEventStream`, `createOmnaraClient`, `startDeviceAuth`, `pollDeviceAuthToken`,
  `OMNARA_CLI_OAUTH_CLIENT_ID`, `MAX_MEMORY_FILE_BYTES`, `FILE_DIGEST_HEADER`, `sdk`, `schemas`, etc.)
  and required `sdk.*` methods (agents, events/turns, backlog, tokens, config, trace, machine pools,
  usage, profiles, memory, artifacts) exist and are callable, pins verified `.d.ts` snippets, and fails
  cleanly on version/export/method drift.

### Changed

- **Wake signal rename and opt-in tool failures:** the wake kind/event `turn_error` is renamed to
  `tool_result_failed` everywhere (`NOTIFY_EVENTS`, watch parameter/schema/status/signal line/render,
  tests, docs, pins); `notifyEvents: ["turn_error"]` is rejected by the strict allowed-list schema enum
  (its invalid-arguments error lists `tool_result_failed`) and the `notifyEvents` parameter description
  notes that the former `turn_error` value was renamed to `tool_result_failed`. Default `notifyEvents` is now `model_output`, `interaction`, `stream_error` (not all four):
  `tool_result_failed` is opt-in only and wakes for durable `tool_result` outcomes accepted by the SDK
  `ToolCallOutcome` type: `failed`, `denied`, or `canceled` (`succeeded` never wakes), so recovered
  `web_fetch` 403/denied/canceled failures never wake by default. Terminal `model_output` stop reasons
  (`end_turn`, `refusal`, `content_filter`, `error`), `interaction`, `stream_error`,
  `includeIntermediateToolUse`, latest-baseline, acknowledgement-watermark/exact-delivered-set
  semantics, and the `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` tag are preserved.
- **Tightened `omnara_watch_agent` docs/descriptions:** the tool description and `notifyEvents` parameter
  now state upfront that by default notify wakes only on terminal `model_output` answers, interactions,
  and stream errors; intermediate `tool_use` steps and recovered tool failures do not wake unless opted
  in with `includeIntermediateToolUse` or `notifyEvents: ["tool_result_failed"]`. README/plan/token
  pins updated.
- **Permissions fail-closed and expanded to 21 tools:** `ask-destructive` now explicitly enumerates
  every shipped tool/action; `ask` is returned only for `omnara_archive_agent`,
  `omnara_memory_stores(delete)`, `omnara_memory_files(delete)`, and **`omnara_tokens(revoke)`**, plus
  unknown/unlisted `omnara_*` tools or actions (previously fail-open `allow`). `omnara_agent_backlog`
  requires no approval for `list` and allows mutations in `ask-destructive` (asks in `ask-mutating`);
  `omnara_tokens` allows `list` (concurrency-safe) and asks for `revoke` in `ask-destructive` and
  `ask-mutating`; existing reads/collaboration tools keep their prior decisions with zero regressions
  (`ask-mutating` keeps the stricter matrix, `ask-all` asks all, `allow-all` allows all, non-omnara
  pass-through). Destructive approval warnings/guidance now cover token revoke and archive/delete.
- **Config/docs/bookkeeping:** `package.json`/`package-lock.json` `0.7.0`; README version/status lines
  state that `v0.7.0` is the current release whose tag is created on `main` at merge (not created on this
  branch); README also carries the 21-tool table/permission cells/wake docs/config table/error/sdk
  drift/out-of-scope notes, immutable tags `v0.6.0 @ 37a7394`, `v0.5.1 @ 26e8b90`, `v0.5.0 @ e9ef0d4`,
  `v0.4.0 @ 1a97fdb`, `v0.3.0 @ 1c8ba53`, `v0.2.2 @ efe0d9f`, `v0.2.1 @ f3f63a4`, `v0.2.0 @ a4b76c7`,
  `v0.1.0 @ 4b00de5`; `VERSIONING.md` adds the `0.7.0` minor ruling and `v0.6.0 @ 37a7394` immutable
  tag (tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`); plan records v0.6.0 released/tagged at
  squash merge `37a7394d60b9bf423dd526a2dc0ccb6a21e2c7d6`, the v0.7.0 release log, and the permanent
  `omnara_tool_calls`/`createCustomToolWorker` exclusion. Historical `[0.6.0]`–`[0.1.0]` entries remain
  intact (with the stale v0.6.0 pending-tag sentence corrected). `locale/en.json`/package description
  unchanged (272 characters, ≤2 sentences).

### Fixed

- **`revokePersonalAccessToken` dangling hint:** logout text and the revocation note now reference the
  shipped `omnara_tokens(action: "revoke")` tool (or the Omnara dashboard) instead of an unreachable SDK
  method name.
- **Secret exposure in new/token-adjacent outputs:** `omnara_tokens` never returns token values, and
  `ApiError` issues/currentDigest/retryAfterMs are redacted and bounded before exposure; watch
  `tool_result_failed` wakes never include tool payload bodies; backlog/token outputs are bounded by
  `maxResponseBytes`.
- **PR #26 fresh review round-1 fixes:** `omnara_agent_backlog(action: "list")` now rejects `inputId`
  (supported only by `move`/`promote`/`demote`/`cancel`) with accurate action-set error messages for every
  cross-action argument; the SDK drift guard recursively scans every `src/**/*.ts` file for
  `createCustomToolWorker`/`omnara_tool_calls`; the unreachable `turn_error` parser branch was removed in
  favor of strict schema rejection plus a rename note in the `notifyEvents` parameter description; the dead
  `isWakeNotifyOptIn` helper was removed
  (`src/permissions.ts` is clean under `tsc --noEmit --noUnusedLocals --noUnusedParameters`; other
  pre-existing unused-symbol warnings remain outside this release); generic non-`ApiError` `retryAfterMs` values are
  sanitized through `sanitizeRetryAfterMs` (NaN/Infinity/negative dropped); and README release wording now
  states the `v0.7.0` tag is created on `main` at merge (consistent with this entry's post-merge tag note).
  Token totals recomputed from the `notifyEvents` description change: **27,061/6,774** (old 26,997/6,758;
  `omnara_watch_agent` 771/3,082; Timeline/watch/wait 1,504).

- **PR #26 scoped re-review round-2 fixes:** cross-action `omnara_agent_backlog` rejection messages are now
  message-pinned in `tests/tools-agent-backlog.test.ts` (`inputId` on list, `position` on
  list/promote/demote/cancel, `anchorInputId` on list/promote/demote plus the move anchor rules,
  `cancelOpenInteractions` on list/move/demote/cancel, `cursor` on move/promote/demote, `limit` on
  move/promote/cancel plus the list range check, missing/whitespace `inputId`, whitespace `agentId`, and
  schema/bogus-action cases); the CHANGELOG `noUnusedLocals` claim is qualified to the `src/permissions.ts`
  baseline; and the duplicated `### Fixed` heading is merged into one section (docs-parity pins one `### Fixed`
  heading and the qualified wording). Tokens remain **27,061/6,774**; descriptions 272/272; tests **775 across
  29 files**.

### Removed

- No tools or config options were removed. The legacy `turn_error` `notifyEvents` value is no longer
  accepted (renamed to `tool_result_failed`, listed under Changed). `omnara_tool_calls` /
  `createCustomToolWorker` are explicitly recorded as permanently out of scope and not added.

### Verification

- Full suite **775 tests across 29 files** (new `tests/sdk-drift.test.ts`, `tests/tools-agent-backlog.test.ts`,
  `tests/tools-tokens.test.ts`); `rm -rf dist && npm run verify` green (typecheck main + scripts clean,
  build clean, vitest, `npm pack --dry-run` **137 files**, `dsh-omnara-0.7.0.tgz`); committed `dist/**`
  rebuilt (**128 tracked LF files**, dist-freshness green); **Total: 27,061 serialized chars → 6,774
  estimated tokens** (old round-0 26,997/6,758; v0.6.0 23,187/5,805; `omnara_agent_backlog` 539/2,155,
  `omnara_tokens` 207/827, `omnara_send_message` 440/1,759, `omnara_watch_agent` 771/3,082; family
  Backlog & tokens 746, Projects & agents 2,352, Timeline/watch/wait 1,504); descriptions 272/272; YAML parsing existing
  `.github/workflows/*.yml`/docs/ci/cordis unchanged; `.github/**`, `docs/DETAIL.md`,
  `docs/superpowers/specs/**`, `docs/ci/**` untouched; no `node:fs`/`child_process`/http beyond SDK; no
  timers/streams/loopback at apply; pnpm-without-npm proof repeated on `/tmp/nonpm-bin` node+pnpm only
  (`npm: NOT FOUND`, `tsc: NOT FOUND`, node 24.24.0, pnpm 12.30.1): tarball `dsh-omnara-0.7.0.tgz`
  (137 files) installed as `+ dsh-omnara 0.7.0`, lifecycle `[]`; rc5 consumer
  (`@deepseek-ai/cordis@4.1.0`, `@deepseek-ai/schemastery@3.19.0`, `@deepseek-ai/dsh-*@0.2.2-rc.5`) and
  rc4 consumer (`@deepseek-ai/cordis@4.2.1`, `@deepseek-ai/schemastery@3.20.1`,
  `@deepseek-ai/dsh-*@0.3.0-rc.4`) both report exports `["Config","apply","inject","name"]`,
  `import.meta.resolve('dsh-omnara')` → installed `dist/index.js`, and `pnpm peers check` →
  `No peer dependency issues found` (clean/peer-clean). Scratch probes **106/106 killed, 0 survivors**
  (details in the plan v0.7.0 log); tags `v0.1.0`–`v0.6.0` untouched, no `v0.7.0` tag, no push/PR, no
  npm publish; remaining live checks stay UNVERIFIED.

## [0.6.0] - 2026-12-25

Minor wake-bridge and watch-baseline release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it
adds a new watch input (`includeIntermediateToolUse`), changes wake filtering and wire behavior
(model_output wakes default to terminal stop reasons; intermediate `tool_use`/`max_tokens` are
filtered), and changes watch start cursor/acknowledgement behavior (latest saved-event baseline
lookup plus delivered timeline/wait acknowledgement watermarks), so it is **`0.6.0`** (not `0.5.2`;
patch is reserved for changes that do not change schemas or wire behavior). Motivated by a
maintainer live Fish Pocket v0.5.0 report: (1) event `#2122` (`[tool call run_command ...]`) with
`stop_reason: "tool_use"` woke `dsh` mid-turn and flooded chat with
`[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` messages while `atlas` was still working, and (2) after
`dsh` processed events `#2122` and `#2125`, the wake bridge still fired stale duplicate wakes for
those already-seen sequences. Package and lockfile versions moved to `0.6.0`; `v0.6.0` was released/tagged on `main` at squash
merge `37a7394` (tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`); earlier tags `v0.5.1` (`26e8b90`,
tag object `ae37d3ec094d9c928bc47dc871a772f7b96868d8`) through `v0.1.0` (`4b00de5`) remain immutable;
not published to npm (npm publish remains manual pending explicit maintainer sign-off).

### Added

- **Opt-in intermediate wake steps:** `omnara_watch_agent(action: "start")` accepts optional
  `includeIntermediateToolUse: true` (strict boolean, start-only, requires `notify` other than
  `off`; default false). It re-enables `model_output` wakes for `stop_reason: "tool_use"` steps
  only; `max_tokens`, missing, empty, and unknown stop reasons still never wake. `WakeStatus`
  exposes the flag only when enabled and retains `acknowledgedSequence`.
- **Watch acknowledgement API:** `WakeBridge.acknowledgeSavedEvents(agentId, sequences)` records
  each delivered durable sequence as `saved:${agentId}:${N}` in the bounded dedupe map, adds it to
  a bounded exact `delivered` set (FIFO eviction at `dedupeLimit`; read in `handleSignal`) signal
  suppression and carried into a rebuilt arm across pause rearm), advances the active arm's
  `acknowledgedSequence = max(current, N)` for status/replay bookkeeping, and drops **only queued
  durable signals whose exact sequence was delivered in that call** while preserving unread lower
  pending sequences and ephemeral `interaction`/`stream_error` signals; it cancels the debounce
  timer and resets overflow counters when pending becomes empty, and is a no-op for absent arms,
  wrong agent IDs, or malformed sequences.

### Changed

- **Default watch baseline (no historical replay):** `omnara_watch_agent(action: "start")`
  without `afterSequence` resolves the agent's current latest saved-event sequence with one bounded
  `listEvents` lookup (`before_sequence: 0`, `limit: 1`, verified against the SDK contract) and uses
  it as the SSE resume cursor (`after_sequence`/`Last-Event-ID`) plus the wake arm's historical
  `baselineSequence`/`acknowledgedSequence` baseline; starting a watch never replays old historical
  events. `StreamHub.startWatch` distinguishes a caller override via `explicitAfterSequence`:
  watch.ts passes `explicitAfterSequence: afterSequence !== undefined`, so an internally resolved
  baseline on restart still carries retained buffered undelivered events for wait continuity (no
  gap) and clamps `lastSavedSequence` to `max(resolved baseline, retained ring max)` so a lower
  baseline cannot let server replay duplicate ring/wait entries, while an explicit caller
  `afterSequence` starts clean, discards the retained ring, and can deliberately replay. If the
  latest lookup fails, `start` fails closed with a clear error before opening a stream or arming a
  wake and never silently falls back to history.
- **Default `model_output` stop-reason filtering:** wake only on terminal/attention-needed stop
  reasons `end_turn`, `refusal`, `content_filter`, and `error`; `tool_use` and `max_tokens` are
  skipped by default, and missing, empty, unknown, or unexpected stop reasons never wake (strict
  whitelist). `interaction`, `turn_error`, and `stream_error` keep waking immediately and
  `notifyEvents` filtering is retained; the `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` tag is
  unchanged. `WakeStatus`/watch renders expose the terminal-filter behavior and opt-in flag.
- **Delivered-event acknowledgement hooks:** `omnara_read_timeline` (only durable events actually
  delivered in `result.events` for `events`, `turn_events`, and `event`; turns summaries alone do
  not) and `omnara_wait_for_update` (only delivered `result.events`; no acknowledgement on timeout
  or empty events) record exact delivered sequences, advance the active arm's `acknowledgedSequence`
  and bounded `delivered` set, and drop only pending durable signals whose exact sequence was
  delivered for the matching `agentId`; sparse single-event, backward-page, pop-front-capped
  `turn_events`, and budget subsets keep unread lower pending wakes. Future durable signals at or
  below the arm's historical `baselineSequence` are dropped before dedupe, rate-limit, or wake
  evaluation; replayed delivered sequences stay suppressed by saved dedupe keys and by the exact
  bounded `delivered` set (read in `handleSignal` and carried across pause rearm). Wrong-agent,
  unread, dropped, limited, or cursor-only events never advance/ack; an absent arm is a no-op.
  `WakeStatus` exposes `baselineSequence` alongside `acknowledgedSequence` and
  `includeIntermediateToolUse`; a paused rearm preserves omitted narrowed `notifyEvents` and
  `includeIntermediateToolUse` (while unpaused config mismatches still reject), and preserves the
  acknowledged/baseline dedupe watermark and delivered set across the pause. Implicit-baseline
  restart clamps `lastSavedSequence` to the carried ring max so replay cannot duplicate entries.
- **Docs/version:** README `Version: v0.6.0 — current release (tagged on main)` with immutable
  earlier tags `v0.5.1 @ 26e8b90`, `v0.5.0 @ e9ef0d4`, `v0.4.0 @ 1a97fdb`, `v0.3.0 @ 1c8ba53`,
  `v0.2.2 @ efe0d9f`, `v0.2.1 @ f3f63a4`, `v0.2.0 @ a4b76c7`, `v0.1.0 @ 4b00de5`; README wake
  bridge/tool/timeline/wait docs carry the stop-reason matrix, opt-in, latest baseline,
  acknowledgement/dedupe, and new token totals; `VERSIONING.md` adds `v0.5.1 @ 26e8b90` to the
  immutable tag list and records the `0.6.0` minor ruling; plan records v0.5.1 released/tagged at
  merge `26e8b902360153cb6975389c2204c091a9cc7556` (tag object
  `ae37d3ec094d9c928bc47dc871a772f7b96868d8`; PR #22/#24/#23) and the v0.6.0 log. Known limits keep
  the live Fish Pocket v0.5.0 observation truthful while remaining live rendering/API/iPhone checks
  and real provider tokenizer counts stay UNVERIFIED. Historical `[0.5.1]`–`[0.1.0]` entries below
  are unchanged.

### Fixed

- **Intermediate `tool_use` wake spam:** default `model_output` wakes now fire only on terminal stop
  reasons (`end_turn`, `refusal`, `content_filter`, `error`); `stop_reason: "tool_use"` steps
  (such as event `#2122`) no longer wake `dsh` mid-turn unless `includeIntermediateToolUse: true`
  explicitly opts in; `max_tokens`, missing, and unknown reasons stay suppressed.
- **Stale duplicate wakes after already-read events:** delivering saved events through
  `omnara_read_timeline` or `omnara_wait_for_update` now records `saved:${agentId}:${N}` dedupe keys
  and the exact delivered set, advances `acknowledgedSequence` for status/replay bookkeeping, drops
  only queued durable signals whose exact delivered sequence was acknowledged, cancels the debounce
  timer when pending becomes empty (clearing overflow counters), and suppresses historical
  `sequence <= baselineSequence` plus replayed delivered duplicates before rate-limit or wake
  without dropping unread sparse-view lower sequences. Starting a watch without `afterSequence`
  starts at the current latest saved-event baseline instead of replaying history, so old events such
  as `#2122`/`#2125` cannot re-wake a fresh arm; an implicit-baseline restart still carries retained
  buffered undelivered events for wait continuity while explicit `afterSequence` starts clean.

### Verification

- Version ruling: `0.6.0` minor per `VERSIONING.md` pre-1.0 rules (new watch option
  `includeIntermediateToolUse`, changed wake filtering/wire behavior, watch baseline and
  acknowledgement behavior); patch stays reserved for changes that do not change schemas/wire
  behavior; `1.0.0` remains gated on full live checks.
- Full suite **747 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main +
  scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.6.0.tgz`);
  committed `dist/**` rebuilt (**120 tracked LF files**, dist-freshness green); tokens moved from
  **22,759 serialized chars → 5,698 estimated tokens** to **23,187 serialized chars → 5,805 estimated tokens** (`omnara_watch_agent` 686/2,744; family Timeline/watch/wait 1,419); descriptions unchanged **272/272** (272 chars/≤2 sentences); `locale/en.json` unchanged;
  docs-parity/scaffold/tool-prompt-budget pins updated; YAML parsing of existing
  `.github/workflows/*.yml`, `docs/ci/cordis` unchanged; `.github/**`, `docs/DETAIL.md`,
  `docs/superpowers/specs/**`, and `docs/ci/**` untouched; no `node:fs`/`child_process`/http beyond
  SDK; no timers/streams/loopback added at apply; pnpm-without-npm proof on Node 24.24.0 / pnpm
  12.30.1 with `npm`/`tsc` NOT FOUND (`+ dsh-omnara 0.6.0`, lifecycle `[]`, rc5/rc4 consumers
  exports/resolve + `pnpm peers check` clean); probes killed all targeted mutants; tags
  `v0.1.0`–`v0.5.1` intact, no `v0.6.0` tag, no push/PR/npm publish; live Fish Pocket re-verification,
  remaining live rendering/API/iPhone checks, and real tokenizer counts remain UNVERIFIED.

## [0.5.1] - 2026-12-25

Docs/CI bookkeeping patch per [`VERSIONING.md`](VERSIONING.md) (patch ruling unchanged): no tool,
schema, wire, rendered-text, or model-description changes; tokens stay
**22,759 serialized chars → 5,698 estimated tokens**, descriptions stay 272 chars/2 sentences
(272/272), and the package and lockfile versions move to `0.5.1`. Motivated by a maintainer report from the v0.5.0 GitHub Actions
release run: `Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced
to run on Node.js 24: actions/checkout@v4, actions/setup-node@v4, actions/upload-artifact@v4.`
API-verified current stable majors all run on Node 24 (`actions/checkout@v7`, `actions/setup-node@v7`,
`actions/upload-artifact@v7`, `pnpm/action-setup@v6`; `actions/upload-artifact@v5` and
`pnpm/action-setup@v4` still target Node 20). Tagged `v0.5.1` on `main`; earlier tags `v0.5.0`
(`e9ef0d4`) through `v0.1.0` (`4b00de5`) remain immutable; not published to npm (npm publish remains
manual pending explicit maintainer sign-off).

### Fixed

- **GitHub Actions Node 20 deprecation warnings in the proposed templates:** `docs/ci/proposed-ci.yml`
  now pins `actions/checkout@v7` and `actions/setup-node@v7` (for the Node 22/24 `verify` matrix and
  the Node 22 `pnpm-without-npm` smoke job) plus `pnpm/action-setup@v6` (version `12.30.1`), and
  `docs/ci/proposed-release.yml` now pins `actions/checkout@v7`, `actions/setup-node@v7` (Node 22,
  `npm` cache), and `actions/upload-artifact@v7`; v7 action inputs (`node-version`, `cache: npm`,
  `name`/`path`/`if-no-files-found`/`retention-days`, pnpm `version`) were verified against the
  v7/v6 action metadata. All existing v0.5.0 upgrades are preserved (`git diff --exit-code` freshness,
  `pnpm-without-npm` rc5/rc4 consumers with `pnpm peers check` and export check in `$RUNNER_TEMP`,
  release tag/version guard, duplicate `Pack dry-run` removed, least-privilege `contents: read`, no
  publish/secrets/scripts refs). The proposed templates eliminate the Node 20 deprecation warnings
  when applied; the maintainer-installed `.github/workflows/{ci,release}.yml` remain older @v4 copies
  until copied.

### Changed

- **Docs/version:** `docs/ci/README.md` documents the Node-24 action majors (`actions/checkout@v7`,
  `actions/setup-node@v7`, `actions/upload-artifact@v7`, `pnpm/action-setup@v6`), the
  maintainer-installed older @v4 copies, and copy-ready commands
  (`cp docs/ci/proposed-ci.yml .github/workflows/ci.yml`,
  `cp docs/ci/proposed-release.yml .github/workflows/release.yml`); README `Version: v0.5.1 — current
  release (tagged on main)` with immutable earlier tags `v0.5.0 @ e9ef0d4`, `v0.4.0 @ 1a97fdb`,
  `v0.3.0 @ 1c8ba53`, `v0.2.2 @ efe0d9f`, `v0.2.1 @ f3f63a4`, `v0.2.0 @ a4b76c7`, `v0.1.0 @ 4b00de5`
  and an honest CI note (installed workflows older @v4; the proposed Node-24 upgrades eliminate the
  warnings when applied; copy commands); `VERSIONING.md` adds `v0.5.0 @ e9ef0d4` to the immutable tag
  list (patch ruling unchanged); `package.json`/`package-lock.json` version `0.5.1` with no
  dependency/engines/peers/dev-pin drift; plan records v0.5.0 released/tagged at merge `e9ef0d4` (tag
  object `d2bb5675`, PR #19 squash) and the v0.5.1 patch log. Historical `[0.5.0]`–`[0.1.0]` entries
  below are unchanged.

### Verification

- Full suite **715 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main +
  scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.5.1.tgz`);
  committed `dist/**` unchanged (**120 tracked LF files**, dist-freshness green); tokens unchanged
  **22,759 chars / 5,698 estimated tokens**; descriptions 272/272; all YAML files (`cordis.patch.yml`,
  `docs/ci/proposed-{ci,release}.yml`, `.github/workflows/{ci,release}.yml`) parse cleanly and inline
  CI/release shell blocks pass `bash -n`; `.github/**` unchanged vs `e9ef0d4`; `v0.1.0`–`v0.5.0` tags
  intact, no `v0.5.1` tag/no push/PR; 42/42 probes killed, 0 survivors. The proposed templates eliminate
  the GitHub Actions Node 20 deprecation warnings when copied into `.github/workflows/`.

## [0.5.0] - 2026-12-25

Readable-events minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: it adds/changes
tool inputs and output schemas (`view: "event"`, required `sequence`, optional `includeReasoning`,
optional `reasoning`, additive interactions omitted counts), changes rendered text and wire behavior
(reasoning separated from answer `text` in event projection and wait/wake summaries, full
single-event renders, compact multi-event hints, `maxEventsPerRead` hard cap `500`, `30,000 ms`
read/mutation timeouts), so it is **`0.5.0`** (not `0.4.1`; patch is reserved for changes that do
not change schemas or wire behavior). Motivated by a maintainer live Fish Pocket v0.4.0 observation:
a `dsh` agent tried to read `atlas`'s finished final answer (`model_output` event `#1875`) and could
see only ~400 chars of `atlas`'s internal `reasoning` scratchpad — verified root causes were (1)
`projectBlocks` concatenated `reasoning` right before `text` with no label and (2) every event was
rendered through `previewLine` with a 400-char single-line preview even for a single event. Tagged
`v0.5.0` on `main` (the `v0.4.0` tag at `1a97fdb`/tag object `b6ee3d44`, `v0.3.0` tag at `1c8ba53`,
`v0.2.2` tag at `efe0d9f`, `v0.2.1` tag at `f3f63a4`, `v0.2.0` tag at `a4b76c7`, and `v0.1.0` tag at
`4b00de5` remain immutable); not yet published to npm (npm publish remains manual pending explicit
maintainer sign-off).

### Fixed

- **Reasoning no longer crowds out or masquerades as the answer:** `projectBlocks`/`projectAgentEvent`
  order `text` (and `error`) blocks first with real newlines preserved, omit internal `reasoning`
  blocks by default, and collect reasoning separately (redacted, byte-bounded) exposed only via
  `includeReasoning: true` as an optional `reasoning` field rendered under `Reasoning (internal
  scratchpad):`; reasoning-only events return empty `text` by default. The same projection feeds
  `omnara_wait_for_update` and wake-bridge summaries, so waits/wakes always carry the real answer
  `text`, never scratchpad reasoning.
- **Full single replies are no longer crushed to 400 chars or flattened to one line:** `view: "event"`
  reads one durable event in full via sequence pagination (`after_sequence: seq - 1` / `before_sequence:
  1` for sequence 0, `limit: 1`, exact-sequence verification, typed `omnara_not_found` error), and
  single-event reads (`view: "event"`, `limit: 1`, single settled wait) render full text with real
  newlines/Markdown bounded by `maxEventTextBytes` (65,536 B) rather than a 400-char preview or the
  4,096-char multi-item list budget; `truncated: true` is set only when a single event actually
  exceeds `maxEventTextBytes`/`maxResponseBytes`. Multi-event lists/turns stay compact with
  `previewLine` plus `Read full event with omnara_read_timeline(view: "event", sequence: <N>)`.
- **Interactions no longer silently drop bounded form items:** lists/forms/resolutions beyond 20
  context items, questions, options, or answers expose additive `omittedContext`/`omittedQuestions`/
  `omittedOptions`/`omittedAnswers` counts and `(N more ... omitted)` render markers.
- **Review round 1 budget/cursor honesty fixes:** `capTimelineResult` and `trimToBudget` now fit/trim supplemental `reasoning` first (dropping it before touching answer `text`), binary-search actual canonical JSON bytes (escape-heavy `\u0001`/newline text no longer wipes the answer), mark `truncated: true` whenever answer or reasoning is cut, preserve non-stale forward/backward cursors when items are dropped, keep reasoning-heavy events/turn_events/turns instead of returning empty pages, and preserve the server `nextBeforeTurnSequence` when all turns drop; `capResolveResult` preserves/increments `omittedAnswers`/`omittedContext`/`omittedQuestions`/`omittedOptions` while trimming; interaction renders report total hidden context/question/answer counts and emit option markers for resolved/canceled rows; string previews/render caps/wake snippets slice on code-point boundaries (no lone surrogates); `view: "event"` returns an error instead of an empty page when `maxResponseBytes` cannot fit one event. Durable watch ring/delta retention is capped at `RETAINED_EVENT_CAP = 200` (`min(maxEventsPerRead, 200)`), keeping reads up to 500 page size without multiplying per-watch memory.
- **Review round 2 backward-cursor and render honesty fixes:** when `maxResponseBytes` drops every event on a backward (`beforeSequence`/`turn_events`) page, `nextBeforeSequence` now retries the same window (`context.beforeSequence` when explicit, `lastSequence + 1` for a newest-page read with no `beforeSequence`, `null` stays `null`) instead of falling below the dropped page and skipping it; forward all-dropped `afterSequence` behavior is unchanged (`firstDropped.sequence - 1`). No-fit event renders (`events: []` with `truncated`/`hasMore`) now say `No events fit within maxResponseBytes; raise maxResponseBytes to read them.` and suppress the no-progress `More results:`/`Older events:` cursor hints (hints remain when events render). Truncation footers are neutral about which limit applied (`[truncated] Event content truncated to fit the per-event or response byte limit.` for single events; `Event content truncated to fit the per-event or response byte limit.` for lists/turns; `Output truncated by maxResponseBytes.` stays budget-specific).
- **Review round 3 render honesty, CI-template, and live-CI fixes:** wait renders now use the neutral `Event content truncated to fit the per-event or response byte limit.` footer (no stale per-event-only claim when `maxResponseBytes` shrinks an event); no-fit event renders no longer append the generic `Output truncated; narrow the read with limit or a sequence cursor.` sentence alongside `No events fit within maxResponseBytes; raise maxResponseBytes to read them.`; and the forward partial-drop cursor test now covers a 3-event page keeping 2 events (`[10,11]`, `nextAfterSequence: 11`). Maintainer-installed `.github/workflows/ci.yml` (PR #20 `073d635`) and `.github/workflows/release.yml` (PR #21 `8859958`) are now present on `main` and merged via `origin/main` `8859958`; live GitHub Actions CI (Node 22 + 24) passed **672/673** tests, with the sole failure the obsolete docs-parity assertion expecting `.github/workflows` to be absent, fixed by allowing maintainer-installed workflows and validating installed YAMLs without requiring equality to `docs/ci`. Staged `docs/ci/proposed-ci.yml`/`proposed-release.yml` now carry newer v0.5.0 upgrades: `git diff --exit-code` dist/lock freshness after `npm run verify`, a fast pnpm-without-npm smoke job (pnpm/action-setup `12.30.1`, temp node/pnpm bin with `npm` hidden, packed tarball + `0.2.2-rc.5`/`0.3.0-rc.4` consumer `pnpm peers check` and `Config`/`apply`/`inject`/`name` export check in `$RUNNER_TEMP`), early release tag/version guard failing tag pushes unless `GITHUB_REF_NAME` matches `v<package.json version>` (manual `workflow_dispatch` skipped), and removal of the duplicate `Pack dry-run` step; pushing tag `v0.5.0` triggers packaging only (no npm publish; manual maintainer sign-off remains). `cordis.patch.yml`, `docs/ci/proposed-{ci,release}.yml`, and `.github/workflows/{ci,release}.yml` all parse cleanly (`.github/**` untouched on this branch). Tests now **714 across 26 files**; tokens unchanged **22,759/5,698**; descriptions 272/272.
- **Watch/wait instead of bash sleep/polling:** `omnara_launch_agent` and `omnara_send_message`
  renders now print `Next: call omnara_watch_agent(action: "start", agentId: "<id>", notify:
  "followup") to wake on reply, or omnara_wait_for_update if watching — do not sleep/poll with bash.`
  and their descriptions prefer watch/notify + wait over bash sleep/polling.

### Added

- **`omnara_read_timeline(view: "event", sequence: <N>, includeReasoning?: boolean)`:** returns one
  full durable event in `events` (strict schema with optional `reasoning`), rejects incompatible view
  arguments (`afterSequence`/`beforeSequence`/`beforeTurnSequence`/`turnId`/`limit`) and rejects
  `sequence` on other views before credentials/network, and preserves real newlines/Markdown.
- **`includeReasoning` on timeline reads:** optional labeled reasoning separated from answer `text`
  (`Reasoning (internal scratchpad):` in renders) with strict schema negative tests; redaction runs
  before slicing/truncation everywhere.
- **Full single-event rendering:** `events.length === 1`, `view: "event"`, and single settled wait
  replies render full durable text up to `maxEventTextBytes`, including >12,000-char Markdown/emoji
  replies, while multi-event summaries stay within `maxRenderTextChars`; compact rows include the
  full-event hint.

### Changed

- **Limits audit against Omnara OpenAPI 3.1.2 / `dsh-doc`:** `maxEventsPerRead` hard cap raised
  `200` → `500` in config and timeline/artifact list tools (default stays `50`; `maxResponseBytes`
  remains `131,072`); shared `READ_TIMEOUT_MS`/`MUTATION_TIMEOUT_MS` raised `15,000`/`20,000` ms →
  `30,000 ms` so SDK retries/`Retry-After` can complete; `maxRenderTextChars` (4,096) applies only
  to compact multi-item summaries and `/omnara` command listings while single-event full reads use
  `maxEventTextBytes` (65,536 B). Spot-on limits unchanged (`defaultWaitTimeoutMs` 30,000,
  `maxActiveStreams` 8, `streamIdleTtlMs` 900,000, `maxPendingLogins` 5/max 20, `notifyDebounceMs`
  1,500, `maxAutoWakesPerHour` 30/max 1,000, `WAKE_DEDUPE_LIMIT` 512, `MAX_WAKE_SNIPPET_CHARS` 200,
  `MAX_TOKEN_NAME_LENGTH` 64, `MAX_STORE_NAME_CHARS` 64, `MAX_MEMORY_FILE_BYTES` 10 MiB,
  `MAX_IDEMPOTENCY_KEY_LENGTH` 255, `MAX_WAIT_TIMEOUT_MS` 120,000, `maxPollWaitMs` 30,000).
- **Model-facing descriptions/tokens:** new `view: "event"`/`sequence`/`includeReasoning` timeline
  parameters and watch/wait guidance in `omnara_launch_agent`/`omnara_send_message` descriptions moved
  the projected total from **22,251 serialized chars → 5,571 estimated tokens** to **22,759
  serialized chars → 5,698 estimated tokens** (Projects & agents 2,214; Timeline, watch & wait 1,312;
  other families unchanged); `locale/en.json`/`package.json` descriptions stay 272 chars/2 sentences
  and dual engines/peers/dev pins are unchanged.
- **Docs/version:** README `Version: v0.5.0 — current release (tagged on main)` with immutable earlier
  tags `v0.4.0 @ 1a97fdb`, `v0.3.0 @ 1c8ba53`, `v0.2.2 @ efe0d9f`, `v0.2.1 @ f3f63a4`, `v0.2.0 @
  a4b76c7`, `v0.1.0 @ 4b00de5`; VERSIONING immutable tag list adds `v0.4.0 @ 1a97fdb` and the 0.5.0
  minor ruling; plan records v0.4.0 released/tagged at merge `1a97fdb` (tag object `b6ee3d44`) and a
  v0.5.0 release log; historical entries below are unchanged.

### Verification

- Full suite **714 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main +
  scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.5.0.tgz`);
  committed `dist/**` rebuilt (**120 tracked LF files**, dist-freshness green); tokens **22,759
  chars / 5,698 estimated tokens**; descriptions 272 chars/2 sentences; all YAML files
  (`cordis.patch.yml`, `docs/ci/proposed-{ci,release}.yml`, `.github/workflows/{ci,release}.yml`)
  parse cleanly and inline CI/release shell blocks pass `bash -n`; `.github/**` unchanged vs
  `origin/main` `8859958`.
- pnpm-without-npm install proof repeated on the `dsh-omnara-0.5.0.tgz` tarball (Node 24.24.0 /
  pnpm 12.30.1 with `npm`/`tsc` NOT FOUND): `+ dsh-omnara 0.5.0`, no prepare/build scripts,
  `import('dsh-omnara')` exports `["Config","apply","inject","name"]`, `import.meta.resolve` →
  installed `dist/index.js`, and `pnpm peers check` clean for both `0.2.2-rc.5` and `0.3.0-rc.4`
  consumers (peer-clean); probes kill all new regressions; tags `v0.1.0`–`v0.4.0` untouched, no
  `v0.5.0` tag/no push/PR. Remaining live Fish Pocket reasoning-crowding re-verification, mobile
  layout, rendered Plugin Manager/tool/interaction cards, and Markdown-link rendering remain
  UNVERIFIED.

## [0.4.0] - 2026-12-25

Fish Pocket UX minor release per [`VERSIONING.md`](VERSIONING.md) pre-1.0 rules: new command options and rendered text (`/omnara projects`, `/omnara use <projectId> [orgId]`, `/omnara use clear`, active scope source in `/omnara status`), additive tool output schema changes (`previewFallback` on artifact/memory read results and additive `scope` on `omnara_auth_status`), and wire-behavior changes (sole-org/sole-project auto-selection, in-memory session scope defaults, and the new default `permissionMode: ask-destructive`) require a **minor** bump to `0.4.0` (not `0.3.1`; a patch release is reserved for changes that do not change schemas or wire behavior). Motivated by maintainer live Fish Pocket checks on `dsh 0.2.2-rc.5` with `v0.3.0`: login → poll worked, the `notes` memory store and live `pan` timeline were readable, but (1) org/project defaults failed with `No Omnara project ID was provided` unless a separate config existed, (2) an uploaded `dsh-omnara-plan.md` returned metadata-only `application/octet-stream`, and (3) a stale plan line still said the v0.3.0 tag was pending. Tagged `v0.4.0` on `main` (the `v0.3.0` tag at `1c8ba53`, `v0.2.2` tag at `efe0d9f`, `v0.2.1` tag at `f3f63a4`, `v0.2.0` tag at `a4b76c7`, and `v0.1.0` tag at `4b00de5` remain immutable); not yet published to npm (npm publish remains manual pending explicit maintainer sign-off).

### Added

- **Sole-org + sole-project auto-selection and scope precedence:** `resolveScope` now resolves an explicit tool argument > in-memory `/omnara use` session default > `cordis.patch.yml` (`defaultOrgId`/`defaultProjectId`) > auto-selected sole visible organization AND sole visible project. Multiple visible orgs/projects fail with an actionable typed error that lists every visible `{ id, name }` pair and asks for `orgId`/`projectId` or the config default (never guesses); zero visible gives a clear error. Org-key credentials that receive `403` on `/me` get a clear actionable message requiring `orgId`/`defaultOrgId`/`/omnara use <projectId> <orgId>` instead of a generic crash/failure. All discovery is bounded and abort-safe with redacted errors.
- **`/omnara projects`:** requires auth (clear sign-in hint) and lists visible organizations + projects (`{ orgId, name }` / `{ projectId, name }`), marking the active default org/project and its source (`session` / `config` / `auto` / `unset`); handles `/me` 403 cleanly (uses an active configured org if present and explains the restriction), bounded/redacted, zero fs I/O, zero ask-gate calls, zero model tokens.
- **`/omnara use <projectId> [orgId]` and `/omnara use clear`:** resolves the org from explicit arg > active default > sole visible org > bounded matching-project scan, validates the org + project live against Omnara before saving, then stores an in-memory `OmnaraService` session default (`setSessionScope`/`getSessionScope`/`clearSessionScope`). Persists across turns during the host session; cleared on `/omnara logout`, `/omnara use clear`, and fiber dispose. The sole persistent config remains `$DSH_HOME/profiles/<name>/cordis.patch.yml` (no separate config file, no `node:fs`); invalid/unknown/ambiguous IDs error with no state change and never print PAT/secrets.
- **Active scope source in `/omnara status` and `omnara_auth_status`:** shows `Scope: org <id|unset> (source: <session|config|auto|unset>), project <id|unset> (source: <session|config|auto|unset>).` Additive optional `scope` object added to the strict `omnara_auth_status` output schema; degrades gracefully to `unset` when unauthenticated or a lookup fails. `/omnara` hint/help updated to `status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | logout | watches`.
- **Safe UTF-8 text preview fallback for `application/octet-stream` text files:** `omnara_memory_files` and `omnara_artifact` reads now return a bounded, redacted `Text preview (extension fallback)` with `previewFallback: "extension_utf8"` (strict schema, optional field) ONLY when content type is `application/octet-stream` or empty AND the path/filename ends in a known text extension (`.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.ts`, `.js`, `.mjs`, `.py`, `.csv`, `.tsv`, `.xml`, `.toml`, `.html`, `.css`, `.sh`, `.sql`, case-insensitive) AND the decoded bytes contain zero NUL bytes and valid strict UTF-8. NUL bytes, invalid UTF-8, unknown extensions, and other content types remain metadata + digest only; existing text/JSON previews are unchanged; zero fs.

### Changed
- **Login Markdown link + bare fallback and real sign-in copy:** because a live Fish Pocket report showed a bare URL still not rendering as a clickable link, `/omnara login` and `omnara_login_start` now emit `[Approve Omnara login](<verificationUriComplete>)` (no trailing punctuation after `)`) followed immediately by the bare `verificationUriComplete` URL on the next line as plain-text fallback, then the bare `verificationUri` fallback and isolated `userCode` on their own lines; all warnings/poll hints/approval/CLI/revocation notes stay bounded/redacted with no `deviceCode`/PAT and no `child_process`/`client.js`/timers/streams/loopback. Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line and remaining live mobile/linkify/UI checks remain UNVERIFIED. Sign-in help copy (`SIGN_IN_HELP_LINE`, auth/login/poll copy, README, plan) now leads with `/omnara login` → approve in browser → `/omnara poll` (works with tool approvals disabled because the default `ask-destructive` mode allows login tools) and lists `OMNARA_TOKEN` in `dsh` credentials only as a secondary fallback; `permissionMode: allow-all` is no longer presented as a login prerequisite and remains only as destructive archive/delete workaround guidance for approvals-disabled chat apps.

- **New default `permissionMode: ask-destructive`:** default `permissionMode` changed `'ask-mutating'` → `'ask-destructive'`; the enum is now `ask-destructive | ask-mutating | ask-all | allow-all` with default `ask-destructive`. Under `ask-destructive` the gate asks ONLY for `omnara_archive_agent`, `omnara_memory_stores(action: "delete")`, and `omnara_memory_files(action: "delete")`; every other Omnara action — including `omnara_logout`, `omnara_login_start`, `omnara_login_poll`, `omnara_launch_agent`, `omnara_send_message`, `omnara_cancel_agent`, `omnara_watch_agent` (status/start/stop and any `notify`), `omnara_interactions` list/resolve, `omnara_artifact`, memory store/file create/update/write, and all reads — is allowed so normal collaboration runs smoothly in approvals-disabled chat clients. Explicit `ask-mutating` keeps its stricter existing matrix; `ask-all` asks for every Omnara tool; `allow-all` allows all; non-Omnara tools always pass through. **Fish Pocket UX honesty:** chat clients like Fish Pocket may have no interactive approval prompt UI, so `ask-destructive` fails closed on archive and permanent delete while letting normal collaboration run; when a user genuinely wants to archive/delete in an approvals-disabled chat app, enable approvals or temporarily set `permissionMode: allow-all` in `cordis.patch.yml` (never silently bypass; revert after). Archive/delete refusal `reason`/`displayReason` now include that actionable guidance and the default-mode note.
- **Tool descriptions updated for the new default:** `omnara_memory_stores`/`omnara_memory_files` descriptions now say deletes ask in the default `ask-destructive` mode while other mutations ask in `ask-mutating` mode. Model-facing token totals move from **20,929 serialized chars → 5,239 estimated tokens** to **22,251 serialized chars → 5,571 estimated tokens** (19 tools; review round 1 also updated the shared `orgId`/`projectId` copy to mention the `/omnara use` session default; `omnara_memory_stores` 442/1,765, `omnara_memory_files` 476/1,901, family Memory 918).
- **Concise package/locale descriptions:** `locale/en.json` `meta.description` shortened from 3,092 chars to a crisp 2-sentence 272-char description; `package.json` description updated to the same tight 2-sentence 272-char copy (from 139 chars); `package-lock.json` root has no description field, so only its version metadata moved (`0.4.0`, no dependency drift). `docs/DETAIL.md` remains the single-image line; full docs stay in `README.md`.
- **Config/docs policy:** README adds a copy-paste `cordis.patch.yml` snippet (`defaultOrgId`, `defaultProjectId`, `permissionMode: ask-destructive` with a commented `permissionMode: allow-all` archive/delete workaround), documents scope precedence, sole-config-file policy (no separate custom config; zero `node:fs`), `/omnara projects`/`use`/status scope source, octet-stream fallback, and updated permission matrix/known limits with truthful Fish Pocket live checks (maintainer live v0.3.0 login→poll, `notes` store read, live `pan` timeline read) while remaining live API/SSE/iPhone/UI/cards checks stay UNVERIFIED.

### Fixed
- **Status footer noise:** `formatAuthStatusText` (shared by `/omnara status` and `omnara_auth_status` render) now prints the `Sign-in help:` footer only when `authenticated === false` (unauthenticated/config-missing/error states); authenticated user and org-key status renders no longer show the sign-in help footer. Pending logins metadata still renders when present.

- **Stale v0.3.0 pending-tag plan wording corrected:** the plan now records v0.3.0 released/tagged at merge `1c8ba5328d2e3eceffd89da3f72754a150d6ff57` (tag object `198d1a21b89e66c77c2aeed094f239a0c8dc88f8`) and v0.4.0 as current release pending controller tag; historical v0.1.0–v0.3.0 release notes remain intact.

- **Review round 1 fixes:** F1 login approval links now go through `safeApprovalUri` (trimmed/non-empty `<= 2048` chars, reject control/whitespace, require parseable `https:`, percent-encode `(`/`)` as `%28`/`%29` in the Markdown target; unsafe URIs omit Markdown/bare lines with a safe unavailable note and never inject newlines/controls). F2 `/omnara use` consults `hasMore` so truncated bounded scans report a bounded-scan/`not found within the first N projects scanned` error instead of false "not visible" (and "not visible" only when scan completes). F3 multi-org `/omnara use` scans continue past per-org failures, report the user-visible `Organization project listing failed for: <orgIds>.`, `Bounded project scan truncated for: ...`, and `Only the first N of M organizations were checked to stay bounded.` caveats, and disclose bounded scans on success. F4 shared model-facing `orgId`/`projectId` copy now mentions the `/omnara use` session default (tokens moved further to 22,251/5,571); F5 org-key 403 `/omnara projects` fetches the active org projects once and reuses the result (including transient errors). Stage 1: boundary-straddling PAT fallback tests, bounded-cap tests (5 project pages, 20 orgs, 10 org scan), all 17 extension lower/upper + near-miss tests, and known-limits wording corrected to note the Fish Pocket bare URL still did not linkify and Markdown-link rendering remains UNVERIFIED. Verification: full suite **670 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, pack **129 files**, `dsh-omnara-0.4.0.tgz`); committed `dist/**` 120 tracked LF files; tokens 22,251/5,571. Probes: 60/60 prior probes re-run killed + 18/18 new review-round probes (R01–R18) killed = **78/78 killed, 0 survivors** at head `7df7f719690468d993defbec2569f431f0c57fc3` (baseline green; final docs-only probe-ledger commit follows).

- **Review round 2 fixes:** `safeUserCode` now strictly validates untrusted device `userCode` (trimmed length 1–64, `/^[A-Za-z0-9-]+$/u`, rejects newlines/whitespace/script/overlong), `startLoginFlow` sanitizes it defensively next to `redactSecrets`, and `formatLoginStartText` renders a safe `Code unavailable: the Omnara server returned an unsafe user code. Run /omnara login again.` line without echoing raw values (safe codes remain isolated bare lines). Expanded `UNSAFE_URI_CHARS` to reject C0/C1 controls, Unicode line separators (U+2028/U+2029), non-breaking space (U+00A0), and BOM (U+FEFF); README safe-URI wording updated accordingly. Replaced non-existent internal-symbol doc references with the real user-visible strings (`Organization project listing failed for: <orgIds>.`, `Bounded project scan truncated for: ...`, `Only the first N of M organizations were checked to stay bounded.`); docs-parity pins updated to the actual implementation strings. Descriptions stay 272 chars/2 sentences; tokens unchanged **22,251/5,571**. Verification: full suite **673 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, pack **129 files**, `dsh-omnara-0.4.0.tgz`); committed `dist/**` 120 tracked LF files. Probes: reran 78 prior probes (P01–P60 + R01–R18) plus 6 new round-2 probes (R19–R24) = **84/84 killed, 0 survivors** at head `ba6aa3a2b2570733103af800bbd7976da1f4a784` (baseline green; final docs-only probe-ledger commit follows).

- **Review round 3 fix (test-only):** pinned documented `safeUserCode` trim behavior with `omnara_login_start` tests (`'  ABCD-EFGH  '` → result/rendered isolated `ABCD-EFGH` with no `Code unavailable`; spaces-only/padded-unsafe codes → safe `Code unavailable` fallback with no raw echo). No source change; dist unchanged (120 tracked LF files); tokens unchanged **22,251/5,571**. Verification: full suite **673 tests across 26 files**; `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, pack **129 files**, `dsh-omnara-0.4.0.tgz`); committed `dist/**` unchanged 120 tracked LF files. Probes: reran all 84 prior probes (P01–P60 + R01–R24) plus new C01 `safeUserCode` trim removal = **85/85 killed, 0 survivors** at head `831ee9f046aeafa829f25fd59d4af649487a0a03` (baseline green; final docs-only probe-ledger commit follows).

### Verification

- Full suite: **673 tests across 26 files** (new exhaustive 4-mode permission matrix incl. all 19 tools/actions and archive/delete refusal guidance; scope precedence/auto-selection/ambiguity/zero/403 tests; `/omnara projects`/`use`/status scope/session clear tests; octet-stream fallback NUL/UTF-8/extension/schema/artifact parity tests; auth status scope schema tests; concise description cap tests; updated docs-parity/scaffold/token pins); `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.4.0.tgz`); committed `dist/**` rebuilt (120 tracked LF files, dist-freshness green); tokens 22,251/5,571; `v0.3.0`, `v0.2.2`, `v0.2.1`, `v0.2.0`, and `v0.1.0` tags intact; no push/PR/npm publish.
- pnpm-without-npm proof repeated on Node 24.24.0 / pnpm 12.30.1 with `npm`/`tsc` NOT FOUND for the `dsh-omnara-0.4.0.tgz` tarball: `+ dsh-omnara 0.4.0`, no prepare/build scripts, `import('dsh-omnara')` exports `Config`, `apply`, `inject`, `name`, `import.meta.resolve` points at installed `dist/index.js`, and `pnpm peers check` reports `No peer dependency issues found` for both `0.2.2-rc.5` (cordis 4.1.0/schemastery 3.19.0) and `0.3.0-rc.4` (cordis 4.2.1/schemastery 3.20.1) consumers.
- Probes: scratch git clone `/tmp/probe-v040` at head `2578f834c529800238b642ee044ef3b69f76e057` (baseline green across 12 targeted test files); **60/60 killed, 0 survivors** — P01 2, P02 3, P03 2, P04 1, P05 1, P06 1, P07 1, P08 2, P09 1, P10 4, P11 7, P12 1, P13 3, P14 1, P15 7, P16 6, P17 5, P18 4, P19 2, P20 2, P21 2, P22 4, P23 2, P24 2, P25 3, P26 2, P27 2, P28 2, P29 1, P30 1, P31 2, P32 2, P33 3, P34 5, P35 1, P36 1, P37 1, P38 5, P39 1, P40 2, P41 4, P42 3, P43 1, P44 1, P45 1, P46 1, P47 2, P48 4, P49 3, P50 3, P51 2, P52 3, P53 1, P54 2, P55 1, P56 1, P57 1, P58 1, P59 1, P60 1 (P01–P05 sole-org/sole-project auto-select and ambiguity/guess/id-name lists; P06–P09 session precedence and logout/dispose clearing; P10 `/me` 403; P11–P16 `/omnara projects`/`use`/status scope source/redaction; P17 footer shown when authenticated; P18 sign-in copy leading with `permissionMode: allow-all`; P19–P21 login Markdown link/bare fallback/trailing punctuation; P22–P29 fallback extension/NUL/strict-UTF-8/marker/schema/filename hint/content type; P30–P35 ask-destructive matrix/default/ask-mutating/refusal guidance; P36–P43 README snippet/plan stale wording/version/tag/VERSIONING/locale/package description/CHANGELOG default-change pins; P44–P47 fs import/prepack/pretest/dist drift; P48–P51 engines/cordis/dev/lock drift; P52–P60 command hint/README scope/footer/fallback/Fish Pocket checks/status help hidden unauth/VERSIONING ruling/token total)..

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

- Full suite: **613 tests across 26 files** (new `/omnara poll` selection/mapping/abort/single-flight/redaction tests, `pendingLogins` store/schema/render tests, sign-in hint copy tests, and updated docs-parity/scaffold pins); `rm -rf dist && npm run verify` green (typecheck main + scripts clean, build clean, vitest, `npm pack --dry-run` **129 files**, `dsh-omnara-0.3.0.tgz`); committed `dist/**` rebuilt and matches HEAD (120 tracked LF files); tokens unchanged 20,929/5,239; `v0.2.2`, `v0.2.1`, `v0.2.0`, and `v0.1.0` release notes below are unchanged.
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
