---
title: "Testing"
description: "Run GTKX tests, reproduce CI failures, maintain the CI environment, and check native bindings with memory sanitizers."
---

# Testing

Each package's suite covers its public behavior; `packages/e2e` holds the React and generated native binding suites. [Development Principles](/contributing/principles#test-behavior-at-the-right-level) sets the testing policy, and the [application testing guide](/guide/testing) explains rendering, queries, input and assertions.

## Coverage ownership

The JavaScript suites use Vitest. The `packages/e2e` directory and Nx `e2e` target names predate the principles' test levels: their React and generated-binding suites call code directly, so they are integration tests.

| Package     | Essential contract                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------- |
| animated    | The public `animated` adapter, native updates, refs and cleanup through `@gtkx/testing`.        |
| cairo       | Public bindings against Cairo, including drawing, surfaces, paths, fonts, patterns and regions. |
| cli         | Command parsing and filesystem, build or session behavior.                                      |
| codegen     | Real GIR input, emitted bindings/reference and consumer typechecking.                           |
| components  | Collection, selection, factory, tab and toast behavior through `@gtkx/testing`.                 |
| config      | Loading, validation, merging, paths and reload with actual configuration files.                 |
| create-gtkx | Scaffolding options, generated files, errors and installation boundaries.                       |
| css         | Computed GTK styling from public CSS APIs.                                                      |
| forms       | Controls, submission, validation, defaults and cleanup through `@gtkx/testing`.                 |
| gl          | Binding calls in a real GL context.                                                             |
| i18n        | Catalogs and React translation behavior through `@gtkx/testing`.                                |
| mcp         | Protocol requests, resources, tool routing and server lifecycle.                                |
| native      | Generated GNOME test bindings under ASan, with a leak check after every test.                   |
| navigation  | Navigation state, adaptive layouts and lifecycle through `@gtkx/testing`.                       |
| react       | Default element behaviors and reconciliation through `@gtkx/testing` in `packages/e2e`.         |
| runtime     | Runtime-exposed functions and process lifecycle.                                                |
| storybook   | Story composition, controls, actions and sessions through `@gtkx/testing`.                      |
| testing     | Rendering, queries, input, assertions, waiting and isolation.                                   |
| utils       | GTKX-owned utility behavior through focused unit tests.                                         |
| vitest      | Real fixture runs, worker preloads, isolation and teardown.                                     |

Prefer one clear scenario for each distinct contract. Consolidate historical bug cases into that coverage instead of growing a separate regression suite. Upstream libraries own their generic algorithms; GTKX tests cover how GTKX integrates with them. Test counts and file counts are not coverage goals.

Examples demonstrate application development; retain example tests only when they teach testing. Framework regression coverage belongs in package integration suites. The Storybook example demonstrates `composeStories`.

## CI verification and failure reproduction

Rely on the normal CI workflow for verification. CI runs the affected targets as parallel GitHub jobs: `build` with `typecheck`, `lint` with its sub-targets, `test` in separate jobs for the CLI, codegen and the remaining projects, `test-asan` with `e2e`, `typecheck`, `test` and `e2e` again [on Glitter](#on-glitter), the [Bun and Deno smoke run](#bun-and-deno), the [portable addon](#portable-addon), and the [packages and the Flatpak on Glitter](#packages-on-glitter). A manual CI dispatch runs all projects. CI also runs the current Rust advisory audit. The `verify` GitHub job reports the combined result as `Verify workspace`, the only check the `main` branch ruleset requires.

Package `test` targets run integration and unit tests. The `@gtkx/e2e:e2e` target runs the React suite, and `@gtkx/native:test-asan` runs the sanitized native suite. Native tests have no ordinary unsanitized test target. Nx prepares prerequisite builds and generated bindings and caches each suite.

When diagnosing a CI failure, reproduce the owning target and optionally pass a Vitest file filter through Nx:

```bash
pnpm exec nx run @gtkx/components:test -- tests/drop-down.test.tsx
```

Nx and Vitest run with their default concurrency.

### On Glitter

The `glitter` configuration of the `typecheck`, `test` and `e2e` targets turns on [`glitter`](/guide/configuration-and-codegen#gtk-from-glitter) in `gtkx.config.base.ts`, so the bindings come from Glitter's GIR files and the tests run on its GTK and libadwaita:

```bash
pnpm exec nx run @gtkx/components:typecheck:glitter
pnpm exec nx run @gtkx/components:test:glitter -- tests/drop-down.test.tsx
```

Glitter's GIR files correct annotations of GTK and libadwaita, so the same function can have another type there. Code must compile against both sets of bindings. A target that writes or compiles the bindings needs the `glitter` configuration too: without it, Nx can write the system's bindings over Glitter's, or reuse a result that it cached for the system's.

A package whose tests load GTK needs a `gtkx.config.ts` that uses the base configuration. Without one, its tests stay on the system's libraries, and the job fails: in CI, each test file records the GTK and libadwaita that its process has mapped, and the Glitter jobs reject any other copy. `@gtkx/runtime`, whose tests run without the Vitest plugin, passes that configuration to `resolveGlitterArgs` in its `vitest.config.ts` instead. The test job on Glitter leaves out the projects that do not use the base configuration. A test must pass on both copies of GTK.

## CI environment

CI uses Nx [affected](https://nx.dev/docs/features/ci-features/affected) to select the tasks whose inputs a change touches. Pull requests compare against their merge base, pushes against the last successful run on `main`, and merge queues against the previous merge-group commit. A change selects a task through the task's own inputs or the dependency outputs it reads, not through `dependsOn` alone. A target CI runs therefore also lists the inputs of each dependency whose outputs it does not read, as `@gtkx/website:typecheck` does for `typecheck-figures`. The Lint job lists the targets that `lint` depends on instead, because listing their inputs would select the root `lint`, and with it the root build, for every change.

On trusted checkouts every job runs inside the same Ubuntu 26.04 image built from `.github/ci/Dockerfile`, which also pins Node.js, Bun and Deno; Nx runs directly inside that image. The jobs run as the image's unprivileged user, whose UID matches the runner's so it owns the mounted workspace. The end-to-end and Flatpak jobs run as root because Bubblewrap needs to create nested namespaces, and the portable addon and package jobs because they start containers through the runner's Docker socket. Each job builds the prerequisites of its own targets. The CLI suite is divided between three jobs with Vitest's `--shard`, and each runs its test files one at a time: the development-session tests miss their deadlines when several files compete for a runner's four cores.

The `image` job creates the versioned GHCR image named by `CI_IMAGE` in `.github/workflows/ci.yml` if it does not exist, then resolves its digest for the other jobs. Published image tags are never overwritten. Bump the image version in `ci.yml` whenever the Dockerfile, its Node, Go, Bun or Deno pins, the root package manager pin, or either Rust toolchain changes. Bump it also when refreshing distribution packages.

The first publication creates a private GHCR package: make the `gtkx-ci` package public in its package settings, then rerun CI so the jobs can pull it. Image publication uses the repository's GitHub token and runs only for trusted checkouts. No separate registry credential is required.

Fork pull requests run the same jobs directly on Ubuntu 26.04 runners. The shared `.github/actions/setup-ci` action installs that fallback environment, selects Node.js from `engines.node` in the root `package.json`, and restores package and Rust caches. The Bun and Deno job also installs the versions the image pins with their official setup actions. The publishing workflow selects Node.js the same way. Runtime and native environment fingerprints are included in cache inputs so system library and toolchain changes invalidate the relevant tasks.

The native package's TypeScript project holds only `main.d.ts` and has no `tsc` build of its own, so the first dependent build or typecheck that reaches it writes its build info. It sets `emitDeclarationOnly` so that file is identical whichever task writes it; otherwise the typecheck tasks that hash it would miss the cache depending on task order.

Nx restores cached outputs with the modification times they had when they were cached. `tsc --build` skips a project whose build info is newer than its inputs and the declarations of the projects it references, so after a restore it can pass a project without checking it against the restored declarations. Package `build` targets therefore compile `tsconfig.lib.json` with `tsc -p`, which compares file contents with those recorded in the build info, and `typecheck` targets delete the build info of the project's test or application configuration before `tsc --build` checks it.

Typed Oxlint and scoped ESLint checks depend on built package declarations. Their cache inputs include dependent declarations and the lockfile; the shared compiler-version input also invalidates tasks when the native TypeScript compiler changes.

Nx's standard TypeScript, Oxlint, ESLint, and Vitest plugins infer package targets. Other project commands run directly and declare their dependencies and cache outputs in `project.json`.

The `Lint` job also checks release plans on pull requests and runs the Rust advisory audit. Publication, Pages deployment, and release management remain in their own GitHub Actions workflows.

## Native fixtures and sanitizers

The native integration suite generates bindings from a pinned checkout of GNOME's `gobject-introspection-tests`. `GIMarshallingTests` supplies marshalling cases; `Regress` supplies general binding cases. Exercise the generated APIs with inputs and assertions appropriate to their upstream contracts, including ownership, callbacks, containers, fields, properties, signals and vfuncs. Signals are asserted through their generated emitters and listeners, including zero, one and multiple listeners for transferred arguments.

A complete `@gtkx/native:test-asan` run collects V8 execution coverage of both generated namespaces. The gate rejects untested APIs and obsolete exclusions. Filtered runs support diagnosis without enforcing whole-suite coverage. The checked-in `packages/e2e/tests/native/coverage-inventory.json` records the coverage summary, the audit of each namespace's upstream surface, and the precise exclusions.

After reviewing a deliberate API or suite change, refresh the summary from a complete run:

```bash
pnpm exec nx run @gtkx/native:test-asan --skip-nx-cache
pnpm exec tsx packages/e2e/tests/helpers/native-fixtures-coverage.ts --write
```

The first command reports a stale inventory after the tests pass if its summary needs updating. Detailed API-to-suite execution evidence is written to `build/native-tests/coverage/inventory.json`. Coverage establishes which generated wrappers ran; assertions and sanitizers establish their behavior.

The same run records the shape of every value the suite marshals, such as `vfunc.out glist<boxed> full`, and the inventory lists them under `shapes`. The gate fails when a listed shape is no longer exercised, when a kind and transfer the code generator's descriptor builders can emit is not passed to C or to JavaScript by any case, or when a documented exclusion is exercised. Cover a new shape with a case in the `shape-matrix` suites, or document why no case can reach it in `packages/e2e/tests/helpers/native-fixtures-shapes.ts`.

LeakSanitizer cannot report a GObject or a fundamental, such as a variant or a param spec, while a JavaScript wrapper still points at it. The gate therefore also fails when a shape that has one is marshalled only by tests that never check its release. Await `expectReleased` from `packages/e2e/tests/native/helpers/memory.ts`, or `expectFixtureReleased` in the `shape-matrix` suites, after the case marshals the value. Document a shape that no case can check in `releaseExclusions`.

Most native cases use the upstream GNOME fixtures. Local C fixtures in `packages/e2e/tests/native/fixtures` cover pointer and callback ownership and Cairo path conversion. Their tests compile these fixtures into temporary shared libraries. Observable runtime behavior such as keep-alive, quit and logging belongs in the runtime suite, using TypeScript child processes where process isolation is necessary. Scheduler, keep-alive and foreign-thread cases run on both runloop backends: the Node-API one runs under Node with a preload built from [`hide-libuv.c`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/tools/hide-libuv.c), which hides Node's libuv the way Deno lacks it.

The fixture preparation target downloads and builds the pinned upstream source and generates bindings:

```bash
pnpm nx run @gtkx/e2e:_test:fixtures
```

The first run needs network access and builds the upstream fixtures with their Cairo cases enabled. Outputs are under `build/native-tests`; Nx caches compilation and generated bindings. Preserve the pinned revision when reproducing a failure.

Both the Rust addon and upstream C libraries are instrumented. Before the suite starts, an isolated TypeScript canary deliberately leaves an allocation unowned; the shared per-test hook must reject it.

ASan uses the nightly Rust toolchain pinned in `packages/native/tools/rust-toolchain.toml` and the system `libasan` runtime. The instrumented addon is separate from the ordinary build, under `packages/native/build/asan`. The launcher selects it with a preload before the test worker loads GTKX. The addon is a release build with debug assertions on, so the suite also fails on what glib-rs checks only in debug builds, such as borrowing an object that has no reference left.

Native test setup requires ASan and exposed garbage collection. After each test it drains pending cleanup and collects garbage before calling LeakSanitizer. Test-specific teardown must release retained references first. Cases in one process run sequentially so allocations and cleanup are attributable to the active test. Sanitizer errors and leak reports fail the suite; an absent sanitizer must not pass unnoticed.

Review leak suppressions narrowly. Some upstream signal emitters leak their original argument storage even without listeners; their exact allocation stacks are suppressed and documented in `lsan.supp`. Reachable objects can still be retained incorrectly, so assertions about observable ownership or finalization are still needed where the upstream fixtures expose them.

## Native UI integration

`@gtkx/vitest` gives each test worker a private Wayland compositor, runtime directory and D-Bus session. Worker teardown releases these resources during normal shutdown. Subsequent Vitest, dev or Storybook startup, or [`gtkx cleanup`](/guide/cli#gtkx-cleanup), reclaims stale sessions left by interrupted runs. Package suites merge the shared source-resolution configuration, which resolves workspace TypeScript, inlines GTKX dependencies and keys Vitest's module cache by the generated bindings in use. It also turns off Node.js's compile cache for the processes that tests start, whose temporary projects would otherwise fill yours.

Importing `@gtkx/testing` registers its matchers and per-test cleanup through Vitest's global hooks, which `@gtkx/vitest` enables.

Package suites use `@gtkx/vitest` directly. The React integration suite and the Storybook example, the only example with tests, use `@gtkx/cli/vitest-plugin`, which adds application transformations such as settings schemas, assets and custom elements. The tutorial application is outside the workspace and runs its tests from its own directory.

## Consumer and packaging checks

The CLI suite creates temporary projects and exercises development, builds, and deployment through the command parser. A project that generates its own bindings gets copies of the built workspace packages in pnpm's isolated layout, so they resolve its bindings as an installed project's packages do, and its development sessions run its own copy of the CLI. A project with `codegen: false` links the workspace packages and shares the workspace's bindings with the development runner; tests use it unless they are about generation or need a project's own bindings. Neither validates installation from a registry. The codegen suite likewise checks generated imports in temporary consumers of the workspace packages.

### Portable addon

The published native addon must load wherever Node.js does, on glibc 2.28 or later. `@gtkx/native:build-portable` builds it with napi-rs's cross toolchain and links it against the GLib of [Glitter](https://github.com/gtkx-org/glitter), GTKX's own build of GTK, which the installed `@gtkx/glitter` has. The `smoke-portable` target loads the result in an AlmaLinux 8 container and needs Docker or Podman's `docker` command:

```bash
pnpm exec nx run @gtkx/native:smoke-portable
```

The publication build also refuses an addon that needs a newer glibc.

### Packages on Glitter

Two targets package `examples/hello-world` with `gtkx.packages.config.ts`, which turns on `glitter`, and start the result. The app must open its window, and its process must have mapped only the GTK and libadwaita that the package includes.

- `smoke-packages` installs the deb on Debian 13 and the rpm on Fedora 44, in clean containers that must still have no GTK 4 or libadwaita afterwards. It then removes the deb and libatomic, which the AppImage includes, and starts the AppImage on the other libraries that the deb depended on. It needs Docker or Podman's `docker` command.
- `smoke-flatpak` installs the prebuilt Flatpak for the current user, starts it in a private headless display, updates it while it runs and uninstalls it. After the update, `relaunch()` must start the new version. It needs `flatpak` and `flatpak-builder`, and downloads the GNOME runtime and SDK if they are missing.

```bash
pnpm exec nx run hello-world:smoke-packages
pnpm exec nx run hello-world:smoke-flatpak
```

Both work on a copy of the example that `pnpm deploy` installs outside the workspace, with the GTKX packages as they are published and the portable addon. The copy generates its own bindings, because those of the workspace open GtkSourceView and WebKit, which need the distribution's GTK.

CI runs these targets only when the example, their scripts, `packages/cli/src/deploy` or the Glitter version changes. Add to their `inputs` what else should start them.

### Bun and Deno

The `hello-world:smoke-bun-deno` target builds the example and runs [`scripts/smoke-bun-deno.ts`](https://github.com/gtkx-org/gtkx/blob/main/scripts/smoke-bun-deno.ts) in a private headless display, once with Bun and once with Deno. On each runtime a GLib check must dispatch two idle sources, running the microtasks the first queues before the second, and a timeout source, then an idle that a JavaScript timer attaches while GLib waits. It must then run an idle source while a timeout above idle priority calls JavaScript and a JavaScript task keeps the event loop busy, dispatch that timeout on most turns of the busy task once the idle source is gone, and exit on its own with status 0. The built app must open its window, exit with status 0 once the compositor closes it, and end on `SIGTERM`; the same app built with `gtkx.untouched-environment.config.ts`, which turns on `future.v3UntouchedEnvironment`, must open its window too, and so must the one built with `gtkx.glitter.config.ts`, which turns on `glitter`, on the GTK and libadwaita in its output. `src/asset-check.tsx`, built on its own with and without that config, must report that GTK finds the example's application icon and a font it imports with `?font`. `src/fork-check.ts`, built on its own, must print the reply of a child process it forks, which the build bundled and which imports GTKX itself. `src/relaunch-check.tsx`, built on its own, must open its window again after it calls `relaunch`. On Deno, the runtime suite's `last-holder.ts` fixture, built on its own, must see the connections that nothing holds close while it is idle. CI runs it in its own job with the Bun and Deno versions pinned in the CI image. No other target needs Bun or Deno; to run the smoke locally, put both on `PATH`:

```bash
pnpm exec nx run hello-world:smoke-bun-deno
```

The `tutorial/` application consumes registry packages outside the workspace. Run its typecheck and application tests from that directory when validating a published release. For package-resolution or publication changes, also verify an ordinary project using the packaged artifacts; a workspace build alone cannot establish that those artifacts install and run correctly.

## Benchmarks

[CodSpeed](https://codspeed.io/gtkx-org/gtkx) compares the benchmarks in `packages/e2e/bench` with `main` and reports changes on the pull request.

- `bench/simulation` runs on every pull request that affects it, on a simulated CPU. Put a benchmark here when the work is synchronous JavaScript and native calls.
- `bench/walltime` measures elapsed time, and runs on a paid runner after a merge to `main`. Put a benchmark here when it needs real frames, or V8's optimizing compiler, which the simulated CPU runs without. Add the `benchmark` label before you push to run it on a pull request.

Each benchmark answers one question. Build its inputs outside the measured function, undo its effects in `beforeEach` or `afterEach`, and keep its name, because CodSpeed's history follows the file path and the name. Run them all with `pnpm exec nx run @gtkx/e2e:bench`; results from a shared machine show only large differences.

## Other checks

Lint includes formatting, unused-code checks, workflow checks, rustfmt and Clippy, and checks that `npm ci` accepts the tutorial's lockfile. The root Vitest suite covers release tooling, native artifact restoration and the CI environment hash.

CI builds the website for documentation changes. Inspect affected pages when changing layout or navigation. For a visible widget or application change, run the affected example and inspect its live widget tree, interactions and screenshots.

To diagnose a failure, reproduce it with the owning suite's configuration. Check prerequisites first when no test starts: native build, GIR discovery, fixture compilation, generated bindings, compositor and session bus. The testing guide's [debugging helpers](/guide/testing#assertions-and-debugging) explain UI assertions. The live application also exposes inspection through [MCP](/guide/mcp).
