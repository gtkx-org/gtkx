import * as Gio from "@gtkx/gi/gio";

/** Opens a connection of its own to the test's private session bus. */
export const openConnection = (): Promise<Gio.DBusConnection> => {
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
