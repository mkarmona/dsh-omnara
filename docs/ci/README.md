# Staged CI, release, and publish workflow templates

These templates are **staged** in `docs/ci/` as reference/copy templates because the GitHub App token
available in this repository's development environment lacks the `workflows` permission, so automation
here cannot create or modify `.github/workflows/**`. They are repo-only: `docs/ci` is excluded from the
npm package (`!docs/ci` in `package.json` `files`) and is not packed into the tarball.

The maintainer-installed `.github/workflows/ci.yml` and `.github/workflows/release.yml` are present on
`main` (PR #20 `073d635` and PR #21 `8859958`) and are **byte-identical** to
`docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml` (`git diff --exit-code`). The
maintainer-installed `.github/workflows/publish.yml` (external PR #34 `a9a755a`, hardened in PR #35
`99857af`, switched to OIDC trusted publishing in PR #38 `bd8d0bd`, blob
`f91aa2c73975f804a138adb78c046688f684e0ab`) is **byte-identical** to
`docs/ci/proposed-publish.yml` (`sha256`
`b0d85abc9bfd754730e8e199986768cfdacedec052e5000798defc14847231d5`). Both installed and staged
CI/release workflows use Node-24 action majors — `actions/checkout@v7`, `actions/setup-node@v7`,
`actions/upload-artifact@v7`, and `pnpm/action-setup@v6` — and carry the newer v0.5.0 upgrades
(`git diff --exit-code` freshness check, `pnpm`-without-`npm` smoke job with `0.2.2-rc.5`/`0.3.0-rc.4`
peers, release tag/version guard, duplicate pack dry-run removed, no publish step, `contents: read`). The
earlier GitHub Actions Node 20 deprecation warnings are resolved/gone. The
reference templates keep all three installed workflows refreshable with:

```sh
mkdir -p .github/workflows
cp docs/ci/proposed-ci.yml .github/workflows/ci.yml
cp docs/ci/proposed-release.yml .github/workflows/release.yml
cp docs/ci/proposed-publish.yml .github/workflows/publish.yml
```

The `mkdir -p` keeps the commands copy-ready for fresh checkouts; when the workflows are already
installed on `main`, the three `cp` commands update them in place. Automation on feature branches still
never creates or edits `.github/**`; the copy commands are the only step.

The local `npm run verify` gate remains the branch evidence source; GitHub Actions runs the installed
workflows on `main` as-is (they are byte-identical to these templates). The `cp` commands above are
only needed if a template is deliberately changed.

## `proposed-ci.yml` → `.github/workflows/ci.yml`

- **Triggers:** `push` to `main` and every `pull_request`.
- **`verify` job:** matrix Node 22 and Node 24 on `ubuntu-latest` (`fail-fast: false`) to match
  `engines.node` (`>=22`), running from the repository root (`working-directory: .`) with
  `actions/checkout@v7` and `actions/setup-node@v7` (`node-version: ${{ matrix.node }}`, `cache: npm`):
  `npm ci`, then `npm run verify` (typecheck + build + vitest + `npm pack --dry-run`), then
  `git diff --exit-code` ("Ensure committed dist and lockfile are fresh") so stale committed `dist/**`
  or `package-lock.json` drift fails CI.
- **`pnpm-without-npm` smoke job:** fast separate job on Node 22 with `actions/checkout@v7`,
  `actions/setup-node@v7` (`node-version: 22`), and `pnpm/action-setup@v6` pinned to pnpm `12.30.1`. It
  creates a temp bin directory under `$RUNNER_TEMP` with only `node` and `pnpm` symlinks, sets `PATH` to
  it, asserts `command -v npm` fails, then packs the committed tarball and installs it into two
  `$RUNNER_TEMP` consumers: `consumer-rc5` on the `0.2.2-rc.5` line (`@deepseek-ai/cordis@4.1.0`,
  `@deepseek-ai/schemastery@3.19.0`, and `@deepseek-ai/dsh-*` `0.2.2-rc.5`) and `consumer-rc4` on the
  `0.3.0-rc.4` line (`@deepseek-ai/cordis@4.2.1`, `@deepseek-ai/schemastery@3.20.1`, and
  `@deepseek-ai/dsh-*` `0.3.0-rc.4`). Those consumer labels are the shipped workflow/installed copy
  labels (both files stay byte-identical); the local B1 proof names its matching consumers `rc25`
  (`0.2.2-rc.5`) and `rc30` (`0.3.0-rc.5`), with an optional `rc4` (`0.3.0-rc.4`) consumer. Each
  consumer must pass `pnpm peers check` and import `dsh-omnara` with exactly the `Config`, `apply`,
  `inject`, and `name` exports, catching `ERR_PNPM_PREPARE_PACKAGE` and peer-dependency regressions
  without `npm`. Everything runs under `$RUNNER_TEMP` so the repository stays clean for the
  `git diff --exit-code` check.
- **Least privilege:** `permissions: { contents: read }` at workflow level; no write scopes, no secrets.
- **Concurrency:** cancels superseded runs on the same ref (`cancel-in-progress: true`).
- **Cache:** `actions/setup-node` npm cache keyed on `package-lock.json` for the `verify` job.

## `proposed-release.yml` → `.github/workflows/release.yml`

- **Triggers:** manual `workflow_dispatch`, plus a `push` of tags matching `v*` when a release tag is
  created.
- **Tag-match guard:** an early step (after Node setup, before `npm ci`) checks `GITHUB_REF_TYPE`; for tag
  pushes it computes `v$(node -p "require('./package.json').version")` and fails unless
  `GITHUB_REF_NAME` matches (tag must match package.json version), so a release tag must equal the
  `package.json` version. Manual `workflow_dispatch` runs skip the tag check. Pushing a release tag
  triggers this packaging workflow only (no npm publish; publish stays a manual maintainer action with
  explicit sign-off). `release.yml` stays pack-only.
- **Action majors:** `actions/checkout@v7`, `actions/setup-node@v7` (Node 22, `cache: npm`), and
  `actions/upload-artifact@v7` (all Node 24 runtime actions).
- **Steps:** `npm ci`, `npm run verify` (already includes `npm pack --dry-run`; the duplicate explicit
  `Pack dry-run` step was removed), `git diff --exit-code` for committed `dist/` and lockfile
  freshness, `npm pack`, and `actions/upload-artifact@v7` for the resulting `*.tgz` tarball (7-day
  retention).
- **No publish step:** the workflow deliberately does not publish the package. Per
  [VERSIONING.md](../../VERSIONING.md), publishing is a manual maintainer action that requires explicit
  maintainer sign-off; no npm token or `NODE_AUTH_TOKEN` is configured in this template.
- **Least privilege:** `permissions: { contents: read }`, `concurrency` group per ref without cancel.

## `proposed-publish.yml` → `.github/workflows/publish.yml`

- **Triggers:** manual `workflow_dispatch` only, with a required `tag` input; push-tag auto-publish is
  disabled (no active `push` trigger). This workflow mirrors the current installed
  `.github/workflows/publish.yml` (external PR #34 `a9a755a`, hardened in PR #35 `99857af`, switched to
  OIDC trusted publishing in PR #38 `bd8d0bd`); automation never edits `.github/**`.
- **Release.yml remains pack-only:** only `release.yml` runs on `v*` tag pushes, and it packages/uploads
  the tarball without publishing; no npm publish runs automatically on tag push.
- **Least privilege:** workflow-level `permissions` are `contents: read` and `id-token: write` (the
  latter carries the `# Publish to npm via OIDC trusted publishing` comment and supports OIDC trusted
  publishing/`npm publish --provenance`); no other scopes.
- **Approval gate and timeout:** the `publish` job uses `environment: npm` (configured with a required
  reviewer) and `timeout-minutes: 20`; `concurrency` is `npm-publish-${{ inputs.tag || github.ref }}`
  with `cancel-in-progress: false`.
- **Toolchain:** `actions/checkout@v7` and `actions/setup-node@v7` with Node 24 (`cache: npm`; no
  `registry-url`).
- **Tag verification before publish:** a pre-checkout step validates the tag with an env-var semver
  pattern `^v[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$` (no `${{ inputs.* }}` interpolation in any
  `run:` block; `${{ inputs.tag }}` appears only in `env:`/`concurrency:`), checks out the exact tag
  (`ref: refs/tags/${{ steps.meta.outputs.tag }}`, `fetch-depth: 0`), verifies the tag matches
  `package.json` version and `git describe --tags --exact-match HEAD`, then fails fast if
  `npm view dsh-omnara@${VERSION} version` reports the version already published.
- **Verification and clean tree:** runs `npm ci`, `npm run verify`, and asserts a clean working tree
  (including untracked dist files) with `git status --porcelain`.
- **OIDC trusted publishing and publish command (current workflow):** runs under `environment: npm`
  with `npm publish --access public --provenance` and **no `NODE_AUTH_TOKEN` env**, **no `registry-url`**,
  and **no repository secret**. No automation, agent, or external caller triggers a publish; the bot has
  not published. `dsh-omnara@0.9.0` was published manually by the maintainer via `Publish to npm` run
  `51967483701` using the then-current pre-#38 workflow (which referenced secret name
  `DSH_OMNARA_NPMJS` only; never any secret value); PR #38 later switched to OIDC trusted publishing
  with no repository secret, `dsh-omnara@0.9.1` (gitHead `7f095a2`, 151 files) was published
  2026-12-26T18:53:03Z and `dsh-omnara@0.9.2` (gitHead `3280884`, 151 files) was published
  2026-12-26T21:46:19Z via maintainer-dispatched OIDC trusted publishing with no GitHub Release;
  `v0.11.0` is tagged on `main` at `82a6ef81` (tag object `d3d82ebf883ceca69144a187890451324c6cd4f3`),
  `0.10.0`, `0.11.0`, and `0.12.0` are unpublished at PR time (`0.12.0` has no tag on this branch; the
  `v0.12.0` tag is applied post-merge), and the reference templates are untouched. Later live facts:
  `dsh-omnara@0.16.0` (gitHead `326be5f`, 171 files) was published 2026-12-30T06:18:20Z as `latest`
  with GitHub Release `v0.16.0` (no assets), and `0.17.0` is unpublished at PR time with no GitHub
  Release and no `v0.17.0` tag on this branch (the annotated `v0.17.0` tag is applied post-merge).
  No npm publish has been executed by automation or the bot in B8;
  future publishes remain manual maintainer dispatch plus explicit maintainer sign-off. Never claim a
  publish occurred without verified maintainer evidence.

## Why staged instead of committed

- The bot/App token used for these branches is rejected on `.github/workflows/**` without the `workflows`
  permission, so automation cannot create or update `.github/**`. The maintainer installed
  `.github/workflows/ci.yml` and `.github/workflows/release.yml` on `main` (PRs #20 `073d635` and #21
  `8859958`), and `.github/workflows/publish.yml` (PR #34 `a9a755a`, hardened in PR #35 `99857af`, switched to OIDC
  trusted publishing in PR #38 `bd8d0bd`);
  they are kept **byte-identical** to the `docs/ci/proposed-ci.yml`, `docs/ci/proposed-release.yml`, and
  `docs/ci/proposed-publish.yml` reference templates (`git diff --exit-code`); `docs/ci/` remains the
  copy-ready reference source for refreshing them.
- Keeping the templates in `docs/ci/` lets docs-parity tests pin the caller-visible gates (`npm ci` +
  `npm run verify` + `git diff --exit-code`, Node 22/24, pnpm-without-npm rc5/rc4 peer smoke, release
  tag guard, least-privilege permissions, Node-24 action majors, absence of deprecated Node-20 majors,
  byte-equality with the installed workflows, the manual dispatch publish gate with `environment: npm`
  and OIDC trusted publishing (no `registry-url`, no `NODE_AUTH_TOKEN` env, no repository secret), no
  push-tag auto-publish, and the absence of a publish step in `release.yml`) without editing `.github/`.
