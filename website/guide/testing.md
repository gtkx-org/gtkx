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

Each test file runs in its own worker process, with a GTK runtime and display that shut down once the file's tests finish. The display draws 60 frames a second, as a desktop monitor does. GStreamer's default audio and video sinks discard what they receive, so a test that plays media makes no sound and opens no video window.

To run tests with other GTK or GStreamer settings, set variables such as `GSK_RENDERER` or `GDK_DEBUG` in Vitest's [`test.env`](https://vitest.dev/config/env): a value there replaces GTKX's default. The variables that point a worker at its display, session bus and runtime directory, such as `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`, belong to GTKX: the plugin drops them from `test.env`, so every worker stays on its private display. The [plugin reference](/reference/@gtkx/vitest/) lists them. gettext also reads the locale from the environment, so [tests of several locales](/guide/internationalization#test-several-locales) give each locale a Vitest project with its own `env`.

The display never maximizes or suspends a window. On an open window, `maximize()` and `minimize()` leave the `maximized` and `suspended` properties `false`, so a test that waits for either state times out. A window that opens with `maximized` set reports the state but does not fill the display. `fullscreen()` works.

<span id="headless-development"></span><span id="sway-in-a-restricted-container"></span>[`gtkx dev --headless`](/guide/cli#headless-sessions) runs the app in this environment. When Sway does not start in a rootless container, see [Troubleshooting](/guide/troubleshooting#sway-does-not-start-in-a-container).

The private session bus has a notifications service, which shows the notifications the app sends so that a test can [act on them](#notifications). A notification daemon under test takes its place by requesting `org.freedesktop.Notifications` with the replace flag, and the service takes the name back when the daemon leaves. Other desktop services, such as portals and keyrings, are absent; provide any D-Bus services the component under test needs on that bus. The private bus can start no service, so GTK uses a portal that a test provides only when `GDK_DEBUG` contains `portals`: set it in `test.env`, and start the portal from a [setup file](https://vitest.dev/config/setupfiles), before GTK reads the portal's settings.

A test of an app that uses the system bus, for example to talk to UPower, can start a bus of its own and name it in `DBUS_SYSTEM_BUS_ADDRESS`. Turn off `exit-on-close` on the app's connection before you stop that bus. Otherwise GLib ends the worker when the bus goes away, and Vitest reports only that the worker exited unexpectedly:

```ts
const connection = await Gio.busGet(Gio.BusType.SYSTEM);
connection.setExitOnClose(false);
systemBus.kill();
```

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

This file must not import `@gtkx/testing`, or any other module that loads GTK. A module's imports run before its own statements, so GTK would read the directories before the file sets them, and the tests would write to the user's own. Call `configure`, which changes the defaults of `@gtkx/testing`, in a second setup file:

```ts [tests/configure.ts]
import { configure } from "@gtkx/testing";

configure({ asyncUtilTimeout: 5000 });
```

List both under `test.setupFiles` in `vitest.config.ts`, with the one that sets the variables first:

```ts
setupFiles: ["tests/setup.ts", "tests/configure.ts"],
```

Clear the app's files in `beforeEach` when tests must not see each other's data.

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

Automatic cleanup unmounts rendered trees after each test and closes the windows still open, such as a file chooser. When a test file ends, the roots it created itself with `createRoot` are unmounted too. For hooks, use `renderHook` and assert on `result.current`.

To find effects that do not clean up after themselves, turn on React's [Strict Mode](https://react.dev/reference/react/StrictMode) for the whole suite with `configure({ isReactStrictMode: true })` in the [setup file that calls `configure`](#test-data-and-settings).

<span id="module-level-state"></span>Create state that each test needs fresh in a function and pass it in as a prop; [Troubleshooting](/guide/troubleshooting#tests-fail-after-vi-resetmodules) explains why `vi.resetModules()` cannot reset it.

### Command-line launches

An application element starts with the arguments in `process.argv`. To test the first launch of a [command-line app](/guide/application-lifecycle#command-line-apps), add its arguments there while the app renders. A later launch reaches the running app as a `command-line` signal, so emit that signal for it:

```tsx
it("opens today's notes, then a new note from a second launch", async () => {
    process.argv.push("--today");
    await render(<App />, { container: rootElement });
    process.argv.pop();
    expect(await screen.findByText("Today")).toBeVisible();

    const launch = new Gio.ApplicationCommandLine({
        arguments_: GLib.Variant.newBytestringArray(["notes", "--new", "Shopping"]),
    });
    await act(() => Gio.Application.getDefault()?.emit("command-line", launch));
    expect(screen.getByText("Shopping")).toBeVisible();
});
```

GLib does not parse the options of an emitted launch. When the handler reads them with `getOptionsDict()`, give the launch its `options` as well:

```ts
const launch = new Gio.ApplicationCommandLine({
    arguments_: GLib.Variant.newBytestringArray(["notes"]),
    options: new GLib.Variant("a{sv}", { new: GLib.Variant.newString("Shopping") }),
});
```

## Finding widgets

Prefer `screen.getByRole` with a `Gtk.AccessibleRole` enum and an accessible name. `screen` searches open toplevel windows, including dialogs and popovers. Use `within(container)` to restrict a query to a subtree.

Queries compute a widget's accessible name themselves, and some of their names differ from what a screen reader speaks. Turn on the [`v3SpokenNames`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3spokennames) future flag to take the name GTK gives screen readers, or the names of the widget's `labelled-by` targets when that is empty, so that a query finds a widget by the words a screen reader user hears.

GTKX follows [Testing Library's query conventions](https://testing-library.com/docs/queries/about/). Other query families match label text, placeholders, display values, or the widget's `name` prop; see the [query reference](/reference/@gtkx/testing/).

Queries exclude widgets that are not mapped, including content on inactive stack pages.

A text button's child label takes precedence over its `accessibleLabel` prop. Query the visible label and use `within` when several buttons share it.

Some Adwaita rows expose their inner control under the row's title as well, as they do to assistive technologies. An `AdwEntryRow` and its text field both carry the title as their label, so `getByLabelText("Message")` finds two widgets; `getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message" })` finds the field. An `AdwSwitchRow` and its switch both have the `switch` role and the row's title as their name. Pass the `as` option to keep one widget class:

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

A widget can expose [accessible objects that are not widgets](/guide/subclassing-advanced#accessible-objects-that-are-not-widgets) through `vfuncGetFirstAccessibleChild()`, such as the points of a chart it draws, and GTK does so for the pages of a stack. Role queries find them when the `as` option admits them, as `Gtk.Accessible`, `Gtk.StackPage` or the object's own class does, and the matchers that read the accessibility tree accept them:

```ts
const point = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, {
    name: "Mon: 120",
    as: Gtk.Accessible,
});
expect(point).toHaveAccessibleName("Mon: 120");
```

The links of a `GtkLabel` are such objects too, named by their text. The pointer helpers act on any of them at the middle of its bounds, so a test can click one of several links in a paragraph:

```ts
await userEvent.click(
    screen.getByRole(Gtk.AccessibleRole.LINK, {
        name: "Terms of service",
        as: Gtk.Accessible,
    }),
);
```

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

Pointer helpers that do not move the headless display's pointer give legacy controllers no events, because GDK has no public constructor for pointer events; `keyboard` gives them its keys.

Some widgets handle the pointer themselves and read the event, such as a `VteTerminal`, a color swatch, an entry's icon or an `AdwCarousel`. `click`, `pointer` and `scroll` reach them with the headless display's pointer, at the point you give:

```ts
await userEvent.pointer(terminal, "[MouseRight]", { x: 20, y: 10 });
expect(await screen.findByText("Open Link")).toBeVisible();
```

That pointer does not see the buttons and modifiers you hold, and reaches only what is in view. In those cases such a widget receives nothing, so scroll it into view and release the keys first.

### Keys

Use `type` to enter text in a field, and `keyboard` to press keys. `type` commits each character as an input method does and presses only the keys named in braces, such as `{Enter}`. A key handler, a shortcut or an activity timer above the field therefore receives nothing for the text, so test it with `keyboard`.

`keyboard` finds the key controllers, shortcuts and input methods a key would reach and calls them, then does what GTK would do with the key afterwards, such as moving the focus on `{Tab}`. Handlers that read the event GTK is delivering do not run, such as a search entry's key capture, GtkSourceView's auto-indent and those of a `VteTerminal`, whose shell receives nothing; the [`keyboard` reference](/reference/@gtkx/testing/variables/userEvent) lists them.

Turn on the [`v3RealKeyEvents`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3realkeyevents) future flag to hand each key to GTK as the compositor does, so GTK runs all of its own key handling. `{Shift>}a` then types `A`, as on a real keyboard, and `A` gets a Shift press and release around it. A character that the keyboard layout lacks is committed to the focus widget's input method, so key controllers receive no key for it. It throws when that widget has no input method that GTK lists, such as a `VteTerminal`. Keys on the AltGr levels cannot be pressed: a character there is committed, and any other key that the layout lacks, such as `{F13}` on a US layout, throws.

### Hover and the pointer

`hover(widget)` moves the pointer onto a widget: the widgets the pointer leaves get `leave`, and the widget under it and its ancestors get `enter` and a motion. The other pointer helpers press, scroll or drop where you ask without moving the pointer, so hover handlers run only in a test that calls `hover` first, or while a helper borrows the headless display's pointer. A helper is the only thing that moves the pointer. GTK itself, though, enters a widget of an autohide popover when the popover opens, in an app as in a test.

Turn on the [`v3PointerCrossings`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3pointercrossings) future flag to make every pointer helper move the pointer onto its target first, as a user's pointer does. `click(button)` then runs the button's hover handlers before it presses, `hover` followed by `click` on the same widget gives one `enter`, and a `drag` that ends over another widget leaves the dragged widget and enters the other one at the release. `hover` with a button held moves the pointer as GTK's implicit grab does: only the pressed widget gets motion, and the crossing happens at the release. The pointer stays where the last helper left it, so the widgets under it keep the `:hover` state and their motion controllers' `containsPointer()` returns `true`. When the widget under the pointer is hidden or removed, the pointer leaves it at once and enters the widget now under it.

`hover` also shows the tooltip at that point, without the delay a user waits for, so a test reads what the user reads. A widget without `hasTooltip` shows none:

```tsx
await userEvent.hover(chart, { x: 150, y: 50 });
expect(await screen.findByText("December")).toBeVisible();
```

### Sliders and drag and drop

Use `slide(range, value)` for a slider. `drag` drives the drag gestures of the app and those of GTK's own widgets, so it also selects text and moves a pane's handle, but it cannot drive a range's native slider. `stylus` draws a pen stroke whose samples carry pressure and tilt to a `GtkGestureStylus`. The [interaction reference](/reference/@gtkx/testing/) covers the available helpers.

Use `dragAndDrop(source, target)` to drag a drag source's content, or a widget that begins the drag itself such as a tab, onto a drop target, and `drop(target, content)` to drop a supplied value. Both move the headless display's pointer, so GTK runs the drag and the drop as it does for a user, `accept` handlers included. That pointer does not see the modifiers held with `keyboard`, so a drop cannot carry an action chosen with them, such as a copy with Control.

To test what the app does while a drag rests on a widget, wait for it in `whileOver`, which runs before the button is released. `moveTo` takes the drag on to a widget that has appeared, such as a card list in a folder that opens under the drag:

```tsx
await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Archive"), undefined, {
    whileOver: async (drag) => {
        await drag.moveTo(await screen.findByRole(Gtk.AccessibleRole.LIST));
    },
});
```

`drop` is an in-app drag too: `getDrag()` on the `Gdk.Drop` returns the helper's own drag, where a drop from another app gives `null`. A drop target that declines the app's own drags with `onAccept={(drop) => drop.getDrag() === null}` therefore declines it. Make `getDrag` return `null` while the test drops what another app would:

```tsx
await userEvent.dragAndDrop(screen.getByText("Groceries"), noteList);
expect(importFiles).not.toHaveBeenCalled();

const getDrag = vi.spyOn(Gdk.Drop.prototype, "getDrag").mockReturnValue(null);
await userEvent.drop(noteList, files);
getDrag.mockRestore();
expect(importFiles).toHaveBeenCalledOnce();
```

### Scrolling

`scroll(widget, { x, y })` turns the mouse wheel over a widget. The scroll controllers of the widget and its ancestors receive the delta in wheel notches, with the modifiers held by `keyboard`, and a scrolled window that none of them stopped moves by the delta in pixels:

```ts
await userEvent.keyboard(map, "{Control>}");
await userEvent.scroll(map, { y: -1 });
await userEvent.keyboard(map, "{/Control}");
await userEvent.scroll(list, { y: 600 });
```

The wheel turns over the widget's center, or over a point given as the last argument. A map that zooms about the pointer reads the pointer from its motion controller, so hover the point first unless `v3PointerCrossings` is on. `zoom(widget, scale)` and `rotate(widget, angle)` pinch around the center, or around such a point:

```ts
await userEvent.hover(map, { x: 20, y: 20 });
await userEvent.scroll(map, { y: -1 }, { x: 20, y: 20 });
await userEvent.zoom(map, 1.5, { x: 20, y: 20 });
```

Real input differs in its units. A wheel notch moves a scrolled window by its page size to the power 2/3, not by a set number of pixels, and a touchpad gives scroll controllers distances in surface pixels, which `getUnit()` reports as `Gdk.ScrollUnit.SURFACE`.

### Signals and waiting

`fireEvent(object, signalName, ...args)` emits a GObject signal directly. Await its promise so the resulting React updates finish before asserting. Use it when testing a signal handler or a tree without a visible window. Wrap state changes made outside these helpers in `act`.

For asynchronous assertions, use `waitFor`; for a widget leaving the tree, use `waitForElementToBeRemoved`.

### Notifications

[`findNotification`](/reference/@gtkx/testing/functions/findNotification) waits for a notification the app sent with `Gio.Application.sendNotification`. A test can then click it or one of its buttons, which runs the app's action as a click in a notification daemon would, or dismiss it:

```ts
const notification = await findNotification({ title: "Mention in #random" });
expect(notification.buttons).toEqual(["Mark as read"]);
await notification.activate("Mark as read");
```

[`queryNotification`](/reference/@gtkx/testing/functions/queryNotification) reads the shown notifications once and returns `null` when none matches. Use it to assert that the app withdrew a notification or never sent it:

```ts
await userEvent.click(screen.getByText("Mark as read"));
expect(await queryNotification({ title: "Mention in #random" })).toBeNull();
```

The cleanup after each test dismisses the notifications the test leaves open.

### Fake timers

Vitest's [fake timers](https://vitest.dev/guide/mocking/timers) replace JavaScript timers only. GLib timeouts keep the real clock, including GTK's own, such as the `searchDelay` after which a `GtkSearchEntry` emits `search-changed`, so advancing fake time does not fire them. Under `vi.useFakeTimers()`, `waitFor` and `findBy` queries advance the fake clock by their polling interval and then wait the same interval in real time, so both kinds of timer run while they poll. Assert through them rather than right after `vi.advanceTimersByTime()`:

```ts
vi.useFakeTimers();
await user.type(screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX), "mus");
await waitFor(() => expect(screen.queryByText("photos/")).toBeNull());
```

## Assertions and debugging

Use widget matchers such as `toHaveTextContent`, `toHaveAccessibleName`, `toBeChecked`, and `toHaveDisplayValue`. Accessible states and properties have their own matchers, `toHaveAccessibleState` and `toHaveAccessibleProperty`. See the [matcher reference](/reference/@gtkx/testing/) for the complete set.

Use `toHaveStyle` to check what a widget's `style` prop applied, including the value an animation last gave it:

```ts
expect(screen.getByText("80 %")).toHaveStyle({
    backgroundColor: "rgba(53, 132, 228, 0.8)",
});
```

Vitest's own equality assertions, such as `toEqual` and `toHaveBeenCalledWith`, compare native objects by identity. Two objects of a class with an `equal` method, such as `Gdk.RGBA` and `Gio.File`, are equal when that method says so.

`screen.debug()` prints the widget tree, and `screen.logRoles()` groups widgets by accessible role. `screen.screenshot` captures the active window. To capture one widget, pass it to the `screenshot` function of `@gtkx/testing`:

```ts
import { screen, screenshot } from "@gtkx/testing";

await screen.screenshot({ path: "window.png" });
await screenshot(screen.getByText("80 %"), { path: "label.png" });
```

Snapshot assertions print a widget as its widget tree in the `screen.debug()` format, so `expect(container).toMatchSnapshot()` records the rendered widgets.

GLib prints criticals and warnings to the test output without failing the test, and a GLib `ERROR` aborts the worker. Set GLib's `G_DEBUG` environment variable, for example to `fatal-criticals`, to make criticals abort the worker instead. See [Error Handling](/guide/error-handling#glib-criticals-and-warnings). A [native addon panic](/guide/error-handling#addon-panics) outside a binding call fails the test as an uncaught exception.

To stop a test at a breakpoint, see [Breakpoints](/guide/cli#breakpoints).

A render error that an error boundary catches does not fail the test, so a test can assert the boundary's fallback. Pass `onCaughtError` to `render` in such a test, or GTKX prints the error and its stack in the test output. An error no boundary catches rejects `render`, or the next [`rerender`](/reference/@gtkx/testing/type-aliases/RenderResult#rerender), [`unmount`](/reference/@gtkx/testing/type-aliases/RenderResult#unmount) or cleanup, with that error.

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
                  sudo apt-get install -y libgtk-4-1 libglib2.0-dev-bin xz-utils \
                      sway dbus-daemon desktop-file-utils appstream file
            - run: npm ci
            - run: npm test
            - run: npm run deploy -- --target deb,rpm,appimage
            - uses: actions/upload-artifact@v7
              with:
                  name: packages
                  path: build/out
```

GTKX keeps its downloads in `$XDG_CACHE_HOME/gtkx`, or `~/.cache/gtkx` when that variable is not set: Glitter, and for packages the Node.js runtime, nFPM and appimagetool. Caching that directory saves downloading them in every run. Building an AppImage needs no FUSE on the runner.

## Next

The [tutorial's testing chapter](/tutorial/testing) applies these tools to a complete application.
