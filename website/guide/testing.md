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

The plugin gives each worker a private headless display and session bus, which need Sway and `dbus-daemon`. On Fedora 44, install these with:

```bash
sudo dnf install sway dbus-daemon
```

Then run the tests:

```bash
npm test
```

If `sway` or `dbus-daemon` is missing from `PATH`, the run stops before any test starts and names each missing tool, with an install command when GTKX recognizes the distribution. See the [plugin reference](/reference/@gtkx/vitest/) for the display size and other options.

With the GTKX Vitest plugin, importing `@gtkx/testing` registers widget matchers and automatic cleanup. No additional setup file is needed.

### Test environment

Each test file runs in its own worker process, with a GTK runtime and display that shut down once the file's tests finish. Vitest's `isolate: false` would reuse that worker for the next file, so the run stops before any test starts when it is set.

<span id="headless-development"></span><span id="sway-in-a-restricted-container"></span>[`gtkx dev --headless`](/guide/cli#headless-sessions) runs the app in this environment. When Sway does not start in a rootless container, see [Troubleshooting](/guide/troubleshooting#sway-does-not-start-in-a-container).

The private session bus contains GTKX's minimal notifications service. Other desktop services, such as portals and keyrings, are absent; provide any D-Bus services the component under test needs on that bus.

### Test data and settings

Tests share the user's files: `GLib.getUserDataDir()` and the other XDG directories point where the app's do. To keep test data apart, set the XDG variables in a [setup file](https://vitest.dev/config/setupfiles). GLib reads each XDG variable once, and GTK reads the data, configuration and cache directories as soon as a test file imports `@gtkx/react` or `@gtkx/testing`, so setting `process.env.XDG_DATA_HOME` in `beforeEach` or in a test has no effect.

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

List it under `test.setupFiles` in `vitest.config.ts`, and clear the app's files in `beforeEach` when tests must not see each other's data.

GSettings does not use those directories in tests: GTKX runs them with GLib's in-memory settings backend, so tests never read or change the user's settings. Each test file starts from the schema defaults, and a value one test writes stays for the following tests in the same file. Reset the keys in `beforeEach` when each test should start from the defaults:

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

Await `render` before querying or interacting with widgets. This example tests an application's `SettingsPanel`:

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

`rerender` updates the rendered component and `unmount` removes it. Automatic cleanup unmounts rendered trees after each test. Animations are disabled unless the `areAnimationsEnabled` render option is set. For hooks, use `renderHook` and assert on `result.current`.

<span id="module-level-state"></span>Create state that each test needs fresh in a function and pass it in as a prop; [Troubleshooting](/guide/troubleshooting#tests-fail-after-vi-resetmodules) explains why `vi.resetModules()` cannot reset it.

## Finding widgets

Prefer `screen.getByRole` with a `Gtk.AccessibleRole` enum and an accessible name. `screen` searches open toplevel windows, including dialogs and popovers. Use `within(container)` to restrict a query to a subtree.

GTKX follows [Testing Library's query conventions](https://testing-library.com/docs/queries/about/). Other query families match label text, placeholders, display values, or the widget's `name` prop; see the [query reference](/reference/@gtkx/testing/).

`findBy` and `findAllBy` queries take wait options as their third argument, as in Testing Library, or with the query options, as in `screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save", timeout: 3000 })`.

Queries exclude widgets that are not mapped, including content on inactive stack pages. The `hidden` option on role queries only includes widgets excluded from the accessibility tree; it does not include unmapped widgets. A role query matches an Adwaita dialog only once its content is shown, which libadwaita does a frame after the dialog opens, so a dialog found with `findByRole` can be queried right away.

A text button's child label takes precedence over its `accessibleLabel` prop. Query the visible label and use `within` when several buttons share it.

Some Adwaita rows expose their inner control under the row's title as well, as they do to assistive technologies. An `AdwEntryRow` and its text field both carry the title as their label, so `getByLabelText("Message")` finds two widgets; `getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message" })` finds the field. An `AdwSwitchRow` and its switch both have the `switch` role and the row's title as their name. Pass the `as` option to keep one widget class, which also types the result:

```ts
import * as Adw from "@gtkx/gi/adw";

const row = screen.getByRole(Gtk.AccessibleRole.SWITCH, {
    name: "Reimbursable",
    as: Adw.SwitchRow,
});
await userEvent.click(row);
expect(row).toBeChecked();
```

GTK ignores `accessibleLabel` on widgets whose accessible role takes no name, such as the `generic` role of a plain `GtkBox` or a `GtkDrawingArea`, so neither assistive technologies nor queries see it. Give such a widget a role that is named, as in `<GtkDrawingArea accessibleRole={Gtk.AccessibleRole.IMG} accessibleLabel="Usage chart" />` for a chart or `Gtk.AccessibleRole.GROUP` for a box of related controls.

## Interacting and waiting

Await every `userEvent` call. Helpers wait for the target to become actionable and flush React updates before resolving, and fail naming what blocks it, such as an open dialog over the target. Pointer helpers also wait until a pointer can reach the target; when an ancestor's `canTarget` is off, the error names the widget a pointer would land on instead, which the test can click.

Keyboard modifiers and pointer buttons held with `>` stay held across calls until released, and the cleanup after each test releases those the default `userEvent` still holds. `userEvent.setup()` creates an instance with its own held state, and its `delay` option waits after each action:

```ts
const user = userEvent.setup();
await user.keyboard(entry, "{Control>}a{/Control}");
await user.type(entry, "Replacement");
await user.click(saveButton);
```

### Keyboard

`type` inserts text into an editable widget one character at a time, each as its own edit, and presses the keys named in braces, as in Testing Library's [`keyboard`](https://testing-library.com/docs/user-event/keyboard) syntax, so `type(entry, "Ada{Enter}")` types "Ada" and then activates the entry. Type a literal `{` as <span v-pre>`{{`</span>.

`keyboard(widget, keys)` sends the keys to the focused widget inside `widget`, or to `widget` itself. A widget that can take focus, or passes it to a child as a `GtkMenuButton` does to its button, is focused first unless the focus is already inside it, as a user would before typing. Keys go through GTK's key bindings and key controllers, including the ones GTK's own widgets add, so `{Space}` or `{Enter}` selects a swatch in a `GtkColorChooserWidget`.

`keyboard(keys)` without a widget sends the keys to the focused widget of the active window, as Testing Library does, or to the window itself while its focus widget is not on screen. Keys no widget handles reach the window's bindings, so `{Tab}`, `{Shift>}{Tab}{/Shift}` and arrow keys move focus.

Some key handlers read the real key event, which `keyboard` cannot create, and a click reaches GTK's own pointer handling of a widget only where `@gtkx/testing` knows its outcome; the [`keyboard` reference](/reference/@gtkx/testing/type-aliases/UserEvent#keyboard) lists the widgets this affects. As in Testing Library, input that nothing handles is not an error.

### Pointer buttons and selection

<span id="pointer-buttons"></span><span id="selection"></span>[`pointer`](/reference/@gtkx/testing/type-aliases/UserEvent#pointer) presses and releases mouse buttons with Testing Library's button tokens, so `pointer(cell, "[MouseRight]")` opens a context menu. [`selectOptions`](/reference/@gtkx/testing/type-aliases/UserEvent#selectoptions) and `deselectOptions` take item positions rather than option values or labels.

### Sliders and drag and drop

Use `slide(range, value)` for a slider. `drag` drives application-defined drag gestures and cannot drive a range's native slider. The [interaction reference](/reference/@gtkx/testing/) covers the available helpers.

Use `dragAndDrop(source, target)` to transfer a drag source's typed content to a `GtkDropTarget`. Use `drop(target, content)` when testing how a target handles a supplied value. Gesture helpers such as these, `drag` and `longPress` use the nearest controller from the given widget up through its ancestors, as GTK propagates pointer events, so you can pass the visible label of a cell whose container carries the controller.

### Signals and waiting

`fireEvent(object, signalName, ...args)` emits a GObject signal directly. Await its promise so the resulting React updates finish before asserting. Use it when testing a signal handler or a tree without a visible window. Wrap state changes made outside these helpers in `act`.

For asynchronous assertions, use `waitFor`; for a widget leaving the tree, use `waitForElementToBeRemoved`. Their timeout defaults to one second and can be changed per call or through `configure`.

### Fake timers

Vitest's [fake timers](https://vitest.dev/guide/mocking/timers) replace JavaScript timers only. GLib timeouts keep the real clock, including GTK's own, such as the `searchDelay` after which a `GtkSearchEntry` emits `search-changed`, so advancing fake time does not fire them. Under `vi.useFakeTimers()`, `waitFor` and `findBy` queries advance the fake clock by their polling interval and then wait the same interval in real time, so both kinds of timer run while they poll. Assert through them rather than right after `vi.advanceTimersByTime()`:

```ts
vi.useFakeTimers();
await user.type(screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX), "mus");
await waitFor(() => expect(screen.queryByText("photos/")).toBeNull());
```

`userEvent` helpers wait between actions only when `delay` is set, so unlike Testing Library's, `userEvent.setup()` takes no `advanceTimers` option.

## Assertions and debugging

Use widget matchers such as `toHaveTextContent`, `toHaveAccessibleName`, `toBeChecked`, and `toHaveDisplayValue`. Accessible states and properties have their own matchers, `toHaveAccessibleState` and `toHaveAccessibleProperty`. See the [matcher reference](/reference/@gtkx/testing/) for the complete set.

`screen.debug()` prints the widget tree, and `screen.logRoles()` groups widgets by accessible role. Capture the active window with `await screen.screenshot({ path: "test.png" })`, or pass a widget to `screenshot` to capture a subtree.

Snapshot assertions print a widget as its widget tree in the `screen.debug()` format, so `expect(container).toMatchSnapshot()` records the rendered widgets.

GLib prints criticals and warnings to the test output without failing the test, and a GLib `ERROR` aborts the worker. Set GLib's `G_DEBUG` environment variable, for example to `fatal-criticals`, to make criticals abort the worker instead. See [Error Handling](/guide/error-handling#glib-criticals-and-warnings). A [native addon panic](/guide/error-handling#addon-panics) outside a binding call fails the test as an uncaught exception.

A render error that an error boundary catches does not fail the test, so a test can assert the boundary's fallback; the `onCaughtError` render option receives it. An error no boundary catches rejects `render`, or the next `rerender`, `unmount` or cleanup, with that error.

## Next

The [tutorial's testing chapter](/tutorial/testing) applies these tools to a complete application.
