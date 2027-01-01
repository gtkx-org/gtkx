import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getSignalBaseName } from "@gtkx/runtime";
import { isRunningHandler } from "@gtkx/runtime/internal";
import { blockSignals } from "../utils/blocked-signals.js";

type HeldRows = { start: number; count: number };

const ITEMS_CHANGED = "items-changed";
const watchedModels: WeakSet<Gio.ListModel> = new WeakSet();

const isRowNotification = (object: object, signal: string): boolean =>
    getSignalBaseName(signal) === "notify" &&
    (object instanceof Gtk.ListItem || object instanceof Gtk.ListHeader || object instanceof Gtk.ColumnViewRow);

const isRowHandler = (object: object, signal: string): boolean =>
    object instanceof Gtk.ListItemFactory ||
    isRowNotification(object, signal) ||
    (signal === "map" && object instanceof Gtk.Widget && object.getAncestor(Gtk.ListBase) !== null);

/**
 * TODO: GTK 4.22 calls the handlers of a list item factory, the `notify` handlers of its rows and the `map` handlers of
 * the widgets in them while it goes through the rows of a list, and reads freed memory when one of them removes rows.
 * Connect to the model of a list before GTK does, and report what such a handler changes in a microtask, when GTK is
 * done. GTK also reads past its last row when it looks at the rows again and the model has more items than it knows of,
 * so report at once that the list grew, except in that microtask, which the next one follows. Remove once a GTK release
 * lets these handlers change the list and GTKX requires it, or GTKX requires a Glitter release that does.
 * https://github.com/gtkx-org/gtkx/issues/4222
 */
const holdRowChanges = (model: Gio.ListModel): void => {
    const reference = new WeakRef(model);
    let held: HeldRows | null = null;
    let isReleasing = false;
    let unblockEarlier: (() => void) | null = null;

    const report = (watched: Gio.ListModel, position: number, removed: number, added: number): void => {
        unblockEarlier = blockSignals(watched, Gio.ListStore, [ITEMS_CHANGED], handler);
        watched.itemsChanged(position, removed, added);
    };

    const holdRows = (watched: Gio.ListModel, rows: HeldRows): HeldRows => {
        queueMicrotask(() => {
            held = null;
            isReleasing = true;

            try {
                report(watched, rows.start, rows.count - rows.start, watched.getNItems() - rows.start);
            } finally {
                isReleasing = false;
            }
        });

        return rows;
    };

    const handler = model.connect(ITEMS_CHANGED, (position, removed, added) => {
        const watched = reference.deref();

        if (unblockEarlier !== null) {
            unblockEarlier();
            unblockEarlier = null;

            return;
        }

        if (watched === undefined || (held === null && !isRunningHandler(isRowHandler))) {
            return;
        }

        GObject.signalStopEmissionByName(watched, ITEMS_CHANGED);
        const count = watched.getNItems();
        held ??= holdRows(watched, { start: position, count: count - added + removed });
        held.start = Math.min(held.start, position);
        const known = held.count;

        if (count > known && !isReleasing) {
            held.start = 0;
            held.count = count;
            report(watched, known, 0, count - known);
        }
    });
};

const watchRowModel = (model: unknown): void => {
    if (model instanceof Gio.ListModel && !watchedModels.has(model)) {
        watchedModels.add(model);
        holdRowChanges(model);
    }
};

export { isRowNotification, watchRowModel };
