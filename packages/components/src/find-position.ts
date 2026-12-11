import * as Gtk from "@gtkx/gi/gtk";
import { positionFor, stateFor } from "./internal/collection.js";

/**
 * Returns the position of the row that shows an item in a view rendered by {@link ListView}, {@link GridView} or
 * {@link ColumnView}, for GTK's own `scrollTo` and the other view methods that take a position. The position counts the
 * rows the view shows: section headers do not count, and a tree row has a position only while the rows it is nested in
 * are expanded. When several rows have the id, it returns the position of the first.
 *
 * @param view The view, from the component's `ref`.
 * @param id The id of the item.
 * @returns The position of the row, or `Gtk.INVALID_LIST_POSITION` when the view shows no row for the id.
 * @throws When no `ListView`, `GridView` or `ColumnView` rendered the view.
 */
function findPosition(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView, id: string): number {
    const selection = view.getModel();
    const state = stateFor(
        selection instanceof Gtk.SingleSelection ||
            selection instanceof Gtk.MultiSelection ||
            selection instanceof Gtk.NoSelection
            ? selection.getModel()
            : null,
    );

    if (state === undefined) {
        throw new Error("findPosition takes a view that ListView, GridView or ColumnView renders.");
    }

    const position = positionFor(state, id);

    return position === -1 ? Gtk.INVALID_LIST_POSITION : position;
}

export { findPosition };
