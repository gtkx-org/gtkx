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

const getTreeRow = (model: Gtk.SelectionModel, position: number): Gtk.TreeListRow => {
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

export { getItemKeys, getSelectionModel, getTreeRow };
