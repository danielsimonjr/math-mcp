# TODO — math-mcp

Open work for this repo. Landed changes are described in [`CHANGELOG.md`](CHANGELOG.md); this file
holds only what is still outstanding.

## Dependabot ignore rules to restore when remediation returns

The root Dependabot entry was removed on 2026-10-01 because no updater ecosystem works on a
Bun-managed root (see `.github/dependabot.yml`). The ignore rules below went with it. They are
NOT obsolete - they are inert only while nothing proposes updates, and each one must be restored
with the entry.

- [ ] 🟡 **The `typescript` semver-major ignore must come back with the entry.** It was:

      ```yaml
      - dependency-name: "typescript"
        update-types: ["version-update:semver-major"]
      ```

      WHY, and it still holds: TypeScript 7 is un-adoptable until the lint toolchain supports it.
      `@typescript-eslint/eslint-plugin@8.63.0` declares `peer typescript: >=4.8.4 <6.1.0`, so
      installs fail with ERESOLVE. Drop the ignore only once `@typescript-eslint` ships TS 7
      support — check with `npm view @typescript-eslint/eslint-plugin peerDependencies.typescript`.

## Open

- [x] **The exact pin of repo-tools is 2.8.0; the published version is 2.15.0.** Fixed: the devDependency is 2.15.0, and the reports and `sbom.json` are regenerated with it.
- [x] **The `Publish` workflow fails on every version tag.** The repository has no `NPM` secret (`gh secret list` is empty) and releases are published by hand. The first step of `.github/workflows/publish.yml` exits 1 when the secret is empty, so the run for tag `v4.3.1` ended red. Make the workflow end green with a notice that says the package is published by hand. It must still check the tag against `package.json`, build and pack the package, and look up the version on npm. It must publish as before when the secret is set. Done: without the secret the workflow ends green with the notice "Published by hand"; it checks the tag, `sbom.json`, install, build, tests and package files, and waits for the version on npm (`scripts/check-npm-registry.mjs`). A manual run checks a tag name and never publishes.
- [x] **`sbom.json` describes version 3.5.0; `package.json` says 4.3.1.** Commit `1b489b9` added the file once, from `@cyclonedx/cyclonedx-npm` 4.2.1. No script, workflow or document regenerates or reads it. Regenerate it with the same tool, add a `sbom` script, and add a gate (`check:sbom`) in CI and in the publish workflow that fails when the file and `package.json` name different versions. Done: `bun run sbom` writes the file (132 components, version 4.3.1), `bun run check:sbom` checks it, and the `lint` job of CI and the `Publish` workflow run the check.
- [x] **Confirm the nightly `schedule` on `ci.yml` actually fires.** — **VERIFIED 2026-08-29**:
  first scheduled run fired at 07:06:45Z, conclusion `success`, event `schedule`. Closed by
  behaviour rather than by syntax. Added 2026-08-28 (`4d8f2d3`) at 07:00 UTC to cover auto-merged
  Dependabot commits, which GitHub's recursion guard leaves with no `on: push` run — two such
  commits were measured in this repo's history (`3904d585`, `932b6f70`), and both stay permanently
  ungauged since they predate the `workflow_dispatch` trigger.

## Five-axis assessment — 2026-08-28

Per the workspace standing mandate, recorded so a later reader can see what was assessed and what
was deliberately left.

| Axis | Assessed | Left |
|---|---|---|
| Speed | not touched this pass | — |
| Stability | CI green on `master`; no flaky-by-design tests observed | not investigated in depth |
| Reliability | **fixed** — `master` could carry an auto-merged commit with no CI run at all; nightly `schedule` + `workflow_dispatch` added | `3904d585` and `932b6f70` stay permanently ungauged; they predate the `workflow_dispatch` trigger, so no workflow can be run against them |
| Security | advisory audit clean (2026-08-28, `npm audit --package-lock-only`); no publish job, no `NPM_TOKEN`, third-party actions SHA-pinned | — |
| Maintainability | this repo's auto-merge workflow is named `dependabot-automerge.yml` while others use `dependabot-auto-merge.yml` — a name-based fleet sweep silently misses half the repos | **not renamed**: renaming a workflow changes its check name, which would break any branch-protection context that references it. Needs the contexts updated in the same change, so it is not a drive-by fix |

- [ ] **Two tests fail on `master` for wall-clock and ordering reasons, not logic.** `bun test`
      reports `(fail) Health Checks > Multiple health check calls > should update uptime between
      calls` (asserts after a real 5,000 ms wait) and `(fail) expression-cache > LRUCache > LRU
      eviction > should update LRU order on access`. Confirmed PRE-EXISTING: both fail identically
      at `fa45fbe`, before the `plugin/` move (8 failures there, 7 now). A wall-clock sleep in an
      assertion is flaky by design; fix the uptime test with an injected clock rather than a wait,
      and establish whether the LRU test or the LRU implementation is wrong before changing either.
      _Found 2026-09-17 while verifying the plugin/ restructure; recorded rather than silently passed over._
- [x] **The 4.3.1 section of `CHANGELOG.md` lists only the dependency bump.** The changes merged after #118 (the evaluate matrix fix, the engine time limits, the metrics recorders, the CI and documentation changes) are under `[Unreleased]`, and a note in the 4.3.1 section says that the engine call has no time bound. `CHANGELOG.md` ships in the npm package, so a `v4.3.1` tag would publish a changelog that omits what the tag contains. Move the `[Unreleased]` entries into 4.3.1, and delete the stale note. Done 2026-12-12: the entries are in 4.3.1, the stale note is deleted, and the two documents that denied the engine time limit are corrected.
