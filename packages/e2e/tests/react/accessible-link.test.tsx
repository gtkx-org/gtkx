import * as Gio from "@gtkx/gi/gio";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render, screen, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { openConnection } from "../helpers/dbus.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type Application = { bus: Gio.DBusConnection; name: string };

const REGISTRY = "org.a11y.atspi.Registry";
const REGISTRY_PATH = "/org/a11y/atspi/registry";
const ROOT_PATH = "/org/a11y/atspi/accessible/root";
const NULL_REFERENCE = ["", "/org/a11y/atspi/null"];
const ACCESSIBLE = "org.a11y.atspi.Accessible";
const HYPERLINK = "org.a11y.atspi.Hyperlink";
const SOCKET = "org.a11y.atspi.Socket";

const BUS_XML = `<node>
  <interface name="org.freedesktop.DBus">
    <method name="RequestName">
      <arg type="s" name="name" direction="in"/>
      <arg type="u" name="flags" direction="in"/>
      <arg type="u" name="reply" direction="out"/>
    </method>
  </interface>
</node>`;

const REGISTRY_XML = `<node>
  <interface name="org.a11y.atspi.Registry">
    <method name="GetRegisteredEvents">
      <arg type="a(ss)" name="events" direction="out"/>
    </method>
  </interface>
</node>`;

const SOCKET_XML = `<node>
  <interface name="org.a11y.atspi.Socket">
    <method name="Embed">
      <arg type="(so)" name="application" direction="in"/>
      <arg type="(so)" name="desktop" direction="out"/>
    </method>
  </interface>
</node>`;

const ACCESSIBLE_XML = `<node>
  <interface name="org.a11y.atspi.Accessible">
    <method name="GetChildren">
      <arg type="a(so)" name="children" direction="out"/>
    </method>
    <method name="GetRoleName">
      <arg type="s" name="role" direction="out"/>
    </method>
  </interface>
</node>`;

const HYPERLINK_XML = `<node>
  <interface name="org.a11y.atspi.Hyperlink">
    <method name="GetObject">
      <arg type="i" name="index" direction="in"/>
      <arg type="(so)" name="object" direction="out"/>
    </method>
  </interface>
</node>`;

const exportRegistry = async (bus: Gio.DBusConnection, onEmbed: (name: string) => void): Promise<void> => {
    Gio.exportDBusObject(bus, REGISTRY_PATH, REGISTRY_XML, REGISTRY, { GetRegisteredEvents: () => [] });

    Gio.exportDBusObject(bus, ROOT_PATH, SOCKET_XML, SOCKET, {
        Embed: ([name]) => {
            onEmbed(name);

            return [REGISTRY, ROOT_PATH];
        },
    });

    const daemon = await Gio.createDBusProxy(
        bus,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        BUS_XML,
        "org.freedesktop.DBus",
    );

    await daemon.RequestName(REGISTRY, 0);
};

const findPath = async ({ bus, name }: Application, role: string, path = ROOT_PATH): Promise<string | null> => {
    const accessible = await Gio.createDBusProxy(bus, name, path, ACCESSIBLE_XML, ACCESSIBLE);

    if ((await accessible.GetRoleName()) === role) {
        return path;
    }

    for (const [, child] of await accessible.GetChildren()) {
        const found = await findPath({ bus, name }, role, child);

        if (found !== null) {
            return found;
        }
    }

    return null;
};

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe.runIf(future.v3UseGlitter)("the link of a label", () => {
    it("has no object once its label is gone", async () => {
        const bus = await openConnection();
        const onEmbed = vi.fn<(name: string) => void>();
        await exportRegistry(bus, onEmbed);

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel name="label" useMarkup label='<a href="https://gtkx.dev">GTKX</a>' />
            </GtkBox>,
        );

        await waitFor(() => expect(onEmbed).toHaveBeenCalled());
        const name = onEmbed.mock.lastCall?.[0] ?? "";
        const path = await findPath({ bus, name }, "link");
        const hyperlink = await Gio.createDBusProxy(bus, name, path ?? "", HYPERLINK_XML, HYPERLINK);
        const link = screen.getByName("label").getFirstAccessibleChild();
        const label = finalizationWitness(screen.getByName("label"));
        await expect(hyperlink.GetObject(0)).resolves.not.toEqual(NULL_REFERENCE);
        await rerender(<GtkBox />);
        await gcUntil(() => !isNativeHandleAlive(label));
        expect(isNativeHandleAlive(label)).toBe(false);
        await expect(hyperlink.GetObject(0)).resolves.toEqual(NULL_REFERENCE);
        expect(link?.getAccessibleParent()).toBeNull();
    });
});
