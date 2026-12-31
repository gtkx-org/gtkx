import type * as Gio from "@gtkx/gi/gio";
import type { RefObject } from "react";
import { type ItemKey, ItemObject } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";

type SelectionOwner = { getModel: () => Gtk.SelectionModel | null };

const getSelectionModel = (viewRef: RefObject<SelectionOwner | null>): Gtk.SelectionModel => {
    const model = viewRef.current?.getModel() ?? null;

    if (model === null) {
        throw new TypeError("Expected the view to expose a selection model");
    }

    return model;
};

const getTreeRow = (model: Gio.ListModel, position: number): Gtk.TreeListRow => {
    const row = model.getItem(position);

    if (!(row instanceof Gtk.TreeListRow)) {
        throw new TypeError("Expected a tree list row");
    }

    return row;
};

const getItemKeys = (model: Gtk.SelectionModel | null): (ItemKey | null)[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => {
        const item = model?.getItem(position);

        return item instanceof ItemObject ? item.key : null;
    });

const countRepeatedItems = (model: Gio.ListModel | null | undefined): number => {
    const items = Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => model?.getItem(position));

    return items.length - new Set(items).size;
};

export { countRepeatedItems, getItemKeys, getSelectionModel, getTreeRow };
