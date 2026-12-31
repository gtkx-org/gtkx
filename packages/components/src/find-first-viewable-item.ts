import type * as Gtk from "@gtkx/gi/gtk";
import type { ItemPlace } from "./types.js";
import { getViewState, idAt } from "./internal/collection.js";
import { findViewport, getStartWithHeader } from "./internal/item-place.js";
import { findRowPlace } from "./internal/scrolling.js";
import { findFirstShown, findFirstPosition } from "./internal/viewable-items.js";

/**
 * Returns the place where a view rendered by {@link ListView}, {@link GridView} or {@link ColumnView} is scrolled to:
 * the first item on screen and how far its row is scrolled past the top. Pass it to {@link scrollToItem} with
 * `align: "start"` to open a list where the user left it, for example after the app restarts. The scroll position of
 * the view cannot do that, since GTK estimates the heights of rows it has not shown.
 *
 * @param view The view, from the component's `ref`.
 * @returns The first item on screen and its offset, or `null` when the view shows no item yet.
 * @throws When no `ListView`, `GridView` or `ColumnView` rendered the view.
 */
function findFirstViewableItem(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView): ItemPlace | null {
    const state = getViewState(view, "findFirstViewableItem");
    const viewport = findViewport(view);

    if (viewport === null) {
        return null;
    }

    const first = findFirstShown(viewport.list, viewport.adjustment);
    const place = findRowPlace(first, viewport.list, viewport.orientation);
    const position = findFirstPosition(first);

    if (place === null || position === null) {
        return null;
    }

    const id = idAt(state, position);

    return id === null ? null : { id, offset: 0 - getStartWithHeader(viewport, position, place) };
}

export { findFirstViewableItem };
