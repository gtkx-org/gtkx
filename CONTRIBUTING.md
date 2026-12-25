# Contributing to GTKX

Start with [Development Setup](https://gtkx.dev/contributing/development) to build the workspace and run an example. Read the [Development Principles](https://gtkx.dev/contributing/principles) for package boundaries and coding and testing standards. The [architecture overview](https://gtkx.dev/contributing/architecture) helps you locate the code responsible for a change.

Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report conduct concerns to eugeniodepalo@gmail.com.

## Choose what to work on

We fix open issues ourselves unless one is labelled [`help wanted`](https://github.com/gtkx-org/gtkx/labels/help%20wanted). A pull request that links no issue, or links one without the label, will be closed without review. If you would like to take an issue that lacks the label, please ask on it before you start, and open an issue first for a change that has none.

Please run what you submit. Before you open a pull request, build the change and see it work: run every code sample a documentation change adds, and the tests a code change touches. This applies however the change was written, AI tools included, and we will close a pull request whose author has not run it.

If an AI tool wrote a commit, that commit should carry the tool's `Co-Authored-By` trailer, which most tools add by default. We will close a pull request whose AI-written commits lack it without review.

## Submit a focused change

Use a short imperative commit subject of at most ten words. CI's `Verify workspace` check builds, tests, typechecks, and lints the affected projects; [Testing](https://gtkx.dev/contributing/testing#ci-verification-and-failure-reproduction) describes what it runs and how to reproduce a failing target. A package's `build` checks the types of its library sources but not of its tests, so run a project's `typecheck` target to catch every type error before CI does.

Run `pnpm format` before committing. CI checks formatting as part of linting; [Development Setup](https://gtkx.dev/contributing/development#clone-and-build) covers formatting only changed files.

Follow the [pull request template](.github/PULL_REQUEST_TEMPLATE.md) and add `Closes #N` only when the pull request resolves that issue. Include a screenshot for visible UI changes.

Breaking removals require a warning in an earlier minor release. Renamed symbols must use `@deprecated` with their introduction version; behavior changes need a CLI warning and an opt-in migration path. We add no unrelated features to a removal-only major and never introduce a deprecation in one, and every deprecation must update the next major's migration guide. Majors follow the schedule on [Releases](https://gtkx.dev/releases).

A type correction that rejects code which compiled is a behavior change too, even when it only makes a type match what the library does. Put it behind a `v3` `future` flag, such as `v3NullableGetters`, and add the flag to `website/guide/upgrading-to-3.md`.

A security fix is the exception: it may change or remove an API in a minor release, with no earlier warning. Give it a `minor` version plan and list what to change under "Removed in 2.N" in `website/guide/updating.md`. The advisory names the change too.

## Add a version plan

Changes to public APIs, application behavior, or developer workflows need an Nx version plan:

```bash
pnpm plan
```

Write the changelog message for the people who will use the release. Describe observable behavior, compatibility changes, or required migrations. Omit private refactoring, dependency plumbing, and test-only changes. Publication alone does not make a package API public: `@gtkx/native` is entirely private implementation. Its internal changes need no plan; a native fix that changes application behavior should describe that effect without listing internal APIs.

Choose `major` for a breaking change, `minor` for a feature, or `patch` for a fix. When the current version is a prerelease, these choices organize the changelog while releases continue with the existing prerelease identifier. The `pre*` bumps are for maintainers starting a prerelease from a stable version.

Documentation, repository tests, benchmarks, test configuration, Nx targets, private native implementation, and files outside published packages need no plan. Other shipped source, application templates (including their tests), package manifests, and package build logic remain checked.

CI fails a pull request that changes checked files without adding or updating a plan.

## Get help

Use [GitHub Discussions](https://github.com/gtkx-org/gtkx/discussions) for questions, [issues](https://github.com/gtkx-org/gtkx/issues) for bugs, and the private channel in [SECURITY.md](SECURITY.md) for vulnerabilities.
