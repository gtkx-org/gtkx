import type { Error as GLibError } from "@gtkx/gi/glib";
import { defineStatics, updateErrorMessage } from "@gtkx/runtime/internal";
import { DBusError as GeneratedDBusError, dbusErrorStripRemoteError as generatedStripRemoteError } from "../gio.js";

type DBusError = GeneratedDBusError;

const DBusError: typeof GeneratedDBusError = /* @__PURE__ */ defineStatics(GeneratedDBusError, {
    stripRemoteError: dbusErrorStripRemoteError,
});

/**
 * Looks for extra information in the error message used to recover the D-Bus error name and strips it if found.
 *
 * If stripped, the message of `error` will correspond exactly to what was received on the wire.
 *
 * This is typically used when presenting errors to the end user.
 *
 * @param error an error
 * @returns true if information was stripped; false otherwise
 * @since 2.26
 */
function dbusErrorStripRemoteError(error: GLibError): boolean {
    const isStripped = generatedStripRemoteError(error);
    updateErrorMessage(error);

    return isStripped;
}

export { DBusError, dbusErrorStripRemoteError };
