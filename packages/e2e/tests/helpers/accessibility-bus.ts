import * as Gio from "@gtkx/gi/gio";
import { openConnection } from "./dbus.js";

type AccessibleApplication = { bus: Gio.DBusConnection; name: string };

const REGISTRY = "org.a11y.atspi.Registry";
const REGISTRY_PATH = "/org/a11y/atspi/registry";
const ROOT_PATH = "/org/a11y/atspi/accessible/root";
const ACCESSIBLE = "org.a11y.atspi.Accessible";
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
    <property name="Name" type="s" access="read"/>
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

const openAccessibilityBus = async (): Promise<{
    bus: Gio.DBusConnection;
    application: Promise<AccessibleApplication>;
}> => {
    const bus = await openConnection();
    const { promise: application, resolve } = Promise.withResolvers<AccessibleApplication>();

    await exportRegistry(bus, (name) => {
        resolve({ bus, name });
    });

    return { bus, application };
};

const findAccessiblePath = async (
    application: AccessibleApplication,
    role: string,
    path = ROOT_PATH,
): Promise<string | null> => {
    const accessible = await Gio.createDBusProxy(application.bus, application.name, path, ACCESSIBLE_XML, ACCESSIBLE);

    if ((await accessible.GetRoleName()) === role) {
        return path;
    }

    for (const [, child] of await accessible.GetChildren()) {
        const found = await findAccessiblePath(application, role, child);

        if (found !== null) {
            return found;
        }
    }

    return null;
};

const readAccessibleName = async (application: AccessibleApplication, role: string): Promise<string | null> => {
    const path = await findAccessiblePath(application, role);

    if (path === null) {
        return null;
    }

    const accessible = await Gio.createDBusProxy(application.bus, application.name, path, ACCESSIBLE_XML, ACCESSIBLE);

    return accessible.Name;
};

export { findAccessiblePath, openAccessibilityBus, readAccessibleName };
