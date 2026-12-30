# Versioning Policy

`dsh-omnara` follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (`MAJOR.MINOR.PATCH`)
for the package version in `package.json`, git tags, and the `CHANGELOG.md` headings. This file records
the rules maintainers and release engineering follow; it is repo-only and is not packed into the npm
tarball.

## Pre-1.0 rules (`0.y.z`)

While the major version is `0`, the public surface is still settling:

- **Minor (`0.y.0`)** — new tools, new options, or any change to tool inputs/outputs, permission
  classifications, rendered text, config schema, or package metadata that could affect a host. Breaking
  changes are allowed in a minor release before `1.0.0`, but they must be listed under `Changed` in
  `CHANGELOG.md`.
- **Patch (`0.y.z`)** — backwards-compatible fixes only (docs, bug fixes, bounded-text/redaction fixes)
  that do not change tool schemas, permission decisions, or wire behavior.
- Version bumps happen **once**, in the final release PR for that version (Batch 9 / PR-13 for `0.2.0`),
  so `main` never claims an unreleased tag: work in progress stays under `## [Unreleased]` in
  `CHANGELOG.md` and `package.json` keeps the last released version until the release PR bumps it. The
  pre-1.0 policy is unchanged: `0.3.0` is a **minor** release (not `0.2.3`) because adding `pendingLogins`
  to `omnara_auth_status`'s `output.schema` changes tool outputs and `/omnara poll` adds a new command
  option/rendered text. Likewise `0.4.0` is a **minor** release (not `0.3.1`) because it adds new command
  options/rendered text (`/omnara projects`, `/omnara use`, `/omnara use clear`, `/omnara status` scope
  source), changes the tool output schema (`previewFallback` on artifact/memory read results and additive
  `scope` on `omnara_auth_status`), and changes wire behavior (sole-org/sole-project auto-selection, session
  scope defaults, and the new default `permissionMode: ask-destructive`); a patch release stays reserved
  for changes that do not change schemas or wire behavior. Likewise `0.5.0` is a **minor** release (not `0.4.1`) because it adds/changes tool inputs and output schemas (`view: "event"`, required `sequence`,
  optional `includeReasoning`, optional `reasoning`, additive interactions omitted counts
  `omittedContext`/`omittedQuestions`/`omittedOptions`/`omittedAnswers`), changes rendered text (full
  single-event renders bounded by `maxEventTextBytes`, compact multi-event previews with full-event
  hints, watch/wait next-step guidance) and wire behavior (reasoning separated from answer `text` in
  event projection and wait/wake summaries, `maxEventsPerRead` hard cap `500`, `30,000 ms` read/mutation
  tool timeouts), so it is **`0.5.0`**; `1.0.0` still waits on the full live checks listed below.
  Likewise `0.5.1` is a **patch** release (not `0.6.0`) because it only updates the staged CI/release
  workflow templates to Node-24 action majors and release bookkeeping, with no tool schema, permission,
  rendered-text, or wire-behavior change. Likewise `0.6.0` is a **minor** release (not `0.5.2`)
  because it adds a new watch input (`includeIntermediateToolUse`), changes wake filtering and wire
  behavior (default `model_output` wakes only on terminal stop reasons `end_turn`/`refusal`/
  `content_filter`/`error`, filtering intermediate `tool_use` and `max_tokens` unless opted in), and
  changes watch start cursor and acknowledgement behavior (latest saved-event baseline lookup and
  `acknowledgedSequence` delivery watermarks from timeline/wait), so it is **`0.6.0`**; a patch release stays
  reserved for changes that do not change tool schemas or wire behavior. Likewise `0.7.0` is a **minor** release (not `0.6.1`) because it adds tools/actions/options (`omnara_agent_backlog`, `omnara_tokens`,
  `omnara_send_message` `scheduledFor`/`cancelOpenInteractions`, `streamDeltas` config), changes wake
  signal kind/filtering and default `notifyEvents` (`turn_error` → `tool_result_failed`; tool-result
  failures are opt-in), changes permission classification (unknown/unlisted tools/actions fail closed to
  `ask`; token revoke asks in `ask-destructive`), and changes error/rendered text (`ApiError`
  `issues`/`currentDigest`/`retryAfterMs` preservation/redaction and tightened watch copy), so it is
  **`0.7.0`**; `1.0.0` still waits on the full live checks listed below.
  Likewise `0.8.0` is a **minor** release (not `0.7.1`) because it adds config/trace/usage
  capabilities, new tools/actions/options (`omnara_agent_config`, `omnara_usage`,
  `omnara_launch_agent` `config`/`configSource`/`tools`/`budgets`/`initialInput`,
  `omnara_read_timeline` `view: "trace"`, list/get/resources/interactions options, and UI-only
  `/omnara agents`/`/omnara archive <agentId>` slash commands), and changes tool output schemas and
  rendered text, so it is **`0.8.0`**; the verified `@omnara/sdk@0.1.67` limitation keeps
  `media_ref`/`artifactIds` forwarding out of scope until SDK support, and `1.0.0` still waits on the
  full live checks listed below.
  Likewise `0.9.0` is a **minor** release (not `0.8.1`) because it consolidates slash-command surface
  changes across B2a/B2b/B7 (new `/omnara agents` flags and cursor/next-page hints, host-side
  `/omnara unwatch` (`service.stopWatch`), `/omnara interactions`, declarative `OMNARA_SUBCOMMANDS`
  registry, `/omnara help [command]` rendering, compact non-echoing unknown-subcommand errors, and
  rewritten help notes —
  command inputs/outputs/rendered text change), the B1 first-turn prompt-token trim (`36,578/9,154` →
  `32,077/8,027`), the B3 extended manual live-smoke/checklist/hardened `B4_MEDIA_REF_GATE` docs and
  gate (repo-only), and the B6 localized Plugin Manager metadata (`locale/es.json`, `locale/zh.json`;
  package metadata that could affect a host), so it is **`0.9.0`**; B4 `media_ref`/artifact write
  support remains blocked on `@omnara/sdk@0.1.67` (missing `media_ref` and list/upload/delete artifact
  endpoints), and `1.0.0` still waits on the full live checks listed below.
  Likewise `0.9.1` is a **patch** release (not `0.9.2`/`0.10.0`): the three dogfooding changes are
  correctness bug fixes that restore documented/expected behavior rather than new surface — the stale
  `pendingInteraction` flag now clears accurately when interactions resolve or turns progress instead of
  printing `Open interaction pending: …` with zero open interactions; a stream stall/reconnect (`Agent
  event stream stalled`) now emits the existing `stream_error` wake (never dropped by a stop inside the
  debounce window) with the existing `afterSequence` catch-up hint plus the retained buffered-tail
  count; and wake preview snippets trim on a word/sentence boundary with an explicit `…` instead of
  cutting mid-word. This patch does change rendered watch/wake copy (restored pending-note behavior,
  the `stream_error` scope/retained-buffered-count/catch-up hint, and boundary-trimmed previews) and
  adds optional internal `WakeSignal` fields; under the pre-1.0 rule that names rendered text as a
  minor trigger, this is treated as bug-fix restoration of documented behavior rather than a new
  surface, and the controller/Pan may reclassify to a minor release before merge if they read that
  clause as absolute. It adds no new tools, actions, inputs, outputs, options, config keys, permission
  classification changes, or wire-protocol changes, so the branch keeps the **`0.9.1`** bump; B4
  remains blocked on `@omnara/sdk@0.1.67`, and `1.0.0` still waits on the full live checks listed
  below.
  Likewise `0.9.2` is a **patch** release (not `0.9.3`/`0.10.0`): the two v0.9.1 live-repro fixes are
  correctness/presentation consistency fixes for retained snapshots — `StreamHub.status()` and wait
  results now report `connectionState: "stopped"` for retained snapshots instead of `"not_started"`
  (reserved for agents in neither live nor retained state; errored states stay `"error"` until
  stopped), and `/omnara watches` groups active, retained stopped, and errored snapshots under
  `Omnara watches (<N active, <M retained>):` (appending `, <E> errored` only when errored exist, e.g.
  `Omnara watches (0 active, 1 retained, 1 errored):`) with `Active:`,
  `Retained snapshots (no open stream or auto-wake):`, and `Errored watches (no open stream; last stream errored):` groups, `active`/`retained`/`errored` row
  labels, explicit no-open-stream/no-auto-wake plus last-stream-errored honesty notes, matching
  status/stop/wait render suffixes, and help note
  (`retained: no stream/auto-wake; errored: last error.`). This patch does change rendered
  watch/command text (the stopped-snapshot/errored suffixes, the `/omnara watches`
  active/retained/errored grouping/summary, and the watches help note); under the pre-1.0 rule that
  names rendered text as a minor trigger, this is treated as bug-fix restoration of documented
  behavior rather than a new surface, and the controller/Pan may reclassify to a minor release before
  merge if they read that clause as absolute. It adds no new tools, actions, inputs, outputs, options,
  config keys, permission classification changes, or wire-protocol changes, so the branch keeps the
  **`0.9.2`** bump; B4 remains blocked on `@omnara/sdk@0.1.67`, and `1.0.0` still waits on the full
  live checks listed below.
  Likewise `0.10.0` is a **minor** release (not `0.9.3`/`1.0.0`) because it adds a new opt-in config
  key `allowArchiveWithoutAsk` (archive-only under `permissionMode: ask-destructive`; user-only), makes
  **9 config fields `.volatile()` live** (`allowArchiveWithoutAsk`, `permissionMode`, `defaultOrgId`,
  `defaultProjectId`, `streamDeltas`, `maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`,
  `maxAutoWakesPerHour`, read via `.get()` helpers by Host consumers with plain-value-safe fallbacks;
  the 12 patch-only fields are unchanged), and adds a new browser client export/surface — the `dsh-web`
  Plugin Manager Configure page bundle `dist/ui/client.js` exported as `./client` with
  `dsh.client: { platform: "web", immediately: true, inject: ["@deepseek-ai/dsh-client-ui-plugin-manager"] }`
  and `en`/`es`/`zh` dictionaries — so under the pre-1.0 clauses for new options, config schema, and
  package metadata that could affect a host this is a minor release. It adds no new tools (still 23),
  no tool input/output schema or wire-protocol changes, and no prompt-token change (`32,077`/`8,027`);
  `1.0.0` still waits on the full live checks listed below, and B4 remains blocked on
  `@omnara/sdk@0.1.67` (missing `media_ref` and list/upload/delete artifact endpoints).
  Likewise `0.11.0` is a **minor** release (not `0.10.1`/`1.0.0`) because it adds new tool parameters/actions
  (`omnara_watch_agent` `forget?: boolean` on `stop` and new `prune_retained`; opt-in `watch` on
  `omnara_send_message`/`omnara_launch_agent`), new `/omnara` flags (`unwatch <agentId> [--forget]`,
  `watches [--prune]`), and relaxes parameter validation (`includeSubagents: true` accepted as a no-op
  with `parentAgentId`), while adding **no new tools** (still 23) and changing tool input/output
  schemas/additive fields (`forget`, `prune_retained`, `watch`, `watchStarted`/`watchNotify`/
  `watchArmedNotify`/`watchAlreadyActive`/`watchBaselineSequence`/`watchSkipped`/`watchHint`); the
  local retained cleanup removes only local snapshots (server history untouched), the 9 `.volatile()`
  live config fields and `allowArchiveWithoutAsk` are unchanged from `0.10.0`, and the user-only
  boundary stays intact. `1.0.0` still waits on the full live checks listed below, and B4 remains
  blocked on `@omnara/sdk@0.1.67`.
  Likewise `0.12.0` is a **minor** release (not `0.11.1`/`1.0.0`) because it adds **two new tools**
  (`omnara_agent_profiles` agent-profile CRUD plus its `createAgentConfig` compile prerequisite, and
  read-only `omnara_skills`) taking the shipped surface from **23 → 25 tools** (the first release since
  `v0.9.0` with new tools), adds new tool input/output schemas and permission classifications, and
  records a captain-approved **narrow admin-boundary override**; the 9 `.volatile()` live config fields,
  `allowArchiveWithoutAsk`, the `dsh-web` Configure UI, retained watch cleanup/opt-in `watch`/
  `includeSubagents` behavior, and the user-only config boundary are unchanged from
  `v0.10.0`/`v0.11.0`. `1.0.0` still waits on the full live checks listed below, and B4 remains blocked
  on `@omnara/sdk@0.1.67`.
  Likewise `0.12.1` is a **patch** release (not `0.13.0`/`1.0.0`): it is a backwards-compatible
  `dsh-web` Configure bundle fix plus docs/release sync — `plugins.bundle.config` renders the 9 live
  config fields inline on `Plugins → dsh-omnara` while `plugins.row.config` is retained, the
  `dsh.client.immediately` stage-one flag is removed (it throws under
  `@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation), `dsh.client.inject` is aligned to
  `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, and
  `@deepseek-ai/dsh-client-ui-plugin-manager`, the module `inject` adds `configForms`, and the page
  reports honest `schemaDecodeFailed`/`namespaceMismatch` diagnostics in `en`/`es`/`zh`. It adds no
  tools (still 25) and changes no tool input/output schemas, permission classifications, prompt tokens
  (`40,241` chars / `10,069` estimated tokens), or wire behavior; `1.0.0` still waits on the full live
  checks listed below, and B4 remains blocked on `@omnara/sdk@0.1.67`.
  Likewise `0.12.2` is a **patch** release (not `0.13.0`/`1.0.0`): it is three backwards-compatible
  wake-bridge fixes plus docs/release sync — `flushArm()` records every delivered durable
  `model_output`/`tool_result_failed` sequence in the arm's bounded `delivered` set (only after a
  successful `inject`/`followup`/`steer`), so re-arming an existing armed watch carries those sequences
  across and never re-wakes an already-delivered durable sequence (a stop drops the arm's dedupe state,
  so stop + start relies on the start's `baselineSequence` = latest saved sequence; an explicit earlier
  `afterSequence` replays and can re-wake), recoverable `stream_error` signals dedupe by
  `(agentID, reconnectEpoch)` alone so retries
  with a different `afterSequence`/`bufferedEvents` collapse to one wake (terminal `stream_error` keys
  keep the per-cursor error scope), and the wake notice gains a redacted bounded `source.summary`
  (`Omnara · <shortAgentId> · <kind>`) plus a preview-first header that puts the event kind and bounded
  snippet inside the first ~100–120 characters while `WAKE_UNTRUSTED_TAG` stays verbatim on line 1; the
  preview always describes the whole delivered batch and its kind label agrees with `source.summary`,
  and when `maxRenderTextChars` is too small to fit even a zero-shown render the `truncateText`
  fallback leads with the tag, the untrusted-data warning, the `Read full detail:` cursor,
  `Events: N (0 shown)` and the hidden-events cursor line instead (dropping the preview and per-event
  lines) so no later content can push that prefix out; below that prefix (~285 characters with a
  30-character agent id) `truncateText` still cuts its tail with `[truncated]`. It
  adds no tools (still 25), keeps `DEFAULT_NOTIFY_EVENTS` (`model_output`, `interaction`,
  `stream_error`), and changes no tool input/output schemas, config fields, permission
  classifications, prompt tokens (`40,241` chars / `10,069` estimated tokens), or wire behavior;
  `1.0.0` still waits on the full live checks listed below, and B4 remains blocked on
  `@omnara/sdk@0.1.67`.
  Likewise `0.13.0` is a **minor** release (not `0.12.3`/`1.0.0`): it adds **one new tool**,
  `omnara_cron_triggers`, with the six SDK-exact actions (`list`, `get`, `create`, `update`, `delete`,
  `run`), moving the shipped surface **25 → 26 tools** under a **narrow captain-approved
  admin-boundary override for project-scoped `cron-triggers` only**, superseding the v0.12.0 record's
  `cron` line for project-scoped `cron-triggers` only (org/RBAC/billing/budgets/
  webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls` remain out of scope); it
  adds the config key `allowCronDeleteWithoutAsk` (`LiveConfigValue<boolean>`, `default: false`,
  `.volatile()`, strict boolean, user-only, read live on every gate call), the matching Configure UI
  Advanced switch (**5 Core + 5 Advanced = 10 controls** in `en`/`es`/`zh`), and new permission
  classifications (`list`/`get` → `allow`/`allow`/`ask`; `create`/`update`/`run` → `allow`/`ask`/`ask`
  with a spend-cost `displayReason`; `delete` → `ask`/`ask`/`ask` with `isDestructiveAction = true` and
  `CRON_DELETE_APPROVALS_GUIDANCE`, while `DESTRUCTIVE_APPROVALS_GUIDANCE` and `allowArchiveWithoutAsk`
  are unchanged). First-turn prompt tokens move to `42,712` chars / `10,687` estimated tokens across 9
  families (new `Cron triggers` family 618; `omnara_cron_triggers` 2,471 chars / 618 tokens, description
  170 chars / 1 sentence); `/omnara help` stays `4,031` chars (`OMNARA_COMMAND_USAGE` untouched);
  `1.0.0` still waits on the full live checks listed below, and B4 remains blocked on
  `@omnara/sdk@0.1.67`.
  Likewise `0.14.0` is a **minor** release (not `0.13.1`/`1.0.0`): it extends the existing
  `omnara_cron_triggers` tool (still **26 tools**; no new tool) so `create`/`update` accept
  `type: 'integration'` targets (`integrationId` matching `^itg_[a-z2-7]{26}$` plus a plain-object
  `settings`, serialized max 65,536 bytes) under a **narrow captain-approved boundary override for
  integration-target cron writes inside `omnara_cron_triggers`** (integrations CRUD, OAuth, GitHub App
  setup, credentials, subscriptions, and webhooks remain permanently out of scope; no
  `omnara_integrations` tool is added), fixes surrogate-safe truncation in `omnara_skills` previews
  (`sliceCharsSafe` at the three preview sites; emoji/4-byte boundary), and hardens own `__proto__`
  key handling (`setOwn` in `redactDeep`/`normalizeForJson`/`redactJsonValue`/`redactValue`) so the
  65,536-byte integration `settings` cap measures the outbound JSON body. First-turn prompt tokens
  move to `42,775` chars / `10,703` estimated tokens across 9 families (`Cron triggers` family 634;
  `omnara_cron_triggers` 2,534 chars / 634 tokens, description 170 chars / 1 sentence; cron parameter
  copy updated: the new `settings` parameter plus 10 clarified pre-existing descriptions (`integrationId`, `messageTemplate`, `enabled`, `deliveryMode`, `sort`, `cronTriggerId`, `cron`, `timezone`, `name`, and `idempotencyKey`); `/omnara help` stays `4,031` chars (`OMNARA_COMMAND_USAGE` untouched); `1.0.0` still
  waits on the full live checks listed below, and B4 remains blocked on `@omnara/sdk@0.1.67`.
  Likewise `0.15.0` is a **minor** release (not `0.14.1`/`1.0.0`): it exposes `apiBaseUrl` and
  `issuerUrl` as editable fields in the `dsh-web` Configure page Advanced group (`5 Core + 7 Advanced =
  12` controls) with no new tool, command, permission classification, or prompt-token change (still 26
  tools; `42,775` chars / `10,703` estimated tokens; `/omnara help` `4,031` chars). The two URL fields
  become `.volatile()` schema fields (12 `.volatile()` live fields, 10 strictly patch-only fields) so
  `dsh-settings` exposes and writes them, but they remain **reload-applied**: `apply()` reads one
  boot-time plain-string snapshot, validates it with `assertSecureUrls`, and passes a frozen plain
  config downstream, so a saved change persists to `cordis.patch.yml` and takes effect only on the
  next reload (backend switching stays reload-gated; `src/client.ts`/`src/auth.ts` unchanged).
  `allowInsecureHttp` stays YAML-only. `1.0.0` still waits on the full live checks listed below, and B4
  remains blocked on `@omnara/sdk@0.1.67`.
  Likewise `0.15.1` is a **patch** release (not `0.16.0`/`1.0.0`): it updates the
  `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` parameter descriptions to state that
  `0` means the latest/newest page (fixing the omission that led models to page forward or
  binary-search instead of reading backward from the latest events), with zero
  runtime/schema/validation/behaviour change; first-turn prompt tokens move from `42,775` chars /
  `10,703` estimated tokens to `42,894` chars / `10,733` estimated tokens (`omnara_read_timeline`
  2,226 chars / 557 estimated tokens; `Timeline, watch & wait` family 1,511; still 26 tools);
  `/omnara help` stays `4,031` chars (`OMNARA_COMMAND_USAGE` untouched); `1.0.0` still waits on the
  full live checks listed below, and B4 remains blocked on `@omnara/sdk@0.1.67`.
  Likewise `0.16.0` is a **minor** release (not `0.15.2`/`1.0.0`) because it extends
  `omnara_read_timeline` with a new `view` value (`messages`), new optional filter inputs
  (`eventKinds`, `contains`), new additive output fields (scan metadata `latestOverallSequence`,
  `scannedEvents`, `scannedPages`, `partial`, `stopReason`), new rendered text (the filtered scan
  summary/`Filter:` line and the single-match full-text render), and new wire behavior (bounded
  client-side multi-page `listEvents`/`listTurnEvents` scans for filtered reads), while adding **no
  new tool** (still **26 → 26 tools**), no `/omnara` command change (`/omnara help` stays `4,031`
  chars) and no config or permission classification change (`omnara_read_timeline` stays allow/allow);
  unfiltered `events`/`turn_events` reads keep the single-request fast path. First-turn prompt tokens
  move from `42,894` chars / `10,733` estimated tokens to `43,368` chars / `10,851` estimated tokens
  (`omnara_read_timeline` 2,700 chars / 675 estimated tokens; `Timeline, watch & wait` family 1,629).
  `1.0.0` still waits on the full live checks listed below, and B4 remains blocked on
  `@omnara/sdk@0.1.67`.
  Likewise `0.17.0` is a **minor** release (not `0.16.2`/`1.0.0`) under the rule at
  `VERSIONING.md`:27 (a patch release stays reserved for changes that do not change schemas or wire
  behavior) and the `0.5.0` precedent: since `v0.16.0`, `omnara_list_agents` changes **wire
  behavior** (`include_archived: true` is sent when `activityState === 'archived'` and
  `includeArchived` is omitted; an explicit `includeArchived: false` is honored, never overridden;
  `/omnara agents --state archived` keeps `||`), changes the **model-facing tool schema** (the
  `activityState` description; `omnara_list_agents` 470 → 491 estimated tokens, `Projects & agents`
  family 3,999 → 4,020, total 43,368 → 43,452 across 26 tools), and changes **rendered output**
  (`archivedAt` rendered in the list line: folded into an `archived` state, or appended as an inline
  `· archived <timestamp>` suffix when the state is not `archived`; non-archived rows render
  byte-identical), while the README npm-latest/v0.16.0 tag/GitHub Release claims and the README
  `omnara_list_agents` bullet are corrected. There is **no new tool** (still **26 → 26 tools**), no
  permission-classification, config, slash-command, or new output-schema-field change (`/omnara help`
  stays `4,031` chars). First-turn prompt tokens are `43,452` chars / `10,872` estimated tokens
  (`omnara_list_agents` 1,963 chars / 491 estimated tokens; `Projects & agents` family 4,020).
  `1.0.0` still waits on the full live checks listed below, and B4 remains blocked on
  `@omnara/sdk@0.1.67`.
- **v0.13.0 config-key and UI-control record:** `allowCronDeleteWithoutAsk` is the 10th `.volatile()`
  live field of the 22-key Cordis config row and flips `omnara_cron_triggers(action: 'delete')` from
  `ask` to `allow` under `permissionMode: 'ask-destructive'`; under `ask-mutating`/`ask-all` it does
  not apply, and `allowArchiveWithoutAsk` stays archive-only. It is user-only configuration (no LLM
  tool or `/omnara` command path), and the `dsh-web` Configure page renders **5 Core + 5 Advanced = 10
  controls** with `allowCronDeleteWithoutAsk` as the fifth Advanced control.
- **v0.13.0 tag and publish policy note:** the bot does not publish: `0.13.0` is unpublished at PR time
  with no GitHub Release and no `v0.13.0` tag on this branch, and the annotated `v0.13.0` tag is
  applied on the release commit on `main` post-merge. Any npm publish remains manual maintainer
  dispatch (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- **v0.14.0 narrow captain-approved boundary override record:** the override covers `type: 'integration'`
  target writes inside `omnara_cron_triggers` `create`/`update` (`integrationId` plus plain-object
  `settings`, serialized max 65,536 bytes, `MAX_INTEGRATION_SETTINGS_BYTES`); `message_template` is
  omitted/rejected for integration targets, target type/ID stay immutable, and `idempotencyKey` stays
  rejected on `update`. integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope, and no `omnara_integrations` tool is added (still 26 tools).
- **v0.14.0 tag and publish policy note:** the bot does not publish: `0.14.0` is unpublished at PR time
  with no GitHub Release and no `v0.14.0` tag on this branch, and the annotated `v0.14.0` tag is
  applied on the release commit on `main` post-merge. `v0.13.0` stays immutable and tagged on `main`
  at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object
  `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub
  Release. Publish policy is unchanged: any npm publish remains manual maintainer dispatch
  (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- **v0.15.0 volatile-schema / reload-applied record:** `apiBaseUrl` and `issuerUrl` are `.volatile()`
  schema fields (the 11th and 12th of 12 `.volatile()` live fields; 10 fields remain strictly
  patch-only, including `allowInsecureHttp`). They are patch-writable through the `dsh-web` Configure
  page while still taking effect only on reload: `apply()` captures one boot-time plain-string snapshot
  with `readLiveConfigValue` and validates it with `assertSecureUrls`, so `src/client.ts` and
  `src/auth.ts` keep reading plain strings and backend switching stays reload-gated. The UI validates
  changed values as absolute `https:` URLs (userinfo accepted, matching `assertSecureUrl`) and leaves
  unchanged YAML loopback `http:` mocks alone; `allowInsecureHttp` remains YAML-only.
- **v0.15.0 tag and publish policy note:** the bot never publishes: `0.15.0` is unpublished at PR time
  with no GitHub Release and no `v0.15.0` tag on this branch, and the annotated `v0.15.0` tag is
  applied on the release commit on `main` post-merge. `v0.14.0` is immutable and tagged on `main` at
  `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object
  `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub
  Release. Publish policy is unchanged: any npm publish remains manual maintainer dispatch
  (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- **v0.15.1 timeline boundary description record:** `beforeSequence` and `beforeTurnSequence`
  descriptions in `src/tools/timeline.ts` now document `0 = latest/newest` (`pass 0 for latest` with
  `turn_events` also accepting omission for `beforeSequence`; `omit or pass 0 for newest turns` for
  `beforeTurnSequence`), matching `@omnara/sdk@0.1.67` (`listEvents` "Pass 0 for the latest events";
  `listTurnEvents` "Omit or pass 0 for the latest events in the turn"; `listTurns` "Omit or pass 0
  for the newest turns"). `parseNonNegativeSequence` accepts `0`, and the wire builders pass
  `before_sequence: 0` / `before_turn_sequence: 0` verbatim for the `events`, `turn_events`, and
  `turns` views; no runtime behavior changes. Server-side latest/newest semantics for `0` come from
  the SDK type docs and remain UNVERIFIED against `api.omnara.com`.
- **v0.15.1 tag and publish policy note:** the bot does not publish: `0.15.1` is unpublished at PR
  time with no GitHub Release and no `v0.15.1` tag on this branch, and the annotated `v0.15.1` tag is
  applied on the release commit on `main` post-merge. `v0.15.0` is immutable and tagged on `main` at
  `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object
  `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub
  Release. Publish policy is unchanged: any npm publish remains manual maintainer dispatch
  (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- **v0.16.0 secret-oracle and scan-bound record:** `contains` matching runs strictly after
  `projectAgentEvent()` (which redacts every surfaced field with `redactSecrets()`), so the needle is
  matched only against already-redacted projected `event.text` — and against `event.reasoning` only
  when `includeReasoning: true` — and raw SDK blocks are never matched; echoed `contains` values are
  redacted then clipped to 64 characters on a surrogate-safe boundary. Filtered reads are bounded by
  `MAX_SCAN_PAGES = 10`, `MAX_SCAN_EVENTS = 500`, `MAX_EVENTS_PER_SCAN_PAGE = 100`, `contains` 1–200
  trimmed characters, the shared `READ_TIMEOUT_MS` (`30_000` ms) deadline, and abort checks before
  and after every fetch; stop reasons are `limit_reached`, `end_of_log`, `scan_cap`, `timeout_budget`,
  `byte_budget`, and `cursor_stalled`. Unfiltered `events`/`turn_events` reads keep the single-request
  fast path.
- **v0.16.0 tag and publish policy note:** the bot does not publish: `0.16.0` is unpublished at PR
  time with no GitHub Release and no `v0.16.0` tag on this branch, and the annotated `v0.16.0` tag is
  applied on the release commit on `main` post-merge. `v0.15.1` is immutable and tagged on `main` at
  `a8304bf459de5d8cb4267f253618bdcb208e2507` (annotated tag object
  `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub
  Release. Publish policy is unchanged: any npm publish remains manual maintainer dispatch
  (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- **v0.17.0 tool-schema/wire and archived-list render record:** `renderAgentList` in
  `src/tools/agent-mappers.ts` folds `archivedAt` into the archived row state and appends an inline
  `· archived <timestamp>` suffix when `archivedAt` is present without an archived state
  (non-archived rows byte-identical; the 156-char render budget drops the tail while the archived row
  survives). `src/tools/agents-read.ts` defaults `include_archived: true` only when
  `activityState: "archived"` and `includeArchived` is omitted, never overriding an explicit `false`,
  and its `activityState` description states the rule precisely. README npm-latest/v0.16.0 tag/GitHub
  Release claims are corrected against the live facts (`v0.16.0` published 2026-12-30T06:18:20Z as
  `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets; annotated tag
  object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`). No `src/**` change in this release PR and
  `dist/**` stays untouched.
- **v0.17.0 tag and publish policy note:** the bot does not publish: `0.17.0` is unpublished at PR
  time with no GitHub Release, and the annotated `v0.17.0` tag is applied on the release commit on
  `main` post-merge. `v0.16.0` is immutable and tagged on `main` at `326be5f` (annotated tag object
  `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`), published to npm 2026-12-30T06:18:20Z as `latest`
  (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (no assets). `v0.15.1` is immutable
  and tagged on `main` at `a8304bf459de5d8cb4267f253618bdcb208e2507` (annotated tag object
  `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub
  Release. Publish policy is unchanged: any npm publish remains manual maintainer dispatch
  (`workflow_dispatch` OIDC trusted publishing) with explicit sign-off.
- `package.json` and `package-lock.json` move together; dependency pins only change when verified.
- **v0.12.0 captain-approved narrow admin-boundary override record:** the override covers only profiles CRUD
  (`omnara_agent_profiles`) plus its `createAgentConfig` compile prerequisite and the
  read-only skills surface first (`omnara_skills`; skill CRUD and grant mutations deferred out of scope); all other
  admin surfaces — org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/
  `omnara_tool_calls` — remain permanently out of scope. `budgets` are never sent; profile `delete` stays
  strictly `ask` in both approval modes and is never loosened by `allowArchiveWithoutAsk`; peer messaging
  is passed verbatim via `AgentConfigDefinition.agents` and never silently sets
  `all_project_agents: true`.

## Tags are immutable annotated tags

- Every release is an annotated git tag named `v<version>` (for example `v0.1.0`) created on the release
  commit on `main` by the maintainer after the release PR merges.
- Published tags are **immutable**: `v0.1.0` stays at commit `4b00de5` (the `v0.1.0` release merge on
  `main`, "Merge pull request #10 from mkarmona/fix/residuals-release"); `v0.2.0` stays at `a4b76c7`,
  `v0.2.1` stays at `f3f63a4`, `v0.2.2` stays at `efe0d9f`, `v0.3.0` stays at `1c8ba53` (the `v0.3.0`
  release merge on `main`, tag object `198d1a21b89e66c77c2aeed094f239a0c8dc88f8`), `v0.4.0` stays at `1a97fdb` (the
  `v0.4.0` release merge on `main`, tag object `b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2`), `v0.5.0` stays at `e9ef0d4` (the
  `v0.5.0` release merge on `main`, tag object `d2bb5675f89d35aea216c02d49ce1fc07b20d2fe`), `v0.5.1` stays at `26e8b90` (the
  `v0.5.1` release merge on `main`, tag object `ae37d3ec094d9c928bc47dc871a772f7b96868d8`), `v0.6.0` stays at `37a7394` (the
  `v0.6.0` release merge on `main`, tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`), `v0.7.0` stays at `fccf2a7` (the
  `v0.7.0` release merge on `main`, tag object `d10ae15c768e0bab1c14022a972e7b845452547c`), `v0.8.0` stays at `5e4b330` (the
  `v0.8.0` release merge on `main`, tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`), `v0.11.0` stays at `82a6ef81` (the
  `v0.11.0` release commit on `main`, tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`), `v0.10.0` stays at `a3c74347` (the
  `v0.10.0` release commit on `main`, tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`), `v0.9.2` stays at `3280884` (the
  `v0.9.2` release commit on `main`, tag object `3107978cb24684f2a240122f2330b3968f7a127e`), `v0.9.1` stays at `7f095a2` (the
  `v0.9.1` release merge on `main`, tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`), and `v0.9.0` stays at `628f271` (the
  `v0.9.0` release merge on `main`, tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`). Tags are never moved,
  deleted, retagged, or rewritten — a fix ships as a new version with a new tag.
- The current release is `0.12.0`; the `v0.12.0` tag is not created on this release branch (the controller applies the annotated `v0.12.0` tag on the release commit on `main` post-merge), and `0.12.0` is unpublished with no GitHub Release at PR time. `v0.11.0` is the previous release, tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`), and `0.11.0` is unpublished on npm at PR time. `v0.10.0` is tagged on `main` at `a3c7434704800bec28e2c7c57708caf761b0ed76` (tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`), and `0.10.0` is unpublished on npm at PR time. `v0.9.2` is tagged on `main` at `3280884` (release commit `3280884fd05fb6aee9ee1480a5832735ecef67d8`), annotated tag object `3107978cb24684f2a240122f2330b3968f7a127e`, and published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret; gitHead `3280884`, 151 files) with no GitHub Release; `v0.9.1` is tagged on `main` at `7f095a2` (merge commit `7f095a20a4d43ae8f8f31d0b559fb23c04e6b42d`), annotated tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`, and published to npm 2026-12-26T18:53:03Z the same way (gitHead `7f095a2`, 151 files, no GitHub Release); `v0.9.0` is released/tagged on `main` at `628f271` (merge commit `628f2710f7f6bb5da3ba9ef7b57d7e0cc9105602`), annotated tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`; tags are never moved, deleted, re-tagged, or rewritten.

- **v0.12.1 current-release addendum:** `0.12.1` is the current patch release on branch `fix/v0.12.1-ui-bundle-config` (`package.json`/`package-lock.json` at `0.12.1`); the annotated `v0.12.1` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.12.1` is unpublished with no GitHub Release at PR time. `v0.12.0` is tagged on `main` at `157664111feae49880898e7da5073f6f84e4332c` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`) and was published to npm 2026-12-27T19:59:41Z as `latest` (gitHead `15766411`, 163 files, no GitHub Release); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet above is preserved as the historical v0.12.0 release record.
- **v0.12.2 current-release addendum:** `0.12.2` is the current patch release on branch `fix/v0.12.2-wake-bridge-dedupe` (`package.json`/`package-lock.json` at `0.12.2`); the annotated `v0.12.2` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.12.2` is unpublished with no GitHub Release at PR time. `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`) and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `v0.12.0` is tagged on `main` at `157664111feae49880898e7da5073f6f84e4332c` (published 2026-12-27T19:59:41Z, no GitHub Release); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1 addendum above are preserved as historical records.
- **v0.13.0 current-release addendum:** `0.13.0` is the current minor release on branch `feat/v0.13.0-cron-triggers` (`package.json`/`package-lock.json` at `0.13.0`); the annotated `v0.13.0` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.13.0` is unpublished with no GitHub Release at PR time. `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2 addenda above are preserved as historical records.
- **v0.14.0 current-release addendum:** `0.14.0` is the current minor release on branch `feat/v0.14.0-skills-integration-crons` (`package.json`/`package-lock.json` at `0.14.0`); the annotated `v0.14.0` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.14.0` is unpublished with no GitHub Release at PR time. `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2/v0.13.0 addenda above are preserved as historical records.
- **v0.15.0 current-release addendum:** `0.15.0` is the current minor release on branch `feat/v0.15.0-ui-urls` (`package.json`/`package-lock.json` at `0.15.0`); the annotated `v0.15.0` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.15.0` is unpublished with no GitHub Release at PR time. `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2/v0.13.0/v0.14.0 addenda above are preserved as historical records.
- **v0.15.1 current-release addendum:** `0.15.1` is the current patch release on branch `fix/v0.15.1-timeline-before-docs` (`package.json`/`package-lock.json` at `0.15.1`); the annotated `v0.15.1` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.15.1` is unpublished with no GitHub Release at PR time. `v0.15.0` is immutable and tagged on `main` at `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2/v0.13.0/v0.14.0/v0.15.0 addenda above are preserved as historical records.
- **v0.16.0 current-release addendum:** `0.16.0` is the current minor release on branch `feat/v0.16.0-timeline-option-a` (`package.json`/`package-lock.json` at `0.16.0`); the annotated `v0.16.0` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.16.0` is unpublished with no GitHub Release at PR time. `v0.15.1` is immutable and tagged on `main` at `a8304bf459de5d8cb4267f253618bdcb208e2507` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub Release; `v0.15.0` is tagged on `main` at `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1 addenda above are preserved as historical records.
- **v0.17.0 current-release addendum:** `0.17.0` is the current minor release on branch `release/v0.17.0` (`package.json`/`package-lock.json` at `0.17.0`); the annotated `v0.17.0` tag is not created on this branch (applied on the release commit on `main` post-merge), and `0.17.0` is unpublished with no GitHub Release at PR time. `v0.16.0` is immutable and tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`), published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (no assets); `v0.15.1` is tagged on `main` at `a8304bf459de5d8cb4267f253618bdcb208e2507` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub Release; `v0.15.0` is tagged on `main` at `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.1` is tagged on `main` at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`, published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets); `0.11.0` and `0.10.0` remain unpublished on npm at PR time. The `- The current release is \`0.12.0\` ...` bullet and the v0.12.1/v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.16.0 addenda above are preserved as historical records.
- Do not force-push or rewrite history that a tag points at.

## `engines.dsh` rules

- The package declares `engines.dsh` as a prerelease-aware dual supported/tested range, currently
  `^0.2.2-rc.5 || ^0.3.0-rc.4`.
- **dsh-doc prerelease-lower-bound rule:** when the plugin is verified against a `dsh` prerelease, the
  `engines.dsh` range MUST include that tested prerelease as its **lower bound** so that semver range
  matching accepts the tested prerelease and later compatible releases. The current dual range
  `^0.2.2-rc.5 || ^0.3.0-rc.4` accepts `0.2.2-rc.5`, `0.2.2-rc.6`, `0.2.2`, `0.2.3`,
  `0.3.0-rc.4`, `0.3.0-rc.5`, `0.3.0`, `0.3.1`, and later compatible `0.2.x`/`0.3.x` releases, and
  rejects `0.2.0`, `0.2.1`, `0.2.2-rc.4`, `0.3.0-rc.3`, `0.4.0-alpha.1`, and `0.4.0` (range
  membership; not a claim of runtime verification). A plain `^0.3.0` range would exclude the very
  prerelease that was tested.
- **Dual supported/tested range:** both the `0.2.2-rc.5` line and the `0.3.0-rc.4` line are supported;
  the `0.2.2-rc.5` line was verified with an isolated install/typecheck/test run plus the maintainer's
  live `dsh` 0.2.2-rc.5 install/activation of v0.2.2 and `/omnara login` start (device code +
  `loginSessionId`), and the maintainer's live Fish Pocket session (dsh 0.2.2-rc.5, v0.3.0) completed
  `/omnara login` → `/omnara poll`, read the `notes` memory store, and read the live `pan` timeline;
  the `0.3.0-rc.4` line is the dev-pin/pnpm gate (remaining full live host verification, Plugin Manager
  UI/icon/detail, rendered `/omnara projects`/`use`/`poll` tool/command cards, and other
  mobile/device/iPhone/UI checks remain UNVERIFIED). Widen or move the range only after verifying the
  plugin against that `dsh` line; `tests/scaffold.test.ts` pins the current range and its
  prerelease/lower-bound behavior.
- **Peer and dev pin policy:** `peerDependencies` declare broad compatible ranges for both supported
  lines (`@deepseek-ai/dsh-*` `^0.2.2-rc.5 || ^0.3.0-rc.4`, `@deepseek-ai/cordis` `^4.1.0`,
  `@deepseek-ai/schemastery` `^3.19.0`, with `@deepseek-ai/dsh-commands` optional via
  `peerDependenciesMeta`), while `devDependencies` stay pinned on the exact tested `dsh` release
  (`0.3.0-rc.4`, cordis `~4.2.1`, schemastery `~3.20.1`) so the local gate tests one known combination
  without drifting.
- `engines.node` stays `>=22` (CI tests Node 22 and Node 24).

## Release gate for `1.0.0`

`1.0.0` waits strictly until all of these live checks pass and are recorded in the plan log:

1. **live `dsh` host install** — install the packed bundle into a real `dsh` profile, run
   `dsh --profile … --dump-config`, and exercise the Plugin Manager UI/icon/detail and rendered tool cards.
   The maintainer exercised a live `dsh` 0.2.2-rc.5 install/activation of v0.2.2 and `/omnara login` start
   (device code + `loginSessionId`), plus a live Fish Pocket v0.3.0 login→poll, `notes` memory store read,
   and live `pan` timeline read, but the Plugin Manager UI/icon/detail, rendered `/omnara projects`/`use`/
   `poll` cards, and other mobile/device/iPhone/UI checks remain UNVERIFIED, so this gate is still open.
2. **live Omnara API** — real authenticated calls against `api.omnara.com`, including **OAuth** device
   login (RFC 8628) and **SSE** timeline/watch streaming, not just the loopback mock server.
3. **real iPhone checks** — device login from a real iPhone browser, suspended/resumed session behavior,
   and mobile layout/theme/accessibility review.

Until those pass, releases stay in `0.y.z` and the README's "Known limits and unverified items" section
keeps listing what is unverified.

## npm publish policy

- **Never publish to npm without explicit maintainer sign-off.** No automation, agent, or external caller triggers a publish; the bot has not published. **v0.9.0 was published manually by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow** (`workflow_dispatch`, `environment: npm` gate, secret name `DSH_OMNARA_NPMJS` only; never any secret value); **v0.9.1 was published 2026-12-26T18:53:03Z and `v0.9.2` was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing** (`Publish to npm`, `workflow_dispatch`, no repository secret; gitHead `7f095a2`/`3280884`, 151 files each, no GitHub Release); future publishes remain manual maintainer dispatch plus explicit maintainer sign-off. No npm publish has been executed by automation or the bot in B8 or for `0.10.0`/`0.11.0`/`0.12.0`; `0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm at PR time.
- **Manual publish workflow (`.github/workflows/publish.yml`, hardened in PR #35 `99857af`, switched
  to OIDC trusted publishing in PR #38 `bd8d0bd`, blob
  `f91aa2c73975f804a138adb78c046688f684e0ab`, sha256
  `b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5`):** triggered only by
  `workflow_dispatch` with a required `tag` input; push-tag auto-publish is disabled (no active `push`
  trigger), and `.github/workflows/release.yml` stays pack-only. The job uses an `environment: npm`
  approval gate, least-privilege `permissions` (`contents: read`, `id-token: write` for OIDC trusted
  publishing/`--provenance`), `timeout-minutes: 20`, Node 24 with `actions/checkout@v7` and
  `actions/setup-node@v7` (`cache: npm`; no `registry-url`), exact tag checkout
  (`ref: refs/tags/${{ steps.meta.outputs.tag }}`, `fetch-depth: 0`), env-var semver validation (zero
  `${{ inputs.* }}` interpolation in `run:` blocks), tag/`package.json` version match plus
  `git describe --tags --exact-match HEAD`, a fail-fast `npm view` already-published check, `npm ci`,
  `npm run verify`, a clean-tree `git status --porcelain` check, and then
  `npm publish --access public --provenance`. The current workflow carries
  `id-token: write # Publish to npm via OIDC trusted publishing` and uses **no `NODE_AUTH_TOKEN` env**,
  **no `registry-url`**, and **no repository secret**. Never claim a publish occurred without verified
  maintainer evidence.
- **Manual publish record:** `npm view dsh-omnara versions` reports `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]` and `dist-tags.latest = "0.9.2"`; `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret), with no GitHub Release; `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z the same way with no GitHub Release; `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow with `workflow_dispatch`, `environment: npm`, and secret name `DSH_OMNARA_NPMJS` only (never any secret value); PR #38 (`bd8d0bd`) later switched `publish.yml` to OIDC trusted publishing with no repository secret. No automation, agent, or external caller triggered a publish, and the bot has not published. The `0.0.0-stage` placeholder stub is also listed; earlier releases remain unpublished and GitHub Releases exist only for `v0.9.0` at `628f271`; `0.10.0`, `0.11.0`, and `0.12.0` have not been published to npm and have no GitHub Release at PR time (`v0.10.0` is tagged on `main` at `a3c74347` with tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`; `v0.11.0` is tagged on `main` at `82a6ef814f559cbfedcccd8ffaf2a81d28e402a6` with tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`; the `v0.12.0` tag is applied post-merge; OIDC trusted publishing makes future publishes manual `workflow_dispatch` only).

- **v0.12.1 publish addendum:** `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published to npm 2026-12-27T19:59:41Z as `latest` via maintainer-dispatched OIDC trusted publishing with no GitHub Release, and `v0.12.0` stays at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`); registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]` with `dist-tags.latest = "0.12.0"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.12.1` is unpublished at PR time with no GitHub Release and no `v0.12.1` tag on this branch (the annotated `v0.12.1` tag is applied post-merge); GitHub Releases exist only for `0.9.0`. The earlier `- **Manual publish record:**` bullet above stays the historical per-release record.
- **v0.12.2 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1` (no assets), and `v0.12.1` stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.12.2` is unpublished at PR time with no GitHub Release and no `v0.12.2` tag on this branch (the annotated `v0.12.2` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `0.9.0`. The earlier publish bullets above stay the historical per-release records.
- **v0.14.0 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) remains npm `latest` (published 2026-12-28T08:56:30Z via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1`, no assets) and stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.14.0` is unpublished at PR time with no GitHub Release and no `v0.14.0` tag on this branch (the annotated `v0.14.0` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `v0.9.0` (at `628f271`). The earlier publish bullets above stay the historical per-release records.
- **v0.13.0 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1` (no assets), and `v0.12.1` stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.13.0` is unpublished at PR time with no GitHub Release and no `v0.13.0` tag on this branch (the annotated `v0.13.0` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `0.9.0`. The earlier publish bullets above stay the historical per-release records.
- **v0.15.0 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) remains npm `latest` (published 2026-12-28T08:56:30Z via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1`, no assets) and stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.15.0` is unpublished at PR time with no GitHub Release and no `v0.15.0` tag on this branch (the annotated `v0.15.0` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `v0.9.0` (at `628f271`). The earlier publish bullets above stay the historical per-release records.
- **v0.15.1 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) remains npm `latest` (published 2026-12-28T08:56:30Z via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1`, no assets) and stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `v0.15.0` is tagged on `main` at `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.15.1` is unpublished at PR time with no GitHub Release and no `v0.15.1` tag on this branch (the annotated `v0.15.1` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `v0.9.0` (at `628f271`). The earlier publish bullets above stay the historical per-release records.
- **v0.16.0 publish addendum:** `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) remains npm `latest` (published 2026-12-28T08:56:30Z via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.12.1`, no assets) and stays at `2d08c330958cdef7fa1e1dfde6c38d6ba29f8620` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`); `v0.15.1` is tagged on `main` at `a8304bf459de5d8cb4267f253618bdcb208e2507` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub Release; `v0.15.0` is tagged on `main` at `890520f245430a78fba70f1b8b14750c2ab9c0e8` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release; `v0.14.0` is tagged on `main` at `7f86a3541d79104e32fbd65101ec41d700dcc4c0` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release; `v0.13.0` is tagged on `main` at `9db3abb400b6b00643cad893f34702d0cf3084a9` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release; `v0.12.2` is tagged on `main` at `fac957f5a54a2ee003ee0afcd526a57d2ac50a3a` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `dsh-omnara@0.12.0` (gitHead `15766411`, 163 files) was published 2026-12-27T19:59:41Z with no GitHub Release; registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; `0.10.0` and `0.11.0` remain unpublished on npm at PR time, and `0.16.0` is unpublished at PR time with no GitHub Release and no `v0.16.0` tag on this branch (the annotated `v0.16.0` tag is applied post-merge); GitHub Releases exist for `v0.12.1` and `v0.9.0` (at `628f271`). The earlier publish bullets above stay the historical per-release records.
- **v0.17.0 publish addendum:** `dsh-omnara@0.16.0` (gitHead `326be5f`, 171 files) was published to npm 2026-12-30T06:18:20Z as `latest` via maintainer-dispatched OIDC trusted publishing with GitHub Release `v0.16.0` (no assets), and `v0.16.0` stays at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`); `dsh-omnara@0.12.1` (gitHead `2d08c33`, 163 files) was published 2026-12-28T08:56:30Z with GitHub Release `v0.12.1` (no assets); registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1","0.16.0"]` with `dist-tags.latest = "0.16.0"`; `0.10.0`, `0.11.0`, `0.12.2`, `0.13.0`, `0.14.0`, `0.15.0`, and `0.15.1` remain unpublished on npm at PR time, and `0.17.0` is unpublished at PR time with no GitHub Release and no `v0.17.0` tag on this branch (the annotated `v0.17.0` tag is applied post-merge); GitHub Releases exist for `v0.16.0`, `v0.12.1`, and `v0.9.0` (at `628f271`). The earlier publish bullets above stay the historical per-release records.
- Before publishing, run `npm run verify` (typecheck + build + tests + `npm pack --dry-run`) and inspect the
  pack list. The `files` whitelist in `package.json` must pack only runtime/metadata files: no tests, no
  helpers, no `docs/superpowers/`, no `docs/ci/`, no secrets, and no repo-only policy docs such as
  `VERSIONING.md`. `CHANGELOG.md`, `README.md`, `LICENSE`, `docs/DETAIL.md`, and `docs/preview.svg` are
  packed intentionally.
- The published tarball is built from a tagged release commit; the version in `package.json` must match
  the tag and the `CHANGELOG.md` heading.

## Staged CI and release workflow policy

- **No `.github/` edits** are made by automation here: the GitHub App token available in this repository's
  development environment lacks the `workflows` permission, so automation cannot create or update
  `.github/workflows/**` programmatically.
- Maintainer-installed `.github/workflows/ci.yml` (PR #20 `073d635`), `.github/workflows/release.yml`
  (PR #21 `8859958`), and `.github/workflows/publish.yml` (external PR #34 `a9a755a`, hardened in PR #35
  `99857af`) are present on `main` and are **byte-identical** to `docs/ci/proposed-ci.yml` and
  `docs/ci/proposed-release.yml` (`git diff --exit-code`; see `docs/ci/README.md` for the reference/copy
  templates); installed `publish.yml` is byte-identical to `docs/ci/proposed-publish.yml` (`git diff
  --exit-code`).
  Both installed and staged CI/release workflow pairs carry the v0.5.0 upgrades (`git diff --exit-code` freshness,
  pnpm-without-npm rc5/rc4 peer smoke, release tag-match guard, duplicate `Pack dry-run` removed) plus
  the v0.5.1 Node-24 action majors (`actions/checkout@v7`, `actions/setup-node@v7`,
  `actions/upload-artifact@v7`, `pnpm/action-setup@v6`); `publish.yml` is pinned separately (hardened manual
  workflow switched to OIDC trusted publishing, byte-identical to `docs/ci/proposed-publish.yml`) and does
  not share those CI/release upgrades.
  The earlier GitHub Actions Node 20 deprecation warnings are resolved/gone. An operator with `workflows` permission only needs to refresh the
  installed copies with `cp docs/ci/proposed-ci.yml .github/workflows/ci.yml`,
  `cp docs/ci/proposed-release.yml .github/workflows/release.yml`, and
  `cp docs/ci/proposed-publish.yml .github/workflows/publish.yml` if a template is deliberately changed;
  the exact commands (including `mkdir -p .github/workflows` for fresh copies) are in `docs/ci/README.md`.
- Pushing tag `v0.5.1` (or any future `v*` release tag) triggers `release.yml` packaging only; there is
  no publish step, and npm publish remains a manual maintainer action requiring explicit sign-off.
- `docs/ci/` is repo-only (`!docs/ci` in `files`) and never ships in the npm tarball.
- The maintainer merged external PR #34 (`a9a755a`) adding `.github/workflows/publish.yml`, PR #35
  (`99857af`) hardening it as a manual `workflow_dispatch`-only publish workflow, and PR #38 (`bd8d0bd`)
  switching it to OIDC trusted publishing (no repository secret); B8 mirrors the current installed
  workflow byte-for-byte at `docs/ci/proposed-publish.yml`. Automation still never edits `.github/**`,
  push-tag auto-publish is disabled, `release.yml` stays pack-only, and npm publish remains manual with
  explicit maintainer sign-off (the bot has not published; the maintainer manually published
  `dsh-omnara@0.9.0` via `Publish to npm` run `51967483701` using the pre-#38 workflow, and
  published `dsh-omnara@0.9.1` and `dsh-omnara@0.9.2` via maintainer-dispatched OIDC trusted publishing with no
  repository secret and no GitHub Release; `0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR time).
- The local `npm run verify` gate remains the branch evidence source; the live GitHub Actions CI run on
  Node 22 + 24 passed 672/673 tests with the sole failure the obsolete `.github/workflows` absent
  assertion fixed in v0.5.0. Both the installed and staged CI/release workflows use Node-24 action majors
  (`publish.yml` is pinned separately); the earlier GitHub Actions Node 20 deprecation warnings are resolved/gone.
