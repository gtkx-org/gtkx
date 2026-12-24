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
/** What {@link isCountedFromRight} found, or `null` until it has looked. */
const horizontal: { isFromRight: boolean | null } = { isFromRight: null };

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

const isOnScreen = (place: RowPlace | null, adjustment: Gtk.Adjustment): place is RowPlace =>
    place !== null && place.start < adjustment.getPageSize() && place.end > 0;

function measureFromRight(): boolean {
    const viewport = new Gtk.Viewport();
    const content = new Gtk.Box();
    content.setSizeRequest(2, 1);
    viewport.setDirection(Gtk.TextDirection.RTL);
    viewport.setChild(content);
    viewport.measure(Gtk.Orientation.HORIZONTAL, -1);
    viewport.allocate(1, 1, -1, null);

    return viewport.getHadjustment()?.getValue() === 0;
}

/**
 * Whether the horizontal position of a view that runs from right to left counts from its right end.
 *
 * TODO: GTK 4.22 counts from the left end and Glitter from the right one, and both have the same version, so this looks
 * at where a viewport starts. Remove once GTKX requires a GTK that counts from the right end.
 * https://github.com/gtkx-org/gtkx/issues/2691
 */
function isCountedFromRight(): boolean {
    horizontal.isFromRight ??= measureFromRight();

    return horizontal.isFromRight;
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

export {
    findRowPlace,
    getEnd,
    isAtEnd,
    isCountedFromRight,
    isNear,
    isOnScreen,
    type RowPlace,
    scrollToPosition,
    TOLERANCE,
};
