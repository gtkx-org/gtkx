import * as Gtk from "@gtkx/gi/gtk";
import type { ItemView } from "./item-view.js";

/** Where a view has a row, in pixels from the top of the viewport, or from its left in a horizontal view. */
type RowPlace = {
    row: Gtk.Widget;
    start: number;
    end: number;
};

/** How far off its place a view or a row still counts as there: GTK places both to the whole pixel. */
const TOLERANCE = 1;

const isNear = (pixels: number, place: number): boolean => Math.abs(pixels - place) <= TOLERANCE;

/** Returns the value that shows the end of the content. */
const getEnd = (adjustment: Gtk.Adjustment): number => adjustment.getUpper() - adjustment.getPageSize();

const isAtEnd = (adjustment: Gtk.Adjustment): boolean => adjustment.getValue() >= getEnd(adjustment) - TOLERANCE;

/**
 * Finds where the list has the row, or `null` for a row out of view, whose bounds GTK leaves as they were. GTK counts a
 * row next to the viewport as in view.
 */
function findRowPlace(
    row: Gtk.Widget | null,
    list: Gtk.ListBase,
    orientation: Gtk.Orientation = Gtk.Orientation.VERTICAL,
): RowPlace | null {
    if (row?.getParent() !== list || !row.getChildVisible()) {
        return null;
    }

    const [, bounds] = row.computeBounds(list);
    const isVertical = orientation === Gtk.Orientation.VERTICAL;
    const start = isVertical ? bounds.getY() : bounds.getX();

    return { row, start, end: start + (isVertical ? bounds.getHeight() : bounds.getWidth()) };
}

/** Scrolls the view by the least that shows the item at the position, and in the one orientation alone. */
function scrollToPosition(
    view: ItemView,
    position: number,
    orientation: Gtk.Orientation = Gtk.Orientation.VERTICAL,
): void {
    const scroll = new Gtk.ScrollInfo();
    scroll.setEnableHorizontal(orientation === Gtk.Orientation.HORIZONTAL);
    scroll.setEnableVertical(orientation === Gtk.Orientation.VERTICAL);

    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.NONE, scroll);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.NONE, scroll);
    }
}

export { getEnd, findRowPlace, isAtEnd, isNear, type RowPlace, scrollToPosition };
