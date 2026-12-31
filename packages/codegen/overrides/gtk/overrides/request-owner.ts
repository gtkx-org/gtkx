import { signalAddEmissionHook, signalLookup, typeClassRef } from "@gtkx/gi/gobject";
import { getHandle, initializeWrapper, t } from "@gtkx/runtime/internal";
import { FileChooserNative, FileChooserWidget, FileDialog, LockButton } from "../gtk.js";

const reference = t.bind("libgobject-2.0.so.0", "g_object_ref", [t.object()], t.void);
const keptSignals: Set<string> = new Set();

const keepOwners = (owner: typeof FileChooserWidget | typeof LockButton, signal: string): void => {
    if (keptSignals.has(signal)) {
        return;
    }

    keptSignals.add(signal);
    typeClassRef(owner);

    signalAddEmissionHook(signalLookup(signal, owner), 0, (_hint, values) => {
        const object = values[0]?.getObject();

        if (object instanceof owner) {
            reference(getHandle(object));
        }

        return true;
    });
};

const keepPastedChoosers = (): void => {
    keepOwners(FileChooserWidget, "location-popup-on-paste");
};

/* TODO: A lock button of GTK 4.22 stays part of its permission request, and a file chooser of its paste, until the answer
 * arrives. Keep a button from its first click on and a chooser from its first paste on, including the chooser inside a
 * file dialog. Remove once GTKX requires a GTK release that ends such a request with the widget that made it.
 * https://github.com/gtkx-org/gtkx/issues/4052
 * https://github.com/gtkx-org/gtkx/issues/4053
 */
for (const { prototype } of [FileChooserNative, FileDialog]) {
    Object.defineProperty(prototype, initializeWrapper, { value: keepPastedChoosers });
}

Object.defineProperty(LockButton.prototype, initializeWrapper, {
    value: (): void => {
        keepOwners(LockButton, "clicked");
    },
});

export { keepPastedChoosers };
