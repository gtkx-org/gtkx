---
title: "React DevTools"
description: "Inspect the components, props and hooks of a running GTKX app and profile its renders with the standalone React DevTools."
---

# React DevTools

[React DevTools](https://react.dev/learn/react-developer-tools) inspects a running GTKX app during development.

## Start DevTools

DevTools is an Electron app, so it needs a display. On its own, `npx react-devtools` stops with `Electron failed to install correctly` under Node.js 26, because the Electron version it uses unpacks itself with an old `yauzl`. Override that package in your project and allow Electron's install script, next to the entries the file already has:

::: code-group

```json [npm: package.json]
{
    "overrides": {
        "yauzl": "^3.3.1"
    },
    "allowScripts": {
        "electron": true
    }
}
```

```yaml [pnpm: pnpm-workspace.yaml]
overrides:
  yauzl: ^3.3.1
allowBuilds:
  electron: true
```

```json [Yarn: package.json]
{
    "resolutions": {
        "yauzl": "^3.3.1"
    },
    "dependenciesMeta": {
        "electron": {
            "built": true
        }
    }
}
```

:::

Install DevTools and start it in its own terminal:

```bash
npm install --save-dev react-devtools
npx react-devtools
```

Then start the app with `--devtools`. In a scaffolded project, pass the flag through the package script, as in `npm run dev -- --devtools`.

```bash
npx gtkx dev --devtools
```

Either side can start first. The app connects as soon as DevTools listens and reconnects when you reopen DevTools. The connection lasts through Fast Refresh, and `gtkx dev` connects again after it restarts the app. Without `--devtools`, a session does not load DevTools support, and production builds never include it.

DevTools listens on port 8097. To use another port, set `REACT_DEVTOOLS_PORT` for both commands:

```bash
REACT_DEVTOOLS_PORT=8098 npx react-devtools
REACT_DEVTOOLS_PORT=8098 npx gtkx dev --devtools
```

## Inspect components

The **Components** tab shows the component tree. Each GTKX element is one component named after its JSX name, such as `GtkButton`. Some elements also show an internal component below them: `LazyElement` for one that its parent creates, such as a stack page, `PresentedDialog` for a dialog, and `RebuiltElement` for one that GTKX creates again when a prop changes. Select a component to read and edit its props, hooks and state; edits apply to the running app. Components compiled by the [React Compiler](/guide/configuration-and-codegen), which GTKX enables by default, carry a **Memo** badge.

The **Profiler** tab records renders. Start recording, use the app, then stop to see which components rendered in each commit and how long they took.

The **Suspense** tab is not supported and stays blank. The **Components** tab lists the app's `Suspense` components.

## Locate widgets

Hovering a component in the tree outlines the widgets it renders.

To find the component behind a widget, press the button for selecting an element at the top left of the **Components** tab, then click the widget in the app. DevTools selects the element that created it, such as `GtkButton`, and the click does not reach the app. Picking ends after that click, or when you press the button again. It covers the windows and popovers that are open when it starts.

To find needless renders, open **View settings** and turn on **Highlight updates when components render** under **General**. Each widget whose component renders is then outlined for a moment, in teal at first and in yellow when it renders often.
