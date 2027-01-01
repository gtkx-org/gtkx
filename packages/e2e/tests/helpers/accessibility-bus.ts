import * as Gio from "@gtkx/gi/gio";
import { openConnection } from "./dbus.js";

type AccessibleApplication = { bus: Gio.DBusConnection; name: string };
type Accessible = { name: string | null; description: string | null; role: number; attributes: Record<string, string> };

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
    <method name="GetRole">
      <arg type="u" name="role" direction="out"/>
    </method>
    <method name="GetAttributes">
      <arg type="a{ss}" name="attributes" direction="out"/>
    </method>
    <property name="Name" type="s" access="read"/>
    <property name="Description" type="s" access="read"/>
  </interface>
</node>`;

const exportRegistry = async (bus: Gio.DBusConnection, onEmbed: (name: string) => void): Promise<void> => {
    Gio.exportDBusObject(bus, REGISTRY_PATH, REGISTRY_XML, REGISTRY, {
        GetRegisteredEvents: () => [[REGISTRY, "object:state-changed"]],
    });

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

const openAccessible = (application: AccessibleApplication, path: string) =>
    Gio.createDBusProxy(application.bus, application.name, path, ACCESSIBLE_XML, ACCESSIBLE);

async function* accessiblePaths(
    application: AccessibleApplication,
    role: string,
    path: string = ROOT_PATH,
): AsyncGenerator<string> {
    const accessible = await openAccessible(application, path);

    if ((await accessible.GetRoleName()) === role) {
        yield path;
    }

    for (const [, child] of await accessible.GetChildren()) {
        yield* accessiblePaths(application, role, child);
    }
}

const findAccessiblePath = async (application: AccessibleApplication, role: string): Promise<string | null> => {
    for await (const path of accessiblePaths(application, role)) {
        return path;
    }

    return null;
};

async function* readAccessibles(application: AccessibleApplication, role: string): AsyncGenerator<Accessible> {
    for await (const path of accessiblePaths(application, role)) {
        const accessible = await openAccessible(application, path);

        yield {
            name: accessible.Name,
            description: accessible.Description,
            role: await accessible.GetRole(),
            attributes: await accessible.GetAttributes(),
        };
    }
}

export { findAccessiblePath, openAccessibilityBus, readAccessibles };
