# Staged CI and release workflow templates

These templates are **staged** in `docs/ci/` because the GitHub App token available in this
repository's development environment lacks the `workflows` permission, so automation here cannot create
or modify `.github/workflows/**`. They are repo-only: `docs/ci` is excluded from the npm package
(`!docs/ci` in `package.json` `files`) and is not packed into the tarball.

An operator (or maintainer) with `workflows` permission copies them when available:

```sh
mkdir -p .github/workflows
cp docs/ci/proposed-ci.yml .github/workflows/ci.yml
cp docs/ci/proposed-release.yml .github/workflows/release.yml
```

Nothing under `.github/` is created by this repository's branches; the copy above is the only step.
The local `npm run verify` gate remains the evidence source until a copied workflow has actually run on
GitHub Actions.

## `proposed-ci.yml` → `.github/workflows/ci.yml`

- **Triggers:** `push` to `main` and every `pull_request`.
- **Gate:** `npm ci` then `npm run verify` (typecheck + vitest + build + `npm pack --dry-run`) — the same
  gate used locally, run from the repository root (`working-directory: .`).
- **Matrix:** Node 22 and Node 24 on `ubuntu-latest` (`fail-fast: false`) to match `engines.node` (`>=22`).
- **Least privilege:** `permissions: { contents: read }` at workflow level; no write scopes, no secrets.
- **Concurrency:** cancels superseded runs on the same ref (`cancel-in-progress: true`).
- **Cache:** `actions/setup-node` npm cache keyed on `package-lock.json`.

## `proposed-release.yml` → `.github/workflows/release.yml`

- **Triggers:** manual `workflow_dispatch`, plus a `push` of tags matching `v*` when a release tag is
  created.
- **Steps:** `npm ci`, `npm run verify`, an explicit `npm pack --dry-run`, `npm pack`, and
  `actions/upload-artifact` for the resulting `*.tgz` tarball (7-day retention).
- **No publish step:** the workflow deliberately does not publish the package. Per
  [VERSIONING.md](../../VERSIONING.md), publishing is a manual maintainer action that requires explicit
  maintainer sign-off; no npm token or `NODE_AUTH_TOKEN` is configured in this template.
- **Least privilege:** `permissions: { contents: read }`, `concurrency` group per ref without cancel.

## Why staged instead of committed

- The bot/App token used for these branches is rejected on `.github/workflows/**` without the `workflows`
  permission.
- Keeping the templates in `docs/ci/` lets docs-parity tests pin the caller-visible gate (`npm ci` +
  `npm run verify`, Node 22/24), least-privilege permissions, and the absence of a publish step without
  touching `.github/`.
