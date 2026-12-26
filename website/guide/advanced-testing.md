---
title: "Advanced Testing"
description: "Test notifications, desktop services, fake timers, command lines, drawn parts and drops from other apps."
---

# Advanced Testing

These tasks build on [Testing](/guide/testing), for apps that send notifications, talk to desktop services, take command-line arguments, draw their own content or take drops from other apps.

## Services on the session bus

The session bus of a test worker has no portals or keyrings, and it starts no service on its own. Start the services that the component under test needs before it calls them.

GTK uses a portal that a test provides only when `GDK_DEBUG` contains `portals`, and it reads the portal's settings as it loads. Set the variable in Vitest's `test.env`, and start the portal from a [setup file](https://vitest.dev/config/setupfiles). Run it in a [child process](/guide/workers#child-processes), because GTK blocks the worker while it waits for the portal's answer. The child must [stay alive](/guide/workers#keeping-a-helper-process-alive), and the setup file must wait until it owns the portal's name:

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

<span id="a-drag-in-progress"></span>`userEvent.drop` makes a drag of the app itself, so a target that declines those with `onAccept={(drop) => drop.getDrag() === null}` declines it. Make `getDrag` return `null` while the test drops what another app would:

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
