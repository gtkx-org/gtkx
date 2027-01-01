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

For a client that `gtkx mcp init` does not list, configure a stdio server that runs `npx --no gtkx mcp`. `--no` makes `npx` fail when `@gtkx/cli` is missing, instead of looking for a package named `gtkx` on npm.

Start the server in the app's directory, where it reads the configuration and the generated bindings. In a monorepo, see [Add an app](/guide/workspaces#add-an-app).

### Start the app

```bash
npx gtkx dev
```

The app connects automatically, and either side can start first. The connection exists only during development; production builds exclude it. For a session without a display, run [`npx gtkx dev --headless`](/guide/cli#headless-sessions).

## Inspect and verify changes

Ask the agent to inspect the running app before changing it, then verify the result after Fast Refresh updates the window. For example:

1. Find a widget by its role, accessible name, or text with `gtkx_query_widgets`.
2. Read its properties or subtree when more context is needed.
3. Click, type, drag, or press keys through the interaction tools.
4. Take a screenshot to check the rendered result.

### Tools

| Tool                    | Read-only | Use                                                                    |
| ----------------------- | --------- | ---------------------------------------------------------------------- |
| `gtkx_list_apps`        | Yes       | List the connected apps and their windows                              |
| `gtkx_query_widgets`    | Yes       | Find widgets by role and state, text, accessible name or label         |
| `gtkx_get_widget_tree`  | Yes       | Read the widget tree, or one subtree, to a chosen depth                |
| `gtkx_get_widget_props` | Yes       | Read a widget's state and the GObject properties you ask for           |
| `gtkx_take_screenshot`  | Yes       | Capture a window, or the headless display, as an image, a PNG, or both |
| `gtkx_click`            | No        | Click or double-click a widget, at a point in it or at its center      |
| `gtkx_hover`            | No        | Move the pointer onto a point in a widget, and show its tooltip        |
| `gtkx_type`             | No        | Type text into an editable widget                                      |
| `gtkx_press_keys`       | No        | Press keys and shortcuts, such as `{Enter}` or `{Control>}s{/Control}` |
| `gtkx_pointer`          | No        | Press, hold or release a mouse button at a point in a widget           |
| `gtkx_drag`             | No        | Drag across a widget, as on a canvas, to draw, pan or move             |
| `gtkx_long_press`       | No        | Hold a press on a widget until its long-press gestures report it       |
| `gtkx_swipe`            | No        | Swipe on a widget with a velocity, such as to turn a page              |
| `gtkx_scroll`           | No        | Turn the mouse wheel over a point in a widget, such as a map or a list |
| `gtkx_slide`            | No        | Move a slider, such as a scale, to a value                             |
| `gtkx_zoom`             | No        | Pinch a widget's zoom gestures to a scale, around a point in it        |
| `gtkx_rotate`           | No        | Turn a widget's rotate gestures by an angle, around a point in it      |
| `gtkx_drag_and_drop`    | No        | Drag one widget onto another, and drop there or in a later call        |
| `gtkx_fire_event`       | No        | Emit a GObject signal on a widget                                      |
| `gtkx_list_api`         | Yes       | List the namespaces and symbols of the generated bindings              |
| `gtkx_search_api`       | Yes       | Search the generated bindings by name                                  |
| `gtkx_get_api_docs`     | Yes       | Read the reference for one symbol or member                            |

<span id="simulated-input"></span><span id="errors"></span>The interaction tools use the same queries and `userEvent` helpers as [`@gtkx/testing`](/guide/testing#interacting-and-waiting). In an app on your desktop, they simulate input and leave your pointer alone, so `gtkx_drag_and_drop`, which moves the pointer, needs a [headless session](/guide/cli#headless-sessions).

### Several apps

A server lists and drives every running GTKX app, and only one server at a time drives them. Without other instructions, the agent uses the app of the project the server started in.

## Look up generated bindings

The reference tools document the project's `@gtkx/gi/*` and `@gtkx/jsx/*` modules, with the members GTKX adds. They work without a running app.

Use `gtkx_search_api` to find a symbol or member, then `gtkx_get_api_docs` to read it. [`gtkx docs`](/guide/jsx-elements#element-reference) writes static reference pages from the same bindings.

Clients that browse MCP resources can read the reference there too.

### What agents are given

In an application, codegen also writes `.gtkx/reference` for coding agents and maintains a marked GTKX section in `AGENTS.md`. It keeps your text outside that section. The [`agents`](/reference/@gtkx/config/index/type-aliases/AgentsOptions) options turn either off. Commit the rules file and ignore `.gtkx/`, as scaffolded projects do.

## Give the agent the guide {#point-the-agent-to-the-guide}

The server documents the generated bindings, not how to build a GTKX app. The section that codegen maintains in `AGENTS.md` links the agent to this guide as Markdown. An agent that does not read that file needs the link: [https://gtkx.dev/v2/llms.txt](https://gtkx.dev/v2/llms.txt) lists every page. See [Machine-readable documentation](/versions#machine-readable-documentation) for the full text in one file and the other versions.

## Choose the available tools

Set [`mcp.readOnly`](/reference/@gtkx/config/index/type-aliases/McpOptions#readonly) to leave out app interactions, or name the tools in [`mcp.tools`](/reference/@gtkx/config/index/type-aliases/McpOptions#tools). For one client, pass the options of [`gtkx mcp`](/guide/cli#gtkx-mcp) instead.
