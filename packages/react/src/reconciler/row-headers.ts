import * as Gtk from "@gtkx/gi/gtk";
import type { ElementBehavior } from "./registry.js";
import { holdingOneChild, slot } from "./behaviors.js";

const rowHeaders: WeakMap<Gtk.ListBoxRow, Gtk.Widget | null> = new WeakMap();
const headedLists: WeakSet<Gtk.ListBox> = new WeakSet();

const showHeadersIn = (list: Gtk.Widget | null): void => {
    if (list instanceof Gtk.ListBox && !headedLists.has(list)) {
        headedLists.add(list);

        list.setHeaderFunc((row) => {
            row.setHeader(rowHeaders.get(row) ?? null);
        });
    }
};

const setRowHeader = (row: Gtk.ListBoxRow, header: Gtk.Widget | null): void => {
    if (!rowHeaders.has(row)) {
        showHeadersIn(row.getParent());

        row.on("notify::parent", () => {
            showHeadersIn(row.getParent());
        });
    }

    rowHeaders.set(row, header);
    row.changed();
};

const rowHeader: ElementBehavior = holdingOneChild(
    slot<Gtk.ListBoxRow, Gtk.Widget>("header", Gtk.Widget, {
        attach: setRowHeader,
        detach: (row, _header, info) => {
            setRowHeader(row, info.remaining.at(-1) ?? null);
        },
    }),
);

export { rowHeader };
