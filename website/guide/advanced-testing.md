---
title: "Advanced Testing"
description: "Test desktop services, command lines, drawn parts and drags."
---

# Advanced Testing

These tasks build on [Testing](/guide/testing), for apps that talk to desktop services, take command-line arguments, draw their own content or handle drags.

## Services on the session bus

The session bus of a test worker has no portals or keyrings, and it starts no service on its own. Start the services that the component under test needs before it calls them.

GTK uses a portal that a test provides only when `GDK_DEBUG` contains `portals`, and it reads the portal's settings as it loads. Set the variable in Vitest's `test.env`, and start the portal from a [setup file](https://vitest.dev/config/setupfiles):

```ts [vitest.config.ts]
export default defineConfig({
    plugins: [gtkx()],
    test: {
        env: { GDK_DEBUG: "portals" },
        setupFiles: ["tests/portal.ts"],
    },
});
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

## A drag in progress

To test what the app does while a drag rests on a widget, wait for it in `whileOver`, which runs before the button is released. `moveTo` takes the drag on to a widget that has appeared, such as the card list of a folder that opens under the drag:

```tsx
await userEvent.dragAndDrop(
    screen.getByText("Card"),
    screen.getByText("Archive"),
    undefined,
    {
        whileOver: async (drag) => {
            const list = await screen.findByRole(Gtk.AccessibleRole.LIST);
            await drag.moveTo(list);
        },
    },
);
```

## A drop from another app

`userEvent.drop` makes a drag of the app itself, so a target that declines those with `onAccept={(drop) => drop.getDrag() === null}` declines it. Make `getDrag` return `null` while the test drops what another app would:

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

The value stays for the rest of the test file. The same assignment works in a running app, where it outranks the desktop's setting.
