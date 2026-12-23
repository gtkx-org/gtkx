import type * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import { findList, isPastFirstHeader } from "./internal/first-header.js";
import { findFocusedRow, isKeepingListFocus } from "./internal/list-focus.js";

type StickyView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

/** Where a view has a row, in pixels from the start of the viewport. */
type RowPlace = {
    row: Gtk.Widget;
    start: number;
    end: number;
};

/** Where a view that shows its end has its last row. */
type Place = RowPlace & {
    /** The position of the row's item in the view's model. */
    position: number;
    /** The height of the viewport. */
    pageSize: number;
    /** Whether the view shows its start as well, as one whose rows all fit does. */
    isAtStart: boolean;
};

/**
 * The item that a view was last scrolled to, whose place GTK keeps: its last item, its last item before GTK had
 * measured the row, which GTK puts just below the viewport, the item that was its last before others arrived, or any
 * other item.
 */
type Anchor = "last" | "unmeasured-last" | "former-last" | "other";

type Follower = {
    view: StickyView | null;
    surface: Gdk.Surface | null;
    /** Whether the user left the view at its end, so that it follows its items. */
    isFollowing: boolean;
    anchor: Anchor;
    /** Whether items arrived or left since GTK last laid out the view. */
    hasNewItems: boolean;
    /** Where the last row was in the last layout, or `null` until GTK has laid out the row the view scrolls to. */
    place: Place | null;
    /** The row that last held the focus in the view, which GTK focuses again without scrolling when it returns. */
    focusedRow: Gtk.Widget | null;
    onLayout: () => void;
};

/** How far off its place a view or a row still counts as there: GTK places both to the whole pixel. */
const TOLERANCE = 1;

const isAtEnd = (adjustment: Gtk.Adjustment): boolean =>
    adjustment.getValue() >= adjustment.getUpper() - adjustment.getPageSize() - TOLERANCE;

const isAtStart = (list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    adjustment.getValue() === 0 || (list instanceof Gtk.ListView && isPastFirstHeader(list));

const isNear = (pixels: number, place: number): boolean => Math.abs(pixels - place) <= TOLERANCE;

const getLastPosition = (view: StickyView): number => (view.getModel()?.getNItems() ?? 0) - 1;

/**
 * Finds where the list has the row, or `null` for a row out of view, whose bounds GTK leaves as they were. GTK counts a
 * row next to the viewport as in view.
 */
function findRowPlace(row: Gtk.Widget | null, list: Gtk.ListBase): RowPlace | null {
    if (row?.getParent() !== list || !row.getChildVisible()) {
        return null;
    }

    const [, bounds] = row.computeBounds(list);
    const start = bounds.getY();

    return { row, start, end: start + bounds.getHeight() };
}

/**
 * Scrolls the view, and only vertically, so that its last item ends at the end of the viewport, and anchors it there.
 * GTK 4.22 cannot anchor a view that it has not given a size yet, which starts at its first row until it has.
 */
function scrollToLastItem(follower: Follower, view: StickyView): void {
    const last = getLastPosition(view);

    if (last < 0 || view.getVadjustment()?.getPageSize() === 0) {
        return;
    }

    const scroll = new Gtk.ScrollInfo();
    scroll.setEnableHorizontal(false);

    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(last, null, Gtk.ListScrollFlags.NONE, scroll);
    } else {
        view.scrollTo(last, Gtk.ListScrollFlags.NONE, scroll);
    }

    follower.anchor = follower.hasNewItems ? "unmeasured-last" : "last";
}

/** Whether a view whose last row had no place yet shows what GTK shows of one that nobody has scrolled since. */
function isLastItemReached({ anchor }: Follower, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean {
    const last = findRowPlace(list.getLastChild(), list);
    const isOnScreen = last !== null && last.start < adjustment.getPageSize();

    switch (anchor) {
        case "last":
            return isOnScreen;
        case "unmeasured-last":
            return last !== null;
        case "former-last":
            return true;
        case "other":
            return isOnScreen || isAtStart(list, adjustment);
    }
}

/**
 * Whether GTK alone moved the view off its end as it laid out its rows. Whatever changes above or below the row it is
 * anchored at, GTK keeps the start or the end of that row in place, unless too few rows are left above it. A scroll by
 * the user or the app moves the row.
 */
function hasKeptPlace(follower: Follower, view: StickyView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean {
    const { place } = follower;

    if (place === null) {
        return isLastItemReached(follower, list, adjustment);
    }

    if (place.isAtStart && isAtStart(list, adjustment)) {
        return true;
    }

    const row = findRowPlace(place.row, list);
    const isLast = place.row.getNextSibling() === null;

    if (row === null || isLast !== (place.position === getLastPosition(view))) {
        return false;
    }

    return (
        adjustment.getPageSize() !== place.pageSize ||
        isNear(row.start, place.start) ||
        isNear(row.end, place.end) ||
        (adjustment.getValue() === 0 && row.start < place.start)
    );
}

/**
 * Moves the view to its end. `scrollTo` shows the start of a row taller than the viewport, so a last row that is
 * already on screen is brought to its end through the adjustment.
 */
function moveToEnd(follower: Follower, view: StickyView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): void {
    const last = findRowPlace(list.getLastChild(), list);

    if (last === null) {
        follower.place = null;
        scrollToLastItem(follower, view);

        return;
    }

    const pageSize = adjustment.getPageSize();
    const end = adjustment.getUpper() - pageSize;
    const distance = end - adjustment.getValue();
    adjustment.setValue(end);
    follower.anchor = "last";
    follower.place = {
        row: last.row,
        start: last.start - distance,
        end: last.end - distance,
        position: getLastPosition(view),
        pageSize,
        isAtStart: false,
    };
}

/**
 * Records where the last row is in a view at its end, and anchors the view at it unless it is anchored there already.
 * GTK also stops at the end of a view whose anchor lies further on, such as a row it expected to be taller. A row
 * taller than the viewport is anchored by its end since the view moved there, and `scrollTo` would show its start.
 */
function keepAtEnd(follower: Follower, view: StickyView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): void {
    const { place } = follower;
    const last = findRowPlace(list.getLastChild(), list);

    if (last === null) {
        follower.place = null;

        return;
    }

    const isInPlace = place?.row === last.row && isNear(last.start, place.start);
    follower.place = {
        ...(isInPlace ? place : last),
        position: getLastPosition(view),
        pageSize: adjustment.getPageSize(),
        isAtStart: isAtStart(list, adjustment),
    };

    if (last.start >= 0 && !(isInPlace && follower.anchor === "last")) {
        scrollToLastItem(follower, view);
    }
}

/** Decides whether the view still follows its end once GTK has laid it out, and moves it back to its end if it does. */
function settle(follower: Follower, view: StickyView): void {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const adjustment = view.getVadjustment();

    if (list === null || adjustment === null || adjustment.getPageSize() === 0 || !view.getMapped()) {
        return;
    }

    follower.hasNewItems = false;

    if (isAtEnd(adjustment)) {
        follower.isFollowing = true;
        keepAtEnd(follower, view, list, adjustment);
    } else if (follower.isFollowing) {
        follower.isFollowing = hasKeptPlace(follower, view, list, adjustment);

        if (follower.isFollowing) {
            moveToEnd(follower, view, list, adjustment);
        }
    }
}

function createFollower(): Follower {
    const follower: Follower = {
        view: null,
        surface: null,
        isFollowing: false,
        anchor: "other",
        hasNewItems: false,
        place: null,
        focusedRow: null,
        onLayout: () => {
            if (follower.view !== null) {
                settle(follower, follower.view);
            }
        },
    };

    return follower;
}

/** Scrolls the view to its last item before GTK lays it out again, and lets that layout say where the item's row is. */
function follow(follower: Follower, view: StickyView): void {
    follower.isFollowing = true;
    follower.place = null;
    scrollToLastItem(follower, view);
}

/**
 * Keeps the place of the last row as items arrive and leave. Once that row's item leaves, only its successor can show
 * whether the view follows on.
 */
function observeItems(follower: Follower, view: StickyView, position: number, removed: number, added: number): void {
    const { place } = follower;
    const adjustment = view.getVadjustment();
    follower.hasNewItems = true;

    if (!follower.isFollowing || adjustment === null || (place !== null && position > place.position)) {
        return;
    }

    if (place !== null && position + removed <= place.position) {
        follower.place = { ...place, position: place.position + added - removed };
    } else if (place === null || isAtEnd(adjustment)) {
        follow(follower, view);
    } else {
        follower.isFollowing = false;
    }
}

/**
 * Whether GTK is moving the focus off the row, which has just left the view with its item, to the row that takes its
 * place. It does so while the model reports the change, before {@link observeItems} hears of it.
 */
function isLosingRow(view: StickyView, row: Gtk.Widget | null): boolean {
    const model = view.getModel();

    return row?.getParent() === null && model !== null && GObject.signalGetInvocationHint(model) !== null;
}

/**
 * Follows the end once the focus moves to the last row, as the End key moves it. GTK scrolls to the focused row and can
 * stop short of the end: items that arrive first lie past the row, and it places a row it has not shown by an
 * estimated height. GTK keeps widgets only for the focused row and the rows around the item it is anchored at, so a
 * focused row that no row follows is checked again once the view is anchored at its last item. `scrollTo` with the
 * focus flag moves the focus before it scrolls, so its own scroll replaces that anchor. Focus that returns to the row
 * that last held it leaves the view where it is, as GTK does, and so does focus that leaves a removed row for the row
 * that takes its place.
 */
function observeFocus(follower: Follower, view: StickyView): void {
    const { focusedRow } = follower;
    const row = findFocusedRow(view);

    if (row === null || row === focusedRow) {
        return;
    }

    follower.focusedRow = row;

    if (isKeepingListFocus() || isLosingRow(view, focusedRow)) {
        return;
    }

    const { isFollowing, place } = follower;

    if (row.getNextSibling() === null) {
        scrollToLastItem(follower, view);
    }

    const isLast = row.getNextSibling() === null;
    follower.isFollowing = isLast || isFollowing;
    follower.anchor = isLast ? follower.anchor : "other";
    follower.place = isLast ? null : place;
}

function observeScroll(follower: Follower, adjustment: Gtk.Adjustment): void {
    if (!follower.isFollowing && isAtEnd(adjustment)) {
        follower.isFollowing = true;
        follower.anchor = follower.hasNewItems ? "former-last" : "other";
        follower.place = null;
    }
}

function detach(follower: Follower): void {
    follower.surface?.off("layout", follower.onLayout);
    follower.view = null;
    follower.surface = null;
    follower.isFollowing = false;
    follower.anchor = "other";
    follower.place = null;
}

function attach(follower: Follower, view: StickyView | null): void {
    const surface = view?.getNative()?.getSurface() ?? null;
    const adjustment = view?.getVadjustment() ?? null;
    detach(follower);

    if (view === null || surface === null) {
        return;
    }

    follower.view = view;
    follower.surface = surface;
    follower.hasNewItems = true;
    surface.on("layout", follower.onLayout);

    if (adjustment === null || isAtEnd(adjustment)) {
        follow(follower, view);
    }

    surface.requestLayout();
}

/** Keeps a view at its end as {@link useStickToEnd} does, and returns the state that says whether it follows. */
function useFollower(view: StickyView | null): Follower {
    const adjustment = useProperty(view, "vadjustment") ?? null;
    const model = useProperty(view, "model") ?? null;
    const root = useProperty(view, "root") ?? null;
    const [follower] = useState(createFollower);

    useSignal(view, "realize", () => attach(follower, view), { isImmediate: true });
    useSignal(view, "unrealize", () => detach(follower));
    useLayoutEffect(() => () => detach(follower), [follower, view]);
    useSignal(model, "items-changed", (position, removed, added) => {
        if (view !== null) {
            observeItems(follower, view, position, removed, added);
        }
    });
    useSignal(root instanceof Gtk.Window ? root : null, "notify::focus-widget", () => {
        if (view !== null) {
            observeFocus(follower, view);
        }
    });
    useSignal(adjustment, "value-changed", () => {
        if (adjustment !== null) {
            observeScroll(follower, adjustment);
        }
    });

    return follower;
}

/**
 * Keeps a list view at the end of its items while they arrive, as a chat or a log does. The view starts at its end,
 * unless the app scrolls it elsewhere as it opens, and stops following once the user scrolls away from it, by pointer,
 * keyboard or `scrollTo`. It follows again when the user scrolls back to it or moves the focus to its last item, as the
 * End key does. A view that is already shown when the hook receives it follows only if it is at its end. The view also
 * stays at its end when its viewport resizes and when rows change height or leave. It moves within the frame that lays
 * out the new items, once GTK has set the bounds of its vertical adjustment, so it never shows them short of the end.
 *
 * @param view The view to keep at its end, or `null` to keep none.
 */
function useStickToEnd(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView | null): void {
    useFollower(view);
}

export { useFollower, useStickToEnd };
