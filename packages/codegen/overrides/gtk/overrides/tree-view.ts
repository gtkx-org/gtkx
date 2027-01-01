import { KEY_Down, KEY_G, KEY_g, KEY_KP_Down, KEY_KP_Up, KEY_Up, ModifierType } from "@gtkx/gi/gdk";
import { keepWrapper } from "@gtkx/runtime/internal";
import { Entry, EventControllerKey, SearchEntry, Text, TreeView } from "../gtk.js";

type SearchField = { entry: SearchEntry; disconnect: () => void };

const methods: {
    getSearchEntry: TreeView["getSearchEntry"];
    setSearchEntry: TreeView["setSearchEntry"];
} = TreeView.prototype;

const { getSearchEntry, setSearchEntry } = methods;
const searchFields: WeakMap<TreeView, SearchField> = new WeakMap();
const ARROW_KEYS: Set<number> = new Set([KEY_Up, KEY_KP_Up, KEY_Down, KEY_KP_Down]);

const isMatchKey = (keyval: number, state: ModifierType): boolean =>
    ARROW_KEYS.has(keyval) || ((keyval === KEY_g || keyval === KEY_G) && (state & ModifierType.CONTROL_MASK) !== 0);

const findText = (entry: Entry | SearchEntry): Text | null => {
    const text = entry.getDelegate();

    return text instanceof Text ? text : null;
};

const findKeyController = (entry: Entry | SearchEntry): EventControllerKey | null => {
    const controllers = findText(entry)?.observeControllers();

    for (let index = 0; index < (controllers?.getNItems() ?? 0); index += 1) {
        const controller = controllers?.getItem(index);

        if (controller instanceof EventControllerKey && controller.getImContext() !== null) {
            return controller;
        }
    }

    return null;
};

const passMatchKeys = (entry: SearchEntry, proxy: Entry): (() => void) => {
    const controller = findKeyController(entry);

    const onKeyPressed = (keyval: number, keycode: number, state: ModifierType): boolean =>
        isMatchKey(keyval, state) && findKeyController(proxy)?.emit("key-pressed", keyval, keycode, state) === true;

    controller?.on("key-pressed", onKeyPressed);

    return () => controller?.off("key-pressed", onKeyPressed);
};

/* TODO: A tree view of GTK 4.22 takes the search entry that it replaces for a `GtkEntry`, which ends the app when it is
 * a `GtkSearchEntry`. Give it a `GtkEntry` with the same text instead, and pass on the keys that go from match to match.
 * Remove once every GTK release that GTKX supports replaces a `GtkSearchEntry`, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4224
 */
methods.setSearchEntry = function (this: TreeView, entry): void {
    searchFields.get(this)?.disconnect();
    searchFields.delete(this);
    const buffer = entry instanceof SearchEntry ? findText(entry)?.getBuffer() : undefined;

    if (!(entry instanceof SearchEntry) || buffer === undefined) {
        setSearchEntry.call(this, entry);

        return;
    }

    const proxy = Entry.newWithBuffer(buffer);
    setSearchEntry.call(this, proxy);
    keepWrapper(this);
    searchFields.set(this, { entry, disconnect: passMatchKeys(entry, proxy) });
};

methods.getSearchEntry = function (this: TreeView) {
    return searchFields.get(this)?.entry ?? getSearchEntry.call(this);
};
