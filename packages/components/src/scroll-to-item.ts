import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import type { ItemView } from "./internal/item-view.js";
import type { RowPlace } from "./internal/scrolling.js";
import type { ColumnScrollToItemOptions, ScrollAlignment, ScrollToItemOptions } from "./types.js";
import { type CollectionState, getViewState, positionFor } from "./internal/collection.js";
import { findColumn } from "./internal/columns.js";
import {
    estimateItemPlace,
    findItemPlace,
    findViewport,
    getStartWithHeader,
    scrollBy,
    type Span,
    type Viewport,
} from "./internal/item-place.js";
import { afterLayout, whenMapped } from "./internal/layout.js";
import { scrollToPosition } from "./internal/scrolling.js";

type Target = {
    view: ItemView;
    state: CollectionState;
    id: string;
    align: ScrollAlignment;
    offset: number;
    direction: number;
    focusColumn: string | undefined;
};

type ScrollHandlers = {
    onLayout: () => void;
    onItemsChanged: () => void;
    onStop: () => void;
};

const DURATION = 400;
const scrolls: WeakMap<ItemView, () => void> = new WeakMap();

function getAlignedStart({ start, end }: Span, pageSize: number, { align, direction }: Target): number {
    const room = pageSize - (end - start);

    switch (align) {
        case "start":
            return 0;
        case "center":
            return room / 2;
        case "end":
            return room;
        case "nearest": {
            const from = direction === 0 ? start : direction * Infinity;

            return Math.min(Math.max(from, Math.min(0, room)), Math.max(0, room));
        }
    }
}

function getDistance(viewport: Viewport, target: Target, position: number, row: RowPlace | null): number {
    const { state, align, offset } = target;
    const place = row ?? estimateItemPlace(viewport, state.model.getNItems(), position);
    const start = row !== null && align === "start" ? getStartWithHeader(viewport, position, row) : place.start;
    const shifted = { start: start + offset, end: place.end + offset };

    return Math.round(shifted.start - getAlignedStart(shifted, viewport.adjustment.getPageSize(), target));
}

function alignItem(viewport: Viewport, target: Target, position: number, row: RowPlace): boolean {
    const { orientation, adjustment } = viewport;
    const distance = getDistance(viewport, target, position, row);
    const isWhole = row.start >= distance && row.end - distance <= adjustment.getPageSize();
    const hasMoved = scrollBy(viewport, distance);

    if (hasMoved && isWhole) {
        scrollToPosition(target.view, position, orientation);
    }

    return hasMoved;
}

function startScroll({ view, state }: Target, { onLayout, onItemsChanged, onStop }: ScrollHandlers): () => void {
    const surface = view.getNative()?.getSurface() ?? null;

    const stop = (): void => {
        surface?.off("layout", onLayout);
        state.model.off("items-changed", onItemsChanged);
        onStop();
    };

    scrolls.get(view)?.();
    scrolls.set(view, stop);
    surface?.on("layout", onLayout);
    state.model.on("items-changed", onItemsChanged);

    return stop;
}

function findFocusColumn({ view, focusColumn }: Target): Gtk.ColumnViewColumn | null {
    return view instanceof Gtk.ColumnView && focusColumn !== undefined ? findColumn(view, focusColumn) : null;
}

function jumpToTarget(target: Target): void {
    const { view, state, id } = target;
    const viewport = findViewport(view);
    const clock = view.getFrameClock();
    const position = positionFor(state, id);

    if (viewport === null || clock === null || position === -1) {
        return;
    }

    const wholeRow: Target = { ...target, offset: 0 };
    let hasNewItems = false;
    let isAnchored = false;

    const onLayout = (): void => {
        const current = positionFor(state, id);
        const row = findItemPlace(viewport, current);

        if (row !== null) {
            if (isAnchored || !alignItem(viewport, wholeRow, current, row)) {
                alignItem(viewport, target, current, row);
            }

            hasNewItems = false;
            isAnchored = true;
        } else if (hasNewItems && current !== -1) {
            hasNewItems = false;
            isAnchored = false;
            scrollToPosition(view, current, viewport.orientation);
        }
    };

    const stop = startScroll(target, {
        onLayout,
        onItemsChanged: () => {
            hasNewItems = true;
        },
        onStop: () => {
            clock.off("after-paint", stop);
        },
    });

    scrollToPosition(view, position, viewport.orientation, findFocusColumn(target));
    clock.on("after-paint", stop);
}

function animateToTarget(target: Target): void {
    const { view, state, id } = target;
    const viewport = findViewport(view);

    if (viewport === null || positionFor(state, id) === -1) {
        return;
    }

    const { adjustment } = viewport;
    let value = adjustment.getValue();
    let remaining = 1;

    const measureDistance = (): number => {
        const position = positionFor(state, id);

        return position === -1 ? 0 : getDistance(viewport, target, position, findItemPlace(viewport, position));
    };

    const finish = (): void => {
        stop();
        whenMapped(view, () => jumpToTarget(target));
    };

    const onStep = (next: number): void => {
        if (adjustment.getValue() !== value) {
            stop();
        } else if (next === 0) {
            finish();
        } else {
            scrollBy(viewport, measureDistance() * (1 - next / remaining));
            remaining = next;
        }
    };

    const onLayout = (): void => {
        const direction = Math.sign(measureDistance());
        value = adjustment.getValue();

        if (target.direction === 0) {
            target.direction = direction;
        } else if (direction !== target.direction) {
            finish();
        }
    };

    const animation = Adw.TimedAnimation.new(view, 1, 0, DURATION, Adw.CallbackAnimationTarget.new(onStep));

    const stop = startScroll(target, {
        onLayout,
        onItemsChanged: () => {
            target.direction = 0;
        },
        onStop: () => {
            animation.pause();
        },
    });

    animation.play();
}

/**
 * Scrolls a view rendered by {@link ListView}, {@link GridView} or {@link ColumnView} so that the row of an item is at
 * the top, in the middle or at the bottom of the viewport, or by the least that shows it. Unless `isAnimated` is set,
 * the row reaches its place within one frame, so the user never sees it elsewhere, also when the items change in that
 * frame. A view that GTK has not laid out yet, such as one that is just opening or hidden, scrolls once it has. The
 * selection stays where it is, and so does the keyboard focus, unless `focusColumn` gives it to a cell of a
 * `ColumnView`. A view that `shouldStickToEnd` or `shouldStickToStart` keeps at an edge stops following it, unless the
 * row is at that edge.
 *
 * It does nothing when the view shows no row for the id, as for an item nested in a collapsed row; {@link findPosition}
 * tells whether it does. When several rows have the id, it scrolls to the first.
 *
 * @param view The view, from the component's `ref`.
 * @param id The id of the item.
 * @param options Where in the viewport to show the row, whether to animate the scroll, and in a `ColumnView`, the column
 *     whose cell to focus.
 * @throws When no `ListView`, `GridView` or `ColumnView` rendered the view.
 */
function scrollToItem(view: Gtk.ColumnView, id: string, options?: ColumnScrollToItemOptions): void;
function scrollToItem(
    view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView,
    id: string,
    options?: ScrollToItemOptions,
): void;
function scrollToItem(
    view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView,
    id: string,
    { align = "nearest", offset = 0, isAnimated = false, focusColumn }: ColumnScrollToItemOptions = {},
): void {
    const state = getViewState(view, "scrollToItem");
    const target: Target = { view, state, id, align, offset, direction: 0, focusColumn };

    const scroll = (): void => {
        if (isAnimated) {
            animateToTarget(target);
        } else {
            jumpToTarget(target);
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
