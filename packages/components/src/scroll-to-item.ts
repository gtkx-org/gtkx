import * as Gtk from "@gtkx/gi/gtk";
import type { ItemView } from "./internal/item-view.js";
import type { ScrollAlignment, ScrollToItemOptions } from "./types.js";
import { getViewState, positionFor } from "./internal/collection.js";
import { findList } from "./internal/first-header.js";
import { afterLayout, whenMapped } from "./internal/layout.js";
import { findRowPlace, type RowPlace, scrollToPosition } from "./internal/scrolling.js";
import { findRowPosition } from "./item-factory.js";

/** The alignments in a horizontal view that runs from right to left, whose rows GTK places from the left. */
const MIRRORED: Record<ScrollAlignment, ScrollAlignment> = {
    start: "end",
    center: "center",
    end: "start",
    nearest: "nearest",
};
/** Stops aligning the row that each view is scrolling to in this frame. */
const alignments: WeakMap<ItemView, () => void> = new WeakMap();

/**
 * Whether the horizontal position of a view that runs from right to left counts from its right end.
 *
 * TODO: GTK 4.22 counts from the left end and Glitter from the right one, and both have the same version, so this looks
 * at where a viewport starts. Remove once GTKX requires a GTK that counts from the right end.
 * https://github.com/gtkx-org/gtkx/issues/2691
 */
function isCountedFromRight(): boolean {
    const viewport = new Gtk.Viewport();
    const content = new Gtk.Box();
    content.setSizeRequest(2, 1);
    viewport.setDirection(Gtk.TextDirection.RTL);
    viewport.setChild(content);
    viewport.measure(Gtk.Orientation.HORIZONTAL, -1);
    viewport.allocate(1, 1, -1, null);

    return viewport.getHadjustment()?.getValue() === 0;
}

function findRow(list: Gtk.ListBase, position: number): Gtk.Widget | null {
    for (let row = list.getFirstChild(); row !== null; row = row.getNextSibling()) {
        if (findRowPosition(row) === position) {
            return row;
        }
    }

    return null;
}

/**
 * Returns where the row starts in the viewport once it is aligned. The nearest place is the one GTK gave the row, unless
 * the row turned out taller than GTK expected and is cut off there.
 */
function getAlignedStart({ start, end }: RowPlace, pageSize: number, align: ScrollAlignment): number {
    const room = pageSize - (end - start);

    switch (align) {
        case "start":
            return 0;
        case "center":
            return Math.round(room / 2);
        case "end":
            return room;
        case "nearest":
            return Math.min(Math.max(start, Math.min(0, room)), Math.max(0, room));
    }
}

/**
 * Scrolls to the item, and moves its row to its place once GTK has laid it out, within the same frame. The row takes its
 * height, and the rows around it theirs, as the frame renders their cells, so each layout of the frame aligns it again.
 * Another `scrollTo` then anchors the view at the row itself, so that it keeps its place as those rows change height.
 */
function scrollToAligned(view: ItemView, position: number, align: ScrollAlignment): void {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const orientation = list?.getOrientation() ?? Gtk.Orientation.VERTICAL;
    const isVertical = orientation === Gtk.Orientation.VERTICAL;
    const adjustment = isVertical ? view.getVadjustment() : view.getHadjustment();
    const surface = view.getNative()?.getSurface() ?? null;
    const clock = view.getFrameClock();

    if (list === null || adjustment === null || surface === null || clock === null) {
        return;
    }

    const isMirrored = !isVertical && list.getDirection() === Gtk.TextDirection.RTL;
    const sign = isMirrored && isCountedFromRight() ? -1 : 1;
    const onLayout = (): void => {
        const place = findRowPlace(findRow(list, position), list, orientation);

        if (place === null) {
            return;
        }

        const value = adjustment.getValue();
        const start = getAlignedStart(place, adjustment.getPageSize(), isMirrored ? MIRRORED[align] : align);
        adjustment.setValue(value + sign * (place.start - start));

        if (adjustment.getValue() !== value) {
            scrollToPosition(view, position, orientation);
        }
    };
    const stop = (): void => {
        surface.off("layout", onLayout);
        clock.off("after-paint", stop);
    };

    alignments.get(view)?.();
    alignments.set(view, stop);
    scrollToPosition(view, position, orientation);
    surface.on("layout", onLayout);
    clock.on("after-paint", stop);
}

/**
 * Scrolls a view rendered by {@link ListView}, {@link GridView} or {@link ColumnView} so that the row of an item is at
 * the top, in the middle or at the bottom of the viewport, or by the least that shows it. The row reaches its place
 * within one frame, so the user never sees it elsewhere. A view that GTK has not laid out yet, such as one that is just
 * opening or hidden, scrolls once it has. The keyboard focus and the selection stay where they are, and a view that
 * `shouldStickToEnd` or `shouldStickToStart` keeps at an edge stops following it, unless the row is at that edge.
 *
 * It does nothing when the view shows no row for the id, as for an item nested in a collapsed row; {@link findPosition}
 * tells whether it does. When several rows have the id, it scrolls to the first.
 *
 * @param view The view, from the component's `ref`.
 * @param id The id of the item.
 * @param options Where in the viewport to show the row.
 * @throws When no `ListView`, `GridView` or `ColumnView` rendered the view.
 */
function scrollToItem(
    view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView,
    id: string,
    { align = "nearest" }: ScrollToItemOptions = {},
): void {
    const state = getViewState(view, "scrollToItem");
    const scroll = (): void => {
        const position = positionFor(state, id);

        if (position !== -1) {
            scrollToAligned(view, position, align);
        }
    };

    whenMapped(view, () => {
        if (view.getVadjustment()?.getPageSize() === 0) {
            afterLayout(view, scroll);
        } else {
            scroll();
        }
    });
}

export { scrollToItem };
