# Staged CI and release workflow templates

These templates are **staged** in `docs/ci/` as reference/copy templates because the GitHub App token
available in this repository's development environment lacks the `workflows` permission, so automation
here cannot create or modify `.github/workflows/**`. They are repo-only: `docs/ci` is excluded from the
npm package (`!docs/ci` in `package.json` `files`) and is not packed into the tarball.

The maintainer-installed `.github/workflows/ci.yml` and `.github/workflows/release.yml` are present on
`main` (PR #20 `073d635` and PR #21 `8859958`) and are **byte-identical** to
`docs/ci/proposed-ci.yml` and `docs/ci/proposed-release.yml` (`git diff --exit-code`). Both installed and
staged workflows use Node-24 action majors — `actions/checkout@v7`, `actions/setup-node@v7`,
`actions/upload-artifact@v7`, and `pnpm/action-setup@v6` — and carry the newer v0.5.0 upgrades
(`git diff --exit-code` freshness check, `pnpm`-without-`npm` smoke job with `0.2.2-rc.5`/`0.3.0-rc.4`
peers, release tag/version guard, duplicate pack dry-run removed, no publish step, `contents: read`). The
earlier GitHub Actions Node 20 deprecation warnings are resolved/gone. The
reference templates keep the installed workflows refreshable with:

```sh
mkdir -p .github/workflows
cp docs/ci/proposed-ci.yml .github/workflows/ci.yml
cp docs/ci/proposed-release.yml .github/workflows/release.yml
```

The `mkdir -p` keeps the commands copy-ready for fresh checkouts; when the workflows are already
installed on `main`, the two `cp` commands update them in place. Automation on feature branches still
never creates or edits `.github/**`; the copy commands are the only step.

The local `npm run verify` gate remains the branch evidence source; GitHub Actions runs the installed
workflows on `main` as-is (they are byte-identical to these templates). The two `cp` commands above are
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
  triggers this packaging workflow (no npm publish; publish stays a manual maintainer action with
  explicit sign-off).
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

## Why staged instead of committed

- The bot/App token used for these branches is rejected on `.github/workflows/**` without the `workflows`
  permission, so automation cannot create or update `.github/**`. The maintainer installed
  `.github/workflows/ci.yml` and `.github/workflows/release.yml` on `main` (PRs #20 `073d635` and #21
  `8859958`), and they are kept **byte-identical** to the `docs/ci/proposed-ci.yml` and
  `docs/ci/proposed-release.yml` reference templates (`git diff --exit-code`); `docs/ci/` remains the
  copy-ready reference source for refreshing them.
- Keeping the templates in `docs/ci/` lets docs-parity tests pin the caller-visible gates (`npm ci` +
  `npm run verify` + `git diff --exit-code`, Node 22/24, pnpm-without-npm rc5/rc4 peer smoke, release
  tag guard, least-privilege permissions, Node-24 action majors, absence of deprecated Node-20 majors,
  byte-equality with the installed workflows, and the absence of a publish step) without editing
  `.github/`.
