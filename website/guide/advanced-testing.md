---
title: "Advanced Testing"
description: "Test notifications, desktop services, fake timers, command lines, drawn parts, drops from other apps and the built app."
---

# Advanced Testing

These tasks build on [Testing](/guide/testing), for apps that send notifications, talk to desktop services, take command-line arguments, draw their own content or take drops from other apps, and for a test of the built app.

## Services on the session bus

The session bus of a test worker has no portals or keyrings, and it starts no service on its own. Start the services that the component under test needs before it calls them.

GTK uses a portal that a test provides only when `GDK_DEBUG` contains `portals`, and it reads the portal's settings as it loads. Set the variable in Vitest's `test.env`, and start the portal from a [setup file](https://vitest.dev/config/setupfiles). Run it in a process of its own, because GTK blocks the worker while it waits for the portal's answer:

```ts [vitest.config.ts]
export default defineConfig({
    plugins: [gtkx()],
    test: {
        env: { GDK_DEBUG: "portals" },
        setupFiles: ["tests/portal.ts"],
    },
});
```

[Exporting an object](/guide/dbus#exporting-an-object) shows how to write the service.

### Notifications

[`findNotification`](/reference/@gtkx/testing/functions/findNotification) waits for a notification the app sent, so a test can click it or one of its buttons. [`queryNotification`](/reference/@gtkx/testing/functions/queryNotification) checks that none is shown.

```ts
const notification = await findNotification({ title: "Mention in #random" });
expect(notification.buttons).toEqual(["Mark as read"]);
await notification.activate("Mark as read");
```

### The system bus

A worker has no system bus of its own. To test an app that uses it, for example to talk to UPower, start a bus at the top of the test file and name it in `DBUS_SYSTEM_BUS_ADDRESS`:

```ts [tests/battery.test.tsx]
import * as Gio from "@gtkx/gi/gio";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterAll } from "vitest";

const systemBus = spawn(
    "dbus-daemon",
    ["--session", "--nofork", "--print-address"],
    { stdio: ["ignore", "pipe", "inherit"] },
);
const [address] = await once(systemBus.stdout, "data");
process.env.DBUS_SYSTEM_BUS_ADDRESS = String(address).trim();

afterAll(async () => {
    const connection = await Gio.busGet(Gio.BusType.SYSTEM);
    connection.setExitOnClose(false);
    systemBus.kill();
});
```

Turn off `exit-on-close` before you stop the bus, as the sample does. Otherwise GLib ends the worker when the bus goes away, and Vitest reports only that the worker exited unexpectedly.

## Fake timers

Vitest's [fake timers](https://vitest.dev/guide/mocking/timers) replace JavaScript timers only. GLib timeouts keep the real clock, such as the `searchDelay` after which a `GtkSearchEntry` emits `search-changed`. Assert through `waitFor` or a `findBy` query, which let both kinds of timer run, rather than right after `vi.advanceTimersByTime()`:

```ts
vi.useFakeTimers();
await userEvent.type(screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX), "mus");
await waitFor(() => expect(screen.queryByText("photos/")).toBeNull());
```

## Command-line launches

An application element starts with the arguments in `process.argv`. To test the first launch of a [command-line app](/guide/command-line), add its arguments there while the app renders. A later launch reaches the running app as a `command-line` signal, so emit that signal for it:

```tsx
it("opens today's notes, then a note from a second launch", async () => {
    process.argv.push("--today");
    await render(<App />, { container: rootElement });
    process.argv.pop();
    expect(await screen.findByText("Today")).toBeVisible();

    const launch = new Gio.ApplicationCommandLine({
        arguments_: GLib.Variant.newBytestringArray([
            "notes",
            "--new",
            "Shopping",
        ]),
    });
    await act(() =>
        Gio.Application.getDefault()?.emit("command-line", launch),
    );
    expect(screen.getByText("Shopping")).toBeVisible();
});
```

GLib does not parse the arguments of an emitted launch. When the handler reads them with `getOptionsDict()`, pass the parsed options too:

```ts
const launch = new Gio.ApplicationCommandLine({
    arguments_: GLib.Variant.newBytestringArray(["notes"]),
    options: new GLib.Variant("a{sv}", {
        new: GLib.Variant.newString("Shopping"),
    }),
});
```

## Links and drawn parts

Some of what a user sees is not a widget: the links of a `GtkLabel`, the pages of a stack, and the [parts that a widget draws and exposes](/guide/subclassing#accessible-objects-that-are-not-widgets), such as the points of a chart. Role queries find these objects when the `as` option admits them, and the accessibility matchers accept them:

```ts
const point = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, {
    name: "Mon: 120",
    as: Gtk.Accessible,
});
expect(point).toHaveAccessibleName("Mon: 120");
```

A link is named by its text. The pointer helpers act at the middle of the object, so a test can click one of several links in a paragraph:

```ts
await userEvent.click(
    screen.getByRole(Gtk.AccessibleRole.LINK, {
        name: "Terms of service",
        as: Gtk.Accessible,
    }),
);
```

## A drop from another app

<span id="a-drag-in-progress"></span>An `onAccept` handler can decline the drags of the app itself. It replaces GTK's check of `types` and `actions`, so it also has to check the type:

```tsx
<GtkDropTarget
    types={[Gdk.FileList]}
    actions={Gdk.DragAction.COPY}
    onAccept={(drop) =>
        drop.getDrag() === null &&
        drop.getFormats()?.containGtype(Gdk.FileList) === true
    }
    onDrop={importFiles}
/>
```

`userEvent.drop` makes a drag of the app itself too, so this target declines it. Make `getDrag` return `null` while the test drops what another app would:

```tsx
await userEvent.dragAndDrop(screen.getByText("Groceries"), noteList);
expect(importFiles).not.toHaveBeenCalled();

const getDrag = vi
    .spyOn(Gdk.Drop.prototype, "getDrag")
    .mockReturnValue(null);
await userEvent.drop(noteList, files);
getDrag.mockRestore();
expect(importFiles).toHaveBeenCalledOnce();
```

## Larger text

To test a layout with larger text, set the text resolution before you render. It is 96 dots per inch at the normal size, in units of 1/1024:

```tsx
import * as Gtk from "@gtkx/gi/gtk";

const settings = Gtk.Settings.getDefault();
if (settings) settings.gtkXftDpi = 1.25 * 96 * 1024;

await render(<SettingsPanel />);
```

The value stays for the rest of the test file.

## The built app

Tests run the source of the app. [`gtkx build`](/guide/cli#gtkx-build) bundles its dependencies and leaves out the generated classes that the code does not use as values, so an app can pass its tests and still stop at start once it is built.

A test can open the built app, because the processes it starts use the worker's display and session bus. GTK exports the windows of an application on that bus:

```ts [tests/build.test.ts]
import * as Gio from "@gtkx/gi/gio";
import { execFileSync, spawn } from "node:child_process";
import { beforeAll, expect, it, onTestFinished } from "vitest";

const appId = "com.example.Notes";
const appPath = "/com/example/Notes";

beforeAll(() => {
    execFileSync("npx", ["gtkx", "build"], { stdio: "inherit" });
}, 120_000);

it("opens the built app", { timeout: 30_000 }, async () => {
    const app = spawn(process.execPath, ["dist/bundle.mjs"]);
    onTestFinished(() => void app.kill());

    let errors = "";
    app.stderr.on("data", (data: Buffer) => {
        errors += data.toString();
    });

    const bus = await Gio.busGet(Gio.BusType.SESSION);
    const introspect = async () => {
        const reply = await bus.call(
            appId,
            `${appPath}/window`,
            "org.freedesktop.DBus.Introspectable",
            "Introspect",
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
        );
        return String(reply.recursiveUnpack());
    };
    const windows = () => (app.exitCode === null ? introspect() : errors);

    await expect
        .poll(windows, { timeout: 20_000 })
        .toContain('<node name="1"/>');
});
```

`appPath` is the application ID with a `/` for each `.` and a `_` for each `-`. When the app exits with an error, the test fails with what the app printed. The build takes a few seconds for a small app and longer for a large one, so give `beforeAll` a timeout that fits yours.

This test finds only what stops the app at start. To reach a feature that loads later, add a step that runs one of the app's actions and waits for the result:

```ts
const actions = Gio.DBusActionGroup.get(bus, appId, appPath);
actions.activateAction("new-window", null);

await expect
    .poll(windows, { timeout: 5_000 })
    .toContain('<node name="2"/>');
```
