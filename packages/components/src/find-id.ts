import type * as Gtk from "@gtkx/gi/gtk";
import { getViewState, idAt } from "./internal/collection.js";

/**
 * Returns the id of the item that a view rendered by {@link ListView}, {@link GridView} or {@link ColumnView} shows at a
 * position, such as the one `onActivate` reports. The position counts the rows the view shows, as that of
 * {@link findPosition} does, so in a tree it is not an index in `items`.
 *
 * @param view The view, from the component's `ref` or from the handler's own arguments.
 * @param position The position of the row.
 * @returns The id of the item, or `null` when the view shows no row at the position.
 * @throws When no `ListView`, `GridView` or `ColumnView` rendered the view.
 */
function findId(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView, position: number): string | null {
    return idAt(getViewState(view, "findId"), position);
}

export { findId };
