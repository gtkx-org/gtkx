---
title: "CLI"
description: "The gtkx commands and their options, with links to the guides that use them."
---

# CLI

`@gtkx/cli` installs the `gtkx` command. Scaffolded projects call it from their package scripts, so `npm run dev` runs `gtkx dev`. Outside a script, run it from the project with `npx gtkx <command>`.

`gtkx --help` lists the commands, `gtkx <command> --help` lists a command's options, and `gtkx --version` prints the installed version.

A command stops with an error on an option it does not define. Boolean options also take a `--no-` form, as in `--no-read-only`. Only `gtkx dev` and `gtkx storybook` pass arguments to the application; put them after `--`, as described in [Application arguments](#application-arguments).

<span id="selecting-another-configuration"></span>`gtkx dev`, `gtkx codegen`, `gtkx build`, `gtkx deploy` and `gtkx storybook` accept `--config` to read another configuration file:

```bash
gtkx dev --config gtkx.enterprise.config.ts
gtkx build --config gtkx.enterprise.config.ts
```

The path is relative to the project root selected by `--cwd` and must stay inside it. For tests, pass the same path as `gtkx({ configFile: "gtkx.enterprise.config.ts" })` in `vitest.config.ts`.

## `gtkx create`

Creates a project. `npm create gtkx` runs the same scaffolder, and `gtkx create` runs it from a directory that already has `@gtkx/cli` installed, such as a workspace gaining another app; [Add an app](/guide/workspaces#add-an-app) covers that case. For an interactive first project, follow [Getting Started](/guide/getting-started). To create a project from a script, pass the directory and `--yes`:

```bash
npm create gtkx@latest -- my-app --yes --application-id com.example.MyApp \
    --display-name "My App"
```

| Option                    | Default without prompts                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<directory>`             | Required. A name or a path, such as `apps/my-app` or `~/Projects/my-app`.                                                                                                     |
| `--application-id`        | Derived from the directory: `my-app` gets `com.myapp.app`.                                                                                                                    |
| `--display-name`          | Derived from the directory: `my-app` gets My App.                                                                                                                             |
| `-p`, `--package-manager` | `pnpm`, `npm` or `yarn`. Detected from a `packageManager` field or lockfile in the current directory or a parent, then from the command running the scaffold, otherwise pnpm. |
| `--no-typescript`         | TypeScript. Pass it for a JavaScript project.                                                                                                                                 |
| `--no-vitest`             | The Vitest setup is included. Pass it to leave it out.                                                                                                                        |
| `-y`, `--yes`             | Prompts for every option not passed. Without a terminal, as in CI, the command never prompts.                                                                                 |
| `-f`, `--overwrite`       | Refuses a directory that is not empty. See [Existing directories](#existing-directories).                                                                                     |
| `--skip-install`          | Installs dependencies. With it, run your package manager's install command in the project afterward.                                                                          |

`npm create gtkx@latest -- --help` prints every option. The package name is the directory name, lowercased, without accents and with other characters replaced by hyphens when the name is not a valid npm package name, so `Unit Converter` becomes `unit-converter`. The new project depends on the major versions this GTKX release supports, not the newest ones: React, `@types/react` and Vitest within GTKX's peer ranges, the Vite range `@gtkx/cli` depends on, TypeScript 6 and the `@types/node` major of the oldest supported Node.js; when a later release supports a new major, run `gtkx upgrade` before moving those packages. With Yarn 2 or newer, the new `package.json` pins the installing Yarn release in its `packageManager` field, so Corepack runs that release on every machine, except in an app inside a Yarn workspace, whose root owns the pin.

### Existing directories

Without prompts, a directory that holds anything other than `.git` stops the command before it changes anything, and the error lists the scaffold files it would replace. `--overwrite` replaces those files and leaves every other file in place. Interactive runs ask before replacing them. The command refuses a destination reached through a symbolic link.

The package manager's own settings are added to rather than replaced. A `packageManager` field naming the chosen package manager stays in the new `package.json`, so the project keeps its pinned version.

The scaffold initializes a Git repository with an initial commit only in a new or empty directory outside an existing repository.

### Release-age gates

So that a project created on the day of a GTKX release still installs it, the scaffold exempts GTKX's own packages, `@gtkx/*` and `create-gtkx`, which `@gtkx/cli` depends on, from the package manager's release-age gate in the configuration it writes. Every other dependency keeps the gate.

::: code-group

```yaml [.yarnrc.yml]
npmPreapprovedPackages:
    - "@gtkx/*"
    - create-gtkx
```

```yaml [pnpm-workspace.yaml]
minimumReleaseAgeExclude:
    - "@gtkx/*"
    - create-gtkx
```

```ini [.npmrc]
min-release-age-exclude[]=@gtkx/*
min-release-age-exclude[]=create-gtkx
```

:::

[Troubleshooting](/guide/troubleshooting#the-create-command-finds-no-version) lists the package managers that gate by default and the Yarn releases that get the setting.

## `gtkx dev`

Runs the app from source and watches the project. Fast Refresh applies most edits to the open window. See [the dev loop](/guide/getting-started#the-dev-loop).

```bash
gtkx dev [entry] [options] [-- application arguments]
```

| Option            | Default                                            | Description                                                                                                               |
| ----------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `[entry]`         | The first of `src/index.tsx`, `.jsx`, `.ts`, `.js` | Application entry module                                                                                                  |
| `--cwd <dir>`     | Current directory                                  | Project root                                                                                                              |
| `--config <file>` | `gtkx.config.*`                                    | Configuration file, relative to the project root. See [Selecting another configuration](#selecting-another-configuration) |
| `--headless`      | `false`                                            | Run on an isolated headless Wayland display. See [Headless sessions](#headless-sessions)                                  |
| `--size <WxH>`    | `1024x768`                                         | Headless display size, such as `1280x720`. Requires `--headless`                                                          |
| `--devtools`      | `false`                                            | Connect the app to the standalone React DevTools. See [React DevTools](/guide/react-devtools)                             |

### Application arguments

During development, `gtkx dev` passes the arguments after `--` to the application, so `gtkx dev -- notes.txt` starts an app with `HANDLES_OPEN` on that file. pnpm and Yarn 2 or newer pass `--` on to the `dev` script, as in `pnpm dev -- notes.txt`; npm removes the first `--`, so write `npm run dev -- -- notes.txt`. An option before `--` must be one `gtkx dev` defines: `gtkx dev --verbose` stops with an error naming `--verbose` rather than starting the app, so application options always go after `--`.

### Headless sessions

`gtkx dev --headless` runs the app in the same environment as a [test worker](/guide/testing#test-environment), with its own display, session bus and in-memory settings, so settings changed in the session are gone when it stops. GTK's rendering and debug variables are the exception: a `GSK_RENDERER`, `GSK_DEBUG`, `GDK_DEBUG`, `GDK_DISABLE` or `GTK_DEBUG` set in the shell replaces GTKX's value, as in `GSK_RENDERER=gl gtkx dev --headless`. Pass `--size` for another display size:

```bash
gtkx dev --headless --size 1280x720
```

Use Ctrl+C to stop the session and release its display. Later development or test runs reclaim sessions left by interrupted runs; [`gtkx cleanup --dry-run`](#gtkx-cleanup) lists them and `gtkx cleanup` removes them.

### New releases

Once a day, after the app has started, `gtkx dev` asks the registry whether a newer GTKX release is available. When there is one, it names that release and [`gtkx upgrade`](#gtkx-upgrade), which moves the project to it. Set [`updateNotifier: false`](/reference/@gtkx/config/index/type-aliases/Config#updatenotifier) in `gtkx.config.ts` to turn the check off.

## `gtkx build`

Bundles the app for production into `dist/bundle.mjs`. See [Production build output](/guide/deploying#production-build-output).

```bash
gtkx build [entry] [options]
```

| Option            | Default                                            | Description                                              |
| ----------------- | -------------------------------------------------- | -------------------------------------------------------- |
| `[entry]`         | The first of `src/index.tsx`, `.jsx`, `.ts`, `.js` | Application entry module                                 |
| `--cwd <dir>`     | Current directory                                  | Project root                                             |
| `--config <file>` | `gtkx.config.*`                                    | Configuration file, relative to the project root         |
| `--out <dir>`     | `dist`                                             | Output directory below the project root, outside `.gtkx` |

For `--out`, choose a directory below the project root that is empty or contains an earlier GTKX build, and add it to `.gitignore`, which scaffolded projects set up only for `dist/` and `build/`. GTKX rejects unrelated files, symlinked paths, output inside `.gtkx`, which it reserves for generated files, output nested inside another build, and output inside the deploy output directory (`build/` unless `deploy.outDir` says otherwise), which every deployment replaces. The bundle also runs on Bun and Deno; see [Advanced Packaging](/guide/advanced-packaging#run-with-bun-or-deno).

## `gtkx deploy`

Builds the app and packages it for distribution. See [Deploying](/guide/deploying).

```bash
gtkx deploy [entry] [options]
```

| Option              | Default                                            | Description                                                                                                                          |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `[entry]`           | The first of `src/index.tsx`, `.jsx`, `.ts`, `.js` | Application entry module                                                                                                             |
| `--cwd <dir>`       | Current directory                                  | Project root                                                                                                                         |
| `--config <file>`   | `gtkx.config.*`                                    | Configuration file, relative to the project root                                                                                     |
| `--target <list>`   | `deploy.targets`, otherwise `flatpak`              | Comma-separated package formats: `appimage`, `deb`, `flatpak`, `rpm`                                                                 |
| `--arch <list>`     | `deploy.architectures`, otherwise the host         | Comma-separated architectures: `arm64`, `x64`                                                                                        |
| `--out <dir>`       | `deploy.outDir`, otherwise `build`                 | Deployment directory below the project root, outside `.gtkx`                                                                         |
| `--print-manifests` | `false`                                            | Write the generated manifests and metadata, then stop without packaging                                                              |
| `--skip-build`      | `false`                                            | Package the existing `dist/` instead of building. Rejects a bundle created with another config file or different production settings |

Packages are written to `build/out`. Manifests and staged files are under `build/<arch>/`. `deploy.outDir: "packages"` or `gtkx deploy --out packages` changes this deployment directory to `packages`, with finished artifacts in `packages/out`. Each deployment replaces its managed output directory. Choose an empty directory or an earlier GTKX deploy directory below the project root, outside `dist/`; symlinked output paths and unrelated files are rejected.

## `gtkx codegen`

Generates the project's bindings, translation catalogs and TypeScript declarations. `gtkx dev`, `gtkx build` and the Vitest plugin also generate them when they are missing or out of date. See [Generated bindings](/guide/configuration-and-codegen#generated-bindings).

```bash
gtkx codegen [options]
```

| Option                | Default           | Description                                                                          |
| --------------------- | ----------------- | ------------------------------------------------------------------------------------ |
| `--cwd <dir>`         | Current directory | Project root                                                                         |
| `--config <file>`     | `gtkx.config.*`   | Configuration file, relative to the project root                                     |
| `--force`             | `false`           | Delete the generated store and regenerate it, for example to recover a corrupted one |
| `--lock-timeout <ms>` | `600000`          | Longest wait for each generated-store lock, in milliseconds                          |

## `gtkx docs`

Writes Markdown reference pages for the JSX elements of the libraries in `gtkx.config.ts`. See [Element reference](/guide/jsx-elements#element-reference).

```bash
gtkx docs [options]
```

| Option               | Default           | Description                                                                                  |
| -------------------- | ----------------- | -------------------------------------------------------------------------------------------- |
| `--cwd <dir>`        | Current directory | Project root                                                                                 |
| `--out <dir>`        | `docs/reference`  | Output directory below the project root. It must be empty or hold an earlier `gtkx docs` run |
| `--base-path <path>` | `/reference`      | URL base path of the links between the generated pages                                       |
| `--force`            | `false`           | Regenerate even when the pages are up to date                                                |

## `gtkx storybook`

Opens the native Storybook explorer for the project's stories, with hot reload. See [Storybook](/guide/storybook).

```bash
gtkx storybook [options] [-- application arguments]
```

| Option                      | Default             | Description                                            |
| --------------------------- | ------------------- | ------------------------------------------------------ |
| `--cwd <dir>`               | Current directory   | Project root                                           |
| `--config <file>`           | `gtkx.config.*`     | Configuration file, relative to the project root       |
| `--storybook-config <file>` | `.storybook/main.*` | Story configuration file, relative to the project root |
| `--headless`                | `false`             | Run on an isolated headless Wayland display            |
| `--size <WxH>`              | `1024x768`          | Headless display size. Requires `--headless`           |

## `gtkx mcp`

Runs the MCP server that exposes the running app and the generated API reference to an agent. MCP clients start it. See [App Inspection (MCP)](/guide/mcp).

```bash
gtkx mcp [options]
```

| Option           | Default                    | Description                                                                                                 |
| ---------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `--cwd <dir>`    | Current directory          | Project root                                                                                                |
| `--tools <list>` | `mcp.tools`, otherwise all | Comma-separated tool name patterns. See [Choose the available tools](/guide/mcp#choose-the-available-tools) |
| `--read-only`    | `mcp.readOnly`             | Register only the tools that read state, leaving out the ones that drive the app                            |

### `gtkx mcp init`

Adds the `gtkx` server to an MCP client's project configuration file. See [Setup](/guide/mcp#setup).

```bash
gtkx mcp init --client <name> [options]
```

| Option            | Default           | Description                                                                  |
| ----------------- | ----------------- | ---------------------------------------------------------------------------- |
| `--client <name>` | Required          | The client to configure: `claude`, `cursor`, `vscode`, `opencode` or `codex` |
| `--cwd <dir>`     | Current directory | Project root                                                                 |

The command adds a `gtkx` entry to the client's project configuration file, replacing an older one and keeping the file's other entries and indentation. When it cannot edit the file safely, such as a JSON file with comments or a Codex file that already declares `gtkx` as an inline table, it leaves the file unchanged and prints the entry to add. For Codex it writes a `[mcp_servers.gtkx]` table to `.codex/config.toml`, which Codex reads only in a [trusted project](https://developers.openai.com/codex/mcp).

## `gtkx upgrade`

Moves every GTKX package in the project or its workspace to one version and installs it. See [Updating GTKX](/guide/updating).

```bash
gtkx upgrade [version] [options]
```

| Option        | Default                                                                                                                                        | Description                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `[version]`   | The newest release on the project's dist-tag; on a prerelease, the stable release once it is newer than the newest prerelease on that dist-tag | Version or dist-tag to move to, no older than the installed release |
| `--cwd <dir>` | Current directory                                                                                                                              | Project root                                                        |

## `gtkx cleanup`

Removes headless runtime directories and compile caches left by interrupted runs. They belong to your user account rather than a project, so the command ignores `--cwd`. See [Headless sessions](#headless-sessions).

```bash
gtkx cleanup [options]
```

| Option      | Default | Description                                      |
| ----------- | ------- | ------------------------------------------------ |
| `--dry-run` | `false` | List the stale directories without removing them |
