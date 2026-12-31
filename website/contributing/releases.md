---
title: "Publishing Releases"
description: "Prepare, review, tag, and publish a GTKX release, recover an interrupted publish, and promote the documentation for a major release."
---

# Publishing Releases

This runbook is for maintainers. Contributors record user-facing changes with [version plans](https://github.com/gtkx-org/gtkx/blob/main/CONTRIBUTING.md#add-a-version-plan).

## Prepare a release

Run the Release workflow from GitHub Actions or the CLI:

```bash
gh workflow run release.yml
```

Release preparation runs only on request and never writes to `main`. The same workflow tags prepared releases after main CI succeeds.

| Inputs            | Result                                                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Both empty        | Consume pending plans. For stable versions, apply the requested bump; for prereleases, increment the existing prerelease version. With no pending plans, stop without opening a pull request. |
| `specifier=2.0.0` | Prepare version 2.0.0, even without pending plans.                                                                                                                                            |
| `preid=rc`        | Change the prerelease identifier, even without pending plans.                                                                                                                                 |

The workflow versions all packages, prepends release notes to `CHANGELOG.md`, and deletes consumed plans. It opens or refreshes `release/next` as the release bot, with a GitHub-signed commit. Preview those preparation steps locally without writing files:

```bash
pnpm prepare-release --dry-run
```

For the first stable release, complete [documentation promotion](#promote-documentation-for-a-major-release) on the prepared release branch before advancing `main`. Include website copy and root and package README updates so the tag contains stable commands, status, and documentation links. Version preparation does not update that prose or move pages; the website's version number and label follow the new `packages/create-gtkx` version on their own.

For a later stable release, merge the release copy to `main` before running the workflow, so the tag contains it. Move the current version's `examplesRef` in `website/versions.json`, and the `tree/` and `blob/` links that its guide pages pin to the previous tag, to the new tag, and update the release named in the root `README.md`, the tutorial introduction and the npm command on [Troubleshooting](/guide/troubleshooting#the-create-command-finds-no-version). The pinned links resolve once the tag exists.

## Review and advance main

Review `release/next`, approve its latest commit, and wait for its required checks. Merge through GitHub using the repository's configured squash method. GitHub creates the signed commit on `main`; CI then verifies that exact merge commit. If `main` has moved or the prepared release changes, run the Release workflow again with the same inputs and review the new head before merging. A refresh rebuilds `release/next` from `main` and discards commits pushed to it, including documentation promotion.

Repository merge rules enforce review approval, the `Verify workspace` check, and CodeQL merge protection. Release automation relies on those rules. CodeQL also runs on `main`, independently of CI; tagging does not wait for that analysis.

## Tag and publish

Successful completion of main CI starts the tag job in the Release workflow. A commit is a prepared release when it changes the `packages/create-gtkx` version and is the merge commit of a merged `release/next` pull request. The job fails when only one of the two holds, or when `CHANGELOG.md` has no entry for the new version, so a prepared release cannot pass untagged. It creates the annotated `vX.Y.Z` tag and draft GitHub release, then dispatches Publish from that tag. A normal commit without a prepared version does not publish. Rerunning the successful CI run can redispatch the same draft.

To curate the notes, edit the draft while Publish runs:

```bash
gh release edit vX.Y.Z --notes-file notes.md
```

Publish takes no inputs; its dispatched ref identifies the release. Validation requires a tag matching the package version and a matching draft release. When you dispatch Publish manually, you must select a reviewed release commit with successful CI.

Both native binaries and their generated JavaScript and type declarations are built on Ubuntu 26.04 runners with [`@gtkx/native:build-portable`](/contributing/testing#portable-addon) and uploaded with SHA-256 checksums. After dependency installation, `pnpm release --from-artifacts` selects the `release-artifacts` Nx configuration throughout the release dependency graph. The publication build verifies and restores the staged native bindings without recompiling. Publication requires both architectures to produce identical shared JavaScript and declarations.

Every Publish run shares a single queue, including different versions and retries. npm cannot publish multiple packages atomically, so each package is uploaded under the `publishing` tag as soon as its build finishes, in no fixed order. `@gtkx/native` alone waits until the registry serves its platform packages, because npm and pnpm install a package without an error when its optional dependency is missing. Once the registry serves the new version of every package, `pnpm dist-tag add` moves the stable or prerelease channel tag of each to it. Until then, `npm create gtkx@latest` and `gtkx upgrade` keep using the previous release. A range that accepts the new version without its tag, such as a prerelease range or any range in Yarn 2 and later, may fail to install until every package is there. The channel can only move forward.

The final job runs `node scripts/release/publish-release.ts --verify-only` to freshly check every exact package version and channel before publishing the GitHub draft, preserving its notes, and dispatching Website for that tag. A retry of that job fails if a newer release has advanced any package channel.

The tutorial installs published packages, so it moves to a release only after Publish, in a pull request that updates `tutorial/package.json` and `tutorial/package-lock.json` together. The tutorial's pages link the finished app at `main`, so these links do not move. Lint fails when `npm ci` would reject the tutorial's lockfile.

## Retry a failed publish

A failed build, upload, or registry check leaves the GitHub release in draft. Fix the cause and rerun Publish on the same tag. A rerun uses the workflow files and scripts stored at that tag, so a fix merged to `main` does not reach it; when the cause is in the tagged code, prepare a newer release. Already-published versions are skipped, missing packages are published, and the channel tags move once the package family is complete. If any package in the channel has advanced beyond the candidate version, the retry fails before publishing anything. An old partial release cannot move the channel backwards; prepare a newer release to supersede it.

If npm refuses to move a channel tag, check that the package's trusted publisher [allows `npm dist-tag`](#repository-configuration), then rerun Publish. Existing package versions and Git release tags must remain unchanged.

If the GitHub release was published but the Website dispatch failed, rerun only the failed `publish-release` job. It recognizes the already-published release and retries the Website dispatch without editing the published release. Starting a new full Publish run still requires a draft.

## Promote documentation for a major release

Complete promotion on the prepared release branch before advancing `main`. That push starts tagging and publishing automatically; the tag must already contain the stable documentation and package READMEs.

1. [Prepare the stable release](/contributing/releases#prepare-a-release) with `specifier=2.0.0`, then check out the resulting `release/next` branch. Confirm that package versions, including `packages/create-gtkx/package.json`, are `2.0.0`; the website derives its working-tree `id` and label from that version. Promotion changes documentation placement; it does not bump the release version. For a local rehearsal, run `pnpm prepare-release --specifier 2.0.0` in an isolated checkout instead.
2. Before retiring an existing `old` version, review links to its prefix and aliases, including historical posts. Point those links to a supported guide or a source permalink at the appropriate release tag. Delete the retired version's directories and manifest entry, then run `pnpm --filter @gtkx/website reference-sync`. Promotion refuses to proceed while an old version remains. The outgoing current version must already have a pinned reference tag and commit.
3. Move the current documentation to its archive prefix and the prerelease to the root:

   ```bash
   pnpm --filter @gtkx/website promote-version \
     --to /v1 --examples-ref v2.0.0
   ```

   Then run `pnpm format`: the rewritten links change the width of Markdown tables, and the script writes `versions.json` and `project.json` unformatted, so the release branch fails `Verify workspace` without it.

4. Review release copy in the promoted `website/guide`, `website/tutorial`, contributor pages, landing components, the [Releases](/releases) page, root `README.md`, and `packages/*/README.md`. Replace beta installation commands and current-release status text with stable equivalents. Link 2.0 to the new root paths and 1.x to `/v1`; retain historical release names in dated posts and changelogs. Archived 1.x installation commands must remain pinned to 1.x. Set the root README's version and Node.js badges to the `latest` dist-tag instead of `beta`, and keep its link to `FUNDING.md`.
5. Review the release's announcement post, `website/blog/gtkx-2-0.md`. A post whose `date` is later than the build day (UTC) is left out of the build, the blog index, the sidebar and the RSS feed, so it goes live with the first deploy on or after its date, and a preview before that day doesn't show it. To read it in the preview before then, build once with its `date` set to the current day and restore the date afterwards. Its date must be the release day, its release-notes link must name the tag being published, and its summary of changes must match the changelog.
6. Regenerate both API references, build the site, and serve the build:

   ```bash
   pnpm nx run @gtkx/website:preview
   ```

   Check the landing links, version switcher, guide and tutorial sidebars, local search, generated references, old page anchors, and each version's `llms.txt` and `llms-full.txt`. The promoted version should be labeled stable, and archived pages should show their old-version banner. Inspect the root and archived Markdown downloads too.

7. Include these changes in the reviewed, signed release-branch history, then follow [Review and advance main](/contributing/releases#review-and-advance-main). A subsequent Release workflow run rebuilds that branch from `main`; it must not discard the reviewed promotion changes.

The script moves each version's `guide`, `tutorial`, and `reference` directories, updates `versions.json`, and synchronizes the Nx reference output paths. It rewrites absolute documentation links in website Markdown by the version they target, preserving intentional links between versions. Prerelease guides and tutorial chapters link to examples and tutorial sources on `main`; the script pins those `tree/main` and `blob/main` links in the promoted version's guide to `--examples-ref`, which also becomes its `examplesRef`, so the stable guide keeps linking to the release it documents. The promoted tutorial keeps its links to `main`, and the script pins the links of the archived one to its own `examplesRef`. It does not rewrite beta prose or package commands, such as Getting Started's note that the tutorial follows `main`, and it does not edit files outside `website/`. Generated reference links are corrected by regeneration.

Promotion keeps the new current reference on `worktree`. Pinning it now would leave no working-tree version; wait until adding the next prerelease, as [Documentation versions](#documentation-versions) describes.

Promotion records the former prerelease prefix in the version's `aliases`. They follow the version when it is archived and disappear when its manifest entry is retired.

## Documentation versions

[`website/versions.json`](https://github.com/gtkx-org/gtkx/blob/main/website/versions.json) defines each documented version:

| Field         | Purpose                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------ |
| `id`, `label` | Identify the version and label its switcher entry.                                         |
| `prefix`      | Place its guides, tutorial, and reference.                                                 |
| `aliases`     | Retain previous prefixes with static redirects and text downloads.                         |
| `status`      | Mark it as `current`, `prerelease`, or `old`.                                              |
| `examplesRef` | Select the git ref used by the Examples navigation link.                                   |
| `reference`   | Build the API reference from the working tree (`worktree`) or a pinned `tag` and `commit`. |

The manifest drives navigation, sidebars, page mapping between versions, banners, canonical URLs, per-version `llms.txt` and `llms-full.txt`, and TypeDoc output paths.

Exactly one version must use `worktree`; the build rejects any other count. Its `id` and `label` stay empty: both derive from the version in `packages/create-gtkx/package.json`, which also supplies the prerelease installation command on the landing page, and the build rejects a value written for either. A tag-pinned version records its shipped label and rebuilds from the specified tag and commit, keeping its API reference tied to the release. Each release tag retains one working-tree entry so its own checkout can regenerate that reference when archived.

Between releases, the current version uses the working tree and follows `main`. When adding the next prerelease, make it the working-tree version, pin the outgoing current reference to its release tag and commit, and write its derived `id` and label into the manifest.

Reference generation checks the Nx output paths in `website/project.json` against the manifest. A mismatch fails the build because stale paths could restore cached output to the wrong directory. Synchronize declarations after changing prefixes:

```bash
pnpm --filter @gtkx/website reference-sync
```

## Repository configuration

These settings are made once, not for each release.

The release GitHub App needs read and write access to contents and pull requests. Its credentials are the repository variable `RELEASE_APP_CLIENT_ID` and secret `RELEASE_APP_PRIVATE_KEY`.

The publication job uses the `npm-release` GitHub environment. Configure each npm trusted publisher to allow `npm publish` and `npm dist-tag`, which npm leaves off by default, and to require that environment and `publish.yml`. Limit the environment's deployment tags to `v*`, and enable immutable releases. Environment reviewers are optional. pnpm authenticates through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) to publish a package and to move its channel tag.

PR CI runs `nx release plan:check` against the PR commit range using only plans added or updated by that PR. Bot pull requests and the repository's `release/next` PR are exempt; release preparation consumes the existing plans. The exclusions are in `release.versionPlans.ignorePatternsForPlanCheck` in `nx.json`.
