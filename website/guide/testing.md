---
title: "Testing"
description: "Test GTKX components with native widgets, accessible queries, and user interactions."
---

# Testing

`@gtkx/testing` renders GTKX components and provides queries, interactions, and assertions for native widgets. Its API follows React Testing Library conventions.

## Setup

Projects created with `npm create gtkx@latest` can include testing setup. To add it to an existing project, install the test dependencies:

```bash
npm install -D @gtkx/testing vitest
```

Add a `test` script that runs `vitest run`, and create `vitest.config.ts`:

```ts
import gtkx from "@gtkx/cli/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
    plugins: [gtkx()],
    test: {
        include: ["tests/**/*.test.{ts,tsx}"],
    },
});
```

In a JavaScript project, name the file `vitest.config.js` and include `tests/**/*.test.{js,jsx}` instead.

The plugin gives each worker a private headless display and session bus, which need Sway and `dbus-daemon`:

::: code-group

```bash [Fedora]
sudo dnf install sway dbus-daemon
```

```bash [Debian and Ubuntu]
sudo apt install sway dbus-daemon
```

```bash [Arch Linux]
sudo pacman -S --needed sway dbus
```

:::

Then run the tests:

```bash
npm test
```

See the [plugin reference](/reference/@gtkx/vitest/) for the display size and other options.

With the GTKX Vitest plugin, importing `@gtkx/testing` registers widget matchers and automatic cleanup. No additional setup file is needed.

### Test environment

Each test file runs in its own worker process, with a GTK runtime and display that shut down once the file's tests finish. The worker's session bus has a notifications service, so a test can [act on the notifications](#notifications) the app sends. Portals, keyrings and other desktop services are absent; [Services on the session bus](/guide/advanced-testing#services-on-the-session-bus) shows how a test provides one.

To change a GTK or GStreamer variable, such as `GSK_RENDERER`, set it in Vitest's [`test.env`](https://vitest.dev/config/env).

<span id="headless-development"></span><span id="sway-in-a-restricted-container"></span>[`gtkx dev --headless`](/guide/cli#headless-sessions) runs the app in this environment. When Sway does not start in a rootless container, see [Troubleshooting](/guide/troubleshooting#sway-does-not-start-in-a-container).

### Test data and settings

Tests share the user's files: `GLib.getUserDataDir()` and the other XDG directories point where the app's do. To keep test data apart, set the XDG variables in a [setup file](https://vitest.dev/config/setupfiles). GLib reads them once, so setting them in `beforeEach` has no effect.

```ts [tests/setup.ts]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const dataHome = mkdtempSync(join(tmpdir(), "my-app-test-"));
process.env.XDG_DATA_HOME = dataHome;

afterAll(() => {
    rmSync(dataHome, { recursive: true, force: true });
});
```

List the file under `test.setupFiles` in `vitest.config.ts`. It must not import `@gtkx/testing` or anything else that loads GTK, or the tests will write to the user's own files. To change the defaults of `@gtkx/testing`, call [`configure`](/reference/@gtkx/testing/functions/configure) in a second setup file, listed after this one.

Clear the app's files in `beforeEach` when tests must not see each other's data.

GSettings values stay in memory during tests, so tests never read or change the user's settings. Each test file starts from the schema defaults, and a value one test writes stays for the following tests in the same file. Reset the keys in `beforeEach` when each test should start from the defaults:

```ts
import * as Gio from "@gtkx/gi/gio";
import { beforeEach } from "vitest";
import schema from "../data/com.example.MyApp.gschema.xml";

beforeEach(() => {
    const settings = Gio.Settings.new(schema.id);
    for (const key of Object.keys(schema.keys)) settings.reset(key);
});
```

## Rendering a component

Await `render` before querying or interacting with widgets. Await the `rerender` and `unmount` functions it returns too: unlike React Testing Library's, they return promises. This example tests an application's `SettingsPanel`:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { expect, it } from "vitest";
import { SettingsPanel } from "../src/settings-panel.js";

it("saves the display name", async () => {
    await render(<SettingsPanel />);

    const name = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, {
        name: "Display name",
    });
    await userEvent.type(name, "Ada");
    await userEvent.click(
        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }),
    );

    expect(await screen.findByText("Settings saved")).toBeVisible();
});
```

Components render inside a test window by default. An application component that creates its own window needs `rootElement` instead:

```tsx
import { rootElement } from "@gtkx/react";

await render(<App />, { container: rootElement });
```

An application window such as `AdwApplicationWindow` must render inside an application element, so wrap a window component tested on its own in `AdwApplication`. Use the `wrapper` option for context providers.

Cleanup runs after each test. For hooks, use `renderHook` and assert on `result.current`.

<span id="module-level-state"></span>Create state that each test needs fresh in a function and pass it in as a prop. `vi.resetModules()` cannot reset it, because GTKX refuses to load twice in one process.

<span id="command-line-launches"></span>To test an app that reads arguments, see [Command-line launches](/guide/advanced-testing#command-line-launches).

## Finding widgets

Prefer `screen.getByRole` with a `Gtk.AccessibleRole` enum and an accessible name. `screen` searches open toplevel windows, including dialogs and popovers. Use `within(container)` to restrict a query to a subtree.

Turn on the [`v3SpokenNames`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3spokennames) future flag to find widgets by the name a screen reader speaks.

GTKX follows [Testing Library's query conventions](https://testing-library.com/docs/queries/about/). Other query families match label text, placeholders, display values, or the widget's `name` prop; see the [query reference](/reference/@gtkx/testing/).

Queries exclude widgets that are not mapped, including content on inactive stack pages.

Some Adwaita rows expose their inner control under the row's title as well. An `AdwEntryRow` and its text field share the label, so `getByLabelText("Message")` finds two widgets, while `getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message" })` finds the field. An `AdwSwitchRow` and its switch share both role and name, so pass the `as` option to keep one widget class:

```ts
import * as Adw from "@gtkx/gi/adw";

const row = screen.getByRole(Gtk.AccessibleRole.SWITCH, {
    name: "Reimbursable",
    as: Adw.SwitchRow,
});
await userEvent.click(row);
expect(row).toBeChecked();
```

GTK ignores `accessibleLabel` on widgets whose role takes no name, such as a plain `GtkBox` or a `GtkDrawingArea`. Give such a widget a role that is named, as in `<GtkDrawingArea accessibleRole={Gtk.AccessibleRole.IMG} accessibleLabel="Usage chart" />`.

The links of a label and the parts that a widget draws are not widgets. [Links and drawn parts](/guide/advanced-testing#links-and-drawn-parts) shows how to find and click them.

## Interacting and waiting

Await every `userEvent` call. Helpers wait for the target to become actionable and flush React updates before resolving, and fail naming what blocks it, such as an open dialog over the target.

A helper does not wait for work that a handler started and that goes on, such as an export that reports its progress. Wait for what that work shows with a `findBy` query or `waitFor`.

<span id="keyboard"></span><span id="pointer-buttons-and-selection"></span><span id="pointer-buttons"></span><span id="selection"></span>Create an instance with [`userEvent.setup()`](/reference/@gtkx/testing/variables/userEvent) when a test needs its own keyboard and pointer state:

```ts
const user = userEvent.setup();
await user.keyboard(entry, "{Control>}a{/Control}");
await user.type(entry, "Replacement");
await user.click(saveButton);
```

### Keys

Use `type` to enter text in a field, and `keyboard` to press keys. `type` commits each character as an input method does and presses only the keys named in braces, such as `{Enter}`. A key handler, a shortcut or an activity timer above the field therefore receives nothing for the text, so test it with `keyboard`.

Some of GTK's own key handlers do not see these keys. The [`keyboard` reference](/reference/@gtkx/testing/type-aliases/UserEvent#keyboard-1) lists them, and the [`v3RealKeyEvents`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3realkeyevents) future flag reaches them.

### Pointer

<span id="hover-and-the-pointer"></span>`hover(widget)` moves the pointer onto a widget. The other helpers do not move it, so call `hover` first to run hover handlers. With the [`v3PointerCrossings`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3pointercrossings) future flag, every pointer helper moves the pointer first. `hover` also shows the widget's tooltip at once:

```tsx
await userEvent.hover(chart, { x: 150, y: 50 });
expect(await screen.findByText("December")).toBeVisible();
```

<span id="sliders-and-drag-and-drop"></span>Use `slide(range, value)` for a slider and `drag` for a drag gesture. Use `dragAndDrop(source, target)` to drag one widget onto another, or `drop(target, content)` for content from outside. Advanced Testing covers [a drag in progress](/guide/advanced-testing#a-drag-in-progress) and [a drop from another app](/guide/advanced-testing#a-drop-from-another-app).

<span id="scrolling"></span>`scroll` turns the mouse wheel over a widget, and `zoom` and `rotate` pinch on it. The [`userEvent` reference](/reference/@gtkx/testing/type-aliases/UserEvent) describes every helper.

### Signals and waiting

`fireEvent(object, signalName, ...args)` emits a GObject signal directly. Await its promise so the resulting React updates finish before asserting. Use it when testing a signal handler or a tree without a visible window. Wrap state changes made outside these helpers in `act`.

For asynchronous assertions, use `waitFor`; for a widget leaving the tree, use `waitForElementToBeRemoved`.

### Notifications

[`findNotification`](/reference/@gtkx/testing/functions/findNotification) waits for a notification the app sent, so a test can click it or one of its buttons. [`queryNotification`](/reference/@gtkx/testing/functions/queryNotification) checks that none is shown.

```ts
const notification = await findNotification({ title: "Mention in #random" });
expect(notification.buttons).toEqual(["Mark as read"]);
await notification.activate("Mark as read");
```

### Fake timers

Vitest's [fake timers](https://vitest.dev/guide/mocking/timers) replace JavaScript timers only. GLib timeouts keep the real clock, such as the `searchDelay` after which a `GtkSearchEntry` emits `search-changed`. Assert through `waitFor` or a `findBy` query, which let both kinds of timer run, rather than right after `vi.advanceTimersByTime()`:

```ts
vi.useFakeTimers();
await user.type(screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX), "mus");
await waitFor(() => expect(screen.queryByText("photos/")).toBeNull());
```

## Assertions and debugging

Use widget matchers such as `toHaveTextContent`, `toHaveAccessibleName`, `toBeChecked`, `toHaveDisplayValue` and `toHaveStyle`. Accessible states and properties have their own matchers, `toHaveAccessibleState` and `toHaveAccessibleProperty`. See the [matcher reference](/reference/@gtkx/testing/) for the complete set.

`screen.debug()` prints the widget tree, and `screen.logRoles()` groups widgets by accessible role. `screen.screenshot` captures the active window. To capture one widget, pass it to the `screenshot` function of `@gtkx/testing`:

```ts
import { screen, screenshot } from "@gtkx/testing";

await screen.screenshot({ path: "window.png" });
await screenshot(screen.getByText("80 %"), { path: "label.png" });
```

GLib criticals appear in the test output but do not fail a test; see [GLib criticals and warnings](/guide/error-handling#glib-criticals-and-warnings).

To stop a test at a breakpoint, see [Breakpoints](/guide/cli#breakpoints).

When a test expects an error boundary's fallback, pass `onCaughtError` to `render` to keep the error out of the output.

## Continuous integration

A CI runner needs the [system packages](/guide/getting-started#system-packages) of a GTKX project, Sway and `dbus-daemon` for the tests, and the [build tools](/guide/deploying#build-tools) of the packages it makes. This GitHub Actions workflow tests an app and builds its Debian, RPM and AppImage packages:

```yaml [.github/workflows/ci.yml]
name: CI
on: [push, pull_request]

jobs:
    build:
        runs-on: ubuntu-latest
        steps:
            - uses: actions/checkout@v7
            - uses: actions/setup-node@v7
              with:
                  node-version: 26
                  cache: npm
            - uses: actions/cache@v6
              with:
                  path: ~/.cache/gtkx
                  key: gtkx-${{ hashFiles('package-lock.json') }}
            - run: |
                  sudo apt-get update
                  sudo apt-get install -y libgtk-4-1 libglib2.0-dev-bin \
                      xz-utils sway dbus-daemon desktop-file-utils \
                      appstream file
            - run: npm ci
            - run: npm test
            - run: npm run deploy -- --target deb,rpm,appimage
            - uses: actions/upload-artifact@v7
              with:
                  name: packages
                  path: build/out
```

The cache step keeps GTKX's downloads between runs.

## Next

The [tutorial's testing chapter](/tutorial/testing) applies these tools to a complete application.
