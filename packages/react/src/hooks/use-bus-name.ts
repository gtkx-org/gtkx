import * as Gio from "@gtkx/gi/gio";
import { useMemo, useSyncExternalStore } from "react";

type BusNameStore = {
    subscribe: (listener: () => void) => () => void;
    read: () => boolean | null;
};

const createBusNameStore = (
    connection: Gio.DBusConnection | null | undefined,
    name: string,
    flags: Gio.BusNameOwnerFlags,
): BusNameStore => {
    if (!Gio.dbusIsName(name) || Gio.dbusIsUniqueName(name)) {
        throw new TypeError(`"${name}" is not a valid well-known D-Bus name`);
    }

    let isOwner: boolean | null = null;

    return {
        subscribe: (listener) => {
            if (connection == null) {
                return () => undefined;
            }

            const report = (isAcquired: boolean): void => {
                isOwner = isAcquired;
                listener();
            };

            const id = Gio.busOwnNameOnConnection(
                connection,
                name,
                flags,
                () => {
                    report(true);
                },
                () => {
                    report(false);
                },
            );

            return () => {
                isOwner = null;
                Gio.busUnownName(id);
            };
        },
        read: () => isOwner,
    };
};

/**
 * Owns a well-known bus name for the lifetime of the component, such as `org.mpris.MediaPlayer2.<app>` of a media
 * player, and says whether the app has it. Clients look for the objects that `useDBusObject` exports under this name.
 *
 * The hook requests the name after every `useDBusObject` of the same commit has exported its object, so a client that
 * calls as soon as the name appears finds them. It requests the name again when the connection, name or flags change,
 * and releases it when the component unmounts. The app keeps the name while a `Suspense` boundary around the component
 * shows its fallback. A hidden `Activity` releases it until it is shown again.
 *
 * By default, the app waits in the bus's queue while another app has the name, and gets it once that app releases it.
 * Own a name in one component only, and never the application ID, which the application already owns: a second owner on
 * the same connection does not get the name, and can release it for the first.
 *
 * @param connection The connection to the bus, such as the application's from `getDbusConnection()`, or `null` to own
 * nothing.
 * @param name The well-known name to own.
 * @param flags `DO_NOT_QUEUE` gives up when another app has the name, `ALLOW_REPLACEMENT` lets another app take it, and
 * `REPLACE` takes it from an app that allows this; defaults to `Gio.BusNameOwnerFlags.NONE`.
 * @returns `null` until the bus answers, then `true` while the app has the name and `false` while it does not.
 * @throws A `TypeError` when `name` is not a valid well-known name.
 * @since 2.15
 * @example
 * const connection = useApplication().getDbusConnection();
 * useDBusObject(connection, "/org/mpris/MediaPlayer2", XML, "org.mpris.MediaPlayer2", { Identity: "Player" });
 * const isOwner = useBusName(connection, "org.mpris.MediaPlayer2.example");
 *
 * return isOwner === false ? <GtkLabel label="Another player has the name" /> : null;
 */
function useBusName(
    connection: Gio.DBusConnection | null | undefined,
    name: string,
    flags: Gio.BusNameOwnerFlags = Gio.BusNameOwnerFlags.NONE,
): boolean | null {
    const { subscribe, read } = useMemo(() => createBusNameStore(connection, name, flags), [connection, name, flags]);

    return useSyncExternalStore(subscribe, read, read);
}

export { useBusName };
