---
title: "CLI"
description: "The gtkx commands and their options, with links to the guides that use them."
---

# CLI

`@gtkx/cli` installs the `gtkx` command. Scaffolded projects call it from their package scripts, so `npm run dev` runs `gtkx dev`. Outside a script, run it from the project with `npx gtkx <command>`.

`gtkx --help` lists the commands, `gtkx <command> --help` lists a command's options, and `gtkx --version` prints the installed version.

<!--@include: @/.vitepress/cli/gtkx.md-->

Boolean options also take a `--no-` form, as in `--no-read-only`. Only `gtkx dev` and `gtkx storybook` pass arguments to the application; put them after `--`, as described in [Application arguments](#application-arguments).

<span id="selecting-another-configuration"></span>`gtkx dev`, `gtkx codegen`, `gtkx build`, `gtkx deploy` and `gtkx storybook` accept `--config` to read another configuration file:

```bash
npx gtkx dev --config gtkx.enterprise.config.ts
npx gtkx build --config gtkx.enterprise.config.ts
```

For tests, pass the same path as `gtkx({ configFile: "gtkx.enterprise.config.ts" })` in `vitest.config.ts`.

## `gtkx create`

Creates a project. `npm create gtkx` runs the same scaffolder; [Add an app](/guide/workspaces#add-an-app) covers `gtkx create` in a workspace. For an interactive first project, follow [Getting Started](/guide/getting-started). <span id="existing-directories"></span>To create a project from a script, pass the directory and `--yes`:

```bash
npm create gtkx@latest -- my-app --yes --application-id com.example.MyApp \
    --display-name "My App"
```

<!--@include: @/.vitepress/cli/gtkx-create.md-->

The new project depends on the major versions that this GTKX release supports, not on the newest ones. When a later release supports a new major version of React, Vitest, Vite or TypeScript, run [`gtkx upgrade`](#gtkx-upgrade) before you move those packages.

### Release-age gates

So that a project created on the day of a GTKX release still installs it, the scaffold exempts GTKX's own packages, `@gtkx/*` and `create-gtkx`, which `@gtkx/cli` depends on, from the package manager's release-age gate in the configuration it writes. Every other dependency keeps the gate.

[Troubleshooting](/guide/troubleshooting#the-create-command-finds-no-version) shows how to run a new release past the gate.

## `gtkx dev`

Runs the app from source and watches the project. Fast Refresh applies most edits to the open window. See [the dev loop](/guide/getting-started#the-dev-loop), [Headless sessions](#headless-sessions) for `--headless`, [Breakpoints](#breakpoints) for debugging, and [React DevTools](/guide/react-devtools) for `--devtools`.

<!--@include: @/.vitepress/cli/gtkx-dev.md-->

### Application arguments

During development, `gtkx dev` passes the arguments after `--` to the application, so `gtkx dev -- notes.txt` starts an app with `HANDLES_OPEN` on that file. When the launch ends, the command exits with the status the app exits with. pnpm and Yarn 2 or newer pass `--` on to the `dev` script, as in `pnpm dev -- notes.txt`; npm removes the first `--`, so write `npm run dev -- -- notes.txt`.

### Headless sessions

`gtkx dev --headless` runs the app in the same environment as a [test worker](/guide/testing#test-environment), with its own display, session bus and settings. The app keeps the settings it changes when it starts again, and they are gone when the session stops. GTK's rendering and debug variables still apply, as in `GSK_RENDERER=gl gtkx dev --headless`. Pass `--size` for another display size:

```bash
npx gtkx dev --headless --size 1280x720
```

Use Ctrl+C to stop the session and release its display.

### Breakpoints

VS Code's debugger follows the processes that `gtkx dev` and Vitest start, so it stops at breakpoints in the app's source. Add these configurations and start one from **Run and Debug**:

```json [.vscode/launch.json]
{
    "version": "0.2.0",
    "configurations": [
        {
            "name": "gtkx dev",
            "type": "node",
            "request": "launch",
            "runtimeExecutable": "npm",
            "runtimeArgs": ["run", "dev"],
            "console": "integratedTerminal"
        },
        {
            "name": "Current test file",
            "type": "node",
            "request": "launch",
            "runtimeExecutable": "npx",
            "runtimeArgs": [
                "vitest",
                "run",
                "--test-timeout=0",
                "${file}"
            ],
            "console": "integratedTerminal"
        }
    ]
}
```

Breakpoints still apply after a Fast Refresh and after `gtkx dev` restarts the app. Without `--test-timeout=0`, a test fails when you pause it for longer than its timeout.

To use another debugger, such as Chrome's at `chrome://inspect`, open the inspector of the running app with `SIGUSR1`. It listens on port 9229 until the app restarts. An app that uses WebKit [needs another setting](/guide/troubleshooting#attaching-a-debugger-ends-an-app-that-uses-webkit) first.

```bash
pkill -USR1 -f gtkx-dev-runner
```

`NODE_OPTIONS=--inspect` does not work here: it gives the port to `npx` or `npm`, which does not run the app. For tests, let Vitest open the inspector and wait for the debugger:

```bash
npx vitest run --inspect-brk --no-file-parallelism --test-timeout=0
```

## `gtkx build`

Bundles the app for production into `dist/bundle.mjs`. See [Production build output](/guide/deploying#production-build-output).

In a project without an `applicationId`, such as a [component library](/guide/workspaces#component-libraries), it builds the library instead and takes no entry file.

<!--@include: @/.vitepress/cli/gtkx-build.md-->

## `gtkx deploy`

Builds the app and packages it for distribution. See [Deploying](/guide/deploying).

<!--@include: @/.vitepress/cli/gtkx-deploy.md-->

## `gtkx codegen`

Generates the project's bindings, translation catalogs and TypeScript declarations. See [Generated bindings](/guide/configuration-and-codegen#generated-bindings).

<!--@include: @/.vitepress/cli/gtkx-codegen.md-->

### Generated files

`gtkx codegen` writes these files, which the scaffold's `.gitignore` leaves out of the repository:

| Path                                                 | Content                                                                     |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| `node_modules/.gtkx/`                                | The bindings and the types of translations and imported schemas             |
| `node_modules/@gtkx/gi` and `node_modules/@gtkx/jsx` | Links to the bindings                                                       |
| `.gtkx/reference/`                                   | The [element reference for coding agents](/guide/mcp#what-agents-are-given) |
| `*.d.xml.ts`                                         | The types of the [GSettings schema](/guide/settings) beside each file       |

It also updates files that you commit: the [catalogs](/guide/internationalization#create-a-catalog) in `po/`, and GTKX's section of `AGENTS.md` and `CLAUDE.md`.

In a [workspace](/guide/workspaces#shared-bindings), the bindings are in the `node_modules/.gtkx/` of the root, and the `node_modules/.gtkx/` of each package only links to them. They depend on the `gtkx.config.ts` of every package. To cache them with a task runner, cache the files of the root and of the package, and run the task again when any of those configurations changes. With [Turborepo](https://turborepo.com):

```json [turbo.json]
{
    "globalDependencies": ["**/gtkx.config.ts"],
    "tasks": {
        "codegen": {
            "outputs": [
                "$TURBO_ROOT$/node_modules/.gtkx/**",
                "$TURBO_ROOT$/node_modules/@gtkx/{gi,jsx}",
                "node_modules/.gtkx/**",
                "node_modules/@gtkx/{gi,jsx}",
                ".gtkx/reference/**",
                "**/*.d.xml.ts"
            ]
        }
    }
}
```

## `gtkx docs`

Writes Markdown reference pages for the JSX elements of the libraries in `gtkx.config.ts`. See [Element reference](/guide/jsx-elements#element-reference).

<!--@include: @/.vitepress/cli/gtkx-docs.md-->

## `gtkx storybook`

Opens the native Storybook explorer for the project's stories, with hot reload. See [Storybook](/guide/storybook).

<!--@include: @/.vitepress/cli/gtkx-storybook.md-->

## `gtkx mcp`

Runs the MCP server that exposes the running app and the generated API reference to an agent. MCP clients start it. See [App Inspection (MCP)](/guide/mcp), and [`mcp.tools`](/reference/@gtkx/config/index/type-aliases/McpOptions#tools) for the patterns of `--tools`.

<!--@include: @/.vitepress/cli/gtkx-mcp.md-->

### `gtkx mcp init`

Adds the `gtkx` server to an MCP client's project configuration file. See [Setup](/guide/mcp#setup).

<!--@include: @/.vitepress/cli/gtkx-mcp-init.md-->

## `gtkx upgrade`

<span id="new-releases"></span>Moves every GTKX package in the project or its workspace to one version and installs it. See [Updating GTKX](/guide/updating).

<!--@include: @/.vitepress/cli/gtkx-upgrade.md-->

## `gtkx cleanup`

Removes headless runtime directories left by interrupted runs, and the compile cache of the `gtkx` command, which the next run writes again. They belong to your user account rather than a project. See [Headless sessions](#headless-sessions).

<!--@include: @/.vitepress/cli/gtkx-cleanup.md-->
