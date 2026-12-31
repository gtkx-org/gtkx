import * as Gtk from "@gtkx/gi/gtk";
import type { ItemView } from "./item-view.js";

type RowPlace = {
    row: Gtk.Widget;
    start: number;
    end: number;
};

const TOLERANCE = 1;
const horizontal: { isFromRight: boolean | null } = { isFromRight: null };

const isNear = (pixels: number, place: number): boolean => Math.abs(pixels - place) <= TOLERANCE;
const getEnd = (adjustment: Gtk.Adjustment): number => adjustment.getUpper() - adjustment.getPageSize();
const isAtEnd = (adjustment: Gtk.Adjustment): boolean => adjustment.getValue() >= getEnd(adjustment) - TOLERANCE;

const isMirrored = (list: Gtk.ListBase, orientation: Gtk.Orientation): boolean =>
    orientation === Gtk.Orientation.HORIZONTAL && list.getDirection() === Gtk.TextDirection.RTL;

function findRowPlace(
    row: Gtk.Widget | null,
    list: Gtk.ListBase,
    orientation: Gtk.Orientation = Gtk.Orientation.VERTICAL,
): RowPlace | null {
    if (row?.getParent() !== list || !row.getChildVisible()) {
        return null;
    }

    const [, bounds] = row.computeBounds(list);

    if (orientation === Gtk.Orientation.VERTICAL) {
        return { row, start: bounds.getY(), end: bounds.getY() + bounds.getHeight() };
    }

    const left = bounds.getX();
    const right = left + bounds.getWidth();
    const width = list.getWidth();

    return isMirrored(list, orientation)
        ? { row, start: width - right, end: width - left }
        : { row, start: left, end: right };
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

function isCountedFromRight(): boolean {
    horizontal.isFromRight ??= measureFromRight();

    return horizontal.isFromRight;
}

function scrollToPosition(
    view: ItemView,
    position: number,
    orientation: Gtk.Orientation = Gtk.Orientation.VERTICAL,
    focusColumn: Gtk.ColumnViewColumn | null = null,
): void {
    const scroll = new Gtk.ScrollInfo();
    scroll.setEnableHorizontal(orientation === Gtk.Orientation.HORIZONTAL || focusColumn !== null);
    scroll.setEnableVertical(orientation === Gtk.Orientation.VERTICAL);

    if (view instanceof Gtk.ColumnView) {
        const flags = focusColumn === null ? Gtk.ListScrollFlags.NONE : Gtk.ListScrollFlags.FOCUS;
        view.scrollTo(position, focusColumn, flags, scroll);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.NONE, scroll);
    }
}

export {
    findRowPlace,
    getEnd,
    isAtEnd,
    isCountedFromRight,
    isMirrored,
    isNear,
    isOnScreen,
    type RowPlace,
    scrollToPosition,
    TOLERANCE,
};
