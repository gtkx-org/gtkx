---
title: "App Inspection (MCP)"
description: "Inspect a running GTKX app and look up its generated bindings from your coding agent."
---

# App Inspection (MCP)

`@gtkx/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io/docs/learn/server-concepts) server that connects a coding agent to your running GTKX app. The agent can inspect widgets, interact with the window, take screenshots, and look up the exact bindings generated for your project.

## Setup

Install the server and the testing package its widget tools use. Scaffolded projects include both.

::: code-group

```bash [npm]
npm install -D @gtkx/mcp @gtkx/testing
```

```bash [pnpm]
pnpm add -D @gtkx/mcp @gtkx/testing
```

```bash [yarn]
yarn add -D @gtkx/mcp @gtkx/testing
```

:::

From the project root, register the server with your client through [`gtkx mcp init`](/guide/cli#gtkx-mcp-init). A scaffolded project already has the Claude configuration.

```bash
npx gtkx mcp init --client claude
```

### Other clients

Configure a stdio server that runs `npx --no gtkx mcp`. Clients start servers without a terminal, where plain `npx` would install and run an unrelated `gtkx` package from the npm registry when `@gtkx/cli` is missing; `--no` makes it fail instead.

Start the server in the app's directory, where it reads the configuration and the generated bindings. In a monorepo, see [Add an app](/guide/workspaces#add-an-app).

### Start the app

```bash
npx gtkx dev
```

The app connects automatically, and either side can start first. The connection exists only during development; production builds exclude it. For a session without a display, run [`npx gtkx dev --headless`](/guide/cli#gtkx-dev) and stop it with Ctrl+C. See [Headless sessions](/guide/cli#headless-sessions) for display options.

## Inspect and verify changes

Ask the agent to inspect the running app before changing it, then verify the result after Fast Refresh updates the window. A useful sequence is:

1. Find a widget by its role, accessible name, or text with `gtkx_query_widgets`.
2. Read its properties or subtree when more context is needed.
3. Click, type, drag, or press keys through the interaction tools.
4. Take a screenshot to check the rendered result.

In a [headless session](/guide/cli#headless-sessions), the agent can also capture the whole display, with popovers, menus and other windows in place. Install [grim](https://gitlab.freedesktop.org/emersion/grim) for that.

### Tools

| Tool                    | Read-only | Use                                                                    |
| ----------------------- | --------- | ---------------------------------------------------------------------- |
| `gtkx_list_apps`        | Yes       | List the connected apps and their windows                              |
| `gtkx_query_widgets`    | Yes       | Find widgets by role and state, text, accessible name or label         |
| `gtkx_get_widget_tree`  | Yes       | Read the widget tree, or one subtree, to a chosen depth                |
| `gtkx_get_widget_props` | Yes       | Read a widget's state and the GObject properties you ask for           |
| `gtkx_take_screenshot`  | Yes       | Capture a window, or the headless display, as an image, a PNG, or both |
| `gtkx_click`            | No        | Click a widget, at a point in it or at its center                      |
| `gtkx_hover`            | No        | Move the pointer onto a point in a widget, and show its tooltip        |
| `gtkx_type`             | No        | Type text into an editable widget                                      |
| `gtkx_press_keys`       | No        | Press keys and shortcuts, such as `{Enter}` or `{Control>}s{/Control}` |
| `gtkx_pointer`          | No        | Press, hold or release a mouse button at a point in a widget           |
| `gtkx_drag`             | No        | Drag across a widget, as on a canvas, to draw, pan or move             |
| `gtkx_scroll`           | No        | Turn the mouse wheel over a point in a widget, such as a map or a list |
| `gtkx_slide`            | No        | Move a slider, such as a scale, to a value                             |
| `gtkx_zoom`             | No        | Pinch a widget's zoom gestures to a scale, around a point in it        |
| `gtkx_drag_and_drop`    | No        | Drag one widget onto another, and drop there or in a later call        |
| `gtkx_fire_event`       | No        | Emit a GObject signal on a widget                                      |
| `gtkx_list_api`         | Yes       | List the namespaces and symbols of the generated bindings              |
| `gtkx_search_api`       | Yes       | Search the generated bindings by name                                  |
| `gtkx_get_api_docs`     | Yes       | Read the reference for one symbol or member                            |

<span id="simulated-input"></span>The interaction tools use the same queries and `userEvent` helpers as [`@gtkx/testing`](/guide/testing#interacting-and-waiting), so they simulate input rather than drive a real keyboard or mouse. When a program outside the app reads an empty clipboard after an agent copied something, see [Troubleshooting](/guide/troubleshooting#another-program-cannot-read-what-an-agent-copied).

<span id="errors"></span>An error the app raises while handling an interaction comes back in the tool result, and `gtkx dev` ends the app and starts it again after a saved fix, as it does for any [uncaught error](/guide/error-handling#uncaught-exceptions).

### Several apps

A server lists and drives every running GTKX app, and only one server at a time drives them. The agent finds the apps with `gtkx_list_apps` and passes `applicationId` to target one. Without it, a server started inside a project uses that project's app and never another project's, so the call fails while the project's app is not running.

## Look up generated bindings

The reference tools document the project's `@gtkx/gi/*` and `@gtkx/jsx/*` modules, with the members GTKX adds. They work without a running app.

Use `gtkx_search_api` to find a symbol or member, then `gtkx_get_api_docs` to read it. [`gtkx docs`](/guide/jsx-elements#element-reference) writes static reference pages from the same bindings.

Clients that browse MCP resources can read the reference there too.

### What agents are given

In an application, codegen also writes `.gtkx/reference` for coding agents and maintains a marked GTKX section in `AGENTS.md`. It keeps your text outside that section. The [`agents`](/reference/@gtkx/config/index/type-aliases/AgentsOptions) options turn either off. Commit the rules file and ignore `.gtkx/`, as scaffolded projects do.

The reference has a page for each JSX element of the project's bindings. For everything else, such as namespace functions, interfaces and records, the rules send agents to the generated declarations and `gtkx_get_api_docs`. To give an agent the GTKX guide as well, see [Point the agent to the guide](#point-the-agent-to-the-guide).

## Point the agent to the guide

The server documents the generated bindings, not how to build a GTKX app. For that, give the agent this version's guide and tutorial as Markdown: [https://gtkx.dev/v2/llms.txt](https://gtkx.dev/v2/llms.txt) lists every page, and [https://gtkx.dev/v2/llms-full.txt](https://gtkx.dev/v2/llms-full.txt) holds all of their text in one large file. Each page also has a Markdown copy at its own URL with `.md` added, such as [https://gtkx.dev/v2/guide/mcp.md](https://gtkx.dev/v2/guide/mcp.md). See [Machine-readable documentation](/versions#machine-readable-documentation) for the other versions.

## Choose the available tools

Set `mcp.readOnly` to leave out app interactions, or name the tools in [`mcp.tools`](/reference/@gtkx/config/index/type-aliases/McpOptions#tools):

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.app",
    mcp: {
        tools: ["gtkx_*", "!gtkx_take_screenshot"],
        readOnly: true,
    },
});
```

[Command-line options](/guide/cli#gtkx-mcp) override the project settings for one client:

```bash
npx --no gtkx mcp --read-only --tools "gtkx_*_api,gtkx_get_widget_tree"
```
