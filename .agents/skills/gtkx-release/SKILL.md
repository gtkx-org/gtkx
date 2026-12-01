---
name: gtkx-release
description: Prepare and publish a GTKX release - consolidate version plans, write the changelog and blog post, dispatch release.yml, merge the bot PR, follow the npm publish and website deploy, then refresh the tutorial.
disable-model-invocation: true
argument-hint: "[version or channel]"
---

# Release GTKX

The runbook is `website/contributing/releases.md` in the gtkx repository. Read it first; where it disagrees with this skill, the runbook wins. Release history and known traps are in `~/.claude/projects/-home-eugenio-gtkx/memory/`: `gtkx-release-process.md`, `gtkx-nx-release-migration.md` and `gtkx-release-cadence.md`.

Work in a clean worktree on the latest `origin/main`.

## Prepare

1. When the pending version plans in `.nx/version-plans/` have piled up, consolidate them into a few themed ones. Front-matter keys must be project or group names (or `__default__`); cite PRs in the text instead.
2. Changelog format: `### New Features`, `### Breaking Changes`, `### Bug Fixes`, with bug fixes as a plain bullet list. Never use `#` or `##` headings in release notes: the Release workflow treats them as version boundaries and would cut the notes short. Say what changed for users, never how something was fixed, internals, or the history of a change. Keep it short.
3. Write the release blog post following the previous one in `website/blog/`, and update the site's announcement banner if it has one.
4. Preview with `pnpm prepare-release --dry-run`, then land these changes with the `ship-pr` skill. When a version or prerelease channel was requested, pass it as `--specifier <version>` or `--preid <id>` to the dry run, and as the matching `-f specifier=<version>` or `-f preid=<id>` inputs every time you dispatch `release.yml` below.

## Publish

1. `gh workflow run release.yml`. The bot PR "Prepare GTKX <version>" opens within about five minutes.
2. Watch its CI. A test that pins the current version may fail: fix it in its own PR, then dispatch `release.yml` again to refresh `release/next`.
3. When it is green, review it and approve its latest commit (`gh pr review <n> --approve`), then `gh pr merge <n> --squash` without `--delete-branch`, because `release/next` is a standing branch. Never bypass the merge rules with `--admin`: release automation relies on them.
4. Main CI (about 15 minutes) then creates the tag and the draft release and dispatches Publish (about 50 minutes). Follow it in the background rather than polling; `npm view <package>@<channel> version` shows progress.
5. If a publish job fails, run `gh run rerun <run-id> --failed` on the same run; packages already published are skipped. Never move a tag or a version once any package is on npm, and ask me before replacing a tag that never published.

## Afterwards

- Check that the Website workflow ran from the tag.
- Refresh `tutorial/package-lock.json` (`npm install` in `tutorial/`) and the `tutorial/po` catalogs, and ship that with `ship-pr`.
- Report the version, the GitHub release, the npm packages and the blog post.
