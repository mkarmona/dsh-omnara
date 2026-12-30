# dsh-omnara

DeepSeek Harness (`dsh`) Cordis plugin bundle wrapping `@omnara/sdk` for authenticated, permission-gated management of Omnara agents, including agent config/usage/turn-trace inspection, durable timeline reads, host-side live event watches, optional in-process reactive wake-ups for the calling `dsh` agent, queued backlog control, personal access token management, interaction resolution, bounded artifact reads,
and in-memory memory store/file management.

The plugin runs inside the `dsh` host (Node.js ≥ 22). An iPhone/iPad is only a client of `dsh` (Safari/PWA or a companion app): no code from this plugin runs on iOS, and nothing here installs a daemon, listening socket, webhook ingress, or child process.

**Version:** v0.17.0 — current release on this branch; the annotated `v0.17.0` tag is applied on the release commit on `main` post-merge.
Previous release `v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets);
Previous release `v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; unpublished on npm at PR time with no GitHub Release);
Previous release `v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; unpublished on npm at PR time with no GitHub Release);
Previous release `v0.14.0` is tagged on `main` at `7f86a35` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`; unpublished on npm at PR time with no GitHub Release);
Previous release `v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`; unpublished on npm at PR time with no GitHub Release);
Previous release `v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`; unpublished on npm at PR time with no GitHub Release);
`v0.12.1` is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`; published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files, GitHub Release `v0.12.1` with no assets);
`v0.12.0` is tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`; published to npm 2026-12-27T19:59:41Z, gitHead `15766411`, 163 files, no GitHub Release);
`v0.11.0` is tagged on `main` at `82a6ef81` (annotated tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`; unpublished on npm at PR time);
`v0.10.0` is tagged on `main` at `a3c74347` (annotated tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`; unpublished on npm at PR time);
`v0.9.2` is tagged on `main` at `3280884` (annotated tag object `3107978cb24684f2a240122f2330b3968f7a127e`); `v0.9.1` is tagged on `main` at `7f095a2` (annotated tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`),
`v0.9.0` at `628f271` (tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`), `v0.8.0` at `5e4b330`, and earlier immutable tags remain intact.

**Status (live on `main`):** all planned v0.1.0 batches (0–6) and v0.2.0 batches (7–9) are complete; **v0.17.0** is the current release (minor; tag post-merge; unpublished on npm at PR time with no GitHub Release),
`v0.16.0` tagged `326be5f` is the previous release and npm `latest` (published 2026-12-30T06:18:20Z, gitHead `326be5f`, 171 files; GitHub Release `v0.16.0`, 2026-12-30, no assets),
`v0.15.1` tagged `a8304bf` is also unpublished on npm at PR time (no GitHub Release), `v0.15.0` tagged `890520f` is also unpublished on npm at PR time (no GitHub Release), `v0.14.0` tagged `7f86a35` is also unpublished on npm at PR time (no GitHub Release), `v0.13.0` tagged `9db3abb` is also unpublished on npm at PR time (no GitHub Release),
`v0.12.2` tagged `fac957f` is also unpublished on npm at PR time (no GitHub Release), `v0.12.1` tagged `2d08c33` was published 2026-12-28T08:56:30Z and was npm `latest` before `0.16.0` (GitHub Release `v0.12.1`),
`v0.12.0` tagged `15766411` was published to npm 2026-12-27T19:59:41Z (no GitHub Release),
`v0.11.0` tagged `82a6ef81` and `v0.10.0` tagged `a3c74347` also remain unpublished on npm at PR time,
`v0.9.2` tagged `3280884` published via OIDC (no GitHub Release), `v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release), `v0.9.0` remains released/tagged on `main` at `628f271`,
and first-turn tool prompt tokens move to 43,452 chars / 10,872 estimated tokens.
B4 remains blocked on `@omnara/sdk@0.1.67`.

**Versioning and roadmap:** `package.json` is at `0.17.0`, the current minor release; `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md) is reserved for future work, and `1.0.0` waits on the live checks in [`VERSIONING.md`](VERSIONING.md).

- Design spec: [`docs/superpowers/specs/2026-12-24-dsh-omnara-design.md`](docs/superpowers/specs/2026-12-24-dsh-omnara-design.md)
- Batched TDD plan: [`docs/superpowers/plans/2026-12-24-dsh-omnara.md`](docs/superpowers/plans/2026-12-24-dsh-omnara.md)
- Changelog, v0.2.0 roadmap, and v0.2.1 patch notes: [`CHANGELOG.md`](CHANGELOG.md)
- Versioning, tagging, and publish policy: [`VERSIONING.md`](VERSIONING.md)
- Staged CI/release/publish workflow templates: [`docs/ci/README.md`](docs/ci/README.md)

## Release summary

Release highlights point to [`CHANGELOG.md`](CHANGELOG.md) and [`VERSIONING.md`](VERSIONING.md) for full per-version details; all tags are immutable annotated tags.

| Version | Tag / SHA | Highlights |
|---|---|---|
| `v0.17.0` | `v0.17.0` @ post-merge (`main`) | Current minor release: `omnara_list_agents` renders `archivedAt`, sends `include_archived: true` for `activityState: "archived"` unless `includeArchived` is explicit (wire + schema description change), and fixes README npm/tag/Release claims; 26 tools; `0.16.0` → `0.17.0`. |
| `v0.16.0` | `v0.16.0` @ `326be5f` | Previous minor release at `326be5f` (npm `latest`, published 2026-12-30T06:18:20Z; GitHub Release `v0.16.0`, no assets): `view: 'messages'`, `eventKinds`/`contains` filters, bounded 10-page/500-event scan; unfiltered reads single-request; 26 tools; `0.15.1` → `0.16.0`. |
| `v0.15.1` | `v0.15.1` @ `a8304bf` | Previous patch release, tagged on `main` at `a8304bf` (unpublished on npm, no GitHub Release): `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` descriptions now document `0` = latest/newest; zero runtime change; still 26 tools; `0.15.0` → `0.15.1`. |
| `v0.15.0` | `v0.15.0` @ `890520f` | Previous minor release (unpublished on npm, no GitHub Release): `apiBaseUrl`/`issuerUrl` editable in the Advanced Configure UI (`5 Core + 7 Advanced = 12` controls) as `.volatile()` boot-snapshot fields (reload required); still 26 tools; `0.14.0` → `0.15.0`. |
| `v0.14.0` | `v0.14.0` @ `7f86a35` | Previous minor release at `7f86a35` (unpublished on npm, no GitHub Release): `omnara_cron_triggers` integration targets; surrogate-safe `omnara_skills` previews; `__proto__` hardening; 26 tools; `0.13.0` → `0.14.0`. |
| `v0.13.0` | `v0.13.0` @ `9db3abb` | Previous minor release at `9db3abb` (unpublished on npm, no GitHub Release): `omnara_cron_triggers` six actions, 25 → 26 tools; user-only `allowCronDeleteWithoutAsk` + Advanced UI switch (10 controls); narrow `cron-triggers` override; `0.12.2` → `0.13.0`. |
| `v0.12.2` | `v0.12.2` @ `fac957f` | Previous patch release, tagged on `main` at `fac957f` (unpublished on npm, no GitHub Release): wake-bridge dedupe fixes (delivered durable sequences; `stream_error` dedupe per `reconnectEpoch`) and notice readability (bounded `source.summary`); `0.12.1` → `0.12.2`. |
| `v0.12.1` | `v0.12.1` @ `2d08c33` | Previous patch release, published to npm 2026-12-28T08:56:30Z + GitHub Release `v0.12.1`: `plugins.bundle.config` inline Configure page, row-detail page retained; `dsh.client.immediately` removed, `inject` aligned; honest diagnostics; `0.12.0` → `0.12.1`. |
| `v0.12.0` | `v0.12.0` @ `15766411` | Previous release, published to npm as `latest` 2026-12-27T19:59:41Z: `omnara_agent_profiles` CRUD + `createAgentConfig` prerequisite, read-only `omnara_skills`, narrow admin-boundary override, 23 → 25 tools; B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.11.0` | `v0.11.0` @ `82a6ef81` | Previous minor release: `--forget`/`--prune` local retained cleanup + `omnara_watch_agent` `forget`/`prune_retained`, opt-in `watch` on send/launch, `includeSubagents: true` no-op with `parentAgentId`; B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.10.0` | `v0.10.0` @ `a3c74347` | Minor release: opt-in `allowArchiveWithoutAsk`, 9 `.volatile()` live config fields, `dsh-web` Configure UI (`dist/ui/client.js`), updated `/omnara archive` help/README; B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.9.2` | `v0.9.2` @ `3280884` | Previous patch release: retained-snapshot `connectionState` honesty (`stopped`, not `not_started`) and `/omnara watches` active/retained/errored grouping; B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.9.1` | `v0.9.1` @ `7f095a2` | Patch release: three dogfooding bug fixes (stale `pendingInteraction` clears, stall `stream_error` wake with buffered-tail hint, boundary-trimmed wake previews); B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.9.0` | `v0.9.0` @ `628f271` | Minor release: B1 lowering totals from 36,578/9,154 to 32,077/8,027, B3 live-smoke/checklist/B4 gate, B2a/B2b/B7 `/omnara`, B6 es/zh metadata; B4 blocked on `@omnara/sdk@0.1.67`. |
| `v0.8.0` | `v0.8.0` @ `5e4b330` | v0.8.0 was the config/usage/trace/slash-commands minor release; verified SDK `media_ref` limitation (PR #27). |
| `v0.7.0` | `v0.7.0` @ `fccf2a7` | Backlog/tokens tools, send scheduling/steering-cancel, `streamDeltas` opt-in, fail-closed permissions, `ApiError` fields (PR #26). |
| `v0.6.0` | `v0.6.0` @ `37a7394` | Wake stop-reason filtering, opt-in `tool_use` wakes, latest baseline, acknowledgement watermarks (PR #25). |
| `v0.5.1` | `v0.5.1` @ `26e8b90` | Node-24 action majors in proposed workflows; docs/CI bookkeeping only. |
| `v0.5.0` | `v0.5.0` @ `e9ef0d4` | Reasoning separation, `view: "event"`, full single-event reads, 500-event cap, 30,000 ms timeouts. |
| `v0.4.0` | `v0.4.0` @ `1a97fdb` | Fish Pocket UX: scope auto-selection, `/omnara use`/`projects`, `ask-destructive` default, extension preview fallback. |
| `v0.3.0` | `v0.3.0` @ `1c8ba53` | UX minor: `/omnara poll [loginSessionId]`, `pendingLogins` metadata, approvals-disabled hints. |
| `v0.2.2` | `v0.2.2` @ `efe0d9f` | Compatibility patch for dsh on the `0.2.2-rc.5` and `0.3.0-rc.4` lines; see `VERSIONING.md`. |
| `v0.2.1` | `v0.2.1` @ `f3f63a4` | Patch: git-hosted installs without `npm` (committed `dist/`, no `prepack`), metadata polish. |
| `v0.2.0` | `v0.2.0` @ `a4b76c7` | Optional `/omnara` command; PR #11–#13; see `CHANGELOG.md`. |
| `v0.1.0` | `v0.1.0` @ `4b00de5` | Initial release: 19 tools, auth, SSE hub, interactions/artifacts/memory, wake bridge. |

- **Current live status:** **v0.17.0** is the current release on this branch (annotated `v0.17.0` tag applied on the release commit on `main` post-merge; unpublished on npm at PR time with no GitHub Release);
`v0.16.0` is tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`) and was published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (2026-12-30, no assets);
`v0.15.1` is tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`) and is unpublished on npm at PR time with no GitHub Release;
`v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release;
`v0.14.0` is tagged on `main` at `7f86a35` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release;
`v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release;
`v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release;
`v0.12.1` is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`) and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets);
`v0.12.0` is tagged on `main` at `15766411` (tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`) and was published to npm 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release);
`v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`) and unpublished on npm at PR time (no GitHub Release); `v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time (no GitHub Release);
`v0.9.2` is tagged at `3280884` and published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (no GitHub Release); `v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release).
- **v0.9.0 live publish:** `v0.9.0` is released/tagged at `628f271` with GitHub Release `v0.9.0` and `dsh-omnara@0.9.0` published manually to npm by the maintainer via `Publish to npm` run `51967483701`.
- **B4 SDK limitation:** `B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`; see [`tests/sdk-drift.test.ts`](tests/sdk-drift.test.ts) `B4_MEDIA_REF_GATE` (single source of truth). `media_ref`/artifact write endpoints remain unavailable; `omnara_artifact` only exposes `getArtifact`/`getArtifactContent`.
- **Immutable earlier tags:** **v0.7.0** at `fccf2a7`, **v0.6.0** at `37a7394`, **v0.5.1** at `26e8b90`, **v0.5.0** at `e9ef0d4`, **v0.4.0** at `1a97fdb`, **v0.3.0** at `1c8ba53`, **v0.2.2** at `efe0d9f`, **v0.2.1** at `f3f63a4`, **v0.2.0** at `a4b76c7`, and **v0.1.0** at `4b00de5` remain immutable earlier tags.
- **Previous release tags:** **v0.8.0** was released/tagged on `main` at squash merge `5e4b330` (tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`; PR #27); **v0.7.0** was released/tagged on `main` at squash merge `fccf2a7` (tag object `d10ae15c768e0bab1c14022a972e7b845452547c`; PR #26).
- **v0.2.2 compatibility range:** `engines.dsh` is `^0.2.2-rc.5 || ^0.3.0-rc.4` and host peers accept `@deepseek-ai/dsh-*` `^0.2.2-rc.5 || ^0.3.0-rc.4`.
- **Annotated tag objects (part 1):** `v0.9.1` tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7` → `7f095a2`; `v0.9.0` tag object `bc06ef53e58c8c4528a0e961629936db20652e4b` → `628f271`; `v0.8.0` tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15` → `5e4b330`; `v0.7.0` tag object `d10ae15c768e0bab1c14022a972e7b845452547c` → `fccf2a7`; `v0.6.0` tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e` → `37a7394`.
- **Annotated tag objects (part 2):** `v0.5.1` tag object `ae37d3ec094d9c928bc47dc871a772f7b96868d8` → `26e8b90`; `v0.5.0` tag object `d2bb5675f89d35aea216c02d49ce1fc07b20d2fe` → `e9ef0d4`; `v0.4.0` tag object `b6ee3d4485b2c43065f4880d5d54cde3eb5b9bd2` → `1a97fdb`; `v0.3.0` tag object `198d1a21b89e66c77c2aeed094f239a0c8dc88f8` → `1c8ba53`; `v0.2.0` tag object `41e2cda7ce66d9c1dd01f4fc708e76c6e3cb2c4a` → `a4b76c7`.

### Publish policy (manual dispatch only)

- **Manual dispatch only:** `.github/workflows/publish.yml` (external PR #34 `a9a755a`, hardened in PR #35 `99857af`, switched to OIDC trusted publishing in PR #38 `bd8d0bd`) is triggered only by `workflow_dispatch` with a required `tag` input; push-tag auto-publish is disabled (no active `push` trigger), and `release.yml` stays pack-only.
- **Gates before publish:** `environment: npm` approval gate; least-privilege `permissions` (`contents: read`, `id-token: write` for OIDC trusted publishing/provenance); `timeout-minutes: 20`; Node 24 with `actions/checkout@v7` and `actions/setup-node@v7` (`cache: npm`; no `registry-url`).
- **Tag verification:** exact tag checkout (`ref: refs/tags/${{ steps.meta.outputs.tag }}`, `fetch-depth: 0`), semver tag validation via env vars, tag/`package.json` version match plus `git describe --tags --exact-match HEAD`, fail-fast `npm view` already-published check, `npm ci`, `npm run verify`, and clean-tree `git status --porcelain` check.
- **OIDC trusted publishing (current workflow):** the workflow carries `id-token: write # Publish to npm via OIDC trusted publishing` and runs `npm publish --access public --provenance` with **no `NODE_AUTH_TOKEN` env**, **no `registry-url`**, and **no repository secret**; automation never edits `.github/**`.
- **Sign-off and live status:** No automation, agent, or external caller triggers a publish; the bot has not published. Future publishes remain manual maintainer dispatch plus explicit maintainer sign-off.
- **Manual v0.9.0 publish:** v0.9.0 was published manually to npm by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow (`workflow_dispatch`, `environment: npm` gate, secret **name** `DSH_OMNARA_NPMJS` only; never any secret value).
- **Manual v0.9.2 OIDC publish:** `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, `workflow_dispatch`, no repository secret); no GitHub Release exists for `v0.9.2`.
- **Manual v0.9.1 OIDC publish:** `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, `workflow_dispatch`, no repository secret); no GitHub Release exists for `v0.9.1`.
- **Post-#38 history:** PR #38 (`bd8d0bd`) later switched `publish.yml` to OIDC trusted publishing with no repository secret. No npm publish has been executed by automation or the bot in B8; v0.9.1 and v0.9.2 were published via maintainer-dispatched OIDC trusted publishing (gitHead `7f095a2`/`3280884`, no repository secret, no GitHub Release) and `0.10.0`/`0.11.0`/`0.12.0` have not been published at PR time;
push-tag auto-publish remains disabled.
- **v0.10.0 publish status:** `0.10.0` has not been published to npm at PR time and has no GitHub Release; `dsh-omnara@0.9.2` is npm `latest` (published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing, gitHead `3280884`, 151 files) and npm lists `0.9.0`, `0.9.1`, `0.9.2`, and `0.0.0-stage`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.11.0 publish status:** `0.11.0` has not been published to npm at PR time and has no GitHub Release; `v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`, unpublished on npm at PR time); `0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time;
`dsh-omnara@0.9.2` remains npm `latest` (gitHead `3280884`, 151 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`; GitHub Releases exist only for `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.12.0 publish status:** `0.12.0` has not been published to npm at PR time and has no GitHub Release; `v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`) and unpublished on npm at PR time; `v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time; `0.12.0` has no tag on this branch (the `v0.12.0` tag is applied post-merge);
`dsh-omnara@0.9.2` remains npm `latest` (gitHead `3280884`, 151 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]`; GitHub Releases exist only for `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.12.1 publish status:** `0.12.1` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.12.1` tag is applied post-merge); `v0.12.0` is tagged on `main` at `15766411` (tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`) and was published to npm 2026-12-27T19:59:41Z via maintainer-dispatched OIDC trusted publishing as `latest` (gitHead `15766411`, 163 files, no GitHub Release);
`0.11.0` and `0.10.0` remain unpublished on npm at PR time;
`dsh-omnara@0.12.0` is npm `latest` (gitHead `15766411`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0"]`; GitHub Releases exist only for `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.15.1 publish status:** `0.15.1` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.15.1` tag is applied post-merge);
`v0.15.0` is tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`) and is unpublished on npm at PR time with no GitHub Release;
`dsh-omnara@0.12.1` is npm `latest` (gitHead `2d08c33`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.15.0 publish status:** `0.15.0` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.15.0` tag is applied post-merge);
`v0.14.0` is tagged on `main` at `7f86a35` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`) and is unpublished on npm at PR time with no GitHub Release;
`v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release;
`dsh-omnara@0.12.1` is npm `latest` (gitHead `2d08c33`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.14.0 publish status:** `0.14.0` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.14.0` tag is applied post-merge);
`v0.13.0` is tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`) and is unpublished on npm at PR time with no GitHub Release;
`v0.12.2` is unpublished on npm at PR time with no GitHub Release and is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`);
`v0.12.1` was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing (gitHead `2d08c33`, 163 files, no repository secret), is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`), and has GitHub Release `v0.12.1` (no assets);
`0.12.0` was published 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release); `0.11.0` and `0.10.0` remain unpublished on npm at PR time;
`dsh-omnara@0.12.1` is npm `latest` (gitHead `2d08c33`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.13.0 publish status:** `0.13.0` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.13.0` tag is applied post-merge);
`v0.12.2` is unpublished on npm at PR time with no GitHub Release and is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`);
`v0.12.1` was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing (gitHead `2d08c33`, 163 files, no repository secret), is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`), and has GitHub Release `v0.12.1` (no assets);
`0.12.0` was published 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release); `0.11.0` and `0.10.0` remain unpublished on npm at PR time;
`dsh-omnara@0.12.1` is npm `latest` (gitHead `2d08c33`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.12.2 publish status:** `0.12.2` has not been published to npm at PR time, has no GitHub Release, and has no tag on this branch (the annotated `v0.12.2` tag is applied post-merge);
`v0.12.1` was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing (gitHead `2d08c33`, 163 files, no repository secret), is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`), and has GitHub Release `v0.12.1` (no assets);
`0.12.0` was published 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release); `0.11.0` and `0.10.0` remain unpublished on npm at PR time;
`dsh-omnara@0.12.1` is npm `latest` (gitHead `2d08c33`, 163 files) and registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]`; GitHub Releases exist for `v0.12.1` and `v0.9.0`; future publishes remain manual `workflow_dispatch` OIDC trusted publishing (`environment: npm`, no repository secret).
- **v0.9.2 OIDC publish status:** `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret) with no GitHub Release.
- **v0.9.1 OIDC publish status:** `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret) with no GitHub Release; `dsh-omnara@0.9.0` was published manually via run `51967483701` with GitHub Release `v0.9.0`; GitHub Releases exist only for `v0.9.0` and no GitHub Release exists for `0.9.1`/`0.9.2`/`0.10.0`/`0.11.0` at PR time.
- **Staged templates:** maintainer-installed `.github/workflows/ci.yml` and `.github/workflows/release.yml` are **byte-identical** to `docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml`; installed `publish.yml` (blob `f91aa2c73975f804a138adb78c046688f684e0ab`, sha256 `b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5`) is byte-identical to `docs/ci/proposed-publish.yml`; `docs/ci/` is repo-only and never packed.
- **Refresh commands:** `mkdir -p .github/workflows`; `cp docs/ci/proposed-ci.yml .github/workflows/ci.yml`; `cp docs/ci/proposed-release.yml .github/workflows/release.yml`; `cp docs/ci/proposed-publish.yml .github/workflows/publish.yml`.

## Shipped tools (26 of the planned 26)

All 26 tools are registered; the permission column shows `ask-destructive` / `ask-mutating` (the full matrix is below), and detailed behavior follows in [Tool details](#tool-details).

| Tool | Read-only | ask-destructive / ask-mutating | Purpose |
|---|---|---|---|
| `omnara_auth_status` | yes | allow / allow | Reports credential configuration and sign-in state (never the token). |
| `omnara_login_start` | no | allow / ask | Starts RFC 8628 device login and returns code, URIs, and expiry. |
| `omnara_login_poll` | no | allow / ask | Runs one bounded poll and persists the minted PAT. |
| `omnara_logout` | no | allow / ask | Removes the stored credential, pending logins, and session scope. |
| `omnara_list_projects` | yes | allow / allow | Lists visible projects with access flags and pagination. |
| `omnara_list_resources` | yes | allow / allow | Lists profiles, pools, or machines; gets one; checks pool connectivity. |
| `omnara_list_agents` | yes | allow / allow | Lists project or subagent rows with filters, usage, and pagination. |
| `omnara_get_agent` | yes | allow / allow | Reads one agent with activity, counts, ancestors, and optional usage. |
| `omnara_launch_agent` | no | allow / ask | Launches an agent from profile, config, or inline source, optionally starting an opt-in host watch. |
| `omnara_send_message` | no | allow / ask | Sends queued or steering text, optionally scheduled, canceling interactions, or starting a watch. |
| `omnara_cancel_agent` | no | allow / ask | Cancels an agent or one queued or scheduled input. |
| `omnara_archive_agent` | no | ask / ask | Archives an agent. |
| `omnara_agent_config` | reads only | get: allow / allow; update: allow / ask | Gets one config or replaces an active agent config. |
| `omnara_agent_profiles` | reads only | list/get: allow / allow; create/update/rename: allow / ask; delete: ask / ask | Lists, gets, creates, updates, renames, or deletes one agent profile. |
| `omnara_skills` | yes | allow / allow | Lists org skills, project-available skills, or grants, or reads one skill. |
| `omnara_cron_triggers` | reads only | list/get: allow / allow; create/update/run: allow / ask; delete: ask / ask | Lists, gets, creates, updates, deletes, or runs project cron triggers with bounded, redacted previews. |
| `omnara_read_timeline` | yes | allow / allow | Reads events, turns, turn events, one durable event, or one turn trace. |
| `omnara_watch_agent` | status only | status: allow / allow; start/stop/prune_retained/notify: allow / ask | Starts, inspects, or stops a host-side SSE watch with optional wake bridge; can forget or prune local retained snapshots. |
| `omnara_wait_for_update` | yes | allow / allow | Waits for a new event or interaction update without stopping the watch. |
| `omnara_interactions` | list only | list: allow / allow; resolve: allow / ask | Lists interactions or resolves one open interaction. |
| `omnara_artifact` | yes | allow / allow | Reads artifact metadata or bounded text; scans timeline-derived references. |
| `omnara_memory_stores` | reads only | list/list_org/get: allow / allow; create/update: allow / ask; delete: ask / ask | Lists, gets, creates, updates, or deletes memory stores. |
| `omnara_memory_files` | reads only | list/read: allow / allow; write: allow / ask; delete: ask / ask | Lists, reads, writes, or deletes memory store files in memory. |
| `omnara_agent_backlog` | list only | list: allow / allow; move/promote/demote/cancel: allow / ask | Inspects or reorders queued backlog inputs. |
| `omnara_tokens` | list only | list: allow / allow; revoke: ask / ask | Lists non-secret token metadata or permanently revokes a token. |
| `omnara_usage` | yes | allow / allow | Reads bounded project, org, profile, or agent usage reports or timeseries. |

Batch 6 adds no new tool: the opt-in wake bridge extends `omnara_watch_agent` (default off). v0.7.0 adds `omnara_agent_backlog` and `omnara_tokens`; v0.8.0 adds `omnara_agent_config` and `omnara_usage` for **23 tools** in total; v0.12.0 Batch P1 adds `omnara_agent_profiles` and Batch P2 adds `omnara_skills` for **25 tools** in total under the narrow captain-approved admin-boundary override;
v0.13.0 Batch C1 adds `omnara_cron_triggers` for **26 tools** in total; Batch C2 extends it with `create`/`update`/`delete`/`run` and the Advanced `allowCronDeleteWithoutAsk` switch; v0.14.0 extends `create`/`update` with `type: 'integration'` targets (still **26 tools**), adds surrogate-safe `omnara_skills` previews, and hardens own `__proto__` key handling;
v0.15.0 exposes `apiBaseUrl`/`issuerUrl` in the Advanced Configure UI (still **26 tools**, no new tool, no `/omnara` command or prompt-token change);
v0.15.1 documents `0` = latest/newest in the `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` parameter descriptions (zero runtime change);
v0.16.0 extends `omnara_read_timeline` with `view: 'messages'`, optional `eventKinds`/`contains` filters, and bounded client-side multi-page scanning (still **26 tools**, no new tool, no `/omnara` command change, and no config or permission change).

### Tool details

#### `omnara_auth_status`

- Reports credential configuration (`configured`/`source`/`writable` only — never the token or a preview) and checks sign-in.
- Org API keys that receive `403` on `/me` report `principalKind: "org_key_or_restricted"` instead of logged-out.

#### `omnara_login_start`

- Begins an RFC 8628 device-code login (`client_id: "omnara-cli"`).
- Returns `loginSessionId`, `userCode`, `verificationUri`, `verificationUriComplete`, ISO `expiresAt`, and a writability warning when the credential reference is read-only.
- Renders `verificationUriComplete` and `verificationUri` bare on their own lines and `userCode` alone on its own line for mobile single-tap linking.
- Never returns `deviceCode` or opens a browser.

#### `omnara_login_poll`

- Runs one bounded poll (`maxPollWaitMs`) for a pending login.
- Persists the minted PAT through `ctx.credentials.set` and returns `authenticated`, `pending` (session stays reusable), `access_denied`, or `expired_token`.
- Never returns the token.

#### `omnara_logout`

- Removes the locally stored credential (`ctx.credentials.unset`), clears pending logins, and clears the in-memory `/omnara use` session scope.
- Does not revoke the token remotely — revoke it in the Omnara dashboard or with `omnara_tokens(action: "revoke")`.

#### `omnara_list_projects`

- Lists visible projects in an organization with access flags and `nextCursor` pagination.
- Scope resolution uses an explicit tool arg > `/omnara use` in-memory session default > `cordis.patch.yml` `defaultOrgId` > auto-selected sole visible organization; multiple visible organizations list every `{ id, name }` and never guess.
- When no project is supplied it uses the explicit arg > session default > `defaultProjectId` > auto-selected sole visible project (listing every `{ id, name }` on ambiguity; zero/ambiguous errors never guess).

#### `omnara_list_resources`

- Lists `agent_profiles`, `machine_pools`, or project `machines` (`action: "list"`, the default) with resource-specific filters, `statsSince` mapped to `stats_since` for `agent_profiles` with `includeStats: true`, and `nextCursor` pagination;
- reads one machine (`action: "get"`, `machineId`, org-scoped) or machine pool (`action: "get"`, `machinePoolId`, org-scoped) with safe fields only (no env/secret_env/provider_config/metadata);
- or runs the read-only provider connection check (`action: "check_connection"`, `resource: "machine_pools"`, `provider`, `providerAuthSecretId`, optional `providerConfig`/`defaultMachineProviderOptions`; 204 returns `connected: true`).
- Pools lists need only an organization; profiles/machines lists need a project.

#### `omnara_list_agents`

- Lists project agents (filters for name/profile/activity/archived/subagents/sort, plus optional `includeUsage` mapped to `include_usage` for bounded per-agent usage totals) or direct subagents via `parentAgentId`, with `nextCursor` pagination.
- With `parentAgentId`, `includeSubagents: true` is accepted as a redundant no-op (subagent listings always return that parent's subagents) and only `cursor`/`limit` reach the wire; `includeSubagents: false` is rejected, and `name`/`agentProfileId`/`includeArchived`/`activityState`/`sort`/`includeUsage` reject before credentials/network.
- The `parentAgentId` parameter description states only `cursor` and `limit` apply (`includeSubagents: true` is accepted as a no-op); other filters reject.
- Without `parentAgentId`, `includeSubagents` passes through as `include_subagents` unchanged (true/false).
- `activityState: "archived"` sends `include_archived: true` when `includeArchived` is omitted; an explicit `includeArchived: false` is honoured rather than overridden (unlike `/omnara agents --state archived`, which uses `||`).
- Archived rows render the returned `archivedAt` timestamp in the list line (`archived <timestamp>` folded into the state, or an inline `· archived <timestamp>` suffix when the state is not `archived`); non-archived rows render unchanged, so the archive timestamp no longer requires a follow-up `omnara_get_agent` call.

#### `omnara_get_agent`

- Reads one agent with lifecycle/activity state, pending question and permission-request counts, running processes, working subagents, machine count, and `currentConfigId`; optional `includeAncestors` maps to `include_ancestors` and returns a bounded ancestor chain,
- and optional bounded usage totals via `includeUsage` accept verified `getAgentUsage` filters `since`/`until` (whole UTC hours, `until` later than `since`) and `includeSubagents` (`include_subagents`, default false) — filters rejected unless `includeUsage: true`.

#### `omnara_launch_agent`

- Launches an agent from exactly one of `profile`, `config`, or inline `configSource: { source, sourceFormat }` (mutually exclusive; JSON objects only with `sourceFormat: "json"`; max 1 MiB; verified SDK mapping `profile`/`config`/`config_source`), with optional `name`, `message`,
- text-only `initialInput: { text }` (mapped to `initial_input.content_blocks: [{ type: "text", text }]`; mutually exclusive with `message`; max 1 MiB; unknown fields rejected), integration `tools` map (`int__<integration>__<operation>` or `list_interaction_handlers`/`set_interaction_handler`, strict definition fields),
- and `budgets` (`{ interval: day|week|month|lifetime, amountUsd }`, one per interval, positive decimal, mapped to `amount_usd`).
- Sends a per-call `Idempotency-Key` (caller-supplied verbatim or generated) and returns the stable `agentId`, optional `agentConfigId`/`currentConfigId`/`configSourceFormat`/`toolCount`/`toolNames`/`omittedTools`/`budgetCount`/`budgetIntervals`, `inputId` when present, and `replayed`; server 422 config diagnostics flow through `ApiError.issues`;
- the description and render guide the caller to `Next: call omnara_watch_agent(action: "start", agentId: "<id>", notify: "followup") to wake on reply, or omnara_wait_for_update if watching — do not sleep/poll with bash.`
- optional opt-in `watch: { notify, notifyEvents?, includeIntermediateToolUse? }` starts a host SSE watch only after the launch succeeds: omitted = no watch, `notify` is required and never defaults to followup, and unknown keys or invalid `notify`/`notifyEvents`/`includeIntermediateToolUse` reject before credentials/network; `notify: "off"` is a passive watch while `followup`/`inject`/`steer` arm the wake bridge.
- a watch-start failure never fails the launch: outputs add `watchStarted`/`watchNotify` plus optional `watchAlreadyActive`/`watchArmedNotify`/`watchBaselineSequence`/`watchSkipped`/`watchHint` (`watchSkipped` is `max_active_streams`, `no_agent_context`, or `watch_error`); the baseline resolves the latest saved-event sequence with one bounded `listEvents` lookup so history is never replayed.
- an already-active watch after a launch and its existing wake arm are left unchanged: `watchAlreadyActive: true` adds `watchArmedNotify` with the actually armed mode while `watchNotify` echoes the requested mode, the hint states that the requested notify was not applied, and the renderer prints `Watch already active (armed notify <armed>, requested <requested> not applied); next: omnara_wait_for_update.`
- under `ask-mutating`/`ask-all` a non-off `watch.notify` adds the same wake-cost approval wording as `omnara_watch_agent` start (background wake/token spend for `followup`/`steer`, silent model-facing context that never wakes an idle driver for `inject`); missing/invalid `watch.notify` uses the generic `ask` reason and `watch` never changes a decision from `ask` to `allow` for `omnara_launch_agent`.

#### `omnara_send_message`

- Sends a text message (`queued` or `steering`) to an agent,
- optionally scheduling future delivery with `scheduledFor` (strict ISO 8601 timestamp with timezone, must be in the future and at most 90 days ahead, mapped to `scheduled_for`) or atomically canceling open interactions tied to unfinished tool calls with `cancelOpenInteractions` (boolean, only valid with `deliveryMode: "steering"` and when `scheduledFor` is omitted; validated before any API call).
- Sends a per-call `Idempotency-Key` and returns stable `inputId`, `inputState`, `deliveryMode`, `queuedAt`, optional `scheduledFor`, and `replayed`; the description and render guide the caller to `Next: call omnara_watch_agent(action: "start", agentId: "<id>", notify: "followup") to wake on reply, or omnara_wait_for_update if watching — do not sleep/poll with bash.`
- optional opt-in `watch: { notify, notifyEvents?, includeIntermediateToolUse? }` starts a host SSE watch only after the message succeeds: omitted = no watch, `notify` is required and never defaults to followup, and unknown keys or invalid `notify`/`notifyEvents`/`includeIntermediateToolUse` reject before credentials/network; `notify: "off"` is a passive watch while `followup`/`inject`/`steer` arm the wake bridge.
- a watch-start failure never fails the message: outputs add `watchStarted`/`watchNotify` plus optional `watchAlreadyActive`/`watchArmedNotify`/`watchBaselineSequence`/`watchSkipped`/`watchHint` (`watchSkipped` is `max_active_streams`, `no_agent_context`, or `watch_error`); the baseline resolves the latest saved-event sequence with one bounded `listEvents` lookup so history is never replayed.
- an already-active watch after a message and its existing wake arm are left unchanged: `watchAlreadyActive: true` adds `watchArmedNotify` with the actually armed mode while `watchNotify` echoes the requested mode, the hint states that the requested notify was not applied, and the renderer prints `Watch already active (armed notify <armed>, requested <requested> not applied); next: omnara_wait_for_update.`
- under `ask-mutating`/`ask-all` a non-off `watch.notify` adds the same wake-cost approval wording as `omnara_watch_agent` start (background wake/token spend for `followup`/`steer`, silent model-facing context that never wakes an idle driver for `inject`); missing/invalid `watch.notify` uses the generic `ask` reason and `watch` never changes a decision from `ask` to `allow` for `omnara_send_message`.

#### `omnara_cancel_agent`

- Requests cancellation of an agent, or cancels one queued/scheduled backlog input when `inputId` is supplied.
- Returns the affected/runtime-cancel flags or `{ ok }`.

#### `omnara_archive_agent`

- Archives an agent and returns its archived state and timestamp.

#### `omnara_agent_config`

- `action: "get"` reads one config by `agentConfigId` (`acfg_...`) via `getAgentConfig` with a bounded/redacted source preview (max 8,192 bytes, `sourceTruncated`), compiled tool-name summary (max 50 with `omittedTools`), model metadata, and hash; `action: "update"` replaces an active agent's config by `agentId` via `updateAgentConfig` with complete `source` + `sourceFormat` (max 1 MiB),
- optional `expectedCurrentConfigId` mapped to `expected_current_config_id`, and a per-call `Idempotency-Key` header, returning the new config/input/event IDs.
- Upstream 409 conflicts append an actionable recovery hint (re-read with `omnara_agent_config`/`omnara_get_agent` then retry with `expectedCurrentConfigId`) plus preserved `currentDigest`, and 422 field issues (`path`/`message`/`line`/`column`) are preserved/redacted.

#### `omnara_agent_profiles`

- Narrow, captain-approved admin-boundary override for **agent profiles only**: `list`, `get`, `create`, `update`, `rename`, and `delete` one profile; never wraps org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls`, and the existing `omnara_list_resources(resource: "agent_profiles")` behavior is unchanged (additive tool: 23 → 24).
- `list` maps `name` (case-insensitive glob), `includeStats` → `include_stats`, `statsSince` → `stats_since` (whole UTC hour, requires `includeStats: true`), `sort`, `limit` (1–100, default 50), and `cursor`; items stay `{ id, name, currentConfigId, currentGeneration, updatedAt, agentCount? }` (`agentCount` only when stats are present) with `nextCursor`.
- `get` reads one profile by `aprf_...` and returns `{ agentProfileId, name, currentConfigId, currentGeneration, createdAt, updatedAt, currentConfig }` where `currentConfig` is the bounded, redacted config summary (no source preview).
- `create` requires a literal `name` (trimmed, 1–120 chars, no glob requirement) and **exactly one** of `configId` (`acfg_...`) or `configSource`; sends a per-call `Idempotency-Key` header to `createAgentProfile` only (caller `idempotencyKey` or generated), reports `replayed: true` on HTTP 200, and **never sends `budgets`**.
- `update` requires `agentProfileId`, `expectedCurrentConfigId` (`acfg_...`), and exactly one of `configId`/`configSource`; calls `updateAgentProfile` (`POST .../agent-profiles/{agentProfileId}/config`) and keeps `409` conflict hints plus `currentDigest`/`issues` and `422` field diagnostics.
- `rename` trims the literal `name` and calls `renameAgentProfile`; `delete` calls `deleteAgentProfile` (204) and is destructive: it asks for approval in `ask-destructive` and `ask-mutating` (and unknown/missing actions fail closed to `ask`); `allowArchiveWithoutAsk: true` loosens only `omnara_archive_agent`, so profile delete stays `ask`.
- `configSource` is `{ source, sourceFormat }` validated by `parseConfigSource` (non-empty YAML/JSON text, or a JSON object only with `sourceFormat: "json"`; 1–1,048,576 UTF-8 bytes; unknown keys rejected) and compiled first with `createAgentConfig` (no `Idempotency-Key` in `@omnara/sdk@0.1.67`).
- Peer messaging is **not** a create flag by design: it lives in `AgentConfigDefinition.agents` (`all_project_agents`, `agent_ids`, `agent_profile_ids`) supplied explicitly inside `configSource.source` and passed verbatim; `all_project_agents` defaults to false when omitted, outbound messaging uses the new profile's `config.agents`, inbound uses the calling peer's `config.agents`, and direct `omnara_send_message` works with user credentials;
nothing silently sets `all_project_agents: true`, injects `agents`, or modifies `configSource`/`config.agents`.
- Partial-failure honesty: if `createAgentConfig` succeeds and the profile create/update then fails, the normalized error includes the created `acfg_...` id and says to reuse `configId "<id>"` with action `"create"`/`"update"` so the retry does not recompile a duplicate config; a step-1 failure leaves nothing behind.
- Profile usage is read with `omnara_usage` target `"agent_profile"` (this tool adds no `usage` action).
- Every irrelevant/missing/conflicting argument (both or neither of `configId`/`configSource`, malformed IDs without echoing them, list-only filters on other actions, out-of-range `limit`/`cursor`, invalid whole-hour `statsSince`) is rejected before credentials or network; `list`/`get` are concurrency-safe; outputs are strict per-action schemas and renders are bounded, redacted lines sized by `maxRenderTextChars`.

#### `omnara_skills`

- Narrow, captain-approved **read-only** skills surface for `list`, `list_project`, `get`, and `list_grants` only; it never wraps skill CRUD (`createSkill`/`updateSkill`/`deleteSkill`), grant create/delete/read (`createSkillGrant`/`deleteSkillGrant`/`getSkillGrant`), or archive bytes (`getDaemonSkillArchive`), skill CRUD and grant mutations are deferred out of scope, it has zero local filesystem I/O,
and `allowArchiveWithoutAsk`/`permissionMode` stay user-only.
- `list` calls `listSkills` (`GET /orgs/{org}/skills`) with optional `name` (case-insensitive unquoted glob, up to 200 chars, no control characters or quotes), `ownerKind` → `owner_kind` (`org`/`project`/`user`), `ownerProjectId` → `owner_project_id` (`proj_...`, required when `ownerKind` is `project`), `sort`, `limit` (1–100), and `cursor`.
- Skill summaries are `{ skillId, name, description, revision, revisionId, owner?, createdAt, updatedAt }` (description redacted and bounded by `maxEventTextBytes`) and always omit `skill_md`/`files`.
- `list_project` calls `listProjectAvailableSkills` (`GET /orgs/{org}/projects/{project}/skills`) with full org + project scope resolution (sole visible project auto-selects; missing/ambiguous projects fail with actionable errors), maps `availability_source` (`direct`/`grant`), and labels each item's `availability` as `{ source: "direct" }` or `{ source: "grant", grantId }`.
- `get` calls `getSkill` (`GET /orgs/{org}/skills/{skillId}`) and returns a redacted, byte-bounded `skill_md` preview (capped by `maxEventTextBytes`, `skillMdTruncated: true` when cut) plus `files` metadata
capped at 200 entries (`filesTruncated: true` beyond that, each `path` redacted and surrogate-safely bounded to 512 chars (`MAX_SKILL_FILE_PATH_CHARS`, `sliceCharsSafe`), integer `size` preserved) with zero filesystem reads and no archive-byte fetch.
- `list_grants` calls `listSkillGrants` (`GET /orgs/{org}/skills/{skillId}/grants`) and maps `{ grant, target_project }` to `{ grantId, skillId, targetProjectId, targetProjectName?, createdAt }` with `targetProjectName` redacted and surrogate-safely bounded to 256 chars (`MAX_TARGET_PROJECT_NAME_CHARS`, `sliceCharsSafe`) and `sort` limited to `name`/`-name`/`created_at`/`-created_at`.
- Org-scoped actions (`list`, `get`, `list_grants`) use `resolveOrgId` (explicit `orgId` > `/omnara use` session org > configured default > sole visible org; org-key `/me` 403 returns actionable guidance) and never probe projects.
- Malformed IDs, cross-action arguments, missing/mismatched `ownerProjectId`, invalid `availabilitySource`/`sort`, out-of-range `limit`/`cursor`, and `name` filter violations are rejected before credential resolution or network without echoing input; `404`/`422` responses normalize via `normalizeToolError`; outputs are strict per-action schemas with bounded, redacted renders sized by `maxRenderTextChars`.
- Surrogate-safe previews: unknown argument keys (64 code units), skill file paths (512 chars), and grant target project names (256 chars) are redacted before `sliceCharsSafe` truncation, so an emoji/4-byte character at the boundary stays intact instead of becoming a lone surrogate.

#### `omnara_read_timeline`

- Reads saved events (`events`), turn summaries (`turns`, via `beforeTurnSequence`), one turn's events (`turn_events`, requires `turnId`), one full durable event (`event`, requires `sequence`, `limit: 1` sequence-window fetch with exact-sequence verification and a clear not-found error),
- or one turn's OTel trace (`trace`, requires `turnId`, optional `traceVariant` `otel`/`langfuse`/`braintrust`/`langsmith` mapped to `variant`, bounded/redacted trace JSON plus `resourceSpanCount`/`spanCount`/`truncated`; incompatible args rejected before network) with sequence-based pagination.
- Answer `text`/`error` blocks come first with real newlines preserved; internal `reasoning` is omitted by default and only returned in a separate labeled `reasoning` field/block with `includeReasoning: true`, rendered under `Reasoning (internal scratchpad):` (never crowding or masquerading as the answer).
- Single-event views (`event` or `events`/`turn_events` with one event, `limit: 1`) render full text bounded by `maxEventTextBytes` (not the 400-char preview or 4,096-char multi-item list budget); multi-event lists stay compact with `previewLine` and `Read full event with omnara_read_timeline(view: "event", sequence: <N>)` hints.
- Truncates oversized event text by UTF-8 bytes (`truncated: true` + `artifactId` pointer for media references, redaction before truncation) and caps the canonical JSON by `maxResponseBytes`; when `maxResponseBytes` fits no event the render says `No events fit within maxResponseBytes; raise maxResponseBytes to read them.` without a no-progress cursor hint,
- and truncated events use the neutral `Event content truncated to fit the per-event or response byte limit.` wording (`Output truncated by maxResponseBytes.` stays budget-specific).
- `view: 'messages'` is a conversation preset (`agent_input` + `model_output`): with neither `beforeSequence` nor `afterSequence` it scans backward from the newest page (`before_sequence: 0`), so `limit: 1` returns the latest conversation message in one call; an explicit `eventKinds` with `messages` is rejected (`use the events view for custom eventKinds`).
- Optional `eventKinds` (unique `agent_input`/`model_output`/`tool_result`/`context_checkpoint` values; `events`/`turn_events` only) and `contains` (1–200 characters after trimming, case-insensitive; `events`/`turn_events`/`messages` only) filter reads pre-network validated, with non-echoing rejections re-raised as `OmnaraInvalidArgumentError`.
- `contains` is matched only against already-redacted projected event text (`projectAgentEvent()` runs `redactSecrets()` before matching) and against `reasoning` only when `includeReasoning: true`; an echoed `contains` (render `Filter:` line, presenter suffix) is redacted, whitespace-collapsed, and clipped to 64 characters on a surrogate-safe boundary.
- Filtered reads run one bounded client-side multi-page scan: at most `10` pages, `500` raw events, and `100` events per page, under the shared `30,000 ms` read deadline, aborting before and after each fetch; a non-advancing, repeated, or empty-but-advertised cursor stops with `stopReason: 'cursor_stalled'`.
- Scan metadata: `latestOverallSequence` (unknown → `null`), `scannedEvents`, `scannedPages`, `partial`, and `stopReason` (`limit_reached`, `end_of_log`, `scan_cap`, `timeout_budget`, `byte_budget`, `cursor_stalled`), with gap-free continuation cursors (`nextBeforeSequence`/`nextAfterSequence`; forward `end_of_log` reports `nextAfterSequence: null`); matched events stay chronological (newest last).
- Unfiltered `events`/`turn_events` reads keep the single-request fast path (one SDK call, the same output fields, no scan metadata).
- The filtered render leads with `Latest overall seq: <N>` (when known), `Showing <M> (scanned <K> events across <P> page(s)[, partial — continue with beforeSequence/afterSequence <C>])`, and `Filter: …`; a single matched event renders its full text bounded by `maxEventTextBytes`, mirroring the unfiltered single-event render.
- Durable recovery path after aborts or disconnects.

#### `omnara_watch_agent`

- Starts, inspects,
- stops, or prunes local retained snapshots of a host-side live event watch for one agent (`status` is allowed in `ask-mutating` and all watch actions/notify are allowed in the default `ask-destructive`; in `ask-mutating`, `start`/`stop`/`prune_retained` ask for approval and `stop` keeps that classification with or without `forget`;
- opting into `notify` also asks: `followup`/`steer` authorize background turn wake-ups that may spend model tokens, while `inject` only queues silent model-facing context and
- never wakes an idle driver).
- `start` resolves scope and opens one stream with an optional `afterSequence` resume cursor: omitting it runs one bounded `listEvents` lookup (`before_sequence: 0`, `limit: 1`) for the current latest saved-event sequence and starts both the stream and wake baseline there so starting a watch never replays historical events (if the lookup fails, start fails closed before opening a stream or arming);
- passing an explicit value to override starts from that cursor and can deliberately replay.
- `start` is rejected with an actionable stop hint when `maxActiveStreams` is reached.
- Inactive errored watch states are retained only within `2 * maxActiveStreams` state entries; evicting the oldest inactive errored state frees its ring buffer/delta previews and disarms its wake arm.
- Retained stopped snapshots (from explicit stop, idle eviction, or a failed restart restoring its prior snapshot) report `active: false` and `connectionState: "stopped"` in `omnara_watch_agent` status/stop, `omnara_wait_for_update`, and `/omnara watches`; `not_started` is reserved for an agent present in neither live nor retained state, and live errored states keep `connectionState: "error"` until stopped.
- Local retained snapshots (cursor/buffer only) can be dropped with `omnara_watch_agent(action: "stop", forget: true)` or all at once with `action: "prune_retained"` (and via `/omnara unwatch <agentId> --forget` / `/omnara watches --prune`); active and live errored watch states stay untouched, server history is untouched, and a future implicit-baseline watch starts from the latest saved event.
- Optional `notify` (`off` default, `inject`, `followup`, `steer`), `notifyEvents`, and `includeIntermediateToolUse` opt into the [reactive wake bridge](#opt-in-reactive-wake-bridge); these args are rejected on `status`/`stop`, and `notify` other than `off` requires a `dsh` agent context.
- By default notify wakes only on terminal `model_output` answers (`end_turn`, `refusal`, `content_filter`, `error`), `interaction` updates, and `stream_error`;
- intermediate `tool_use` steps and recovered tool failures do not wake unless opted in with `includeIntermediateToolUse: true` (re-enables intermediate `model_output` `stop_reason: "tool_use"` wakes only) or `notifyEvents: ["tool_result_failed"]` (wakes only for `tool_result` outcomes `failed`, `denied`, or `canceled`).
- Idle watches are evicted after `streamIdleTtlMs` (which also disarms wake delivery); terminal stream errors clear ephemeral delta previews; `status`/`stop` never call the network.
- Delta previews are off by default: with `streamDeltas: false` (default) the SSE request carries `stream_deltas: false` and delta frames/buffers are skipped completely; `streamDeltas: true` opts back into best-effort delta buffering.

#### `omnara_wait_for_update`

- Waits up to `timeoutMs` (default and maximum `defaultWaitTimeoutMs`, 30,000 ms by default; host ceiling 120,000 ms) for a new saved event, a tool-call/interaction update, or a reconnect that needs an authoritative refresh; live `defaultWaitTimeoutMs` edits apply to the next wait **up to the boot-time declared budget** (lowering takes effect immediately; raising above the boot value needs a host restart).
- Wakes immediately on buffered events, settles on timeout or `exec.signal` abort without stopping the shared watch, and returns bounded, redacted JSON plus the `nextSequence` cursor.
- Saved events carry answer `text` only (reasoning scratchpad is never projected into wait/wake summaries); a single settled event renders its full text with newlines preserved bounded by `maxEventTextBytes`, while multi-event waits stay compact with full-event hints.
- With no live watch, wait metadata mirrors the retained snapshot (`lastSavedSequence`, `needsAuthoritativeRefresh`, `connectionState: "stopped"`; `not_started` only when neither live nor retained state exists), without replaying events, and notes the snapshot has no open stream or auto-wake.
- If `maxResponseBytes` fits no buffered event it returns `status: "timeout"`, `reason: "budget_too_small"` with a raise-budget/`omnara_read_timeline` render hint instead of an empty update.

#### `omnara_interactions`

- Lists Omnara interactions for a project or for one agent with optional `includeSubagents` (agent lists default to `true` for backwards compatibility and send `include_subagents: true`; `false` excludes subagents; rejected on project lists and resolve) with cursor/limit pagination, or resolves an open interaction with answers mapped to the real resolve request.
- Forms are bounded at 20 context items/questions/options/answers, and anything beyond a cap is reported explicitly with additive `omittedContext`/`omittedQuestions`/`omittedOptions`/`omittedAnswers` counts and `(N more ... omitted)` render markers (never silently dropped).
- Resolve is a gated mutation; a `409` conflict reports an actionable redacted already-resolved/canceled hint so the caller refreshes with `omnara_interactions` instead of retrying blindly.

#### `omnara_artifact`

- Reads artifact metadata and digest (`get`), a bounded UTF-8 text preview — including bounded,
- redacted `application/json`/`+json` previews and a safe NUL-free strict-UTF-8 fallback for `application/octet-stream`/empty content with a known text extension (`.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.ts`, `.js`, `.mjs`, `.py`, `.csv`, `.tsv`, `.xml`, `.toml`, `.html`, `.css`, `.sh`, `.sql`, marked `previewFallback: "extension_utf8"`) —
- capped by `maxEventTextBytes` and `maxResponseBytes` with `truncated: true` and digest (`read`; redaction runs before truncation, other binary/unknown content returns metadata and digest only and no text is decoded), or timeline-derived artifact references from one bounded agent event scan (`list_from_timeline`; never a global list — the API has no global artifact listing).
- Zero local filesystem I/O: nothing is written, and no local path is returned.

#### `omnara_memory_stores`

- Lists project memory stores (`list` with optional name glob, cursor, limit) or organization memory stores (`list_org`), reads one store (`get`), or creates, updates, or deletes a store (`create`/`update`/`delete`).
- Deletes are destructive and permanently remove the store and ask for approval in the default `ask-destructive` mode; create/update ask in `ask-mutating` mode.

#### `omnara_memory_files`

- Lists memory store files/directories (`list` with optional path filter and pagination),
- reads a bounded UTF-8 text preview with `truncated: true` and `X-Omnara-File-Digest` digest (`read`; `application/octet-stream`/empty content with a known text extension and NUL-free valid UTF-8 bytes returns a bounded redacted preview marked `previewFallback: "extension_utf8"`, while other binary or unknown content returns metadata + digest only and no text is decoded),
- writes UTF-8 text purely in memory (`write`; refuses payloads over `MAX_MEMORY_FILE_BYTES` (10,485,760 bytes / 10 MiB) before any API call and passes optional `expectedDigest` as `expected_digest` for optimistic concurrency),
- or deletes a file (`delete`; requires `expectedDigest`, destructive, permanently removes the file, and asks for approval in the default `ask-destructive` mode; write asks in `ask-mutating` mode).
- Zero local filesystem I/O.

#### `omnara_agent_backlog`

- Inspects or reorders an agent's queued backlog: `list` (pagination via cursor/limit, redacted/bounded entries, `nextCursor`, `truncated`, response-byte capped), `move` (requires `inputId` and `position` `front`/`back`/`before`/`after`; `before`/`after` require `anchorInputId`, `front`/`back` forbid it), `promote` (queued input to steering, optional `cancelOpenInteractions` boolean),
- `demote` (steering input to queued; requires `inputId`), and `cancel` (queued input; requires `inputId`).
- `list` is concurrency-safe and allowed in `ask-destructive`; mutations are allowed in `ask-destructive` and ask in `ask-mutating`; unknown actions fail closed; cross-action arguments (including `inputId` on `list`) are rejected before credentials/network.

#### `omnara_tokens`

- Lists your Omnara personal access tokens as non-secret safe metadata only (`id`, `tokenId` display identifier, `name`, `createdAt`, `lastUsedAt`, `revokedAt`; token/secret/hash/value fields are never read or returned; paginated, redacted, response-byte capped) or permanently revokes one token by `tokenId` (`pat_...`).
- Revocation is destructive and irreversible and asks for approval in `ask-destructive` (and `ask-mutating`/`ask-all`) with an explicit destructive warning; `list` is concurrency-safe.

#### `omnara_cron_triggers`

- Full SDK-exact cron-trigger surface (`list`, `get`, `create`, `update`, `delete`, `run`) with bounded, redacted previews and strict per-action output schemas.
- Verified SDK methods: `listCronTriggers`, `getCronTrigger`, `createCronTrigger`, `updateCronTrigger`, `deleteCronTrigger`, `runCronTrigger`; `create`/`run` always resolve an `Idempotency-Key` (caller-supplied verbatim or generated), send it, echo it in `idempotencyKey`, and render `Retry key:`, while `update`/`delete` reject `idempotencyKey` because the SDK exposes no headers for them.
- Scope uses standard precedence (explicit arg > `/omnara` session default > configured default > sole visible auto-select); ambiguous orgs/projects list every visible `{ id, name }` and never guess.
- `create` accepts `agent`, `profile`, or `integration` targets, requires `name` (SDK `ResourceName` policy: 1-64 code points before and after NFC normalization, returned NFC-normalized; ordinary spaces accepted; no edge Unicode whitespace, invisible/control/format/default-ignorable/U+2800 characters, or U+FFFD),
- `cron` (9-256 chars, `TZ=`/`CRON_TZ=` prefixes rejected), and `messageTemplate` (max 65,536 chars; required for `agent`/`profile`, rejected when the target is `integration`), with optional `timezone` (max 64 chars), `enabled` (default `true`; `false` pauses future firings and updates preserve the current value when omitted),
`deliveryMode` (accepted for `agent` targets and rejected for `profile`/`integration` targets), and `idempotencyKey` (1-255 chars).
- An `integration` target requires `integrationId` (`^itg_[a-z2-7]{26}$`, `INTEGRATION_ID_PATTERN`) and a plain-object `settings` (`parseIntegrationSettings`: array/`null`/non-object rejected; serialized JSON max 65,536 bytes, `MAX_INTEGRATION_SETTINGS_BYTES`);
mixing `agentId`/`agentProfileId` with `integrationId`, `settings` without `integrationId`, `messageTemplate`, or `deliveryMode` is rejected before credentials/network without echoing input. The wire body sends `target: { type: "integration", integration_id, settings }` with `message_template` omitted,
still resolves/sends/echoes `Idempotency-Key` on `create` (and renders `Retry key:`), and `400`/`409`/`422` server schema-validation errors keep redacted/bounded `issues` through `normalizeToolError`.
- `update` requires `cronTriggerId` (`^cron_[a-z2-7]{26}$`) and at least one mutable field (`name`, `cron`, `timezone`, `messageTemplate`, `enabled`, agent `deliveryMode`, or paired `integrationId` + `settings`); `integrationId` and `settings` are required together and sent as `{ type: "integration", integration_id, settings }`,
target type/ID are immutable (it reads the trigger first and rejects retargeting before any update call), `messageTemplate`/`deliveryMode` with an integration target are rejected, and `idempotencyKey` is rejected on `update`.
- `deliveryMode` is omitted unless provided so omitted updates preserve the current mode, and `enabled: false` copy states it pauses future firings (reversible) while `delete` is the permanent option.
- `delete` requires `cronTriggerId`; its copy is honest: permanent with no undo, already-launched agents keep running, and active watches on those agents are unaffected (`omnara_watch_agent`/`omnara_cancel_agent` remain the tools for those).
- `run` requires `cronTriggerId` and returns `{ agentId, agentIdKind, idempotencyKey }` honestly: an explicit `agent_id: null` maps to `agentIdKind: "integration"` (no agent launched) and an agent id maps to `"agent"` with a short follow-up hint that `omnara_watch_agent`/`omnara_read_timeline` can follow the launched agent; both branches render a `Retry key:` line and no watch is started automatically,
- while a bodyless or non-JSON 200 (or a 204) maps to `"unknown"` with a confirm-via-`omnara_list_agents`-before-re-running hint instead of claiming integration; a JSON-content-type body whose `agent_id` is missing or malformed, including an empty or unparsable JSON 200, fails closed earlier in the SDK response schema and returns no hint or `Retry key:`.
- `list` maps `name` (case-insensitive glob `*`, `?`, `\` escapes, 1-200 chars), `agentId` (`agent_id`), `agentProfileId` (`agent_profile_id`), `integrationId` (`integration_id`), `sort`, `cursor`, and `limit` (1-100, default 50); IDs and the name bound reject before credentials/network without echoing input.
- `get` requires `cronTriggerId` matching `^cron_[a-z2-7]{26}$` and rejects invalid/missing IDs pre-network.
- Maps all three target types: `agent` (`agentId`, optional `deliveryMode`), `profile` (`agentProfileId`), and `integration` (`integrationId` plus redacted `settingsPreview`/`settingsTruncated`); unrecognized/malformed targets map to `{ type: "unknown" }` and are never reported as an empty agent.
- Unrecognized/future `last_run.state` values map to `lastRun: null` (never fabricated as `failed`).
- `messageTemplatePreview` and integration `settingsPreview` (via `redactedSettingsPreview`, `MAX_SETTINGS_PREVIEW_BYTES = 512`) are redacted before truncation and capped at 512 UTF-8 bytes with `messageTemplateTruncated`/`settingsTruncated` flags; `failureReport` and `lastRun` are separate fields and never merged.
- Integration `settings` validation measures canonical JSON (`jsonByteLength`) after own-key normalization: own `__proto__` keys are preserved via `setOwn` (in `redactDeep`, `normalizeForJson`, `redactJsonValue`, and `redactValue`) as own enumerable properties, so they count toward the 65,536-byte outbound cap and stay present (redacted) in `settingsPreview`/`presentCall`/`presentResult`.
- List results are trimmed by `trimToBudget` against `maxResponseBytes` (131,072 default) after the 512-byte preview cap, so 50 triggers × 64 KiB templates stay bounded;
shrink detection compares preview/failure content (not object identity) so `truncated: true` always implies strictly shorter content, and if one row cannot fit even after shrinking previews, `list` fails with the same typed `maxResponseBytes` error as `get` rather than returning an over-budget payload.
- Renders are redacted and bounded by `maxRenderTextChars`; `404`/`422` responses normalize through `normalizeToolError`; zero local filesystem I/O.
- Permissions: `list`/`get` are `allow` in `ask-destructive`/`ask-mutating`, `ask` in `ask-all`, `allow` in `allow-all`; `create`/`update`/`run` are `allow` under `ask-destructive`, `ask` under `ask-mutating`/`ask-all` (with a spend-cost `displayReason`: `run` can launch an agent and spend model tokens);
`delete` is `ask` in every approval mode and is destructive; `allowCronDeleteWithoutAsk: true` flips only cron `delete` under `ask-destructive` (cron-delete-only opt-in; never loosens archive/memory/profile/token or cron create/update/run); unknown/missing/non-string actions fail closed to `ask`.
- For a one-shot delayed run use `omnara_send_message`'s `scheduledFor` (strict ISO 8601 timestamp with timezone, in the future and at most 90 days ahead, mapped to `scheduled_for`) instead of a cron trigger:
the SDK `CreateCronTriggerRequest`/`UpdateCronTriggerRequest` carry no one-shot delay field (`name`, `target` including `type: 'integration'` with `integration_id` + `settings`, `cron`, optional `timezone`, optional `message_template`, optional `enabled`), so cron triggers recur on `cron`/`timezone` (all target types) and are paused with `enabled: false`.

#### `omnara_usage`

- Compact read-only model usage reader: `target: "project" | "org" | "agent_profile" | "agent"` maps to `getProjectUsage`/`getOrgUsage`/`getAgentProfileUsage`/`getAgentUsage` (optional whole-UTC-hour `since`/`until`, `includeSubagents` for profile/agent, `projectIds` → `include_project_ids` for org reports); `view: "timeseries"` (target `org` only) maps to `getOrgUsageTimeseries` with `timezone`,
- `interval`, `metric`, `groupBy`, `groupLimit` (1–100, requires `groupBy`), `projectIds` → `project_ids`, `agentProfileIds` → `agent_profile_ids`, and `includeSubagents` (requires `agentProfileIds`).
- Returns bounded/redacted totals, per-model rows (max 50 + `omittedModels`), bucket-aligned series (max 50 + `omittedSeries`, response-byte cap + `omittedBuckets`/`truncated`).

**Artifact/media forwarding SDK limitation (verified in `@omnara/sdk@0.1.67`):**

- `sdk.gen-h0DJOX-c.d.ts` defines `CreateAgentInputContentBlock` as `text | media` only (no `media_ref`/`artifact_id`) and `AgentLaunchInitialInput.content_blocks` as `TextContentBlock[]` only; `media_ref` appears only in persisted/read unions.
- Therefore v0.8.0 deliberately adds **no** `artifactIds`/`media_ref` forwarding to `omnara_send_message` or `omnara_launch_agent` and does **not** substitute inline base64 media.
- `omnara_artifact` remains honest about the SDK surface: `0.1.67` exposes only `getArtifact` and `getArtifactContent` (no global artifact list/upload/delete), and artifact-`media_ref` forwarding stays out of scope until the SDK create shape supports it.

## First-turn prompt token estimate (26 tools)

| Family | Tools (estimated tokens) | Family total |
|---|---|---|
| Auth | `omnara_auth_status` 62, `omnara_login_start` 51, `omnara_login_poll` 98, `omnara_logout` 48 | 259 |
| Projects & agents | `omnara_list_projects` 129, `omnara_list_resources` 633, `omnara_list_agents` 491, `omnara_get_agent` 335, `omnara_launch_agent` 1009, `omnara_send_message` 684, `omnara_cancel_agent` 197, `omnara_archive_agent` 151, `omnara_agent_config` 391 | 4,020 |
| Profiles & skills | `omnara_agent_profiles` 797, `omnara_skills` 506 | 1,303 |
| Timeline, watch & wait | `omnara_read_timeline` 675, `omnara_watch_agent` 774, `omnara_wait_for_update` 180 | 1,629 |
| Interactions & artifact | `omnara_interactions` 533, `omnara_artifact` 385 | 918 |
| Backlog & tokens | `omnara_agent_backlog` 426, `omnara_tokens` 183 | 609 |
| Memory | `omnara_memory_stores` 387, `omnara_memory_files` 419 | 806 |
| Usage | `omnara_usage` 694 | 694 |
| Cron triggers | `omnara_cron_triggers` 634 | 634 |

**Total: 43,452 serialized chars → 10,872 estimated tokens** — sum of per-tool `ceil(chars / 4)`; family totals sum to the same 10,872.

Method: each tool's model-facing schema is projected with `projectToolSchema(tool, true)` from `@deepseek-ai/dsh-tools` (only `name`, `description`, and `parameters`; execution, output schemas, renderers, and presenters are excluded), serialized as `{ name, description, parameters }` JSON, and estimated as `Math.ceil(chars / 4)` using the UTF-16 code-unit length.

This is a deterministic **`chars / 4`** heuristic (no tokenizer dependency is installed), not a provider-exact tokenizer, so actual token counts vary slightly by tokenizer vocabulary; system prompt guidance, tool-result content, and provider-specific tokenizer overhead are not included,
and the recorded numbers are pinned by `tests/tool-prompt-budget.test.ts` together with the README and plan log so a model-facing definition change cannot drift silently.

## Configuration

Cordis row `config` exposes **22 keys** with defaults (validated on activation; invalid URLs fail activation): **12 `.volatile()` live fields** (`apiBaseUrl`, `issuerUrl`, `allowArchiveWithoutAsk`, `allowCronDeleteWithoutAsk`, `permissionMode`, `defaultOrgId`, `defaultProjectId`, `streamDeltas`, `maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, `maxAutoWakesPerHour`)
are live-writable via `form.mutate(...)` → `$DSH_HOME/profiles/<name>/cordis.patch.yml` and the `dsh-web` Plugin Manager **Configure** page (the two URL fields persist live but are read once at `apply()`; **changes require a plugin reload/restart** and backend switching stays reload-gated), while
 the **10 strictly patch-only fields** (`credentialRefName`, `allowInsecureHttp`, `tokenName`, `maxEventTextBytes`, `maxRenderTextChars`, `maxResponseBytes`, `maxActiveStreams`, `streamIdleTtlMs`, `maxPollWaitMs`, `maxPendingLogins`)
take effect only from the config file on reload. The **sole persistent config file** is `$DSH_HOME/profiles/<name>/cordis.patch.yml` — there is no separate custom config file (no `~/.omnara-dsh.json`, zero `node:fs` in plugin runtime); `/omnara use` defaults are in-memory only for the host session.

Copy-paste `cordis.patch.yml` snippet (adjust IDs; defaults shown are optional):

```yaml
- insert:
    - id: dsh-omnara
      name: dsh-omnara
      config:
        defaultOrgId: org_xxx
        defaultProjectId: proj_xxx
        permissionMode: ask-destructive
        # allowArchiveWithoutAsk: true # archive-only opt-in (ask-destructive); one-way, no unarchive
        # allowCronDeleteWithoutAsk: true # cron-delete-only opt-in (ask-destructive); archive/memory/token unaffected
        # permissionMode: allow-all # temporarily, only if you need archive/delete without approvals
```

**Scope precedence:** explicit tool arg > `/omnara use <projectId> [orgId]` in-memory session default > `cordis.patch.yml` / `dsh-web` Configure page (`defaultOrgId` / `defaultProjectId`) > auto-selected sole visible org AND sole visible project.

- Single-org/single-project accounts can leave both `defaultOrgId` and `defaultProjectId` blank for auto-select; blank or whitespace-only configured values are treated as unset, and clearing them in the `dsh-web` Configure page emits `{ op: 'unset', path: [...] }` (never `""`/`null`) so auto-select applies again.
- When multiple visible orgs/projects exist, calls fail with an actionable list of every visible `{ id, name }` pair and ask for `orgId`/`projectId` or the config default (never guesses); zero visible gives a clear error.
- Org-key credentials cannot discover organizations via `/me` (`403`): pass `orgId` or set `defaultOrgId` (or `/omnara use <projectId> <orgId>`); `/omnara projects` lists projects for an active org.

| Key | Default | Notes | `dsh-web` UI |
|---|---|---|---|
| `apiBaseUrl` | `https://api.omnara.com/v1` | Omnara API base URL; must be `https:` unless `allowInsecureHttp` + loopback host; reload required. | live (volatile) |
| `issuerUrl` | `https://app.omnara.com` | OAuth issuer; same HTTPS rule and origin match; reload required. | live (volatile) |
| `credentialRefName` | `OMNARA_TOKEN` | Credential reference resolved per operation through `ctx.credentials`. | patch-only |
| `defaultOrgId` / `defaultProjectId` | unset | Optional persistent scope defaults; blank = auto-select (see scope precedence). | live (volatile) |
| `tokenName` | `dsh-omnara (<host>)` | Device-login token name (max 64 chars) for dashboard display. | patch-only |
| `permissionMode` | `ask-destructive` | `ask-destructive` default; `ask-mutating`, `ask-all`, or `allow-all`; user-only. | live (volatile) |
| `allowArchiveWithoutAsk` | `false` | Archive-only opt-in under `ask-destructive`; one-way (no unarchive); memory delete and token revoke stay ask; user-only. | live (volatile) |
| `allowCronDeleteWithoutAsk` | `false` | Cron-delete-only opt-in under `ask-destructive`; archive/memory/profile/token actions unaffected. | live (volatile) |
| `maxEventsPerRead` | `50` | Default 50; hard max 500; watch retention capped at 200. | live (volatile) |
| `maxEventTextBytes` | `65536` | Per-event text cap (64 KiB) and full single-event ceiling. | patch-only |
| `maxRenderTextChars` | `4096` | Compact list-summary render budget; not applied to full single-event reads. | patch-only |
| `maxResponseBytes` | `131072` | Canonical JSON response cap; below ~480 bytes waits return `budget_too_small`. | patch-only |
| `maxActiveStreams` | `8` | Max concurrent SSE watches; retained errored state capped at `2 * maxActiveStreams`. | patch-only |
| `streamIdleTtlMs` | `900000` | Idle watch eviction TTL. | patch-only |
| `streamDeltas` | `false` | Opt-in ephemeral SSE delta previews (default off). | live (volatile) |
| `defaultWaitTimeoutMs` | `30000` | Default wait timeout; hard max 120000. | live (volatile) |
| `maxPollWaitMs` | `30000` | Login poll window; hard max 120000. | patch-only |
| `maxPendingLogins` | `5` | Pending login cap; hard max 20. | patch-only |
| `allowInsecureHttp` | `false` | Test-only loopback `http:` opt-in. | patch-only |
| `notifyDebounceMs` | `1500` | Wake debounce 0–60000 ms; `0` delivers immediately. | live (volatile) |
| `maxAutoWakesPerHour` | `30` | Per-watch 60-minute wake cap; auto-pauses when hit. | live (volatile) |

### Configuration details

- **`apiBaseUrl`:** Must be `https:` unless `allowInsecureHttp` and a loopback host. Editable in the `dsh-web` Configure page **Advanced** group; Save persists to `cordis.patch.yml`, and **changes require a plugin reload/restart** (the URL is read once at `apply()`, so backend switching stays reload-gated). Loopback `http:` test mocks require `allowInsecureHttp: true` in `cordis.patch.yml` (YAML-only, not exposed in the UI).

- **`issuerUrl`:** OAuth issuer; same HTTPS rule and `https:`-unless-loopback requirement. Editable in the `dsh-web` Configure page **Advanced** group; **changes require a plugin reload/restart**, and loopback `http:` test mocks require `allowInsecureHttp: true` in `cordis.patch.yml` (YAML-only).

- **`credentialRefName`:** POSIX env-style reference resolved per operation through `ctx.credentials`.

- **`defaultOrgId / defaultProjectId`:** Optional persistent defaults used when a tool argument and the in-memory `/omnara use` session default omit the ID (precedence: explicit tool arg > session default > `cordis.patch.yml` / `dsh-web` Configure page config default > sole visible org/project auto-select).
- Single-org/single-project accounts can leave both blank for auto-select; blank or whitespace-only configured values are treated as unset, and clearing them in the `dsh-web` Configure page emits `{ op: 'unset', path: [...] }` (never `""`/`null`) so auto-select applies again.
- An explicit tool argument always overrides these; multiple visible orgs/projects fail with an actionable list of every visible `{ id, name }` (never guessed), and zero visible gives a clear error.

- **`tokenName`:** Device-login token name (max 64 chars), so the token is distinguishable from CLI tokens in the Omnara dashboard.

- **`permissionMode`:** `ask-destructive`, `ask-mutating`, `ask-all`, or `allow-all`.
- Default `ask-destructive` asks ONLY for `omnara_archive_agent`, `omnara_cron_triggers(action: "delete")`, memory `delete` actions, `omnara_agent_profiles(action: "delete")`, and `omnara_tokens(action: "revoke")`, and fails closed (`ask`) for unknown/unlisted `omnara_*` tools or actions;
- every other explicitly enumerated shipped action (login, logout, launch, send, cancel, watch/notify, backlog list/mutate, interactions resolve, artifact reads, memory create/update/write, agent_backlog mutations, cron list/get/create/update/run, tokens list, all reads) runs smoothly without approval.
- Explicit `ask-mutating` preserves the stricter previous matrix, `ask-all` asks for every Omnara tool, and `allow-all` allows all.
- `allowArchiveWithoutAsk: true` is an archive-only opt-in under `ask-destructive`; `permissionMode` and `allowArchiveWithoutAsk` are user-only configuration (no LLM tool or `/omnara` command can change them).
- In approvals-disabled chat apps such as Fish Pocket (no interactive approval prompt UI), archive/delete fail closed unless you enable approvals or temporarily set `permissionMode: allow-all` in `cordis.patch.yml` (never silently bypass; revert after).

- **`allowArchiveWithoutAsk`:** Boolean, default `false`. Applies ONLY to `omnara_archive_agent` under `permissionMode: ask-destructive`; `ask-mutating` and `ask-all` still ask.
- Archive is one-way: `@omnara/sdk@0.1.67` has no unarchive endpoint, and archived history stays readable via `include_archived`/`--archived`; memory delete and token revoke remain `ask`.
- Togglable in `cordis.patch.yml` or the `dsh-web` Configure page; **user-only — no LLM tool or `/omnara` command flips `allowArchiveWithoutAsk` or `permissionMode`**.

- **`allowCronDeleteWithoutAsk`:** Boolean, default `false`. Applies ONLY to `omnara_cron_triggers(action: "delete")` under `permissionMode: ask-destructive`; `ask-mutating` and `ask-all` still ask.
- It never loosens cron `create`/`update`/`run`, `omnara_archive_agent`, memory delete, agent profile delete, or token revoke; `allowArchiveWithoutAsk` stays archive-only.
- Togglable in `cordis.patch.yml` or the `dsh-web` Configure page (Advanced group); **user-only — no LLM tool or `/omnara` command flips `allowCronDeleteWithoutAsk` or `permissionMode`**.

- **`maxEventsPerRead`:** Hard max `500` (Omnara `GET /events` allows `limit: 1..500`, default 100; default stays 50 for mobile friendliness).
- Durable watch ring/delta preview retention is independently capped at `min(maxEventsPerRead, 200)` (`RETAINED_EVENT_CAP = 200`), so raising the read page size to 500 does not multiply per-watch memory.

- **`maxEventTextBytes`:** Per-event text cap (64 KiB / 65,536 B) and the safety ceiling for full single-event reads/renders; reasoning is separately bounded by the same byte cap when included.

- **`maxRenderTextChars`:** Compact list-summary render budget (multi-event timeline/wait rows, turns overview, `/omnara` command listings, other tool cards); single-event full reads (`view: "event"`, `limit: 1`, single settled wait) are NOT re-capped at 4,096 and instead use `maxEventTextBytes`.

- **`maxResponseBytes`:** Canonical JSON response cap for timeline reads, waits, interaction lists/resolve, artifact reads/timeline scans, and memory store/file lists and reads.
- Practical floor: values below ~480 bytes cannot fit a minimal `omnara_wait_for_update` result with one event; such a wait returns `status: "timeout"`, `reason: "budget_too_small"` with a raise-budget/`omnara_read_timeline` hint instead of an empty update.

- **`maxActiveStreams`:** Maximum concurrent host-side SSE watches.
- Extra `start` calls fail with a hint to stop an unused watch.
- Inactive errored watch states are retained in a bounded window of at most `2 * maxActiveStreams` state entries; the oldest inactive errored state is evicted (freeing its ring buffer/delta previews and disarming its wake arm) when a new watch needs room.

- **`streamIdleTtlMs`:** Idle watch eviction: a watch with no stream activity for this many milliseconds is stopped and its stream aborted.

- **`streamDeltas`:** Opt-in ephemeral SSE delta previews.
- `false` (default) sends `stream_deltas: false`, skips delta buffering/`deltaPreviews` allocation, and delivers **complete saved events only** with identical final model output; there is **no live-typing delta UI**, and the setting applies to the **next watch start**.
- `true` sends `stream_deltas: true` and retains best-effort delta preview buffering.

- **`defaultWaitTimeoutMs`:** Hard max `120000`; default `30000`.
- Live edits apply to the next wait **up to the boot-time declared budget**: the model-facing max/description and the declared `omnara_wait_for_update` tool timeout are fixed at registration and refresh on the next host start, so lowering takes effect immediately while raising above the boot value needs a host restart.

- **`maxPollWaitMs`:** Hard max `120000`; internal login poll window.

- **`maxPendingLogins`:** Hard max `20`; expired sessions evicted first, then oldest.

- **`allowInsecureHttp`:** Test-only opt-in; permits `http:` only for loopback hosts.

- **`notifyDebounceMs`:** Integer `0`–`60000`.
- Trailing debounce window that coalesces opt-in wake signals into one wake; `0` delivers immediately without a debounce timer.

- **`maxAutoWakesPerHour`:** Integer `1`–`1000`.
- Hard per-watch sliding 60-minute wake cap; hitting it auto-pauses the wake bridge with a diagnostic notice and no further wakes until re-armed by a new start or stop/start.

### Plugin Manager Configure page (dsh-web)

The **`dist/ui/client.js`** browser bundle renders the `dsh-web` Plugin Manager Configure surfaces. It is a classic script (no ESM/CJS syntax) exported as `./client`;
`dsh.client` declares `platform: "web"` and `inject` = `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-settings`, and `@deepseek-ai/dsh-client-ui-plugin-manager` (no `immediately`; that stage-one flag throws under `@deepseek-ai/dsh-client-modules@0.3.0-rc.5` script isolation), so it is **web-only** and never loaded by CLI, headless, or Fish Pocket profiles.
It exports `apply` and `inject: ['slots', 'locale', 'configForms']`. `apply` registers **both** `plugins.row.config` keyed **`dsh-omnara#dsh-omnara`** (`RowConfigPage`) and `plugins.bundle.config` keyed **`dsh-omnara`** (`BundleConfigPage`), plus the `en`/`es`/`zh` dictionaries via `ctx.locale.register` under the `dsh-omnara` namespace.
`BundleConfigPage` subscribes to the shared controller from `ctx.configForms.get('dsh-omnara')`, re-renders on store updates, unsubscribes on unmount, and **never** calls the shared controller's `.dispose()` (on unmount it only invokes the subscription disposer returned by `subscribe`, a function or `{ dispose() }` object).
`plugins.bundle.config` renders the 12-field configuration **inline on `Plugins → dsh-omnara`** (`<section data-plugin-config>`); `plugins.row.config` opens in the row detail view reached via the clickable row title / `›` chevron under **Parts** in the Plugin Manager (there is no separate labeled "Configure" button).
The Configure page renders the **5 Core fields** (`allowArchiveWithoutAsk`, `permissionMode`, `defaultOrgId`, `defaultProjectId`, `streamDeltas`) plus a collapsible **Advanced** group with the **4 numeric limit fields** (`maxEventsPerRead`, `defaultWaitTimeoutMs`, `notifyDebounceMs`, `maxAutoWakesPerHour`), the **`allowCronDeleteWithoutAsk`** switch, and the **`apiBaseUrl`** / **`issuerUrl`** URL fields (**5 Core + 7 Advanced = 12 controls**):
`role="switch"` + `aria-checked` for booleans, a `<select>` for `permissionMode`, and numeric/text inputs with inline range validation.

- Save/Discard semantics (Save commits; unsaved draft edits are discarded on reload) plus a per-field Reset to default; toggling booleans or numbers (including `0`) or the enum always emits `{ op: 'set', path: [field], value }`, while clearing `defaultOrgId`/`defaultProjectId` emits `{ op: 'unset', path: [field] }` (never `null`/`""`) so auto-select applies again.
- The **Advanced** URL fields (`apiBaseUrl` / `issuerUrl`) validate dirty edits as absolute `https:` URLs (blank, malformed, and non-`https:` values show a localized inline `en`/`es`/`zh` error and block Save; userinfo is accepted, mirroring `assertSecureUrl`),
 while an unchanged YAML loopback `http://localhost:…` + `allowInsecureHttp: true` never blocks saving unrelated fields. Their hints state that **changes require a plugin reload/restart** (persisted to `cordis.patch.yml`, applied at the next `apply()`), must use `https:`,
 and that loopback `http:` test mocks need `allowInsecureHttp: true` in `cordis.patch.yml` (YAML-only; `allowInsecureHttp` is never exposed in the UI). Reset restores `https://api.omnara.com/v1` / `https://app.omnara.com` via `{ op: 'unset', path: [field] }`.
- **Option A schema/reload contract (`v0.15.0`):** both URL fields are declared `.volatile()` in `src/config.ts` (defaults from `CONFIG_FALLBACKS`) because the `dsh-web` Configure page exposes and writes `.volatile()` schema fields
(in the real `SettingsForms`/`SettingsSchemaService` probes on `rc25` and `rc30`, non-`.volatile()` fields were absent from `describe()`; see the plan log).
`apply()` reads one boot-time plain-string snapshot (`readLiveConfigValue`), validates it with `assertSecureUrls`, and passes a frozen plain config (`Object.freeze({ ...config, apiBaseUrl, issuerUrl })`) downstream, so `src/client.ts`/`src/auth.ts` keep plain strings and backend switching stays reload-gated.
`allowInsecureHttp` remains YAML-only, and `dist/client.js` is unchanged.
- `form.mutate(...)` operations and the form `revision` are sent by the page; it handles absent `form`, `loading`/`unavailable`, `writable: false`, stale-`revision` refusal (`false`), and transport rejection with honest reload/retry guidance.
- Honest diagnostics: `schemaDecodeFailed` (a non-definitive loading hint shown when the expected namespace is listed in the describe mirror and the form reports `loading` — the signature of a decode failure that leaves it stuck; its `{ns}` text says the configuration is still loading and to check host `@deepseek-ai/schemastery` compatibility if it persists, no longer "could not be decoded"; instead of an endless "Loading configuration" spinner)
and `namespaceMismatch` (the expected `dsh-omnara` namespace is missing; lists only `omnara`-matching namespace candidates, capped at 5 and ≤80 chars each, never unrelated plugin namespaces), localized in `en`/`es`/`zh`.
- Live `defaultWaitTimeoutMs` edits apply to the next wait **up to the boot-time declared budget**: lowering takes effect immediately, raising above the boot value needs a host restart (the model-facing max/description and declared tool timeout are fixed at registration and refresh on the next host start).
- Styling uses `--dsw-alias-*` CSS tokens only (no literal colors) and a 390px / coarse-pointer responsive layout (`@media (max-width: 420px), (pointer: coarse)`); zero new runtime dependencies.
- **`dist/client.js` remains the Host Omnara API client** (`src/client.ts`), distinct from this browser-only `dist/ui/client.js`.
- **Debugging note:** `dsh-client-modules` serves browser bundles through combo routes (`/plugins/??...dsh-omnara/client.js...&rev=...`), NOT direct `/dist/ui/client.js` requests — inspect the combo route/network tab when debugging, not `dist/ui/client.js` directly.
- **UNVERIFIED live:** no browser was launched here; the rendered live `dsh-web` bundle inline section on `Plugins → dsh-omnara` (12 controls, including the Advanced `apiBaseUrl`/`issuerUrl` fields and reload-required hints), the row-detail chevron path under Parts, `es`/`zh` copy, the `schemaDecodeFailed`/`namespaceMismatch` diagnostics, 390px/coarse-pointer layout, and stale-revision reload guidance remain UNVERIFIED.

### Localization (Plugin Manager metadata)

`locale/en.json` is the base/default locale: `meta.title` is `Omnara agents`, `meta.description` is 272 characters / 2 sentences, and `meta.detail` points at `docs/DETAIL.md` (which embeds the text-free `docs/preview.svg`).

v0.9.0 Batch B6 adds `locale/es.json` (Spanish, `meta.title` `Agentes de Omnara`) and `locale/zh.json` (Simplified Chinese, `meta.title` `Omnara 智能体`), giving the exact locale set `en`/`es`/`zh` (Simplified Chinese is `locale/zh.json`, not `zh-CN.json`, matching the documented dsh locale path).

Both localized files contain only `meta.title` and `meta.description` (each ≤300 chars, ≤2 sentences) and `meta.detail` is omitted so the documented dsh locale fallback chain resolves `meta.detail` to English's `docs/DETAIL.md`; missing keys also fall back to English.

Scope is Plugin Manager metadata only: runtime tool results, `/omnara` command/help output, and model-facing descriptions remain English-only in v0.9.0 (`locale/en.json` and the 272/272 descriptions are unchanged).

Rendered Plugin Manager UI translations and live `dsh` locale selection remain UNVERIFIED here.

## Auth and permissions

- **Credentials:** resolved on every operation via `ctx.credentials.resolve(credentialRef(config.credentialRefName))`; never cached across calls. Tokens are treated as opaque and never appear in tool results, rendered text, errors, or logs (`redactSecrets` masks `omnara_pat_v1_*`, `omnara_org_v1_*`, `Bearer …`, and pending device codes).
- **Bounded error text and structured `ApiError` fields:** normalized upstream error messages are redacted first and then truncated to `MAX_ERROR_TEXT_CHARS` (4,096 characters) with a `...[truncated]` marker; status, code, `retryAfterMs`, and the 401/409 guidance hints are preserved within that bound, and StreamHub `lastError` uses the same bounded, redacted text.
- `OmnaraApiError` also preserves SDK `ApiError.issues` (`path`, `message`, optional 1-based `line`/`column`; each field redacted, bounded to 256/512 chars, at most 20 issues), `currentDigest` (redacted, bounded to 256 chars), and `retryAfterMs` (finite non-negative integer, including 429 `Retry-After` handling), and the bounded field issues/current digest are appended to the normalized error message when present;
- every field is redacted before exposure and non-`ApiError` normalization is unchanged.
- A dedicated **SDK drift guard** (`tests/sdk-drift.test.ts`) pins installed `@omnara/sdk` `0.1.67` to the `package.json` dependency and asserts the required exports and `sdk.*` methods (including backlog, token, config, trace, machine-pool, usage, and profile methods) exist, failing cleanly on version/export/method drift.
- **Org API keys and self-hosted endpoints:** `omnara_org_v1_…` organization API keys work as bearer credentials too; when `/me` returns `403`, `omnara_auth_status` reports `authenticated: true` with `principalKind: "org_key_or_restricted"` instead of logged-out and never echoes the key (same redaction as PATs).
- Org-key credentials cannot discover organizations via `/me`: scope-requiring tools require an explicit `orgId`/`defaultOrgId` (or `/omnara use <projectId> <orgId>`) and return a clear actionable 403 error instead of a generic failure; `/omnara projects` reports the 403 cleanly and lists projects for an active org.
- Point `apiBaseUrl` and `issuerUrl` at a self-hosted Omnara deployment or custom HTTPS issuer; both must be `https:` unless `allowInsecureHttp` is enabled for a loopback test mock, and the issuer metadata must match `issuerUrl`'s origin, advertise the RFC 8628 device grant, and allow public clients (`none` token-endpoint auth).
- **Device login:** RFC 8628 with `OMNARA_CLI_OAUTH_CLIENT_ID = "omnara-cli"` and both `verificationUriComplete` and `verificationUri` returned for a phone browser; no loopback callback listener and no automatic browser launch.
- Pending sessions live in memory only (never on disk), are capped, and an aborted or timed-out poll keeps the session reusable until `expiresAt` or a terminal outcome.
- Concurrent polls for one `loginSessionId` are single-flight (the second rejects with `login_poll_in_flight`).
- **Abort behavior:** polling wires `exec.signal` into an abort-aware `sleep` and per-attempt `fetch` (the SDK has no `AbortSignal` option), so cancellation stops polling immediately; a PAT returned in a 200 that races an abort is still persisted.
- **Permission gate:** a `tools/pre-execute` waterfall listener enforces the configured `permissionMode` (default `ask-destructive`) with explicit enumeration of every shipped tool/action (26 tools).
- Under `ask-destructive` it asks ONLY for `omnara_archive_agent`, `omnara_cron_triggers(action: "delete")`, `omnara_memory_stores(action: "delete")`, `omnara_memory_files(action: "delete")`, `omnara_agent_profiles(action: "delete")`, and `omnara_tokens(action: "revoke")`,
and **fails closed to `ask` for unknown/unlisted `omnara_*` tools or actions** (for example `omnara_future_tool` or a bogus/missing action on an action tool); every explicitly enumerated collaboration action —
- including `omnara_logout`, `omnara_login_start`, `omnara_login_poll`, `omnara_launch_agent` (including new `config`/`configSource`/`tools`/`budgets`/`initialInput` options), `omnara_agent_config` (`get`/`update`), `omnara_send_message`, `omnara_cancel_agent`, `omnara_watch_agent` (status/start/stop and `notify !== "off"`), `omnara_interactions` list/resolve, `omnara_artifact`, memory `create`/`update`/`write`,
- `omnara_agent_profiles` list/get/create/update/rename, `omnara_agent_backlog` list/move/promote/demote/cancel, `omnara_tokens(action: "list")`, `omnara_usage`, `omnara_list_resources` (`list`/`get`/`check_connection`), and all reads — is allowed so normal collaboration runs smoothly in approvals-disabled chat clients.
- `ask-mutating` preserves the stricter existing matrix and adds `omnara_agent_backlog` mutations ask with list allow, `omnara_tokens` revoke ask with list allow,
- and `omnara_agent_config` update ask with get allow, `omnara_agent_profiles` create/update/rename ask with list/get allow (read-only tools incl. `omnara_usage` and list_resources get/check_connection allowed; auth/mutating tools, `watch` start/stop/prune_retained/notify, interactions resolve, memory create/update/write/delete ask); `ask-all` asks for every Omnara tool; `allow-all` allows all; non-Omnara tools always pass through.
- `omnara_skills` is read-only: `list`, `list_project`, `get`, and `list_grants` are `allow` in both `ask-destructive` and `ask-mutating`, `ask` in `ask-all`, and `allow` in `allow-all`; unknown/missing/non-string actions fail closed to `ask`.
- `omnara_cron_triggers`: `list`/`get` are `allow` in both approval modes; `create`/`update`/`run` are `allow` under `ask-destructive` and `ask` under `ask-mutating`/`ask-all` (asking explains cron spend: `run` can launch an agent and spend model tokens); `delete` is permanently destructive and asks in every approval mode, and unknown/missing/non-string actions fail closed to `ask`.
- Missing approval support in `dsh` turns `ask` into denial (fail-closed).
- Archive/delete/token-revoke approvals include an explicit destructive warning and actionable guidance: approvals-disabled chat apps such as Fish Pocket have no interactive approval prompt UI, so archive/delete/token revoke fail closed unless approvals are enabled or `permissionMode: allow-all` is temporarily set in `cordis.patch.yml` (never silently bypass; revert after);
- the default `ask-destructive` asks only for archive, cron trigger delete, permanent delete, and token revoke.
- In `ask-mutating`, `watch` `start` with `notify: "followup"`/`"steer"` explains that it authorizes background turn wake-ups that may spend model tokens, while `notify: "inject"` explains silent model-facing context that never wakes an idle driver; unknown/non-string actions fail closed to `ask`.
- `omnara_launch_agent`/`omnara_send_message` with a non-off `watch.notify` explain the same wake cost in `ask-mutating`/`ask-all`: `inject` queues silent model-facing context and never wakes an idle driver, while `followup`/`steer` wake the dsh agent in the background and may spend model tokens.
- Missing/invalid `watch.notify` on those tools falls back to the generic `ask` reason, and `watch` never turns `ask` into `allow` (`ask-destructive`/`allow-all` unchanged).
- The LLM `omnara_archive_agent` tool remains strictly `ask` under `ask-destructive` by default (`allowArchiveWithoutAsk: false`); only the UI-only `/omnara archive <agentId>` command bypasses the model-tool approval gate because it is human-initiated in the command plane.
- With `allowArchiveWithoutAsk: true` (valid under `ask-destructive` only) the archive tool alone is allowed (archive is one-way; `@omnara/sdk@0.1.67` has no unarchive API), while `omnara_memory_stores(action: "delete")`, `omnara_memory_files(action: "delete")`, `omnara_agent_profiles(action: "delete")`, `omnara_tokens(action: "revoke")`, and unknown/unlisted tools or actions remain `ask`; `ask-mutating`/`ask-all` still ask.
- `allowArchiveWithoutAsk` and `permissionMode` are user-only configuration: no LLM tool or `/omnara` command can flip either setting.
- With `allowCronDeleteWithoutAsk: true` (valid under `ask-destructive` only) only `omnara_cron_triggers(action: "delete")` is allowed; cron `create`/`update`/`run`, archive, memory delete, agent profile delete, token revoke, and unknown/unlisted tools or actions remain unaffected (`allowArchiveWithoutAsk` stays archive-only).

The exhaustive matrix below shows defaults with `allowArchiveWithoutAsk: false`; with `allowArchiveWithoutAsk: true` under `ask-destructive` only `omnara_archive_agent` is allowed (one-way archive), while memory delete, agent profile delete, token revoke, and unknown/unlisted tools remain `ask`, and `ask-mutating`/`ask-all` are unchanged. `allowArchiveWithoutAsk` and `permissionMode` are user-only configuration (no tool/command path).
With `allowCronDeleteWithoutAsk: true` under `ask-destructive` only `omnara_cron_triggers(action: "delete")` is allowed; `allowCronDeleteWithoutAsk` is user-only configuration and never applies under `ask-mutating`/`ask-all`.

### Exhaustive permission matrix (26 tools/actions × 4 modes)

| Tool / action | ask-destructive | ask-mutating | ask-all | allow-all |
|---|---|---|---|---|
| `omnara_auth_status` | allow | allow | ask | allow |
| `omnara_login_start` | allow | ask | ask | allow |
| `omnara_login_poll` | allow | ask | ask | allow |
| `omnara_logout` | allow | ask | ask | allow |
| `omnara_list_projects` | allow | allow | ask | allow |
| `omnara_list_resources` list | allow | allow | ask | allow |
| `omnara_list_resources` get (machines/machine_pools) | allow | allow | ask | allow |
| `omnara_list_resources` check_connection (machine_pools) | allow | allow | ask | allow |
| `omnara_list_agents` | allow | allow | ask | allow |
| `omnara_get_agent` | allow | allow | ask | allow |
| `omnara_launch_agent` | allow | ask | ask | allow |
| `omnara_send_message` | allow | ask | ask | allow |
| `omnara_cancel_agent` | allow | ask | ask | allow |
| `omnara_archive_agent` | ask | ask | ask | allow |
| `omnara_agent_config` get | allow | allow | ask | allow |
| `omnara_agent_config` update | allow | ask | ask | allow |
| `omnara_agent_profiles` list/get | allow | allow | ask | allow |
| `omnara_agent_profiles` create/update/rename | allow | ask | ask | allow |
| `omnara_agent_profiles` delete | ask | ask | ask | allow |
| `omnara_skills` list/list_project/get/list_grants | allow | allow | ask | allow |
| `omnara_cron_triggers` list/get | allow | allow | ask | allow |
| `omnara_cron_triggers` create/update/run | allow | ask | ask | allow |
| `omnara_cron_triggers` delete | ask | ask | ask | allow |
| `omnara_read_timeline` (including trace) | allow | allow | ask | allow |
| `omnara_watch_agent` status | allow | allow | ask | allow |
| `omnara_watch_agent` start/stop/prune_retained/notify | allow | ask | ask | allow |
| `omnara_wait_for_update` | allow | allow | ask | allow |
| `omnara_interactions` list | allow | allow | ask | allow |
| `omnara_interactions` resolve | allow | ask | ask | allow |
| `omnara_artifact` get/read/list_from_timeline | allow | allow | ask | allow |
| `omnara_memory_stores` list/list_org/get | allow | allow | ask | allow |
| `omnara_memory_stores` create/update | allow | ask | ask | allow |
| `omnara_memory_stores` delete | ask | ask | ask | allow |
| `omnara_memory_files` list/read | allow | allow | ask | allow |
| `omnara_memory_files` write | allow | ask | ask | allow |
| `omnara_memory_files` delete | ask | ask | ask | allow |
| `omnara_agent_backlog` list | allow | allow | ask | allow |
| `omnara_agent_backlog` move/promote/demote/cancel | allow | ask | ask | allow |
| `omnara_tokens` list | allow | allow | ask | allow |
| `omnara_tokens` revoke | ask | ask | ask | allow |
| `omnara_usage` report/timeseries | allow | allow | ask | allow |
| Unknown/unlisted `omnara_*` tool or action | ask | ask | ask | allow |
| Non-Omnara tool | allow | allow | allow | allow |

- **Interactions and artifacts:** `omnara_interactions` uses `listAgentInteractions` with `include_subagents: true` for agent lists or `listProjectInteractions` for project lists, and `resolveAgentInteraction` with the real `answers: [{ option_indices, text? }]` body.
- Forms are capped at 20 context items/questions/options/answers and expose additive omitted counts (`omittedContext`/`omittedQuestions`/`omittedOptions`/`omittedAnswers`) plus `(N more ... omitted)` render markers rather than silently dropping items.
- `omnara_artifact` never writes local files: `get` returns metadata + digest; `read` returns a byte-bounded UTF-8 text preview (`maxEventTextBytes`, then `maxResponseBytes`) with `truncated` and digest, while other binary/unknown content returns metadata + digest only;
- `application/octet-stream`/empty content whose path/filename ends in a known text extension (`.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.ts`, `.js`, `.mjs`, `.py`, `.csv`, `.tsv`, `.xml`, `.toml`, `.html`, `.css`, `.sh`, `.sql`) AND whose bytes are NUL-free valid UTF-8 returns a bounded redacted `Text preview (extension fallback)` with `previewFallback: "extension_utf8"` in the strict output schema (NUL bytes,
- invalid UTF-8, unknown extensions, and other content types stay metadata + digest only); `list_from_timeline` scans at most one bounded `listEvents` page (bounded by `maxEventsPerRead`/`maxResponseBytes`) and labels its output `timelineDerived: true` — it never claims a global artifact list because the SDK has no `listArtifacts`.
- **Memory stores and files:** `omnara_memory_stores` uses the real `listMemoryStores` (project path), `listOrgMemoryStores` (org path), `getMemoryStore`, `createMemoryStore` (`{ name, description?, agent_access? }`), `updateMemoryStore` (PATCH `{ description?, agent_access? }`), and `deleteMemoryStore` endpoints, with cursor/limit/name-glob pagination and `nextCursor`/`truncated`.
- `omnara_memory_files` uses `listMemoryFiles`, `downloadMemoryFile`, `writeMemoryFile`, and `deleteMemoryFile`: reads request `parseAs: 'blob'` and detect text/binary from the response `Content-Type` case-insensitively, decoding only text-like types and returning a byte-bounded redacted UTF-8 preview (capped by `maxEventTextBytes` then `maxResponseBytes`),
- plus the same safe extension fallback for `application/octet-stream`/empty files with a known text extension and NUL-free valid UTF-8 bytes (`previewFallback: "extension_utf8"`, `Text preview (extension fallback)`), while other binary/unknown content returns metadata + digest only without `Blob.text()`; digest comes from the `X-Omnara-File-Digest` (`FILE_DIGEST_HEADER`) response header.
- Writes accept UTF-8 text only, run purely in memory with zero local `fs` I/O, refuse payloads above `MAX_MEMORY_FILE_BYTES` (10,485,760 bytes; exactly at the cap is allowed) **before any credential/network/SDK call**, and pass `expected_digest` when provided.
- Deletes require `expectedDigest` (the API requires `expected_digest`) and render an explicit destructive warning.
- Errors are normalized/redacted with memory-specific conflict hints.
- **Agent config (`omnara_agent_config`):** `src/tools/agent-config.ts` adds `action: "get" | "update"`.
- `get` requires `agentConfigId` (`acfg_...`) and calls `getAgentConfig` (path `/orgs/{orgID}/projects/{projectID}/agent-configs/{agentConfigID}` → `AgentConfig`),
- returning bounded/redacted summary fields (`agentConfigId`, `sourceFormat`, `effectiveDefinitionHash`, `instructionHash`, `modelProvider`, `modelName`, `providerModelSlug`, `contextWindowTokens`, `supportsTools`/`supportsReasoning`, compiled `toolCount`/`toolNames` capped at 50 with `omittedTools`, `createdAt`, and a bounded redacted `source` preview ≤8,192 bytes with `sourceBytes`/`sourceTruncated`).
- `update` requires `agentId`, complete `source` (YAML/JSON text, or JSON object with `sourceFormat: "json"`; max 1 MiB), and `sourceFormat` (`"yaml" | "json"`), maps optional `expectedCurrentConfigId` to `expected_current_config_id`, sends a per-call `Idempotency-Key` header to `updateAgentConfig` (path `/orgs/{orgID}/projects/{projectID}/agents/{agentID}/config`), and returns the new `agentConfigId`,
- config summary,
- `inputId`/`inputState`, `eventId`, and `idempotencyKey`; cross-action and missing arguments reject before credentials/network, `get` is concurrency-safe, and `update` is `allow` in `ask-destructive` / `ask` in `ask-mutating`.
- Upstream `409` conflicts append an actionable recovery hint (re-read with `omnara_agent_config(action: "get")` or `omnara_get_agent(currentConfigId)`, then retry with the fresh `expectedCurrentConfigId`) plus preserved, redacted `currentDigest` and `issues`; `422` field issues preserve `path`/`message`/`line`/`column` through `OmnaraApiError` and are bounded/redacted in error text and renders/presenters.
- **Launch config, tools, budgets, and initial input (`omnara_launch_agent`):** `CreateAgentRequest` in `@omnara/sdk@0.1.67` requires one of `profile`/`config`/`config_source`; the tool enforces exactly one of `profile`, `config`, or `configSource` before credentials/network.
- `configSource` is `{ source, sourceFormat }` mapped to `config_source: { source, source_format }` (`sourceFormat` `"yaml" | "json"`; JSON objects accepted only with `json`; max 1 MiB); optional `tools` maps to `tools` with only `int__<integration>__<operation>`/`list_interaction_handlers`/`set_interaction_handler` keys and validated `AgentConfigDefinitionTool` fields;
- optional `budgets` maps to `budgets: [{ interval, amount_usd }]` (one per `day`/`week`/`month`/`lifetime`, positive decimal `amountUsd`, max 4 entries); optional `initialInput: { text }` maps to `initial_input: { content_blocks: [{ type: "text", text }] }` (`AgentLaunchInitialInput` is text-only in the SDK; unknown fields rejected; mutually exclusive with `message`; 1 MiB UTF-8 cap).
- Outputs add optional `agentConfigId`, `currentConfigId`, `configSourceFormat`, `toolCount`/`toolNames`/`omittedTools`, and `budgetCount`/`budgetIntervals`; server 422 diagnostics flow via `ApiError.issues`; idempotency (`Idempotency-Key` + `replayed`) is preserved and permissions remain `allow / ask`.
- **Usage (`omnara_usage`):** `src/tools/usage.ts` is a compact read-only, concurrency-safe `allow / allow` tool.
- Verified SDK methods: `getProjectUsage` (`/orgs/{orgID}/projects/{projectID}/usage`), `getOrgUsage` (`/orgs/{orgID}/usage`, optional `include_project_ids` from `projectIds`), `getAgentProfileUsage` (`/orgs/{orgID}/projects/{projectID}/agent-profiles/{agentProfileID}/usage`), `getAgentUsage` (`/orgs/{orgID}/projects/{projectID}/agents/{agentID}/usage`), and `getOrgUsageTimeseries` (`/orgs/{orgID}/usage/timeseries`).
- Validated inputs: `target` (`project`/`org`/`agent_profile`/`agent`), `view` (`report` default, or `timeseries` with `target: "org"` only), whole-UTC-hour `since`/`until` (`until` later than `since`), `includeSubagents` (profile/agent reports; timeseries requires `agentProfileIds`), timeseries `timezone` (validated IANA name), `interval` (`hour`/`day`/`week`/`month`),
- `metric` (`sum_tokens`/`sum_input_tokens`/`sum_output_tokens`/`sum_cost`/`count_model_calls`), `groupBy` (`model`/`profile`), `groupLimit` (1–100, requires `groupBy`), `projectIds` (`project_ids`), and `agentProfileIds` (`agent_profile_ids`).
- Reports return bounded/redacted totals and ≤50 per-model rows (`omittedModels`); timeseries returns bucket-aligned series capped at ≤50 (`omittedSeries`), drops trailing buckets under `maxResponseBytes` (`omittedBuckets`/`truncated`), and keeps strict output schemas.
- Org targets resolve only the organization (no project probe); all other targets use standard scope precedence.
- **List, get, resource, and interaction additions:** `omnara_list_agents` adds `includeUsage` → `include_usage` with bounded per-agent usage totals (rejected with `parentAgentId`).
- `omnara_get_agent` adds `includeAncestors` → `include_ancestors` returning a bounded ancestor chain, `currentConfigId` from `agent.current_config_id`, and `since`/`until`/`includeSubagents` usage filters for `getAgentUsage` (`since`/`until` must be whole UTC hours with `until` later than `since`; all three require `includeUsage: true`).
- `omnara_list_resources` adds `statsSince` → `stats_since` for `agent_profiles` with `includeStats: true`, `action: "get"` for org-scoped machines (`getMachine`) and machine pools (`getMachinePool`) with safe fields only (no env/secret_env/provider_config/metadata),
- and `action: "check_connection"` for machine pools (`checkMachinePoolConnection`, body `{ provider, provider_auth_secret_id, provider_config?, default_machine_provider_options? }`, 204 → `connected: true`; 422/424 normalized/redacted); all remain allow/allow and concurrency-safe.
- `omnara_interactions` adds optional `includeSubagents` (default `true` for backwards compatibility; maps to `include_subagents`; rejected for project-wide lists and resolve).
- **Artifact/media forwarding SDK limitation:** `CreateAgentInputContentBlock` in `@omnara/sdk@0.1.67` is text|media only with **no** `media_ref`/`artifact_id`, and `AgentLaunchInitialInput.content_blocks` is `TextContentBlock[]` only (`media_ref` is only in persisted/read unions).
- `omnara_send_message`/`omnara_launch_agent` therefore do not accept `artifactIds` or `media_ref` and do not substitute inline base64 media; artifact-`media_ref` forwarding is out of scope until the SDK create shape supports it.
- `omnara_artifact` exposes only the SDK's `getArtifact` + `getArtifactContent` (no global list/upload/delete).
- **UI presenters:** every tool has pure, deterministic `presentCall`/`presentResult` projections (`src/presentation.ts`) that redact secrets before truncating and bound rendered result text by `maxRenderTextChars`, and use compact mobile-friendly generic cards (no I/O, clock, or randomness).
- **Timeouts:** shared read/mutation tool timeouts are **30,000 ms** (`READ_TIMEOUT_MS`/`MUTATION_TIMEOUT_MS`; raised from 15,000/20,000 ms in v0.5.0) so `@omnara/sdk` retries and `Retry-After` (up to 60 s) can complete within mobile proxy limits; auth-status/login/logout tool constants stay 15,000/20,000/15,000 ms, and `omnara_wait_for_update` remains `waitHardMax + 5,000 ms`.
- The `omnara_wait_for_update` declared timeout `waitHardMax + 5,000 ms` and its model-facing max/description are fixed at registration from the boot-time `defaultWaitTimeoutMs`; live edits apply to the next wait up to that boot-time budget.
- **Timeline, watch, and wait:** `omnara_read_timeline` views map to the real SDK: `events` → `after_sequence`/`before_sequence`/`limit`, `turns` → `before_turn_sequence`/`limit`, `turn_events` → `before_sequence`/`limit`,
- `event` → one sequence-window fetch (`after_sequence: seq - 1`, or `before_sequence: 1` for sequence 0, `limit: 1`) verified against the exact requested sequence with a typed `omnara_not_found` error,
- and `trace` → `getTurnTrace` on `/orgs/{orgID}/projects/{projectID}/agents/{agentID}/turns/{turnID}/trace` (requires `turnId`; optional `traceVariant` maps to `variant`; the `OtelTrace` `resourceSpans` payload is serialized, redacted before truncation, byte-bounded by `maxEventTextBytes` then `maxResponseBytes`, and returned as bounded `trace` text with `resourceSpanCount`/`spanCount`/`truncated`);
- incompatible view arguments (including `trace` with `sequence`, cursors, `limit`, or `includeReasoning`, or `traceVariant` on other views) reject before credentials/network.
- `projectBlocks` orders `text`/`error` blocks first (real newlines preserved), omits `reasoning` by default, and returns redacted, byte-bounded reasoning separately only with `includeReasoning: true`; reasoning-only events return empty `text` by default.
- Single-event reads render full text (bounded by `maxEventTextBytes`, never the 400-char preview or 4,096-char list budget); multi-event lists/turns stay compact via `previewLine` and append `Read full event with omnara_read_timeline(view: "event", sequence: <N>)` when previews are shortened.
- Wait and wake summaries carry answer `text` only.
- `omnara_watch_agent` `start` is the only action that opens a stream; applying the plugin still opens zero streams and zero timers.
- Watches resume with `Last-Event-ID`/`afterSequence`, clear ephemeral model-output deltas and the stale `lastError` banner on `reconnecting` → `connected (reconnected: true)`, and mark `needsAuthoritativeRefresh` on reconnect or `tool_call_update` frames (including interaction updates) because those frames are best-effort.
- `pendingInteraction` is derived from explicit open interaction ids (mapped to their owning tool call) plus bounded awaiting tool-call latches (mapped to their owning agent): cleared by `interaction_update` resolved/canceled, the owning `tool_result`, stop, and a complete subagent-inclusive agent-scope `omnara_interactions` open list or resolve.
- A non-awaiting `tool_call_update` or durable `model_output` progress clears only awaiting latches owned by that agent (explicit open ids and other agents' latches stay flagged); authoritative lists reconcile explicit open ids only, carry `tool_call_id` ownership, skip stale in-flight snapshots via `pendingRevision`, and a resolve clears the id across every live watch; pending-id tracking is bounded to 256 ids.
- `pendingRevision` bumps only when tracked pending entries actually change (no-op progress does not invalidate an in-flight authoritative snapshot; same-size id/owner swaps still bump), and a list request captured before any watch existed (`expectedRevision: null`) applies only to a watch whose `pendingRevision` is still 0.
- Reconnecting SDK failures (including the 35 s `Agent event stream stalled` transport timeout) emit one recoverable `stream_error` wake per outage with the buffered-tail `afterSequence` cursor (earliest retained buffered sequence minus one; watch-baseline fallback when ring eviction dropped post-baseline events) and retained buffered count, mark `needsAuthoritativeRefresh`, and keep the wake arm armed; terminal failures still disarm.
- Recoverable `stream_error` wakes dedupe per outage (`reconnectEpoch`, incremented only on entry into `reconnecting`) plus retained buffered count, so retries in one outage dedupe while an independent stall after a healthy reconnect wakes again; terminal dedupe scope is unchanged.
- Starting a watch without `afterSequence` resolves the current latest saved-event baseline for the stream cursor/wake baseline while still carrying retained buffered undelivered events across an implicit-baseline restart for wait continuity (no gap); an explicit `afterSequence` starts clean, discards the retained ring, and can deliberately replay.
- `omnara_wait_for_update` is bounded, honors `exec.signal` without aborting the shared watch, and returns the next saved-event sequence cursor for durable recovery through `omnara_read_timeline`; with no live watch it mirrors retained snapshot metadata and never replays buffered events, and `budget_too_small` returns an explicit timeout hint instead of an empty update.
- Errored watch states keep durable cursor/ring/refresh state for restart continuity (an implicit-baseline restart carries retained buffered undelivered events for wait continuity, while an explicit `afterSequence` starts clean without the ring) but are capped at `2 * maxActiveStreams` total state entries; evicting an inactive errored state disarms its wake arm,
- and terminal stream errors clear ephemeral delta previews.
- Each live watch retains at most `min(maxEventsPerRead, 200)` (`RETAINED_EVENT_CAP`) buffered events and delta previews even when the read page cap is 500.
- **Opt-in wake bridge:** a `notify` watch can route filtered Omnara signals to the in-process `dsh` Host agent loop (see [Opt-in reactive wake bridge](#opt-in-reactive-wake-bridge)); `followup`/`steer` wake an idle agent, while `inject` only queues silent model-facing context and never wakes an idle driver.
- It stays off by default, creates no timers until an opted-in signal arrives, and adds no daemon, webhook, or Apple APNs push.

## `/omnara` command (optional, UI-only)

When the host composes `@deepseek-ai/dsh-commands` (exposing `ctx.commands`), the plugin registers a global `/omnara` slash command.

It is optional: the plugin does not add `commands` to its required `inject` list, and headless or ACP profiles without a command surface skip registration gracefully.

The command runs in the host UI command plane with log-only `command/run`/`command/done` session events, never reaches the model, and adds zero model tokens (the model-facing surface is still the same 26 tools, measured at 43,452 serialized chars / 10,872 estimated tokens).

Registration is effect-owned by the plugin fiber and is disposed on unload or when the commands service disappears.

Subcommands (case-insensitive; extra whitespace is ignored; unknown subcommands return an error with usage): all 12 live in the exported `OMNARA_SUBCOMMANDS` descriptor registry in `src/commands.ts` (`help`, `status`, `login`, `poll`, `projects`, `use`, `agents`, `archive`, `interactions`, `watches`, `unwatch`, `logout`), which drives dispatch lookup, `COMMAND_INPUT_HINT`, `/omnara help`, empty `/omnara`,
and `/omnara help [command]` so the command list, usage, params, and honesty notes cannot drift.

Help output is bounded plain text (zero ANSI, phone-friendly short lines, no wide tables) and English-only in v0.9.0 (locale JSON stays Plugin Manager metadata only), with zero model tokens, zero network, zero credential reads, and zero fs/timers for help.

| Command | Flags / Args | Scope & Notes |
|---|---|---|
| `/omnara`, `/omnara help` | `[command]` | Registry-driven help for all 12 subcommands; bounded plain text, no ANSI, English-only in v0.9.0. |
| `/omnara status` | — | Redacted credential and sign-in status with active scope source and pending logins. |
| `/omnara login` | — | Starts RFC 8628 device login; prints code, URIs, expiry, `loginSessionId`; never prints device code or token. |
| `/omnara poll` | `[loginSessionId]` | Finishes pending login via `service.pollLogin`; auto-selects sole pending login; persists PAT. |
| `/omnara projects` | — | Lists visible orgs/projects with active default source; requires auth; zero fs/ask/model tokens. |
| `/omnara use` | `<projectId> [orgId]` or `clear` | Live-validates and stores an in-memory session default; clear, logout, or dispose resets it. |
| `/omnara agents` | `[--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]` | Lists agents with limit 50; copyable next-page hints; zero model tokens. |
| `/omnara archive` | `<agentId>` | Server-side one-way idempotent archive (no unarchive); LLM asks by default; `allowArchiveWithoutAsk: true` (`ask-destructive`) allows archive alone; `dsh-web` Configure page toggle; memory delete/token revoke still ask. |
| `/omnara interactions` | `[agentId] [--state <open\|resolved\|canceled>] [--cursor <c>]` | Lists interactions; project scope open-only, resolved/canceled agent-scope only; read-only. |
| `/omnara watches` | `[--prune]` | Lists active, retained stopped, and errored host-side watches grouped as `<N active, M retained>` (appending `, <E> errored` when nonzero) with retained no-open-stream/no-auto-wake and last-stream-errored headings; no network call and no secrets. |
| `/omnara unwatch` | `<agentId> [--forget]` | Host-side SSE watch / auto-wake teardown only; `--forget` also drops the local retained snapshot (server history untouched; future implicit-baseline watch starts from latest); never cancels agent execution; `agent execution on Omnara continues unaffected.` |
| `/omnara logout` | — | Removes local credential, clears pending logins and session scope; dashboard revocation remains manual. |

### `/omnara` command details

- `/omnara`, `/omnara help`, or `/omnara help <command>` — `/omnara` (empty) and `/omnara help` render the registry-driven usage for all 12 subcommands `help | status | login | poll [loginSessionId] | projects | use <projectId> [orgId] | use clear | agents | archive <agentId> | interactions | watches [--prune] | unwatch <agentId> [--forget] | logout`, including scope precedence, sole-config-file policy,
- approvals-disabled and CLI-login hints, the `/omnara agents` flag/glob/default/nextCursor rules, the `/omnara interactions` syntax/defaults/scope rules, and the host-side `/omnara unwatch <agentId>` caveat (never cancels the agent; agent execution on Omnara continues unaffected).
- `/omnara help <command>` shows one registry spec in detail: name, usage/summary, params with types/enums/defaults, and honesty notes; notes are concise user-facing complete sentences (≤96 rendered chars), and `unwatch` output examples are labeled with `when ... it prints` lead-ins rather than raw templates.
- Unknown or malformed topics return a compact budget-safe non-echoing error listing the valid subcommand names and pointing to `/omnara help` (zero network/credentials), and unknown top-level subcommands use the same compact registry-driven list instead of prepending full help;
- full help and each detailed view stay well below the default 4,096-char render budget with safe headroom and never truncate (full help 4,031 chars, 65-char headroom, longest rendered line 93 chars; detailed views max line 96 chars).
- Rendered help and all commands use bounded redacted plain text with zero ANSI and short phone-friendly lines (no wide ASCII tables).
- English-only in v0.9.0; watches are started via LLM tool `omnara_watch_agent(action: "start")`, and there is no separate start command in `/omnara`.
- `/omnara status` — redacted credential metadata and sign-in status through the same `omnara_auth_status` flow (configured/source/writable, authenticated/principalKind/orgs/user, plus safe `pendingLogins` count/session IDs/ISO `expiresAt` or `Pending logins: none`; never the token, device code, or masked preview).
- When no login is pending it points to `/omnara login`; when one is pending it points to `/omnara poll <loginSessionId>` (or `omnara_login_poll`) It also prints the active default org/project and its source (`session` / `config` / `auto` / `unset`: `Scope: org <id|unset> (source: <source>), project <id|unset> (source: <source>).`), degrading gracefully to `unset` when unauthenticated or when lookup fails;
- `omnara_auth_status` carries the same additive `scope` object in its strict output schema and render.
- The `Sign-in help:` footer is shown only when unauthenticated/error and hidden when already authenticated; it leads with `/omnara login` → approve in browser → `/omnara poll` and lists `OMNARA_TOKEN` only as a secondary fallback (never `permissionMode: allow-all` for login).
- `/omnara login` — starts the RFC 8628 device login and prints the copyable `userCode`, both `verificationUriComplete` and `verificationUri`, ISO `expiresAt`, `loginSessionId`, and any read-only warning.
- Because a live Fish Pocket report showed a bare URL still not rendering as a clickable link, it now emits a standard Markdown link line `[Approve Omnara login](<verificationUriComplete>)` with **no trailing punctuation after `)`**, followed immediately by the bare `verificationUriComplete` URL on the next line as plain-text fallback;
- `verificationUri` appears bare on its own line and `userCode` appears alone on its own line under a separate label.
- Only trimmed-length-valid (`<= 2048`), whitespace/control-free `https:` URIs are emitted (rejecting C0/C1 controls, Unicode line separators, non-breaking spaces, and BOM); unsafe URIs omit the Markdown/bare lines with a safe unavailable note, and parentheses in the Markdown target are percent-encoded `%28`/`%29`.
- Device `userCode` is also strictly validated as a trimmed 1–64 character `[A-Za-z0-9-]` code; unsafe codes render a safe `Code unavailable` line and never echo the raw value (Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line and remaining live mobile/linkify checks remain UNVERIFIED).
- Finish with `/omnara poll <loginSessionId>` (a UI shortcut that works even when interactive tool approvals are disabled because the default `ask-destructive` mode allows login tools; secondary fallback: `OMNARA_TOKEN` in `dsh` credentials) or call `omnara_login_poll` as the tool alternative.
- Never prints the device code or token and opens no browser.
- `/omnara poll [loginSessionId]` — finishes a pending device login by reusing `service.pollLogin` (abort-safe, single-flight, keeps the session reusable on timeout/abort, persists the PAT via `ctx.credentials.set`, never prints the PAT or `deviceCode`) and maps results to bounded redacted text: authenticated (user/orgs/`storedSource` + dashboard revocation note),
- pending (`nextPollAfterSeconds`/`expiresAt` + retry hint `/omnara poll <sessionId>` or `omnara_login_poll`), `access_denied`/`expired_token`, and errors including single-flight `login_poll_in_flight` as `kind: "error"`.
- When `loginSessionId` is omitted it prunes expired sessions and auto-selects the sole active pending login; with none it hints to run `/omnara login`, and with more than one it lists every opaque `loginSessionId` + ISO `expiresAt` and asks the user to pass one (never guesses).
- An explicit argument is trimmed and format-validated; malformed, unknown, or expired IDs return a clear redacted error/hint without echoing secrets.
- Selection and status share `DeviceLoginStore.listPending()`/`OmnaraService.listPendingLogins()`, which never expose `deviceCode` or tokens.
- `/omnara projects` — requires auth (clear unauth hint) and makes **zero fs I/O, zero ask-gate calls, and zero model tokens**; lists visible organizations and their visible projects (`{ orgId, name }` / `{ projectId, name }`), marking the active default org/project and its source (`session` / `config` / `auto` / `unset`), bounded and redacted.
- It handles `/me` 403 org-key credentials cleanly (explains the restriction, uses an active configured org if present, and points to `defaultOrgId` / `/omnara use`).
- `/omnara use <projectId> [orgId]` / `/omnara use clear` — resolves the org from an explicit arg, active default, sole visible org, or a bounded matching-project scan, validates the org + project live against Omnara before saving, then stores an **in-memory** `OmnaraService` session default (`source: session`).
- It persists across turns during the host session and is cleared on `/omnara logout`, `/omnara use clear`, or plugin dispose; the sole persistent config file remains `$DSH_HOME/profiles/<name>/cordis.patch.yml` (zero fs, zero model tokens, never prints PAT/secrets).
- Invalid, unknown, or ambiguous IDs return a clear error and never change state.
- `/omnara agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]` — lists agents in the active scope (standard precedence: session scope → config defaults → sole auto-select) via verified `listAgents` with `limit: 50`.
- With **no flags** the query is unchanged: `include_subagents: false`, `include_archived: false` (the SDK defaults are false; the command sends them explicitly and defensively filters out subagent and archived rows).
- Flags map directly to the SDK query and may be combined in any order: `--subagents` → `include_subagents: true` (also shows subagent rows), `--archived` → `include_archived: true` (also shows archived rows),
- `--state <running|idle|waiting_on_interaction|archived>` → `activity_state` (lowercase exact enum; `--state archived` includes archived rows even without `--archived` and the request sends `include_archived: true` with `activity_state: archived` (no reliance on the SDK's omitted-`include_archived` nuance), while `--archived` with other states keeps `include_archived: true` and the requested state),
- `--name <glob>` → `name` as a **single-token case-insensitive glob** (`*` matches zero or more, `?` matches one, `\` escapes a wildcard; unquoted, no quote parsing, glob characters passed verbatim, bounded ≤ 256 chars, with control characters, whitespace, and quotes rejected),
- and `--cursor <c>` → opaque `cursor` (single non-empty unquoted token ≤ 512 chars with no whitespace/quotes/control characters; malformed values rejected without echo).
- Values must be separate tokens (`--state idle`, not `--state=idle`, which is rejected as unknown with usage); duplicates, unknown flags, missing values, and trailing positional arguments are rejected with a usage hint **without any network or credential call**, and malformed values are never echoed.
- The defensive client-side filter also drops rows whose defined `activity.state` differs from the requested `--state` and drops archived rows for non-archived states unless `--archived` was passed, while keeping rows with unknown activity.
- It renders concise copy-friendly bounded redacted lines with `agentId`, `name`, `activityState` (`agent.activity.state`), and open interaction counts from `agent.activity.open_interactions.question_count`/`permission_request_count`;
- when `hasMore` it prints `More agents available` plus a copyable next-page hint carrying active flags in deterministic order (`--subagents`, `--archived`, `--state`, `--name`) and `--cursor <nextCursor>`, e.g.
- `next page: /omnara agents [--subagents] [--archived] [--state <state>] [--name <glob>] --cursor <nextCursor>`.
- If redaction fired on `next_cursor`, it instead prints the non-copyable note `the next_cursor was redacted and cannot be reused; use omnara_list_agents for the next page.`.
- If `next_cursor` fails the same single-token validation as `--cursor` (whitespace, quotes, control characters, a leading `--`, or >512 chars), it prints the non-copyable note `the next_cursor is invalid or unusable and cannot be reused; use omnara_list_agents for the next page.` and never a copyable `--cursor` command; without a cursor it prints a truncated note.
- Auth/scope errors normalize to clear actionable text, abort signals are honored, and it performs zero fs I/O, zero timers, zero ask-gate calls, and zero model tokens; rendered command cards remain UNVERIFIED.
- `/omnara archive <agentId>` — validates exactly one `agentId` against `^agt_[a-z2-7]{26}$` (malformed values are never echoed), resolves org/project scope with the standard precedence, and calls `archiveAgent` honoring `invocation.signal`.
- A `404` returns a clear redacted not-found message that leaves state unchanged; an already-archived agent returns the normal confirmation with explicit idempotent no-op wording (`state: archived`, optional `archivedAt`); secrets in names are redacted and output is bounded.
- This UI-only command is human-initiated with zero model tokens, zero fs, and no ask gate; the model-facing `omnara_archive_agent` tool asks by default, and `allowArchiveWithoutAsk: true` (under `ask-destructive` only, also togglable on the `dsh-web` Configure page) allows archive alone while memory delete and token revoke still ask; archive is one-way (`@omnara/sdk@0.1.67` has no unarchive API).
- For archive/delete in approvals-disabled apps: temporarily set `permissionMode: allow-all` in `cordis.patch.yml` and revert it right after archive/delete; prefer enabling approvals.
- `/omnara interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]` — lists interactions with zero fs I/O, zero timers, zero ask-gate calls, and zero model tokens.
- With no `agentId` it lists open project interactions via `listProjectInteractions` on the active scope (standard precedence session → config → sole auto-select) with `limit: 50` (plus `cursor` when provided); the verified SDK project query has no `state` parameter and the project interactions endpoint has no state filter and returns open interactions only,
- so `--state` defaults to `open` and applies a defensive client-side open filter.
- **resolved/canceled are agent-scope only** (for `--state`) and, without an `agentId`, are rejected pre-network with a clear message (`--state <state> needs an agentId: the project interactions endpoint has no state filter and returns open interactions only. Pass an agent ID like /omnara interactions agt_... --state <state>.`) with zero credential or network calls.
- With a positional `agentId` it lists agent interactions via `listAgentInteractions` for that validated `^agt_[a-z2-7]{26}$` ID (malformed IDs are never echoed) with `state` always sent (default `open`, or `resolved`/`canceled`), `include_subagents: true` (matching the LLM `omnara_interactions` default), `limit: 50`, and `cursor` when provided; returned rows are defensively filtered to the effective state.
- `--state` takes the exact lowercase enum `open|resolved|canceled` and values must be separate tokens (`--state open`, not `--state=open`); invalid/missing values, duplicates, unknown flags, and trailing arguments are rejected with usage **without any network or credential call**, and malformed values are never echoed.
- Output is bounded/redacted with concise copy-friendly lines `- <interactionId> agent <agentId> [<state>] <kind>: <summary>` (`question` prompt or `permission` title/tool summary, redacted and bounded).
- When `next_cursor` is present and usable it prints a copyable next-page hint carrying the agentId and `--state`, e.g.
- `next page: /omnara interactions [agentId] --state <state> --cursor <nextCursor>`;
- for a zero-row page with more pages it prints `More interactions available on later pages; next page: /omnara interactions --state open --cursor <nextCursor>` and `No open interactions on this page; more pages remain — continue with the next page hint above.` (never contradictory `showing 0 max 50` and never the global `No ... found.` when pages remain);
- if redaction fired it prints `the next_cursor was redacted and cannot be reused; use omnara_interactions with a cursor for the next page.`, and if the cursor is invalid/unusable it prints `the next_cursor is invalid or unusable and cannot be reused; use omnara_interactions with a cursor for the next page.` without echoing the cursor,
- with `No open interactions on this page; more pages may remain — see the cursor note above.` for zero-row pages; a truly empty page prints `No open interactions found.`, and a matching page truncated within the page still prints its rows and the truncated pagination note.
- Auth/scope/403 errors are bounded/redacted and abort signals are honored.
- This human UI command never resolves interactions or bypasses LLM permissions (the model-facing `omnara_archive_agent` tool asks by default and is allowed only with `allowArchiveWithoutAsk: true` under `ask-destructive`).
- `/omnara unwatch <agentId> [--forget]` —
- validates exactly one `agentId` against `^agt_[a-z2-7]{26}$` (malformed or unmatched IDs are never echoed) plus optional `--forget` (order-independent; duplicate/unknown flags and trailing arguments rejected pre-network without echo) and calls host-only `OmnaraService.stopWatch(agentId)`:
- it captures `const wakeWasArmed = wakeBridge.status(agentId).mode !== 'off'` **before** `StreamHub.stopWatch` (SSE stream abort, idle timer clear, retained `'stopped'` snapshot, waiters woken with `'watch_stopped'`, active entry removed),
- then disarms any still-armed wake arm (`wakeBridge.status(agentId).mode !== 'off'` → `wakeBridge.disarm(agentId)`) and reports `wakeDisarmed: true` whenever a wake arm was armed before teardown (including when `onWatchStopped` already disarmed it), so an active watch with an armed wake arm prints the combined `Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.`;
- an active watch without a wake arm prints `Stopped the host-side SSE watch for <agentId> (auto-wake disarmed if armed).`, and an orphan wake arm prints `Disarmed the orphan host-side auto-wake for <agentId> (no active watch).`.
- It sends **zero network requests**, calls **no server-side watch/unwatch endpoint** (`@omnara/sdk@0.1.67` has none), and **never calls `cancelAgent`**.
- Every affirmative confirmation says it stopped only the **host-side SSE watch / auto-wake** and states explicitly **“agent execution on Omnara continues unaffected.”** plus that no server-side watch unsubscribe or agent cancel is sent;
- when neither an active watch nor a wake arm exists (including retained-only `'stopped'` snapshots or a repeated unwatch) it prints honestly `No active host-side watch for <agentId>.` and never fakes success.
- With `--forget`, after the same host-side stop/disarm it forgets the local retained cursor/buffer snapshot for that agent (`OmnaraService.forgetRetainedWatch`), printing distinct honest output for active watches (`... Removed the local retained cursor/buffer snapshot for <agentId>; server history is untouched. A future implicit-baseline watch starts from the latest saved event.`),
- retained-only snapshots (`Removed the local retained cursor/buffer snapshot for <agentId> (no active host-side watch or auto-wake existed); ...`), and a true no-op (`No active host-side watch and no local retained snapshot for <agentId>.` / `Nothing was stopped or removed`).
- Server history is untouched and a future implicit-baseline watch starts from the latest saved event; without `--forget` behavior and output are unchanged.
- Watches are started via the LLM tool `omnara_watch_agent(action: "start")`; `/omnara watches` and `/omnara unwatch` are host-side only.
- Zero fs I/O, zero timers, zero ask-gate calls, zero model tokens; abort signals are honored.
- `/omnara logout` — removes the locally stored credential, clears pending logins, clears the in-memory session scope, and notes that dashboard/API revocation remains manual.
- `/omnara watches [--prune]` — without `--prune`, header `Omnara watches (<N active, <M retained>):` (empty `Omnara watches (0):`; appends `, <E> errored` only when errored watches exist), groups `Active:`, `Retained snapshots (no open stream or auto-wake):`, `Errored watches (no open stream; last stream errored):`, labels `active`/`retained`/`errored`,
- `connection: error` included, cursor/buffered/pending/wake fields; no network call and no secrets.
- With `--prune` it removes all local retained stopped snapshots only and prints exactly `Pruned N retained snapshots (active and errored watches unchanged; server history untouched).` (or `No retained snapshots to prune.` when zero);
- active and live errored watches stay untouched, server history is untouched, duplicate/unknown flags and trailing arguments are rejected pre-network, and it uses zero network/fs/credential reads/model tokens.
- Watches are started with the LLM tool `omnara_watch_agent(action: "start")`; `/omnara watches` and `/omnara unwatch <agentId> [--forget]` are host-side only, and unwatch never cancels agent execution on Omnara.

Copy-friendly `/omnara agents` examples:

```text
/omnara agents
/omnara agents --subagents
/omnara agents --archived --state archived
/omnara agents --state idle --name builder*
/omnara agents --name literal\*
/omnara agents --cursor <nextCursor>
```

Copy-friendly `/omnara interactions` and `/omnara unwatch` examples:

```text
/omnara interactions
/omnara interactions <agentId> --state resolved
/omnara interactions <agentId>
/omnara interactions <agentId> --state canceled --cursor <nextCursor>
/omnara unwatch <agentId>
/omnara unwatch <agentId> --forget
/omnara watches --prune
```

Copy-friendly `/omnara` help examples (plain text, no ANSI, phone-friendly):

```text
/omnara
/omnara help
/omnara help agents
/omnara help interactions
/omnara help watches
/omnara help unwatch
```

When interactive tool approvals are disabled (`ask` auto-denied), use `/omnara login` → approve in browser → `/omnara poll` (the default `ask-destructive` mode allows login tools; secondary fallback: set `OMNARA_TOKEN` in `dsh` credentials).

A standalone `omnara` CLI login is not read by `dsh-omnara` (it reads only `ctx.credentials`).

`permissionMode: allow-all` is **not** needed for login; it is only relevant as a temporary workaround for archive/delete in approvals-disabled chat apps such as Fish Pocket (never silently bypass; revert after).

Every command honors the caller's abort signal, normalizes errors, and returns bounded redacted text (bounded by `maxRenderTextChars`); `deviceCode`, tokens, masked previews, and payloads never appear in command text or errors.

The maintainer exercised `/omnara login` start live on dsh 0.2.2-rc.5 (device code + `loginSessionId`) and, on a live Fish Pocket iPhone session (dsh 0.2.2-rc.5, v0.3.0), completed `/omnara login` → `/omnara poll` plus memory/timeline reads; live `dsh` command discovery/rendering of `/omnara projects`/`use`/`poll`/`interactions`/`unwatch` and rendered command cards remain UNVERIFIED (no `dsh` CLI here);
see "Known limits and unverified items".

## Opt-in reactive wake bridge

Batch 6 extends `omnara_watch_agent` (no new tool added by Batch 6; v0.9.0 ships 23 tools) with a strictly opt-in, host-side reactive wake path.

`notify` defaults to `off`, so a normal watch makes zero wake calls, creates zero wake timers, and needs no agent context.

Only `omnara_watch_agent(action: "start", notify: "inject" | "followup" | "steer")` opts in; in `ask-mutating` mode that call asks for approval: `followup`/`steer` authorize background turn wake-ups that may spend model tokens,
while `inject` queues silent model-facing context that a running agent claims at its next step and never wakes an idle driver (it can spend tokens only if the agent is already running or is woken by something else).

- **Exact mapping:** `"inject"` calls `agent.inject(message)`, `"followup"` calls `agent.followup(message)`, and `"steer"` calls `agent.steer(message)` on the in-process `dsh` agent that executed the tool call (`exec.agent`).
- Upstream semantics: `inject` queues silent model-facing context that a running agent claims at its next step and **never wakes an idle driver**; use `followup` or `steer` for background wake-ups (an idle agent starts a turn for `followup`/`steer`).
- A notify mode other than `off` without a valid `exec.agent` is rejected with an actionable invalid-argument error **before** credentials, network, or stream setup.
- **Wake message:** each debounced wake delivers one `UserMessage` created with `@deepseek-ai/dsh-llm` `createUserMessage` (source kind `omnara-wake`, `form: "notice"`).
- The notice `source.summary` is a deterministic, secret-redacted, bounded one-liner (capped at 72 chars, far under 80): `Omnara · <shortAgentId> · <kind>` where `<shortAgentId>` keeps at most 12 characters plus `…` (for example `agt_aaaaaaaa…`);
`<kind>` is the single event kind (`model_output`, `interaction`, `tool_result_failed`), `stream reconnecting` for a recovered stream error, `stream error` for a terminal one, or `multiple events` for a mixed batch.
- The default `createMessage` factory embeds that summary unchanged as the notice `source.summary`, and an injected factory receives it as `input.summary` (the input object only gains that field).
- On the normal render the text leads with the tag `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` followed immediately by a preview line carrying the event kind and the first bounded, redacted snippet (whitespace-collapsed), so a chat preview cut near ~100–120 characters shows what woke the agent instead of boilerplate;
the untrusted-data warning, the Omnara `agentId`, the `Events:` accounting, the coalesced per-event lines, and the `afterSequence` locator for `omnara_read_timeline` (exclusive cursor; `sequence - 1` for saved events) follow.
- The preview always describes the whole delivered batch, so its kind label agrees with the notice `source.summary` (`multiple events` for a mixed batch) even when the budget hides every event line (`Events: N (0 shown)`); the preview snippet is secret-redacted and clamped to `MAX_WAKE_SNIPPET_CHARS` at its own source.
- When `maxRenderTextChars` is too small to fit even that zero-shown render, the `truncateText` fallback instead leads with the tag, the untrusted-data warning, the `Read full detail:` cursor, `Events: N (0 shown)`, and the hidden-events cursor line (dropping the preview and per-event lines), so no later content can push that prefix out;
when the budget is below that prefix (~285 characters with a 30-character agent id) `truncateText` still cuts its tail and marks it with `[truncated]`.
- Content is secret-redacted and bounded to `maxRenderTextChars`; each per-event summary snippet is secret-redacted before bounding, clamped to `MAX_WAKE_SNIPPET_CHARS` (200 characters), and trimmed on a word/sentence boundary with an explicit `…` (short text verbatim, boundary-free text hard-cut on a code-point boundary).
- Each debounced batch keeps at most 64 signals (`MAX_PENDING_SIGNALS`, newest kept with older overflow counted); when the pending cap drops signals or the `maxRenderTextChars` line budget hides rows, the header reads `Events: <total> (<shown> shown)` and the final overflow line reports hidden counts.
- Hidden durable saved events (`model_output`/`tool_result_failed`) are recovered via `- <hidden> hidden events not shown; read omnara_read_timeline afterSequence <oldest hidden durable cursor>`; when hidden signals also include ephemeral `interaction`/`stream_error` events,
- the line distinguishes durable vs ephemeral counts and appends `<n> hidden interaction/stream_error events are not in the timeline (use omnara_interactions or omnara_watch_agent status)` (for ephemeral-only hidden batches it omits the timeline cursor and shows only that notice).
- Failed/denied/canceled `tool_result_failed` wakes never include tool payload bodies, and no wake includes bearer tokens or device codes.
- **Watch baseline (no historical replay):** starting a watch without `afterSequence` makes one bounded `listEvents` call (`before_sequence: 0`, `limit: 1`) to resolve the agent's current latest saved-event sequence and uses it as the SSE resume cursor (`after_sequence`/`Last-Event-ID`) plus the wake arm's historical `baselineSequence`/`acknowledgedSequence` baseline (recorded in dedupe),
- so a start never replays old historical events or wakes for them.
- On restart, an internally resolved baseline still carries retained buffered undelivered events for wait continuity (no wait gap) and clamps `lastSavedSequence` to `max(resolved baseline, retained ring max)` so a lower internally resolved baseline cannot make server replay duplicate ring or wait entries; passing an explicit `afterSequence` sets `explicitAfterSequence`, starts clean, discards the retained ring,
- and can deliberately replay from that cursor.
- If the latest lookup fails (or is aborted), `start` fails closed with a clear error before opening a stream or arming wake and never silently falls back to history; `status`/`stop` still never call the network.
- **Event filter (`notifyEvents`, stop reasons, and `includeIntermediateToolUse`):** `notifyEvents` defaults to `model_output`, `interaction`, and `stream_error` (three kinds) when omitted; an explicit value must be a non-empty array of unique kinds from `model_output`, `interaction`, `tool_result_failed`, `stream_error` (validation happens before credentials/network).
- The legacy `turn_error` value was renamed to `tool_result_failed`: the strict `notifyEvents` schema enum rejects it with an invalid-arguments error listing the allowed `tool_result_failed` value (before execute runs), and the `notifyEvents` parameter description notes that the former `turn_error` value was renamed to `tool_result_failed`.
- `model_output` wakes only on durable saved `model_output` events (never `model_output_delta`), and only when the saved record's `stop_reason` is in the strict terminal whitelist: **`end_turn`, `refusal`, `content_filter`, or `error`**.
- By default `stop_reason: "tool_use"` (intermediate steps) and `stop_reason: "max_tokens"` do **not** wake; missing, empty, or unknown stop reasons also never wake.
- Passing `includeIntermediateToolUse: true` on `omnara_watch_agent(action: "start")` (boolean, start-only, requires `notify` other than `off`) opts into live play-by-play by additionally waking on `stop_reason: "tool_use"` steps only — `max_tokens`, missing, and unknown stop reasons still never wake.
- `interaction` wakes immediately only on `tool_call_update` frames carrying `interaction_update` state changes (`open`, `resolved`, `canceled`); `tool_result_failed` is opt-in only (never in the default `notifyEvents`, so recovered tool failures never wake by default) and wakes for durable `tool_result` events whose outcome is `failed`, `denied`, or `canceled` (succeeded results never wake);
- `stream_error` wakes immediately on a terminal stream failure (arm disarmed after delivery) or on a recoverable stall/reconnect transition (arm stays armed) with a redacted error summary; the line names the scope (`stream reconnecting` / `terminal stream failure`), the retained buffered event count when nonzero, and `read with omnara_read_timeline afterSequence <N>` to retrieve the buffered tail.
- Every wake keeps the `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` tag.
- **Quiet-watch tip (silencing stall flaps):** the default `notifyEvents` stays `model_output`, `interaction`, and `stream_error`; on a long quiet watch where recoverable `stream_error` reconnect wakes are only noise, pass `notifyEvents: ["model_output", "interaction"]` on `omnara_watch_agent(action: "start")` (or the opt-in `watch` object) and re-add `stream_error` per start when stream failures should wake again.
- Heartbeats (SSE comments), delta frames, connection state changes alone (a `reconnecting` stall/error transition does wake via `stream_error`), `agent_input` echoes of our own messages, `context_checkpoint` events, and plain `tool_call_update` frames never wake.
- **Debounce:** signals coalesce with trailing `notifyDebounceMs` (default `1,500` ms): each new accepted signal resets the timer, and the burst becomes one wake message (with `Events: N`, or `Events: N (M shown)` plus a hidden-events cursor line when the batch exceeds the 64-signal cap or the `maxRenderTextChars` line budget) when the window goes quiet.
- `notifyDebounceMs: 0` delivers immediately without a debounce timer; `stream_error` wakes (recoverable or terminal) also flush immediately and never wait in the debounce window, so a stop, idle eviction, or disarm cannot drop them.
- Disarming clears any pending timer and pending signals without delivering.
- **Rate cap & auto-pause:** each watch arm has an independent sliding 60-minute window capped by `maxAutoWakesPerHour` (default `30`, config-bounded `1`–`1000`).
- Up to the cap wakes are delivered; the next accepted signal auto-pauses the arm **without** scheduling a timer and sets a diagnostic `pausedReason`.
- The paused state and reason appear in watch status/wait JSON (`wake.paused`, `wake.pausedReason`) and renders.
- Paused arms deliver no further wakes even after time passes; they re-arm only via a new `omnara_watch_agent(action: "start", notify: …)` on the paused watch or a stop + start, which resets the pause and sliding window.
- On a paused rearm, omitted `notifyEvents` or `includeIntermediateToolUse` preserve the active arm's narrowed events and opt-in instead of widening/resetting them; unpaused active config mismatches still reject.
- A wake-delivery exception also pauses with a redacted reason instead of retrying.
- **Dedupe:** while an arm is active, saved events dedupe by `(agentID, sequence)`, interaction updates by `(interactionID, state)`, recoverable `stream_error` stalls dedupe by `(agentID, reconnectEpoch)` alone (`stream:<agentId>:reconnecting:<epoch>`),
and terminal `stream_error` failures dedupe by `(agentID, afterSequence, error)`, so SSE reconnect replay, duplicate interaction frames, retries in one outage (even with a different `afterSequence` or buffered count), or repeated stalls never double-wake while an independent outage epoch or a terminal failure after a stall still wakes.
- **No re-wake after re-arm:** a successful wake delivery in `flushArm()` records every delivered durable `model_output`/`tool_result_failed` sequence in the arm's bounded `delivered` set (FIFO eviction at `dedupeLimit`, same as acknowledgements) — only after `inject`/`followup`/`steer` returns without throwing;
a failed delivery records nothing and pauses the arm instead, so re-arming an existing armed watch (a pause re-arm via `omnara_watch_agent(action: "start", …)` on the paused watch, which may also change notify mode/`notifyEvents`/`includeIntermediateToolUse`; an unpaused active config mismatch is rejected, not re-armed)
carries those sequences across and never re-wakes on an already-delivered durable sequence without `omnara_read_timeline`/`omnara_wait_for_update`.
- **Stop + start does not carry `delivered`:** `disarm()` clears the arm's dedupe state (`delivered`, `seen`), so a stop + start suppresses an already-delivered sequence only through the start's latest-saved `baselineSequence`; passing an explicit earlier `afterSequence` sets `baselineSequence` to that cursor, replays saved events from it, and can re-wake.
- Each arm keeps a bounded FIFO dedupe map (512 keys by default, injectable in tests); signals dropped by the pending cap remain in the dedupe map and are recovered via that hidden-events cursor for durable saved events (or via `omnara_interactions` / `omnara_watch_agent` status for ephemeral `interaction`/`stream_error` signals) rather than waking twice.
- Delivered timeline/wait events are also recorded as `saved:${agentId}:${N}` dedupe keys, and delivered wake sequences are kept in the same `delivered` set that is carried across re-arm.
- Stop/logout/dispose drops the arm, its dedupe keys, listener, and timers.
- Separate watches/agents have independent debounce, dedupe, and rate caps.
- **Acknowledgement watermark and exact delivered set:** whenever `omnara_read_timeline` (views that deliver durable `result.events`: `events`, `turn_events`, and `event`; turns summaries alone do not) or `omnara_wait_for_update` returns saved event sequence `N` for the requested agent, the active wake arm records `saved:${agentId}:${N}` in dedupe,
- adds `N` to a bounded `delivered` set (FIFO eviction at `dedupeLimit`), advances `acknowledgedSequence = max(current, N)` for status/replay bookkeeping, and drops **only queued durable signals whose exact sequence was delivered in that call** (cancelling the debounce timer and resetting overflow counters when pending becomes empty; queued ephemeral `interaction`/`stream_error` signals are preserved).
- Sparse views (`view: "event"`, backward `beforeSequence` pages, pop-front-capped `turn_events`, response-budget subsets) therefore keep unread lower pending wakes; contiguous/budget-popBack views drop only delivered sequences.
- Future durable signals at or below the arm's historical `baselineSequence` are dropped before dedupe, rate-limit, or wake evaluation; replayed already-delivered sequences stay suppressed by saved dedupe keys and by the exact `delivered` set (read in signal suppression, not write-only, and carried with bounded FIFO eviction across pause rearm),
- while fresh unread sequences between `baselineSequence` and a sparse `acknowledgedSequence` still wake.
- Wrong `agentId` deliveries, unread/dropped events, cursors, turns summaries, wait timeouts with no events, absent arms, and malformed values never advance/ack (a no-op when unarmed).
- Watch `status`/`wait` JSON exposes `wake.baselineSequence`, `wake.acknowledgedSequence`, and `wake.includeIntermediateToolUse` when active.
- **Lifecycle disarm:** wake delivery disarms immediately (clearing debounce timers, pending signals, listeners, dedupe map, and target references) on `omnara_watch_agent(action: "stop")`, `omnara_logout`, target-agent disposal via the Cordis `agent/disposed` event, idle watch eviction, restart replacement, and Cordis fiber/service dispose.
- `apply(ctx, config)` still opens zero timers, streams, or wake listeners: the `agent/disposed` subscription is registered only when an opted-in watch arms and is removed on disarm.
- A terminal stream failure disarms the arm after delivering its final `stream_error` wake (or immediately when `stream_error` is not selected), so errored watches do not retain wake listeners or timers.
- **Honest iOS R3 boundary:** the wake bridge targets **only the in-process `dsh` Host agent loop** while the Host is running: `followup`/`steer` can wake an idle agent, while `inject` only queues silent context for a running agent and never wakes an idle driver.
- It adds **no daemon, no listener, no webhook, and no Apple APNs push**.
- A suspended iPhone is not woken directly; when the phone resumes, the Host session already holds the woken turn's update (read it with the existing tools).
- The Host still runs in-process as a Cordis plugin; there is no background service, scheduler, or OS integration.
- **UNVERIFIED live behavior:** the wake bridge is verified with injected fake `exec.agent` objects, a fake `agent/disposed` subscription, fake timers, and fake SSE streams, plus the real `createUserMessage` helper and strict output-schema validation.
- Live `dsh` Host agent turn waking (`inject`/`followup`/`steer` against a real AgentLoop), a real `AgentRegistry` emitting `agent/disposed`, real iOS suspension/resume behavior, and a real provider tokenizer remain UNVERIFIED.

## Install (use in dsh)

This is **v0.17.0**, current release on this branch (annotated tag applied on the release commit on `main` post-merge; not created); `v0.16.0` is tagged on `main` at `326be5f` and was published to npm 2026-12-30T06:18:20Z as `latest` (gitHead `326be5f`, 171 files) with GitHub Release `v0.16.0` (no assets); `v0.15.1` is tagged on `main` at `a8304bf` and is unpublished on npm at PR time (no GitHub Release);
`v0.15.0` is tagged on `main` at `890520f` and is unpublished on npm at PR time (no GitHub Release); `v0.14.0` is tagged on `main` at `7f86a35` and is unpublished on npm at PR time (no GitHub Release);
`v0.13.0` is tagged on `main` at `9db3abb` and is unpublished on npm at PR time (no GitHub Release); `v0.12.2` is tagged on `main` at `fac957f` and is unpublished on npm at PR time (no GitHub Release);
`v0.12.1` is tagged on `main` at `2d08c33` and was published to npm 2026-12-28T08:56:30Z as `latest` (gitHead `2d08c33`, 163 files) with GitHub Release `v0.12.1` (no assets);
`v0.12.0` is tagged on `main` at `15766411` and was published to npm 2026-12-27T19:59:41Z (gitHead `15766411`, 163 files, no GitHub Release); `v0.11.0` is tagged on `main` at `82a6ef81` and unpublished on npm at PR time (no GitHub Release);
`v0.10.0` is tagged on `main` at `a3c74347` and unpublished on npm at PR time (no GitHub Release);
`v0.9.2` is tagged on `main` at `3280884` and published to npm via maintainer-dispatched OIDC trusted publishing (`npm install dsh-omnara@0.9.2`; `0.16.0` is npm latest), with no GitHub Release.
`v0.9.1` is tagged at `7f095a2` and published via OIDC (no GitHub Release); `v0.9.0` is released/tagged at `628f271` with GitHub Release `v0.9.0`; `0.17.0` has not been published to npm at PR time — install `0.17.0` from git or a local checkout/tarball, or `npm install dsh-omnara@0.16.0` (npm latest):
- `v0.9.0` was published manually to npm by the maintainer via `Publish to npm` run `51967483701` with GitHub Release `v0.9.0`; earlier releases remain unpublished.

- `v0.8.0` remains an immutable earlier release (annotated tag `v0.8.0` at `5e4b330`, tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`; PR #27); `v0.7.0` remains an immutable earlier release (annotated tag `v0.7.0` at `fccf2a7`, tag object `d10ae15c768e0bab1c14022a972e7b845452547c`).
- `v0.6.0` remains an immutable earlier release (annotated tag `v0.6.0` at `37a7394`, tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`); `v0.5.1` remains an immutable earlier release (annotated tag `v0.5.1` at `26e8b90`); `v0.5.0` remains an immutable earlier release (annotated tag `v0.5.0` at `e9ef0d4`).
- `v0.4.0` remains an immutable earlier release (annotated tag `v0.4.0` at `1a97fdb`); `v0.3.0` remains an immutable earlier release (annotated tag `v0.3.0` at `1c8ba53`); `v0.2.2` remains an immutable earlier release (annotated tag `v0.2.2` at `efe0d9f`).
- `v0.2.1` remains an immutable earlier release (annotated tag `v0.2.1` at `f3f63a4`); `v0.2.0` remains an immutable earlier release (annotated tag `v0.2.0` at `a4b76c7`); `v0.1.0` remains an immutable earlier tag at `4b00de5`.

As of v0.2.1, git and local installs ship the built `dist/` output committed in the repository and run **no npm or build step** during install (`prepack` was removed); this works on hosts that have `pnpm` and `node` but no `npm`.

**dsh compatibility (v0.17.0):** the package supports the dsh `0.2.2-rc.5` and `0.3.0` lines through `engines.dsh` (`^0.2.2-rc.5 || ^0.3.0-rc.4`) and host peer ranges (`@deepseek-ai/dsh-*` `^0.2.2-rc.5 || ^0.3.0-rc.4`, `@deepseek-ai/cordis` `^4.1.0`, `@deepseek-ai/schemastery` `^3.19.0`).
The range accepts `0.2.2-rc.5`/`0.2.2`/later `0.2.x` and `0.3.0-rc.4`/`0.3.0-rc.5`/`0.3.0`/later `0.3.x` (semver-verified in tests).
**Actual verification:** isolated install/typecheck/test runs against `dsh-*@0.2.2-rc.5` (cordis 4.1.0/schemastery 3.19.0; earlier evidence) and `dsh-*@0.3.0-rc.5` (cordis 4.2.1/schemastery 3.20.1; new B1 evidence).
pnpm-without-npm proof consumers (manual proofs run at release time; not test-pinned) `rc25` (`0.2.2-rc.5`, cordis 4.1.0, schemastery 3.19.0), `rc30` (`0.3.0-rc.5`, cordis 4.2.1, schemastery 3.20.1), and `rc4` (`0.3.0-rc.4`, cordis 4.2.1, schemastery 3.20.1), all peer-clean.
the maintainer installed/loaded v0.2.2 on dsh 0.2.2-rc.5 and exercised `/omnara login` start (device code + `loginSessionId`), and on a live Fish Pocket iPhone session (dsh 0.2.2-rc.5, v0.3.0) completed `/omnara login` → `/omnara poll`, read the `notes` memory store, and read the live `pan` timeline.
Remaining live Omnara API/SSE endpoint behavior, rendered `/omnara projects`/`use`/`poll` cards, Plugin Manager UI, and other mobile/device/iPhone/UI checks remain UNVERIFIED.
Development pins stay on the tested `0.3.0-rc.5` line (`@deepseek-ai/cordis` `~4.2.1`, `@deepseek-ai/schemastery` `~3.20.1`).
A read-only probe against `dsh-*@0.4.0-alpha.2` is recorded as UNVERIFIED/not supported (the 0.4 line requires different `@deepseek-ai/cordis` `~4.2.2-alpha.4` and `@deepseek-ai/schemastery` `~3.20.2-alpha.4`); `engines.dsh` and peers are NOT widened to `0.4.x`.

```sh
# git spec (supported; 0.16.0 is npm latest, v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.17.0 unpublished)
dsh plugin --profile web add github:mkarmona/dsh-omnara
# or a local checkout path
dsh plugin --profile web add /path/to/dsh-omnara
# npm install (0.16.0 published via maintainer-dispatched OIDC; v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.17.0 unpublished)
npm install dsh-omnara@0.16.0
dsh plugin --profile web add dsh-omnara
```

Then verify the composed configuration shows the bundle layer (`# == dsh-omnara` / `dsh-omnara` row):

```sh
dsh --profile web --dump-config
```

The bundle's `cordis.patch.yml` inserts the `dsh-omnara` plugin row. The package declares a prerelease-aware `engines.dsh` dual range (`^0.2.2-rc.5 || ^0.3.0-rc.4`); when present, `engines.dsh` alone decides compatibility (the dsh host must satisfy it). The plugin is apply-form only and registers no timers, streams, or listeners at load.

Configure a token or log in from a `dsh` session:

- **Existing token:** set the `OMNARA_TOKEN` credential in `dsh` credentials storage (or export `OMNARA_TOKEN` in the host environment; a stored credential takes precedence over the environment fallback). Treat Omnara tokens as opaque.
- **Device login (no token yet):** use `/omnara login`, approve the browser link on your phone or desktop, then finish with `/omnara poll <loginSessionId>` (or call `omnara_auth_status` / `omnara_login_start` / `omnara_login_poll` as tools).
- When interactive tool approvals are disabled (`ask` auto-denied), use `/omnara login` → approve in browser → `/omnara poll` (the default `ask-destructive` mode allows login tools; secondary fallback: set `OMNARA_TOKEN` in `dsh` credentials).
- A standalone `omnara` CLI login is not read by `dsh-omnara` (it reads only `ctx.credentials`).
- `permissionMode: allow-all` is **not** needed for login; it is only relevant as a temporary workaround for archive/delete in approvals-disabled chat apps such as Fish Pocket (never silently bypass; revert after).
- `omnara_logout` removes the stored credential locally.

**UNVERIFIED in this development environment:** live `dsh plugin add`, `dsh --profile … --dump-config`, and plugin activation have not been run here (no `dsh` CLI is installed here); the maintainer's separate live 0.2.2-rc.5 install/login start and Fish Pocket v0.3.0 login→poll/notes store read/live pan timeline read are recorded under Known limits.

Rendered Plugin Manager UI/icon/detail are unverified here (no browser launch, `HOME` change, profile inspection, or SVG extraction was performed), and full live host UI/command verification (Plugin Manager UI/icon/detail, rendered `/omnara projects`/`use`/`poll` cards), remaining live Omnara API/SSE endpoint behavior, real iPhone checks beyond the observed Fish Pocket flows,
and real provider tokenizer counts remain UNVERIFIED.

The bundle manifest, patch row, metadata, asset bytes, and packed file list are verified structurally.

The controller-dispatched UI/UX expert review completed at SHA `446cbc9`; its findings U1–U7 were applied (U8 recording wording and test pins), while the rendered Plugin Manager UI/icon/detail, mobile layout, light/dark themes, accessibility, approval-prompt rendering, and remaining full live host UI/command flow remain UNVERIFIED.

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
npm test              # vitest; does not rebuild or mutate committed dist; includes the dist freshness guard
npm run build         # compiles src/ into dist/ (committed; commit dist with source changes)
npm pack --dry-run    # verify packed runtime/metadata files (no tests, secrets, or internal docs)
npm run verify        # one-shot gate: typecheck + build + test (incl. dist freshness) + pack dry-run
```

`dist/` is committed so git/local installs ship runnable JS and need no npm/build step on the target host.

After editing `src/`, run `npm run build` and commit `dist/` with the source change: `tests/dist-freshness.test.ts` compiles `src/` fresh with `tsc -p tsconfig.build.json --outDir .dist-check-${process.pid}` (per-process temporary directory at the same depth as `dist/`, gitignored via `.dist-check*/`),
compares file list and bytes against working-tree `dist/` (LF line endings pinned by `.gitattributes` and `tsconfig.build.json`), asserts `dist/` is not git-ignored and every fresh-build file is tracked (`git ls-files dist`), and (when `.git` exists) requires working-tree `dist/` to equal `HEAD:dist` with no untracked files.

`npm test` does not rebuild or mutate committed `dist/`.

Git-only checks skip gracefully only when git is unavailable, the directory is not a git repository, or a vendored/extracted copy has no `.git` of its own even when it sits inside a parent repository; other git errors fail loudly (e.g. dubious ownership or a mismatched top-level in this checkout).

To link a local development checkout into a dev `dsh` profile:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-omnara
```

Note (per `dsh-doc`): `files` in `package.json` does not filter a linked local directory — a linked install exposes the checkout's files directly, so keep stray test/secret files out of the working tree and verify with `npm pack --dry-run` before publishing.

## Manual live-smoke script (maintainers, opt-in)

`scripts/live-smoke.mjs` is a Node.js ≥ 22 ESM helper for maintainers to exercise a live Omnara account safely.

It is **manual-only**: never invoked by `npm test` or `npm run verify`, **not wired into `docs/ci` or any CI workflow**, **excluded from the npm package** (`scripts/` is not in the `package.json` `files` whitelist), and contains **no hardcoded tokens** (it reads `OMNARA_API_KEY` from the environment at runtime, redacts all output/errors, never prints tokens/PATs/org keys, and never writes local files or credentials).

```sh
node scripts/live-smoke.mjs                 # guided checklist; exit 0; zero network calls
node scripts/live-smoke.mjs --help          # same checklist
node scripts/live-smoke.mjs --dry-run       # same checklist; never calls the network
OMNARA_API_KEY=... node scripts/live-smoke.mjs --live     # read-only smoke checks
OMNARA_API_KEY=... node scripts/live-smoke.mjs --live --allow-mutations  # opt-in mutating checks
```

- **Flags:** `--help`/`-h`, `--dry-run`, `--live`, and `--allow-mutations` (only meaningful with `--live`). Default/no-flag, `--help`, and `--dry-run` print the guided checklist and make **zero network calls**. Unknown flags exit nonzero without network.
- **Environment:** `OMNARA_API_KEY` (required for `--live`; bearer token or org API key, read at runtime, never printed); `OMNARA_API_URL` (optional; default `https://api.omnara.com/v1`; must be https, with loopback http allowed only for a local mock); optional scope/step IDs `OMNARA_ORG_ID`, `OMNARA_PROJECT_ID`, `OMNARA_AGENT_ID`, `OMNARA_ARTIFACT_ID`, `OMNARA_PROFILE_ID`, `OMNARA_SMOKE_MESSAGE`, `OMNARA_TURN_ID`,
- `OMNARA_AGENT_CONFIG_ID`, `OMNARA_MACHINE_ID`, `OMNARA_MACHINE_POOL_ID`, `OMNARA_MACHINE_PROVIDER`, `OMNARA_MACHINE_PROVIDER_SECRET_ID`, `OMNARA_INTERACTION_ID`, and `OMNARA_INTERACTION_OPTION_INDEX`.
- **Read-only `--live` checks (v0.1.0–v0.8.0 coverage):** `auth_status` via `/me`, visible projects, resources (machine pools/agent profiles), agents, and optional timeline/artifact metadata reads when IDs are provided,
- plus extended v0.5.0–v0.8.0 read-only checks: timeline `view: "event"` (chooses an existing saved event and reads its single-sequence window) and `view: "trace"` (`getTurnTrace` via `OMNARA_TURN_ID` or the newest turn), backlog list (`listQueuedBacklogInputs`), tokens list (`listPersonalAccessTokens` metadata/count only — token values are never printed),
- agent config get (`getAgentConfig` via `OMNARA_AGENT_CONFIG_ID` or the agent's `current_config_id`), org/project usage reports and org usage timeseries (`getOrgUsage`, `getProjectUsage`, `getOrgUsageTimeseries`),
- machine/pool `get` (`getMachine` via `OMNARA_MACHINE_ID`, `getMachinePool` via `OMNARA_MACHINE_POOL_ID`) plus `checkMachinePoolConnection` (read-only POST; requires org context via `OMNARA_ORG_ID` or sole-org inference, `OMNARA_MACHINE_PROVIDER`, and `OMNARA_MACHINE_PROVIDER_SECRET_ID`), project/agent interactions lists (`listProjectInteractions`, `listAgentInteractions`),
- and a bounded/time-limited read-only SSE probe with `stream_deltas: false` (aborts after one frame or ~1s, never prints payloads).
- Missing required IDs produce guided `SKIP` lines.
- It prints redacted `PASS`/`FAIL`/`SKIP` lines and exits nonzero on failure.
- Without `OMNARA_API_KEY`, `--live` exits nonzero with a clear message and makes no network call.
- The script deliberately does not duplicate the B4 SDK gate: `tests/sdk-drift.test.ts` owns `B4_MEDIA_REF_GATE` as the single source of truth.
- The v1.0.0 live sign-off gates, commands, evidence to capture, and status checkboxes live in [`docs/LIVE-CHECKLIST.md`](docs/LIVE-CHECKLIST.md) (repo-only, excluded from the npm tarball via `!docs/LIVE-CHECKLIST.md`).
- **Opt-in mutating `--live --allow-mutations`:** prints clear warnings that mutating calls spend model tokens and change account state.
- It only executes when `--allow-mutations` is explicitly passed; cleanup runs in `try/finally` blocks: the script archives any agent it launches and deletes the memory store it creates plus the test file when the API returns a digest.
- It also creates a scheduled input one hour ahead and cancels it through the backlog cancel endpoint (with try/finally cleanup retry and manual cancel hints on failure), and resolves an interaction only when `OMNARA_INTERACTION_ID` is set (with `OMNARA_INTERACTION_OPTION_INDEX`, default 0) — interaction resolution cannot be undone and may resume the agent and spend tokens.
- Cleanup failures are reported as non-fatal `FAIL` lines with manual cleanup hints.
- `finally` covers errors thrown during execution; a Ctrl-C/interrupt may still bypass cleanup, so verify nothing remains with `omnara_list_agents` / `omnara_memory_stores`.
- Host-side `watch`/`wait`, artifact inspection, and `logout` remain guided manual `dsh` steps because the script never edits credentials, and mutating steps are skipped unless required IDs are set.
- **UNVERIFIED live:** the script has **not** been verified against the live Omnara API in this development environment; only offline modes and loopback-mocked read-only (including the extended v0.5.0–v0.8.0 endpoints and bounded SSE probe), mutation-gated, redaction,
- and cleanup-failure paths (`--help`, `--dry-run`, unknown flags, missing-key failure, URL validation, mock API flows) are exercised by `tests/live-smoke.test.ts`.
- `npm run typecheck` also checks `scripts/live-smoke.mjs` via `tsconfig.scripts.json` (`checkJs`).
- No CI workflow invokes it (see [`docs/ci/README.md`](docs/ci/README.md)).
- The script is still UNVERIFIED against the live API; the v1.0.0 live sign-off gates and status checkboxes are in [`docs/LIVE-CHECKLIST.md`](docs/LIVE-CHECKLIST.md).

## Known limits and unverified items

- **First release (v0.1.0) through current minor release:** `v0.1.0` remains an immutable annotated earlier tag at `4b00de5`; `v0.2.0` remains an immutable annotated earlier tag at `a4b76c7`; `v0.2.1` remains an immutable annotated earlier tag at `f3f63a4`; `v0.2.2` remains an immutable annotated earlier tag at `efe0d9f`;
- `v0.3.0` remains an immutable annotated earlier tag at `1c8ba53`; `v0.4.0` remains an immutable annotated earlier tag at `1a97fdb`; `v0.5.0` remains an immutable annotated earlier tag at `e9ef0d4`; `v0.5.1` remains an immutable annotated earlier tag at `26e8b90` (Node-24 action majors in proposed workflows; docs/CI bookkeeping only);
- `v0.6.0` remains an immutable annotated earlier tag at `37a7394` (wake stop-reason filtering, opt-in intermediate tool_use wakes, latest watch baseline, and acknowledgement watermarks; tag object `dc586fff3ff410853fedd5f9b7fdf265eedd7b6e`);
- `v0.7.0` remains an immutable annotated earlier tag at `fccf2a7` (core collaboration tools, wake `turn_error` → `tool_result_failed` cleanup with opt-in tool-failure wakes, fail-closed unknown-tool/action permissions, ApiError preservation, and `streamDeltas` opt-in; tag object `d10ae15c768e0bab1c14022a972e7b845452547c`);
- `v0.8.0` remains an immutable annotated earlier tag at `5e4b330` (tag object `cbd3c6485711ab2f7ca0af6ef0219b58e2379f15`, PR #27; config/usage/trace/slash-command additions and the verified SDK `media_ref` limitation; test recordings below; live endpoints/UI remain UNVERIFIED);
- `v0.9.0` remains released/tagged on `main` at `628f271` (annotated tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`; B1/B3/B2a/B2b/B7/B6 shipped; B4 blocked on `@omnara/sdk@0.1.67`; **907 tests across 31 files** at release; **151 files** `dsh-omnara-0.9.0.tgz`; live endpoints/UI/rendered command cards remain UNVERIFIED).
- `v0.9.1` is tagged on `main` at `7f095a2` (annotated tag object `be2af77b6d67c6afd796bc6bdbc996f24e5adce7`; three dogfooding bug fixes restoring pending/stall-wake/preview behavior; B4 blocked on `@omnara/sdk@0.1.67`; **963 tests across 31 files** at release; **151 files** `dsh-omnara-0.9.1.tgz`; published to npm 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing, no GitHub Release).
- `v0.17.0` is the current release on this branch (annotated tag applied post-merge; minor: `omnara_list_agents` sends `include_archived: true` when `activityState: "archived"` and `includeArchived` is omitted;
explicit `includeArchived: false` honored, never overridden, `/omnara agents --state archived` keeps `||`; its `activityState` description states the rule (wire-behavior and tool-schema change; `omnara_list_agents` 491 estimated tokens, `Projects & agents` family 4,020, total 43,452 / 10,872);
the list render surfaces the returned `archivedAt` (folded into the archived state, or an inline `· archived <timestamp>` suffix; non-archived rows byte-identical); README npm-latest/v0.16.0 tag/GitHub Release claims corrected; still 26 tools, no permission/config/command change; `0.16.0` → `0.17.0`;
B4 blocked on `@omnara/sdk@0.1.67`; **1337 tests across 37 files**; **171 files** `dsh-omnara-0.17.0.tgz`; **160 tracked LF files** in `dist/**`; **272/272** descriptions; **43,452 / 10,872** prompt tokens; **4,031** `/omnara help` chars; rendered live endpoints/UI/cards and the live archived-list/`include_archived` behavior remain UNVERIFIED).
- `v0.16.0` is the previous release, tagged on `main` at `326be5f` (annotated tag object `1b5cceeb4ac7cbc76a52064fd87094b19e362f86`; published to npm 2026-12-30T06:18:20Z as `latest`, gitHead `326be5f`, 171 files, GitHub Release `v0.16.0` with no assets;
minor: `omnara_read_timeline` gains `view: 'messages'`, optional `eventKinds`/`contains` filters, and a bounded client-side multi-page scan capped at `10` pages / `500` events / `100` events per page with honest `stopReason` values and gap-free continuation cursors;
`contains` is 1–200 trimmed characters and is matched only against already-redacted projected text (`reasoning` only with `includeReasoning: true`); unfiltered `events`/`turn_events` reads keep the single-request fast path; a single matched event renders its full text; still 26 tools, no `/omnara` command or config/permission change; `0.15.1` → `0.16.0`;
B4 blocked on `@omnara/sdk@0.1.67`; **1333 tests across 37 files**; **171 files** `dsh-omnara-0.16.0.tgz`; **160 tracked LF files** in `dist/**`; **272/272** descriptions; **43,368 / 10,851** prompt tokens; **4,031** `/omnara help` chars; rendered live endpoints/UI/cards and the live `view: 'messages'`/filter/scan behavior remain UNVERIFIED).
- `v0.15.1` is the previous release, tagged on `main` at `a8304bf` (annotated tag object `0f05bcb6ea3bfda395df7dcee7b05eba6b292c5f`; patch: `omnara_read_timeline` `beforeSequence`/`beforeTurnSequence` parameter descriptions now state that `0` means the latest/newest page — `pass 0 for latest` for `beforeSequence` (`turn_events` also accepts omitting it) and `omit or pass 0 for newest turns` for `beforeTurnSequence` —
with zero runtime/behaviour change;
still 26 tools;
`0.15.0` → `0.15.1`;
B4 blocked on `@omnara/sdk@0.1.67`; **1243 tests across 36 files**; **167 files** `dsh-omnara-0.15.1.tgz`; **156 tracked LF files** in `dist/**`; **272/272** descriptions; **42,894 / 10,733** prompt tokens; **4,031** `/omnara help` chars; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.15.0` is the previous release, tagged on `main` at `890520f` (annotated tag object `fd887e68b27a4ce54637b570319dac2584fa25b3`; minor: `apiBaseUrl` and `issuerUrl` are editable in the `dsh-web` Configure UI Advanced group — `5 Core + 7 Advanced = 12` controls — as `.volatile()` schema fields whose values are read once at `apply()` and validated with `assertSecureUrls`,
so a saved change persists to `cordis.patch.yml` and applies on the next reload/restart; `src/client.ts`/`src/auth.ts` and the tool surface are unchanged; still 26 tools; `0.14.0` → `0.15.0`;
B4 blocked on `@omnara/sdk@0.1.67`; **1241 tests across 36 files**; **167 files** `dsh-omnara-0.15.0.tgz`; **156 tracked LF files** in `dist/**`; **272/272** descriptions; **42,775 / 10,703** prompt tokens; **4,031** `/omnara help` chars; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.14.0` is the previous release, tagged on `main` at `7f86a35` (annotated tag object `ed2a2b716e580beaf868f05cb443e61bd055fd23`, PR #47; unpublished on npm at PR time, no GitHub Release; minor: `omnara_cron_triggers` `create`/`update` accept `type: 'integration'` targets with `integrationId` + plain-object `settings` under the narrow captain-approved override,
surrogate-safe `omnara_skills` previews, and `__proto__` own-key hardening; still 26 tools; `0.13.0` → `0.14.0`;
B4 blocked on `@omnara/sdk@0.1.67`; **1230 tests across 36 files**; **167 files** `dsh-omnara-0.14.0.tgz`; **156 tracked LF files** in `dist/**`; **272/272** descriptions; **42,775 / 10,703** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.13.0` is the previous release, tagged on `main` at `9db3abb` (annotated tag object `b8517be0121fb103780f5c7797c4cdb7fef489f1`, PR #46; unpublished on npm at PR time, no GitHub Release; minor: `omnara_cron_triggers` with the full six-action SDK surface `list`/`get`/`create`/`update`/`delete`/`run`, 25 → 26 tools, bounded/redacted previews, separate `failureReport`/`lastRun`, and honest `agentIdKind` on `run`;
live user-only `allowCronDeleteWithoutAsk` plus the Configure UI Advanced switch (`5 Core + 5 Advanced = 10` controls); the narrow captain-approved boundary override for project-scoped `cron-triggers` only; `0.12.2` → `0.13.0`;
B4 blocked on `@omnara/sdk@0.1.67`; **1214 tests across 36 files**; **167 files** `dsh-omnara-0.13.0.tgz`; **156 tracked LF files** in `dist/**`; **272/272** descriptions; **42,712 / 10,687** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.12.2` is the previous release, tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`, PR #45; unpublished on npm at PR time, no GitHub Release; patch: wake-bridge dedupe fixes recording delivered durable sequences on wake delivery and deduping recoverable `stream_error` wakes per `(agentID, reconnectEpoch)`,
plus a redacted bounded notice `source.summary` and a preview-first wake header that puts the whole-batch event kind and bounded snippet in the first ~120 characters on normal renders
(the tiny-budget `truncateText` fallback leads with the tag, untrusted-data warning and `Read full detail:` cursor instead); `0.12.1` → `0.12.2`;
B4 blocked on `@omnara/sdk@0.1.67`; **1166 tests across 35 files**; **163 files** `dsh-omnara-0.12.2.tgz`; **152 tracked LF files** in `dist/**`; **272/272** descriptions; **40,241 / 10,069** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.12.1` is the previous release, tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`; published to npm 2026-12-28T08:56:30Z as `latest`, gitHead `2d08c33`, 163 files, GitHub Release `v0.12.1`; patch: `plugins.bundle.config` inline Configure page on `Plugins → dsh-omnara` plus retained row-detail page);
`dsh.client.immediately` removed and `inject` aligned, `configForms` module inject, honest `schemaDecodeFailed`/`namespaceMismatch` diagnostics, `0.12.0` → `0.12.1`;
B4 blocked on `@omnara/sdk@0.1.67`; **1152 tests across 35 files**; **163 files** `dsh-omnara-0.12.1.tgz`; **152 tracked LF files** in `dist/**`; **272/272** descriptions; **40,241 / 10,069** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.12.0` is the previous release, tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`; published to npm 2026-12-27T19:59:41Z as `latest`, gitHead `15766411`, 163 files, no GitHub Release; minor: `omnara_agent_profiles` CRUD + `createAgentConfig` prerequisite, read-only `omnara_skills`, narrow captain-approved admin-boundary override, 23 → 25 tools;
B4 blocked on `@omnara/sdk@0.1.67`; **1110 tests across 35 files**; **163 files** `dsh-omnara-0.12.0.tgz`; **152 tracked LF files** in `dist/**`; **272/272** descriptions; **40,241 / 10,069** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.11.0` is the previous release, tagged on `main` at `82a6ef81` (annotated tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`; unpublished on npm at PR time; minor: local retained `--forget`/`--prune` and `forget`/`prune_retained` cleanup, opt-in `watch` on `omnara_send_message`/`omnara_launch_agent`,
relaxed `includeSubagents: true` no-op with `parentAgentId`; B4 blocked on `@omnara/sdk@0.1.67`; **1064 tests across 33 files**; **155 files** `dsh-omnara-0.11.0.tgz`; **144 tracked LF files** in `dist/**`; **272/272** descriptions; **35,030 / 8,766** prompt tokens; rendered live endpoints/UI/cards remain UNVERIFIED).
- `v0.10.0` is the previous release, tagged on `main` at `a3c74347` (annotated tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`; unpublished on npm at PR time; minor: opt-in `allowArchiveWithoutAsk`, 9 `.volatile()` live config fields, `dsh-web` Configure UI `dist/ui/client.js`;
B4 blocked on `@omnara/sdk@0.1.67`; **1018 tests across 33 files**; **155 files** `dsh-omnara-0.10.0.tgz`; **144 tracked LF files** in `dist/**`; **272/272** descriptions; rendered live Configure UI/endpoints/UI/cards remain UNVERIFIED).
- `v0.9.2` is the previous release, tagged on `main` at `3280884` (annotated tag object `3107978cb24684f2a240122f2330b3968f7a127e`; **970 tests across 31 files**; **151 files** `dsh-omnara-0.9.2.tgz`; **140 tracked LF files** in `dist/**`; published to npm 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing, no GitHub Release).
- **npm publication status:** `dsh-omnara@0.9.2` is npm `latest` (published 2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing, gitHead `3280884`, 151 files, no GitHub Release); `dsh-omnara@0.9.1` was published 2026-12-26T18:53:03Z the same way (gitHead `7f095a2`, 151 files, no GitHub Release).
- npm also lists `dsh-omnara@0.9.0` (manual publish by the maintainer via run `51967483701`, GitHub Release `v0.9.0`) and the `0.0.0-stage` placeholder stub (`dist-tags.latest = "0.9.2"`); earlier releases remain unpublished.
- `0.10.0` has not been published to npm at PR time; no GitHub Release exists for `0.9.1`/`0.9.2`/`0.10.0`/`0.11.0`/`0.12.0`; `v0.9.1` is tagged on `main` at `7f095a2`, `v0.9.2` is tagged on `main` at `3280884`, `v0.10.0` is tagged on `main` at `a3c74347` (tag object `f2a588b25eb1a48e3bc6a76b3bbf020feeef4cf8`), and `v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`);
only the `v0.12.0` tag is applied post-merge (no `v0.12.0` tag on this branch).
- `0.11.0` has not been published to npm at PR time and has no GitHub Release; `v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`, unpublished on npm at PR time); `0.12.0` has not been published to npm at PR time and has no GitHub Release; `v0.12.0` has no tag on this branch (the `v0.12.0` tag is applied post-merge);
npm registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2"]` with `dist-tags.latest = "0.9.2"`.
- `0.12.0` was published to npm 2026-12-27T19:59:41Z as `latest` via maintainer-dispatched OIDC trusted publishing (gitHead `15766411`, 163 files, no GitHub Release); `v0.12.0` is tagged on `main` at `15766411` (annotated tag object `bf94398f0e226846d003747e33b0f6115e1ed69c`); `0.11.0` and `0.10.0` remain unpublished on npm at PR time;
`v0.12.1` was published to npm 2026-12-28T08:56:30Z as `latest` via maintainer-dispatched OIDC trusted publishing (gitHead `2d08c33`, 163 files, no repository secret), is tagged on `main` at `2d08c33` (annotated tag object `afdfb0c44e5260a428b455b2807e832651f57545`), and has GitHub Release `v0.12.1` (no assets);
`v0.12.2` is tagged on `main` at `fac957f` (annotated tag object `0576559fd902f9924d5ba4febcd2810a4e9ec6f5`) and is unpublished on npm at PR time with no GitHub Release; `0.13.0` is unpublished at PR time with no GitHub Release and has no tag on this branch (the `v0.13.0` tag is applied post-merge);
npm registry versions are `["0.0.0-stage","0.9.0","0.9.1","0.9.2","0.12.0","0.12.1"]` with `dist-tags.latest = "0.12.1"`; GitHub Releases exist for `v0.12.1` and `v0.9.0`.
- No npm registry-install verification has been run, and the v0.2.1/v0.2.2/v0.3.0/v0.4.0/v0.5.0/v0.5.1/v0.6.0/v0.7.0/v0.8.0/v0.9.0/v0.9.1/v0.9.2/v0.10.0/v0.11.0/v0.12.0/v0.12.1/v0.12.2/v0.13.0/v0.14.0/v0.15.0/v0.15.1/v0.16.0/v0.17.0 git/local/tarball install path was verified with `pnpm` on a host `PATH` without `npm` (install runs no npm, tsc, or build step).

### Live observations and compatibility evidence

- **Fish Pocket v0.4.0 reasoning-crowding live observation (fixed in v0.5.0):** on a live Fish Pocket session, a `dsh` agent tried to read `atlas`'s finished final answer (`model_output` event `#1875`) and could see only ~400 chars of `atlas`'s internal `reasoning` scratchpad —
- the actual final answer was hidden because the v0.4.0 event projection concatenated `reasoning` before `text` with no label and the timeline renderer crushed every event to a 400-char single-line preview.
- v0.5.0 fixes both verified root causes in code and tests (reasoning excluded/labeled separately; full single-event read via `view: "event"`/`limit: 1`/settled wait); live Fish Pocket re-verification of this flow, mobile layout, rendered Plugin Manager/tool/interaction cards, and Markdown-link rendering remain UNVERIFIED here.

- **Fish Pocket v0.5.0 wake-bridge live observation (fixed in v0.6.0):** the maintainer reported event `#2122` (`[tool call run_command ...]`) with `stop_reason: "tool_use"` waking `dsh` mid-turn and flooding chat with `[UNTRUSTED EXTERNAL DATA: OMNARA WAKE]` messages while `atlas` was still working, plus stale duplicate wakes for already-read events `#2122` and `#2125`.
- v0.6.0 filters default `model_output` wakes to terminal `stop_reason` values (`end_turn`, `refusal`, `content_filter`, `error`), suppresses `tool_use`/`max_tokens` unless `includeIntermediateToolUse` opts into `tool_use` only, starts watches at the latest saved-event baseline so old history is not replayed,
- and advances `acknowledgedSequence` with an exact delivered set (dropping only delivered pending durable signals and historical <= baseline/replayed deduped sequences).
- Live Fish Pocket re-verification of this wake flow, remaining live rendering/API/iPhone checks, and real provider tokenizer counts remain UNVERIFIED.

- **dsh `0.2.2-rc.5` and `0.3.0-rc.5` compatibility verified in isolation plus maintainer live install/login start and Fish Pocket v0.3.0 flows:** an isolated `/tmp` copy with `@deepseek-ai/dsh-{agent,commands,credentials,llm,tools}@0.2.2-rc.5`, `@deepseek-ai/cordis@4.1.0`, and `@deepseek-ai/schemastery@3.19.0` passes `npm run typecheck` and the API/behavior test suite (earlier evidence);
- an isolated `/tmp` copy with `@deepseek-ai/dsh-{agent,commands,credentials,llm,tools}@0.3.0-rc.5`, `@deepseek-ai/cordis@4.2.1`, and `@deepseek-ai/schemastery@3.20.1` passes `npm run typecheck` and the full test suite (B1 evidence); pnpm-without-npm proof consumers `rc25` (`0.2.2-rc.5` line, cordis 4.1.0, schemastery 3.19.0), `rc30` (`0.3.0-rc.5` line, cordis 4.2.1, schemastery 3.20.1),
- and `rc4` (`0.3.0-rc.4` line, cordis 4.2.1, schemastery 3.20.1) report `No peer dependency issues found` in `pnpm peers check` (ranges unchanged); a separate read-only `dsh-*@0.4.0-alpha.2` probe (which requires cordis `~4.2.2-alpha.4` and schemastery `~3.20.2-alpha.4`) is recorded as UNVERIFIED/not supported and `engines.dsh`/peers are not widened to `0.4.x`;
- the maintainer installed/loaded v0.2.2 on dsh 0.2.2-rc.5 and exercised `/omnara login` start (device code + `loginSessionId`), and on a live Fish Pocket iPhone session (dsh 0.2.2-rc.5, v0.3.0) logged in cleanly via `/omnara login` → `/omnara poll`, read the `notes` memory store, and read the live `pan` timeline.
- Other live Omnara API/SSE endpoints, rendered `/omnara projects`/`use`/`poll` cards, Plugin Manager UI, and other mobile/device/iPhone/UI checks remain UNVERIFIED.

### Live host, API, and UI boundaries

- **No full live `dsh` host verification in this development environment:** no `dsh` CLI is installed here, so Plugin Manager UI/icon/detail, live `/omnara projects`/`use`/`poll` command rendering/cards, and the complete live host activation flow remain UNVERIFIED;
- the maintainer's live install/login-start plus Fish Pocket v0.3.0 login→poll/notes store read/live pan timeline read are recorded above without overclaiming those remaining checks.

- **OAuth and API calls are tested with injected fakes plus the Batch 5 loopback mock HTTP/SSE server**,
- not the real network here: `tests/e2e-mock-server.test.ts` mounts the real Cordis plugin (`ctx.plugin` with test-only tool/credential services) and runs the full 26-tool registered lifecycle (with the original 19-tool request lifecycle plus new-tool unit coverage) over real `fetch`/HTTP/SSE against a local `node:http` server (test-only; the R1 static scan covers `src/**` only),
- asserting zero dangling timers/sockets/open handles after fiber dispose; `tests/secret-leak-fuzz.test.ts` injects PAT, org-key, device-code, artifact-payload, and memory-payload sentinels across headers, JSON bodies, SSE frames, HTTP 401/403/409/422/500 bodies, and malformed data and asserts zero occurrences in canonical results, renders, presenters, and errors.
- No further real Omnara API behavior beyond the maintainer-observed Fish Pocket v0.3.0 login→poll, notes store read, and live pan timeline read has been verified here; the remaining full live host UI/command rendering and other mobile/device/iPhone/UI checks remain UNVERIFIED.

- **Rendered Plugin Manager UI/icon/detail/tool cards remain UNVERIFIED, as do interaction cards:** a controller-dispatched UI/UX expert review completed at SHA `446cbc9` (findings U1–U7 applied in the follow-up commit; U8 notes recorded here and in tests): permission-cell truthfulness, wait-timeout copy, decoded interaction question/answer cards, watch presenter titles, next-step hints, 401 re-login guidance,
- and shared parameter/token-table trimming.
- Review blind spots remain UNVERIFIED: no browser was launched, no `HOME` was changed, no browser profile was inspected, and no SVG was extracted to fake a screenshot; rendered Plugin Manager UI/icon/detail, tool/interaction card rendering, mobile layout, light/dark themes, keyboard/screen-reader accessibility, approval-prompt rendering,
- the remaining live `dsh` host flow beyond the maintainer's v0.2.2 install/login start and Fish Pocket v0.3.0 login→poll/notes store read/live pan timeline read (Plugin Manager UI/icon/detail, rendered `/omnara projects`/`use`/`poll` cards), remaining live Omnara API/OAuth/SSE endpoint behavior, and real provider tokenizer counts are not visually or live verified.
- Asset bytes, SVG structure, manifest exports/files,
- and the packed file list are verified structurally (`npm pack --dry-run`, 171 files: runtime/metadata (including all three locale files `locale/en.json`, `locale/es.json`, `locale/zh.json`), `CHANGELOG.md`, `dist/commands.*`, and the web-only Configure UI bundle `dist/ui/client.js` (classic script); tests, internal docs, `docs/ci`, `VERSIONING.md`, `docs/LIVE-CHECKLIST.md`, and secrets excluded; the `v0.1.0` tag packed 124 files,
- `v0.2.0`/`v0.2.1`/`v0.2.2`/`v0.3.0`/`v0.4.0`/`v0.5.0`/`v0.5.1`/`v0.6.0` pack 129 files, `v0.7.0` packs 137 files, `v0.8.0` packs 149 files, `v0.9.0` packs 151 files in `dsh-omnara-0.9.0.tgz`, `v0.9.1` packs 151 files in `dsh-omnara-0.9.1.tgz`, `v0.9.2` packs 151 files in `dsh-omnara-0.9.2.tgz`, `v0.10.0` packs 155 files in `dsh-omnara-0.10.0.tgz`,
`v0.11.0` packs 155 files in `dsh-omnara-0.11.0.tgz`, `v0.12.0` packs 163 files in `dsh-omnara-0.12.0.tgz`, `v0.12.1` packs 163 files in `dsh-omnara-0.12.1.tgz`, `v0.12.2` packs 163 files in `dsh-omnara-0.12.2.tgz`, `v0.13.0` packs 167 files in `dsh-omnara-0.13.0.tgz`, `v0.14.0` packs 167 files in `dsh-omnara-0.14.0.tgz`, `v0.15.0` packs 167 files in `dsh-omnara-0.15.0.tgz`, `v0.15.1` packs 167 files in `dsh-omnara-0.15.1.tgz`,
`v0.16.0` packs 171 files in `dsh-omnara-0.16.0.tgz`,
and `v0.17.0` packs 171 files in `dsh-omnara-0.17.0.tgz`).

- **Optional `/omnara` command UI is only partially live-verified:** tested via direct handler tests and fake-commands Cordis mounting; the maintainer ran `/omnara login` start live on dsh 0.2.2-rc.5 / Fish Pocket v0.3.0 where the bare URL did not linkify (still 26 tools; 43,452 serialized chars / 10,872 estimated tokens).
- Observed live: `/omnara login` start (device code + `loginSessionId`), bare URI/code lines (that bare URL still did not linkify), and `/omnara login` → `/omnara poll` plus memory `notes` store and live `pan` timeline reads on Fish Pocket (dsh 0.2.2-rc.5, v0.3.0).
- Still UNVERIFIED: live `dsh` command discovery/rendering, `/omnara projects`/`use`/`poll`/`agents`/`archive`/`interactions`/`unwatch` live dispatch/rendering, adapter dispatch, rendered `command/run`/`command/done` cards,
- Fish Pocket Markdown-link rendering of the new `[Approve Omnara login](...)` line, and other mobile/device/iPhone/UI checks remain UNVERIFIED (no `dsh` CLI here).
- The command registers no model tool and adds zero model tokens (still 26 tools; 43,452 serialized chars / 10,872 estimated tokens).

- **Wake bridge is opt-in and host-local:** Batch 6 is merged on `main` in PR #8 and covered by `tests/wake-bridge.test.ts` (direct API/lifecycle, 34), `tests/wake-bridge-tool.test.ts` (watch/wait mapping/filter/debounce/rate-cap/dedupe/tagging/bounds/disarm/missing-agent/schemas/StreamHub producer, 62), `tests/wake-bridge-apply.test.ts` (apply `agent/disposed` adapter, 1),
- and `tests/permissions.test.ts` (notify gating).
- It only calls the in-process `dsh` agent loop; no daemon, webhook, or Apple APNs push exists, and live `dsh` host wake behavior, real `agent/disposed` delivery, real iOS suspension/resume, and rendered Plugin Manager cards remain UNVERIFIED.

### CI, release, and publish workflows

- **GitHub Actions CI workflows:** the maintainer-installed `.github/workflows/ci.yml` and `.github/workflows/release.yml` are present on `main` (PRs #20 `073d635` and #21 `8859958`, merged via `origin/main` `8859958`) and are **byte-identical** to `docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml` (`git diff --exit-code`).
- **CI workflow upgrades:** Node-24 action majors (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7`, `pnpm/action-setup@v6`) and v0.5.0 upgrades (`git diff --exit-code` dist/lock freshness, fast pnpm-without-npm smoke with `consumer-rc5`=`0.2.2-rc.5` + `consumer-rc4`=`0.3.0-rc.4` `pnpm peers check` and export check, release tag/version guard, duplicate `Pack dry-run` removed, no publish step, `contents: read`).
- **CI warnings:** the earlier GitHub Actions Node 20 deprecation warnings are resolved/gone.
- Live GitHub Actions CI on Node 22 + 24 ran **672/673** tests, with the sole failure the obsolete docs-parity assertion expecting `.github/workflows` to be absent (fixed in v0.5.0).
- `docs/ci/` remains the reference/copy templates, refreshed with `cp docs/ci/proposed-ci.yml .github/workflows/ci.yml` and `cp docs/ci/proposed-release.yml .github/workflows/release.yml` (including `mkdir -p .github/workflows` for fresh copies; see [`docs/ci/README.md`](docs/ci/README.md)); automation never edits `.github/**`.
- Pushing a `v*` release tag triggers the release packaging workflow only (no npm publish; manual maintainer sign-off remains).
- The local `npm run verify` gate (typecheck + build + vitest + `npm pack --dry-run`) remains the branch evidence source.
- The maintainer also merged external PR #34 (`a9a755a`), adding `.github/workflows/publish.yml`, a manual `workflow_dispatch`-only workflow that was not created or modified by this release; automation still never edits `.github/**`, and npm publish remains manual with explicit maintainer sign-off.

- **Manual live-smoke script is UNVERIFIED against the live API:** `scripts/live-smoke.mjs` is manual-only, not wired into CI, not packed, and contains no hardcoded tokens; only its offline modes are tested (`tests/live-smoke.test.ts`).
- Its extended v0.5.0–v0.8.0 read-only coverage (timeline event/trace, backlog list, tokens metadata list, agent config get, usage reports/timeseries, machine/pool get + connection check, interactions lists, bounded `stream_deltas: false` SSE probe) and opt-in schedule/cancel/resolve mutations remain UNVERIFIED against `api.omnara.com`; live read-only/mutating smoke behavior remains UNVERIFIED.

- **Live sign-off checklist (`v1.0.0` gates):** the live `dsh` host/Plugin Manager/rendered-card checks, live Omnara API/OAuth/SSE and v0.3–v0.8 endpoint checks, real iPhone/Fish Pocket checks, tokenizer measurement verification, CI/pnpm peer proofs, and manual npm publish sign-off are mapped with procedures, evidence,
- and all-unchecked box status in [`docs/LIVE-CHECKLIST.md`](docs/LIVE-CHECKLIST.md) (repo-only, excluded from the npm tarball via `!docs/LIVE-CHECKLIST.md`; every gate remains UNVERIFIED until signed off).

### Test coverage and SDK deltas

- **Interactions and artifacts are tested with injected fetch fakes**, not a live Omnara API.
- Covered: agent list `include_subagents: true` by default and explicit `includeSubagents: false`, project filters, cursor/limit validation, resolve request body and `409` conflict hint, strict output schemas, redaction, per-operation credentials, abort forwarding, artifact metadata/digest, bounded UTF-8 preview + response budget,
- bounded redacted `application/json`/`+json` previews (metadata and header-only, vendor `+json`, primitive JSON, redaction before truncation, byte/response caps, zero `fs`), binary/unknown content metadata-only (no text decode, zero `fs`),
- and NUL-free strict-UTF-8 `application/octet-stream`/empty text-extension fallback previews (`previewFallback: "extension_utf8"`, bounded/redacted, invalid UTF-8/NUL/unknown-extension/other-type stay metadata-only, strict schema), and bounded single-page timeline scans with `timelineDerived: true`.

- **Memory tools are tested with injected fetch fakes**, not a live Omnara API.
- Covered: project/org store listing with name glob/cursor/limit, get/create/update/delete exact wire shapes, strict output schemas, name/description/path validation, fail-closed refusal above `MAX_MEMORY_FILE_BYTES` (exact cap allowed, UTF-8 byte length not code units) before credentials/network, optional `expected_digest` passthrough, required `expectedDigest` on delete, bounded UTF-8 read previews with digest,
- binary/unknown content metadata + digest only (no `Blob.text()`), and the NUL-free strict-UTF-8 `application/octet-stream`/empty text-extension fallback preview (`previewFallback: "extension_utf8"`, bounded/redacted, strict schema, NUL/invalid/unknown/other-type metadata-only), `maxResponseBytes` caps, secret/payload redaction, abort forwarding, per-operation credentials, and destructive warnings.

- **Memory SDK deltas/limits:** `@omnara/sdk@0.1.67` exports `MAX_MEMORY_FILE_BYTES = 10 * 1024 * 1024` (10,485,760 bytes) and `FILE_DIGEST_HEADER = "X-Omnara-File-Digest"`.
- `downloadMemoryFile` returns `Blob | File`; its default auto parser can misparse uppercase/unusual text headers, so the tool always requests `parseAs: 'blob'` and detects content types case-insensitively.
- `writeMemoryFile` accepts only `Blob | File` bodies (sent raw with `Content-Type: application/octet-stream`, `bodySerializer: null`), supports the optional `expected_digest` query parameter, and validates its response digest as `sha256:<64 hex>`.
- `deleteMemoryFile` requires both `path` and `expected_digest` query parameters.
- `listMemoryStores`/`listOrgMemoryStores` support `limit`, `name` glob, and `cursor`; `listMemoryFiles` supports `path`, `limit`, and `cursor` (files/directories with `size_bytes` numbers).

- **Artifact SDK deltas/limits:** `@omnara/sdk@0.1.67` exposes only `getArtifact` and `getArtifactContent` (no global list/upload/delete).
- The SDK's auto Content-Type parser is case-sensitive, so `getArtifactContent` is always requested as a Blob (`parseAs: 'blob'`) and decoded in memory: text-like content types (case-insensitive metadata or header-only content type, including missing metadata) return a bounded UTF-8 preview;
- `application/json`/`+json` content is previewed as bounded text too (redacted before truncation, capped by `maxEventTextBytes`/`maxResponseBytes`, `truncated: true` + digest, strict output schema unchanged); other binary/unknown content returns metadata + digest only (no `Blob.text()`),
- while `application/octet-stream`/empty content with a known text extension and NUL-free valid UTF-8 bytes returns a bounded redacted preview marked `previewFallback: "extension_utf8"`.
- The earlier JSON refusal was an SDK auto-parse holdover: artifact reads always request `parseAs: 'blob'`, so JSON arrives as a Blob and no SDK blocker remains.

- **Agent tools are tested with injected fakes** (mock fetch and fake credentials), not against a live Omnara API; Batch 2 covers default/override ID resolution, cursor/limit pagination, per-call `Idempotency-Key` replay, concurrency flags, strict output schemas, redaction, and normalized API errors.

- **Timeline, watch, and wait tools are tested with injected fake stream generators, fake timers, and mock fetch**, not a live SSE endpoint.
- Covered: sequence buffering/cursors, reconnect delta clearing and authoritative-refresh flags, `maxActiveStreams`/`streamIdleTtlMs`, bounded inactive-errored-state retention with wake disarm, fiber/service disposal, bounded waits and abort recovery, retained wait metadata (`connectionState: "stopped"` vs `not_started`), `budget_too_small`, byte/response caps, strict output schemas, permissions, and secret redaction.

- **v0.7.0 collaboration tools, hardening, and out-of-scope boundary:** `omnara_agent_backlog` (list/move/promote/demote/cancel) and `omnara_tokens` (list/revoke with zero token values returned) are unit-tested with injected fetch fakes; `omnara_send_message` `scheduledFor` (strict ISO 8601 future ≤ 90 days) and steering-only `cancelOpenInteractions` validation is unit-tested;
- `streamDeltas` default `false` passes `stream_deltas: false` and skips delta buffering, while `true` retains delta previews; wake `tool_result_failed` is opt-in with outcomes `failed`/`denied`/`canceled` and legacy `turn_error` is rejected; unknown/unlisted omnara tools/actions fail closed to `ask` in `ask-destructive`; `ApiError` `issues`/`currentDigest`/`retryAfterMs` are preserved/redacted/bounded;
- and `tests/sdk-drift.test.ts` pins the SDK version/export surface.
- Live Omnara backlog/token/scheduling endpoints remain UNVERIFIED.
- Out of scope by maintainer decision: `omnara_tool_calls` / `createCustomToolWorker` (custom tool worker), inline media attachments, admin surfaces (org/RBAC/billing/budgets/webhooks/integrations/model providers/MCP/OTel/secrets/skills admin CRUD/archive bytes), `.github/**` edits, and npm publish automation;
**narrow captain-approved boundary override for project-scoped `cron-triggers` only (`v0.13.0`)**: `omnara_cron_triggers` wraps the six project-scoped `cron-triggers` SDK methods (`listCronTriggers`, `getCronTrigger`, `createCronTrigger`, `updateCronTrigger`, `deleteCronTrigger`, `runCronTrigger`), while every other admin surface listed here stays out of scope.
- **narrow captain-approved boundary override addendum for integration-target cron writes (`v0.14.0`)**: `omnara_cron_triggers` `create`/`update` accept `type: 'integration'` targets (`integrationId` matching `^itg_[a-z2-7]{26}$` plus plain-object `settings`, max 65,536 serialized bytes) validated by the server against the integration's published schema;
integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope, and no `omnara_integrations` tool is added (still 26 tools).
- `media_ref`/`artifactIds` forwarding is additionally SDK-limited (verified `CreateAgentInputContentBlock` is text|media only and `AgentLaunchInitialInput.content_blocks` is `TextContentBlock[]` only in `@omnara/sdk@0.1.67`) and out of scope until SDK support; no inline base64 media is substituted; `omnara_artifact` only exposes `getArtifact` + `getArtifactContent`.

- **v0.8.0 config, usage, trace, and slash-command tests (UNVERIFIED live):** `omnara_launch_agent` config/configSource/tools/budgets/initialInput mapping and rejections, `omnara_agent_config` get/update mapping + 409 conflict/currentDigest recovery + 422 field issues, `omnara_read_timeline` `view: "trace"` mapping/caps/redaction, `omnara_list_agents` `includeUsage`,
- `omnara_get_agent` `includeAncestors`/usage filters, `omnara_list_resources` `statsSince`/machine+pool `get`/`check_connection`, `omnara_usage` reports/timeseries/bounds, and `omnara_interactions` `includeSubagents` are covered with injected fetch fakes and strict output schemas;
- `/omnara agents` and `/omnara archive <agentId>` are covered in `tests/commands.test.ts` (top-level/non-archived filters, bounded lines/cursor note, strict archive ID validation without echo, 404/already-archived confirmations, abort/scope, and LLM archive default `ask`/`allowArchiveWithoutAsk` opt-in).
- Live Omnara config/usage/trace/machine-pool endpoints, live archive command dispatch, and rendered slash-command cards remain UNVERIFIED.

- **v0.9.0 B2a `/omnara agents` flags (UNVERIFIED live):** flag parsing/query mapping, defaults unchanged (`limit: 50`, `include_subagents: false`, `include_archived: false`, and no `activity_state`/`name`/`cursor`), per-flag and combined queries, `--state archived` sending `include_archived: true` with `activity_state: archived` (including archived rows without `--archived`),
- single-token unquoted `--name` globs passed verbatim with no quote parsing, `--cursor` plus the flag-carrying copyable next-page hint or a non-copyable note when the cursor was redacted, defensive `--state`/archived client filtering (unknown activity kept; archived rows kept with `--archived` and a matching state), redacted/invalid-cursor non-copyable notes,
- malformed/duplicate/unknown/equals-form/trailing arguments rejected with zero network and credential calls and no secret echo, bounded/redacted output, and unchanged auth/scope handling are covered in `tests/commands.test.ts` with injected fetch fakes.
- It keeps zero fs/timers/ask-gate/model-token usage; live `dsh` command rendering and rendered `/omnara agents` cards remain UNVERIFIED.

- **v0.9.0 B2b `/omnara interactions` and `/omnara unwatch` commands (UNVERIFIED live):** interactions parser/query mapping (`--state` defaults to open; agent scope always sends `state: 'open'`/`resolved`/`canceled`, `include_subagents: true`, `limit: 50`, optional `cursor`; project scope lists open interactions only via `limit: 50`/optional `cursor` with no unsupported `state` query and a defensive client-side open
- filter), **project-scope `--state resolved|canceled` rejection pre-network** because the project interactions endpoint has no state filter and returns open interactions only (`resolved/canceled are agent-scope only`, requires an agentId, zero network/credential calls; explicit `--state open` accepted),
- page-scoped zero-row wording (`No open interactions on this page; more pages remain — continue with the next page hint above.` / `No open interactions on this page; more pages may remain — see the cursor note above.`) and coherent later-pages hint (`More interactions available on later pages; next page: ...`, never contradictory `showing 0 max 50` or global `No ... found.` when pages remain),
- copyable next-page hints carrying agentId/`--state` or non-copyable notes for redacted/invalid/unusable cursors, copy-friendly bounded/redacted lines with `interactionId`/`agentId`/state/kind/summary, strict malformed-agentId/state/duplicate/unknown/equals/trailing rejection with zero network and credential calls and no secret echo, session scope precedence, bounded/redacted auth/scope/403 errors, abort handling,
- and zero fs/timers/ask-gate/model-token usage are covered in `tests/commands.test.ts` with injected fetch fakes; the command is host-side read-only (no resolve, no permission bypass) and LLM `omnara_archive_agent` remains `ask`.
- Unwatch is covered for active watch teardown (SSE abort, retained stopped snapshot, wake disarm), active+both armed combined `Stopped the host-side SSE watch and disarmed the auto-wake for <agentId>.` (via `const wakeWasArmed` captured before `StreamHub.stopWatch`), active watch-only hedge, orphan wake-only disarm (`watchStopped: false`, `wakeDisarmed: true`),
- repeated unwatch idempotency + retained-only/no-watch honest `No active host-side watch for <agentId>.` responses, strict malformed agentId rejection without echo, bounded output, abort preservation, zero network/credential calls,
- and zero `cancelAgent`/server-side watch endpoint calls (verified `@omnara/sdk@0.1.67` has no server-side watch/unwatch endpoint; `cancelAgent` cancels agent execution only and is never called).
- Its confirmation wording states host-side SSE watch / auto-wake only and `agent execution on Omnara continues unaffected.` Live `dsh` command rendering, rendered `/omnara interactions`/`unwatch` cards, and live Omnara API behavior remain UNVERIFIED.

- **v0.9.0 B7 declarative `/omnara` subcommand registry and `/omnara help [command]` (UNVERIFIED live):** `src/commands.ts` exports the single `OMNARA_SUBCOMMANDS` descriptor table (12 specs: `help`, `status`, `login`, `poll`, `projects`, `use`, `agents`, `archive`, `interactions`, `watches`, `unwatch`, `logout`) with `name`, `usage`, `summary`,
- typed `params` (positional/flag, type, enum values, default, required/takesValue), optional honesty `note`, and `handler`; it drives dispatch lookup (replacing the flat `if` chain), `COMMAND_INPUT_HINT`, `/omnara help` / empty `/omnara` via `renderOmnaraHelp`, and detailed `/omnara help <command>` via `renderOmnaraSubcommandHelp`.
- Full help and every detailed view stay below the default 4,096-char render budget with headroom and never truncate (full help 4,031 chars with 65-char headroom; longest rendered line 93 chars; detailed views max line 96 chars), and unknown top-level/help topics return compact non-echoing valid-name lists instead of prepending full help.
- `agents`/`interactions` spec params/defaults are derived from the existing `OMNARA_AGENTS_PARAMS`/`OMNARA_INTERACTIONS_PARAMS` parser metadata (default `--state open`) with zero drift, unknown help topics return a non-echoing error listing valid subcommand names, and help performs zero network/credential/fs/timer work and zero model tokens (35,030/8,766 unchanged).
- Help is bounded plain text with no ANSI or wide `| ... | ... |` tables, phone-friendly short lines, and English-only in v0.9.0;
- notes are concise user-facing complete sentences ≤96 rendered chars (agents includes full-sentence archived/glob/cursor guidance, unwatch labels its example outputs with lead-ins, archive keeps the temporary allow-all workaround plus enable-approvals/cordis.patch.yml/revert framing, use marks `projectId` required and shows `Pass either` guidance, and status summary includes pending logins);
- honesty notes remain inline (unwatch host-side SSE watch/auto-wake only, agent execution on Omnara continues unaffected, never cancels the agent; watches started via LLM tool `omnara_watch_agent(action: "start")`; archive server-side one-way with LLM `omnara_archive_agent` strictly `ask` by default and archive-only `allowArchiveWithoutAsk` opt-in plus `dsh-web` Configure page;
- interactions resolved/canceled agent-scope only; login/poll approvals-disabled flow; logout dashboard revocation manual).
- All new help/error paths and existing command behavior/validation/copy are covered in `tests/commands.test.ts` with injected fetch/credential fakes; rendered `/omnara` help/commands and live `dsh` command rendering remain UNVERIFIED.

- **v0.9.0 B6 localized Plugin Manager metadata (UNVERIFIED live):** `locale/es.json` (Spanish, `meta.title` `Agentes de Omnara`) and `locale/zh.json` (Simplified Chinese, `meta.title` `Omnara 智能体`) add localized Plugin Manager metadata only (`meta.title`/`meta.description`, ≤300 chars / ≤2 sentences; `meta.detail` omitted so the documented fallback chain resolves to English `docs/DETAIL.md` via untouched
- `locale/en.json` at 272/272); the locale set is exactly `en`/`es`/`zh` with no `zh-CN` file.
- Runtime tool results, `/omnara` command/help output, and model-facing descriptions remain English-only in v0.9.0; rendered Plugin Manager UI translations, live `dsh` locale selection and UI/file fallback behavior remain UNVERIFIED (no `dsh` host or browser here).
- The packed tarball includes all three locale files (149 → 151 files).

- **v0.9.0 release consolidation (UNVERIFIED live):** v0.9.0 consolidates B1 (dsh 0.3.0-rc.5 matrix, prompt-token trim to 32,077/8,027), B3 (extended manual live-smoke, repo-only pack-excluded `docs/LIVE-CHECKLIST.md`, hardened `B4_MEDIA_REF_GATE`), B2a (`/omnara agents` flags/cursor hints), B2b (`/omnara unwatch` host-only teardown and `/omnara interactions`),
- B7 (declarative `OMNARA_SUBCOMMANDS` registry and `/omnara help [command]`), and B6 (`locale/es.json`/`locale/zh.json` Plugin Manager metadata with English `docs/DETAIL.md` fallback) into a single release; B5 bumps `package.json`/`package-lock.json` once from `0.8.0` to `0.9.0` with engines/peers/dev pins unchanged, ships **907 tests across 31 files**, **151 files** in `dsh-omnara-0.9.0.tgz`,
- **140 tracked LF files** in `dist/**`, **272/272** descriptions, and the `en`/`es`/`zh` locale set.
- B4 remains blocked on `@omnara/sdk@0.1.67` (`B4 media_ref gate: blocked on @omnara/sdk@0.1.67 (missing media_ref, list/upload/delete artifact endpoints)`), `media_ref`/artifact write endpoints remain unavailable, and `omnara_artifact` only exposes `getArtifact`/`getArtifactContent`.
- The maintainer-merged `.github/workflows/publish.yml` (external PR #34, `a9a755a`; hardened by PR #35, `99857af`; switched to OIDC trusted publishing in PR #38, `bd8d0bd`) is manual `workflow_dispatch`-only with environment `npm` and `id-token: write` (# Publish to npm via OIDC trusted publishing), with no `registry-url`, no `NODE_AUTH_TOKEN` env, and no repository secret.
- Earlier tags remain immutable and `v0.9.0` is released/tagged on `main` at `628f271` (annotated tag object `bc06ef53e58c8c4528a0e961629936db20652e4b`); B8 adds `docs/ci/proposed-publish.yml` byte-identical to it.
- Live Omnara API, Plugin Manager UI, translated Plugin Manager UI, and rendered command cards remain UNVERIFIED (see `docs/LIVE-CHECKLIST.md`).

- **Publish live status:** v0.9.2 was published to npm 2026-12-26T21:46:19Z and v0.9.1 was published 2026-12-26T18:53:03Z via maintainer-dispatched OIDC trusted publishing (`Publish to npm`, no repository secret; gitHead `3280884`/`7f095a2`, 151 files each, no GitHub Release).
- v0.9.0 was published manually to npm by the maintainer via `Publish to npm` run `51967483701` using the then-current pre-#38 workflow (`workflow_dispatch`, `environment: npm` gate, secret **name** `DSH_OMNARA_NPMJS` only); the bot has not published.
- No npm publish has been executed by automation or the bot in B8; the registry also lists the `0.0.0-stage` placeholder stub, earlier releases remain unpublished, `dsh-omnara@0.9.2` is npm `latest`, and `0.10.0`/`0.11.0`/`0.12.0` have not been published to npm with no GitHub Release at PR time.
- **v0.9.2 retained-status/watch polish (UNVERIFIED live):** `StreamHub.status()`/wait results report `connectionState: "stopped"` for retained snapshots (from explicit stop, idle eviction, or failed restart restoring a prior snapshot) while reserving `not_started` for agents in neither live nor retained state; live errored states stay `error` until stopped.
- `/omnara watches` groups active, retained stopped, and errored snapshots under `Omnara watches (<N active, <M retained>):` (appending `, <E> errored` when nonzero) with explicit no-open-stream/no-auto-wake and last-stream-errored headings and copy-friendly fields; watch status/stop/wait renders show stopped-snapshot/errored suffixes; `/omnara help watches` notes both retained and errored semantics.
- No tool input/output schema, permission, config, or wire changes for v0.9.2; live `dsh`/Fish Pocket rendering remains UNVERIFIED.
- **v0.11.0 local retained cleanup, opt-in watch, and includeSubagents no-op (UNVERIFIED live):** `/omnara unwatch <agentId> --forget`, `/omnara watches --prune`, `omnara_watch_agent` `stop` `forget: true` and `action: 'prune_retained'` remove ONLY local retained stopped snapshots/cursor/buffer;
active and live errored watch states stay untouched, server history is untouched, never `cancelAgent`/server unsubscribe, and a future implicit-baseline watch starts from the latest saved event.
- Opt-in `watch: { notify, notifyEvents?, includeIntermediateToolUse? }` on `omnara_send_message`/`omnara_launch_agent` is omitted by default (no watch; never defaults `notify`), starts after the message/launch succeeds, uses the latest saved-event baseline with no replay,
isolates watch failures (`watchSkipped: 'max_active_streams' | 'no_agent_context' | 'watch_error'`) without failing the send/launch, and leaves an already-active watch untouched with `watchArmedNotify`; wake-cost approval wording applies in `ask-mutating`/`ask-all`, and `watch` never turns `ask` into `allow`.
- `omnara_list_agents` accepts `includeSubagents: true` as a no-op with `parentAgentId` (wire query cursor/limit only), still rejects `includeSubagents: false` and other filters before credentials/network, and passes `include_subagents` through without `parentAgentId`; live `dsh`/Omnara rendering and API behavior remain UNVERIFIED.
- **v0.12.0 admin-boundary override record (captain-approved, narrow; UNVERIFIED live):** the override covers only `omnara_agent_profiles` CRUD plus its `createAgentConfig` compile prerequisite and the read-only `omnara_skills` surface;
org/RBAC/billing/budgets/cron/webhooks/integrations/model-providers/MCP/OTel/secrets/`omnara_tool_calls` remain permanently out of scope; `budgets` are never sent;
profile `delete` stays strictly `ask` in both approval modes and is never loosened by `allowArchiveWithoutAsk`;
peer messaging is passed verbatim via `AgentConfigDefinition.agents` (`all_project_agents` default false) and never silently sets `all_project_agents: true`; `allowArchiveWithoutAsk`/`permissionMode` remain user-only.
- **v0.13.0 narrow captain-approved boundary override record (project-scoped `cron-triggers` only; UNVERIFIED live):** `omnara_cron_triggers` adds the six SDK-exact cron-trigger actions (`list`/`get`/`create`/`update`/`delete`/`run`) to the approved boundary, **superseding the v0.12.0 scope record above, which listed `cron` among the permanently out-of-scope admin surfaces, for project-scoped `cron-triggers` only**;
the rest of that v0.12.0 out-of-scope list (org/RBAC/billing/budgets, event webhooks, integrations setup, model providers, MCP/OTel, secrets, skills admin CRUD, archive bytes, `omnara_tool_calls`) stays out of scope. `allowCronDeleteWithoutAsk` is user-only and cron-`delete`-only under `ask-destructive`; `allowArchiveWithoutAsk` stays archive-only.
- **v0.14.0 narrow captain-approved boundary override record (integration-target cron writes; UNVERIFIED live):** `omnara_cron_triggers` `create`/`update` accept `type: 'integration'` targets with `integrationId` and plain-object `settings` (serialized max 65,536 bytes, `MAX_INTEGRATION_SETTINGS_BYTES`), superseding the v0.13.0 record's "integration targets rejected on `create`/`update`" sentence for these writes;
`message_template` is omitted/rejected for integration targets, target type/ID stay immutable, and integrations CRUD, OAuth, GitHub App setup, credentials, subscriptions, and webhooks remain permanently out of scope (no `omnara_integrations` tool; still 26 tools); live validation of `settings` against each integration's published schema and 400/422 diagnostics remain UNVERIFIED.
- **v0.12.0 P1 agent profiles (UNVERIFIED live):** `omnara_agent_profiles` (`list`/`get`/`create` with `configId` or 2-step `configSource` compile/`update` with `expectedCurrentConfigId` + 409 conflict/`rename`/`delete` strictly ask; no `budgets`; partial-failure created-`acfg` reuse guidance) is covered by injected-fetch tests only; live profile endpoints and rendered cards remain UNVERIFIED.
- **v0.12.0 P2 read-only skills (UNVERIFIED live):** `omnara_skills` (`list`/`list_project`/`get`/`list_grants`, bounded/redacted `skill_md` preview and 200-file metadata cap, availability `direct`/`grant` mapping, no skill CRUD or archive bytes, zero filesystem I/O; skill CRUD and grant mutations deferred out of scope) is covered by injected-fetch tests only; live skills endpoints and rendered cards remain UNVERIFIED.
- **v0.14.0 integration-target cron writes, surrogate-safe skills previews, and `__proto__` hardening (UNVERIFIED live):** integration-target `create`/`update` (pre-network validation, 65,536-byte `settings` cap, redacted/bounded 512-byte previews, `setOwn` own-key preservation, 400/409/422 issue forwarding) and surrogate-safe `omnara_skills` previews are covered by injected-fetch/structural tests only;
live integration schema validation, rendered cards, and the rendered Configure switch remain UNVERIFIED.
- **v0.15.0 Configure UI URL fields and reload behaviour (UNVERIFIED live):** the Advanced `apiBaseUrl`/`issuerUrl` fields (defaults `https://api.omnara.com/v1` / `https://app.omnara.com`, dirty-only `https:` validation, `{ op: 'unset' }` Reset, reload-required hints) and the boot-time snapshot (`apply()` reading `readLiveConfigValue` once, `assertSecureUrls` on the snapshot, frozen plain config passed downstream),
plus config-level userinfo parity, are covered by `tests/ui-client.test.ts`, `tests/config-live.test.ts`, and `tests/scaffold.test.ts` only;
a saved URL change persisting to `cordis.patch.yml`, taking effect on the next reload, the rendered fields in a real `dsh-web` page, and a YAML loopback `http://localhost` + `allowInsecureHttp: true` mock saving unrelated fields remain UNVERIFIED.
- **v0.15.1 timeline boundary `0` description fix (UNVERIFIED live):** `beforeSequence`/`beforeTurnSequence` descriptions and the `before_sequence: 0` / `before_turn_sequence: 0` wire pass-through are covered by `tests/tools-events.test.ts` only; the server-side latest/newest page semantics and the within-page chronological ordering come from the `@omnara/sdk@0.1.67` type docs and remain UNVERIFIED against `api.omnara.com`.
- **v0.17.0 archived-list render and `activityState: "archived"` `include_archived` implication (UNVERIFIED live):** `archivedAt` list rendering (folded into the archived state, or inline `· archived <timestamp>` when the state is not archived) and the `include_archived: true` default when `activityState: "archived"` is sent without `includeArchived` (explicit `includeArchived: false` honored) are covered by `tests/tools-agents.test.ts` only;
live API archived filtering and rendered list lines remain UNVERIFIED.
- **v0.16.0 `view: 'messages'`, `eventKinds`/`contains` filters, and bounded multi-page scan (UNVERIFIED live):** the preset, filter validation, redacted matching, scan caps/stop reasons/cursors, filtered render, and single-request fast path are covered by `tests/timeline-filter.test.ts`, `tests/tools-events.test.ts`, `tests/presentation.test.ts`, and `tests/response-budget.test.ts` only;
true server-side latest-page ordering for `before_sequence: 0`, `contains` matching against server-shaped redacted projected text, rendered filtered cards, and the single-match full-text render remain UNVERIFIED against `api.omnara.com` and a live `dsh` host.
- **v0.13.0 cron triggers C1+C2 (UNVERIFIED live):** `omnara_cron_triggers` (`list`/`get`/`create`/`update`/`delete`/`run`, bounded/redacted previews, separate `failureReport`/`lastRun`, 512-byte preview cap plus `trimToBudget` against `maxResponseBytes` with content-based shrink detection,
integration targets rejected on `create`/`update`, immutable update target type/ID, resolved/echoed `Idempotency-Key` with `Retry key:` on `create`/`run`, `run` returning `agentId: null` with an explicit `agentIdKind` (`agent`/`integration`/`unknown`) distinction,
`allowCronDeleteWithoutAsk` cron-delete-only opt-in, `5 Core + 5 Advanced = 10` Advanced UI controls) is covered by injected-fetch/structural tests only; live cron-trigger endpoints and rendered cards/UI remain UNVERIFIED.

- **v0.12.2 wake notice summary, preview-first header, and dedupe (UNVERIFIED live):** the redacted bounded notice `source.summary`, the preview-first wake header on normal renders (tag, then the whole-batch kind + bounded snippet, then `Events:`/per-event lines, then the warning/agent/`Read full detail` boilerplate; the tiny-budget `truncateText` fallback leads with the tag, warning and cursor instead),
the delivery-recorded `delivered` set, and epoch-only recoverable `stream_error` dedupe are covered by `tests/wake-bridge.test.ts` (direct bridge with injected `exec.agent` fakes) only;
the rendered Fish Pocket chat preview/notice pill, live `dsh-web` notice title, and live `stream_error` stall-flap behavior remain UNVERIFIED (no host UI was launched here).
- **v0.12.1 Configure bundle slot and honest diagnostics (UNVERIFIED live):** `plugins.bundle.config` renders the 9-field configuration inline on `Plugins → dsh-omnara` (`<section data-plugin-config>`) and persists to `cordis.patch.yml`; `plugins.row.config` remains reachable in the row detail view via the clickable row title / `›` chevron under **Parts** (no separate labeled "Configure" button); the
`schemaDecodeFailed` and `namespaceMismatch` diagnostics, `es`/`zh` copy, 390px/coarse-pointer layout, and stale-revision reload guidance are structurally tested only; live `dsh-client-modules` combo-route serving (`/plugins/??...dsh-omnara/client.js...&rev=...`, not direct `/dist/ui/client.js` requests) and the rendered live UI remain UNVERIFIED (no browser was launched here).
- **v0.10.0 live config and `dsh-web` Configure UI (UNVERIFIED live):** `allowArchiveWithoutAsk` (archive-only opt-in under `ask-destructive`; one-way archive — `@omnara/sdk@0.1.67` has no unarchive API) and the `.volatile()` live config split are covered by tests with injected fakes,
- but rendered live Configure page behavior remains UNVERIFIED here (no browser was launched): 9 controls, `es`/`zh` copy, 390px/coarse-pointer responsive layout, and stale-revision reload guidance are structurally tested only.
- `dist/ui/client.js` is a web-only classic script bundle (never loaded by CLI, headless, or Fish Pocket profiles), while `dist/client.js` remains the Host Omnara API client (`src/client.ts`), distinct from the browser Configure bundle.
- Live `defaultWaitTimeoutMs` edits apply to the next wait **up to the boot-time declared budget**: lowering takes effect immediately, raising above the boot value needs a host restart; the model-facing max/description and the declared `omnara_wait_for_update` timeout are fixed at registration and refresh on the next host start.
- `streamDeltas: false` delivers complete saved events only with identical final model output and there is no live-typing delta UI; it applies to the next watch start. `allowArchiveWithoutAsk` and `permissionMode` are user-only configuration (no LLM tool or `/omnara` command path).
- **v0.9.1 dogfooding fixes (UNVERIFIED live):** `pendingInteraction` derives from explicit open interaction ids (mapped to their owning tool call) plus bounded awaiting latches (mapped to their owning agent) and clears on resolved/canceled frames, the owning `tool_result`, owning-agent `model_output`/non-awaiting `tool_call_update` progress, stop, and complete subagent-inclusive agent-scope `omnara_interactions` lists/resolves.
- Open ids and subagent awaiting latches are never cleared by `model_output` or a parallel tool call; reconciliation is revision-guarded (`pendingRevision` bumps only on real pending changes; no-watch snapshots apply only at revision 0), carries `tool_call_id` ownership, clears explicit open ids only, skips paginated/cursor/filtered/root-only lists, and resolve clears the id across every live watch; pending-id tracking is bounded to 256 ids.
- Reconnecting stalls emit one recoverable `stream_error` wake per outage (`reconnectEpoch` + retained buffered count dedupe, so independent stalls across a healthy reconnect wake again) with the `afterSequence` cursor (watch-baseline fallback on ring eviction); terminal/recoverable wakes flush immediately; previews trim at word/sentence boundaries with `…`. Live `dsh`/Fish Pocket re-verification remains UNVERIFIED.
- No automation, agent, or external caller triggers a publish; future publishes remain manual maintainer dispatch plus explicit maintainer sign-off; push-tag auto-publish remains disabled.

### Runtime and iOS constraints

- **iOS constraints:** nothing runs on iPhone; the plugin creates no daemons/listeners/child processes, keeps secrets on the host, bounds outputs/waits, and does not rely on push notifications or background execution.

## License

MIT
