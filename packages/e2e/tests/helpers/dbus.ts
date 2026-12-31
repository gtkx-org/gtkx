import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";

const openConnection = (): Promise<Gio.DBusConnection> => {
    const address = process.env.DBUS_SESSION_BUS_ADDRESS;

    if (address === undefined) {
        throw new Error("The test needs its private session bus");
    }

    return Gio.DBusConnection.newForAddress(
        address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        null,
    );
};

const hasNameOwner = async (connection: Gio.DBusConnection, name: string): Promise<boolean> => {
    const reply = await connection.call(
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "NameHasOwner",
        new Variant("(s)", [name]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
    );

    const [hasOwner] = reply.deepUnpack<"(b)">();

    return hasOwner;
};

export { hasNameOwner, openConnection };
