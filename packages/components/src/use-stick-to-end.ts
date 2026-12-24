import type * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import type { ItemView } from "./internal/item-view.js";
import type { StickToEndProps, StickToStartProps } from "./types.js";
import { useContentFollower } from "./internal/content-follower.js";
import { findList, isPastFirstHeader, isSectionHeader } from "./internal/first-header.js";
import { findFocusedRow, isKeepingListFocus } from "./internal/list-focus.js";
import { findRowPlace, isAtEnd, isNear, type RowPlace, scrollToPosition } from "./internal/scrolling.js";

/** The edge of its items that a view keeps showing. */
type Edge = "start" | "end";

/** Where a view that shows its edge has the row at that edge. */
type Place = RowPlace & {
    /** The position of the row's item in the view's model. */
    position: number;
    /** The height of the viewport. */
    pageSize: number;
    /** Whether the view shows its other edge as well, as one whose rows all fit does. */
    isAtOtherEdge: boolean;
};

/**
 * The item that a view was last scrolled to, whose place GTK keeps: the item at its edge, that item before GTK had
 * measured the row, which GTK puts just below the viewport at the end, the item that was at its edge before others
 * arrived, or any other item.
 */
type Anchor = "edge" | "unmeasured-edge" | "former-edge" | "other";

type Follower = {
    view: ItemView | null;
    edge: Edge;
    surface: Gdk.Surface | null;
    /** Whether the user left the view at its edge, so that it follows its items. */
    isFollowing: boolean;
    anchor: Anchor;
    /** Whether items arrived or left since GTK last laid out the view. */
    hasNewItems: boolean;
    /** Where the row at the edge was in the last layout, or `null` until GTK has laid out the row the view scrolls to. */
    place: Place | null;
    /** The row that last held the focus in the view, which GTK focuses again without scrolling when it returns. */
    focusedRow: Gtk.Widget | null;
    onLayout: () => void;
};

const isAtStart = (list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    adjustment.getValue() === 0 || (list instanceof Gtk.ListView && isPastFirstHeader(list));

const isAtEdge = (edge: Edge, adjustment: Gtk.Adjustment): boolean =>
    edge === "end" ? isAtEnd(adjustment) : isNear(adjustment.getValue(), 0);

const isAtOtherEdge = (edge: Edge, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    edge === "end" ? isAtStart(list, adjustment) : isAtEnd(adjustment);

/** Returns the position of the item at the edge, or `-1` in an empty view. */
function getEdgePosition(view: ItemView, edge: Edge): number {
    const last = (view.getModel()?.getNItems() ?? 0) - 1;

    return edge === "end" ? last : Math.min(0, last);
}

/**
 * Finds the row nearest to the edge among those that the list has widgets for. It is the row at the edge if it is on
 * screen, since GTK also keeps widgets for the rows next to those.
 */
function findEdgeRow(list: Gtk.Widget, edge: Edge): Gtk.Widget | null {
    if (edge === "end") {
        return list.getLastChild();
    }

    const first = list.getFirstChild();

    return first !== null && isSectionHeader(first) ? first.getNextSibling() : first;
}

/** Whether the row is the one nearest to the edge in its list. */
function isEdgeRow(row: Gtk.Widget, edge: Edge): boolean {
    const list = row.getParent();

    return list !== null && row === findEdgeRow(list, edge);
}

const isOnScreen = (place: RowPlace | null, adjustment: Gtk.Adjustment): place is RowPlace =>
    place !== null && place.start < adjustment.getPageSize() && place.end > 0;

/**
 * Scrolls the view, and only vertically, so that the item at its edge is at that edge of the viewport, and anchors it
 * there. GTK 4.22 cannot anchor a view that it has not given a size yet, which starts at its first row until it has.
 */
function scrollToEdgeItem(follower: Follower, view: ItemView): void {
    const position = getEdgePosition(view, follower.edge);

    if (position < 0 || view.getVadjustment()?.getPageSize() === 0) {
        return;
    }

    scrollToPosition(view, position);
    follower.anchor = follower.hasNewItems ? "unmeasured-edge" : "edge";
}

/** Whether a view whose edge had no place yet shows what GTK shows of one that nobody has scrolled since. */
function isEdgeReached({ edge, anchor }: Follower, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean {
    const place = findRowPlace(findEdgeRow(list, edge), list);
    const isShown = isOnScreen(place, adjustment);

    switch (anchor) {
        case "edge":
            return isShown;
        case "unmeasured-edge":
            return place !== null;
        case "former-edge":
            return true;
        case "other":
            return isShown || isAtStart(list, adjustment);
    }
}

/**
 * Whether GTK alone moved the view off its edge as it laid out its rows. Whatever changes above or below the row it is
 * anchored at, GTK keeps the start or the end of that row in place, unless too few rows are left on its other side. A
 * scroll by the user or the app moves the row.
 */
function hasKeptPlace(follower: Follower, view: ItemView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean {
    const { edge, place } = follower;

    if (place === null) {
        return isEdgeReached(follower, list, adjustment);
    }

    const isAtOther = isAtOtherEdge(edge, list, adjustment);

    if (place.isAtOtherEdge && isAtOther) {
        return true;
    }

    const row = findRowPlace(place.row, list);

    if (row === null || isEdgeRow(row.row, edge) !== (place.position === getEdgePosition(view, edge))) {
        return false;
    }

    const hasLeftEdge = edge === "end" ? row.start < place.start : row.start > place.start;

    return (
        adjustment.getPageSize() !== place.pageSize ||
        isNear(row.start, place.start) ||
        isNear(row.end, place.end) ||
        (isAtOther && hasLeftEdge)
    );
}

/**
 * Moves the view to its edge. `scrollTo` shows the start of a row taller than the viewport and leaves out a section
 * header, so a row that is already on screen is brought to its place through the adjustment.
 */
function moveToEdge(follower: Follower, view: ItemView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): void {
    const { edge } = follower;
    const place = findRowPlace(findEdgeRow(list, edge), list);

    if (!isOnScreen(place, adjustment)) {
        follower.place = null;
        scrollToEdgeItem(follower, view);

        return;
    }

    const pageSize = adjustment.getPageSize();
    const value = edge === "end" ? adjustment.getUpper() - pageSize : 0;
    const distance = value - adjustment.getValue();
    adjustment.setValue(value);
    follower.anchor = "edge";
    follower.place = {
        row: place.row,
        start: place.start - distance,
        end: place.end - distance,
        position: getEdgePosition(view, edge),
        pageSize,
        isAtOtherEdge: false,
    };
}

/**
 * Records where the row at the edge is in a view that shows it, and anchors the view at it unless it is anchored there
 * already. GTK also stops at the end of a view whose anchor lies further on, such as a row it expected to be taller. A
 * row taller than the viewport is anchored where the view moved to it, and `scrollTo` would show its start.
 */
function keepAtEdge(follower: Follower, view: ItemView, list: Gtk.ListBase, adjustment: Gtk.Adjustment): void {
    const { edge, place } = follower;
    const current = findRowPlace(findEdgeRow(list, edge), list);

    if (current === null) {
        follower.place = null;

        return;
    }

    const pageSize = adjustment.getPageSize();
    const isInPlace = place?.row === current.row && isNear(current.start, place.start);
    follower.place = {
        ...(isInPlace ? place : current),
        position: getEdgePosition(view, edge),
        pageSize,
        isAtOtherEdge: isAtOtherEdge(edge, list, adjustment),
    };

    if (current.end - current.start <= pageSize && !(isInPlace && follower.anchor === "edge")) {
        scrollToEdgeItem(follower, view);
    }
}

/** Decides whether the view still follows its edge once GTK has laid it out, and moves it back there if it does. */
function settle(follower: Follower, view: ItemView): void {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const adjustment = view.getVadjustment();

    if (list === null || adjustment === null || adjustment.getPageSize() === 0 || !view.getMapped()) {
        return;
    }

    follower.hasNewItems = false;

    if (isAtEdge(follower.edge, adjustment)) {
        follower.isFollowing = true;
        keepAtEdge(follower, view, list, adjustment);
    } else if (follower.isFollowing) {
        follower.isFollowing = hasKeptPlace(follower, view, list, adjustment);

        if (follower.isFollowing) {
            moveToEdge(follower, view, list, adjustment);
        }
    }
}

function createFollower(): Follower {
    const follower: Follower = {
        view: null,
        edge: "end",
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

/** Scrolls the view to its edge before GTK lays it out again, and lets that layout say where the item's row is. */
function follow(follower: Follower, view: ItemView): void {
    follower.isFollowing = true;
    follower.place = null;
    scrollToEdgeItem(follower, view);
}

/**
 * Keeps the place of the row at the edge as items arrive and leave. Once that row's item leaves, only its successor can
 * show whether the view follows on. A view that has no size yet opens at the row that was its first before items
 * arrived.
 */
function observeItems(follower: Follower, view: ItemView, position: number, removed: number, added: number): void {
    const { place } = follower;
    const adjustment = view.getVadjustment();
    follower.hasNewItems = true;

    if (!follower.isFollowing || adjustment === null || (place !== null && position > place.position)) {
        return;
    }

    if (place !== null && position + removed <= place.position) {
        follower.place = { ...place, position: place.position + added - removed };
    } else if (place === null || isAtEdge(follower.edge, adjustment)) {
        follow(follower, view);

        if (adjustment.getPageSize() === 0) {
            follower.anchor = "former-edge";
        }
    } else {
        follower.isFollowing = false;
    }
}

/**
 * Whether GTK is moving the focus off the row, which has just left the view with its item, to the row that takes its
 * place. It does so while the model reports the change, before {@link observeItems} hears of it.
 */
function isLosingRow(view: ItemView, row: Gtk.Widget | null): boolean {
    const model = view.getModel();

    return row?.getParent() === null && model !== null && GObject.signalGetInvocationHint(model) !== null;
}

/**
 * Follows the edge once the focus moves to the row at it, as the End key moves it. GTK scrolls to the focused row and
 * can stop short of the edge: items that arrive first lie past the row, and it places a row it has not shown by an
 * estimated height. GTK keeps widgets only for the focused row and the rows around the item it is anchored at, so a
 * focused row that has no other between it and the edge is checked again once the view is anchored at the item at its
 * edge. `scrollTo` with the focus flag moves the focus before it scrolls, so its own scroll replaces that anchor. Focus
 * that returns to the row that last held it leaves the view where it is, as GTK does, and so does focus that leaves a
 * removed row for the row that takes its place.
 */
function observeFocus(follower: Follower, view: ItemView): void {
    const { edge, focusedRow } = follower;
    const row = findFocusedRow(view);

    if (row === null || row === focusedRow) {
        return;
    }

    follower.focusedRow = row;

    if (isKeepingListFocus() || isLosingRow(view, focusedRow)) {
        return;
    }

    const { isFollowing, place } = follower;

    if (isEdgeRow(row, edge)) {
        scrollToEdgeItem(follower, view);
    }

    const isAtEdgeRow = isEdgeRow(row, edge);
    follower.isFollowing = isAtEdgeRow || isFollowing;
    follower.anchor = isAtEdgeRow ? follower.anchor : "other";
    follower.place = isAtEdgeRow ? null : place;
}

function observeScroll(follower: Follower, adjustment: Gtk.Adjustment): void {
    if (!follower.isFollowing && isAtEdge(follower.edge, adjustment)) {
        follower.isFollowing = true;
        follower.anchor = follower.hasNewItems ? "former-edge" : "other";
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

function attach(follower: Follower, view: ItemView | null, edge: Edge): void {
    const surface = view?.getNative()?.getSurface() ?? null;
    const adjustment = view?.getVadjustment() ?? null;
    detach(follower);

    if (view === null || surface === null) {
        return;
    }

    follower.view = view;
    follower.edge = edge;
    follower.surface = surface;
    follower.hasNewItems = true;
    surface.on("layout", follower.onLayout);

    if (adjustment === null || isAtEdge(edge, adjustment)) {
        follow(follower, view);
    }

    surface.requestLayout();
}

/**
 * Keeps a view at an edge of its items as {@link useStickToEnd} does at their end, and returns the state that says
 * whether it follows.
 */
function useFollower(view: ItemView | null, edge: Edge): Follower {
    const adjustment = useProperty(view, "vadjustment") ?? null;
    const model = useProperty(view, "model") ?? null;
    const root = useProperty(view, "root") ?? null;
    const [follower] = useState(createFollower);

    useSignal(view, "realize", () => attach(follower, view, edge));
    useSignal(view, "unrealize", () => detach(follower));
    useLayoutEffect(() => {
        attach(follower, view, edge);

        return () => detach(follower);
    }, [follower, view, edge]);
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

/** Keeps the view of a list component at the edge that its props name, at the end when they name both. */
function useStickyEdge(
    view: ItemView | null,
    { shouldStickToEnd = false, shouldStickToStart = false }: StickToEndProps & StickToStartProps,
): Follower {
    return useFollower(shouldStickToEnd || shouldStickToStart ? view : null, shouldStickToEnd ? "end" : "start");
}

const isItemView = (widget: Gtk.Widget | null): widget is ItemView =>
    widget instanceof Gtk.ListView || widget instanceof Gtk.GridView || widget instanceof Gtk.ColumnView;

/**
 * Keeps a list view at the end of its items while they arrive, as a chat or a log does, or a scrolled window at the end
 * of its content as it grows, such as an answer that streams into a `GtkBox` or a log in a `GtkTextView`. A scrolled
 * window whose child is a list view follows its items.
 *
 * The view starts at its end, unless the app scrolls it elsewhere as it opens, and stops following once the user
 * scrolls away from it, by pointer, keyboard or `scrollTo`. It follows again when the user scrolls back to it or moves
 * the focus to the last item of a list, as the End key does. A view that is already shown when the hook receives it
 * follows only if it is at its end. The view also stays at its end when its viewport resizes and when its content
 * changes height or leaves. It moves within the frame that lays out the new content, once GTK has set the bounds of its
 * vertical adjustment, so it never shows that content short of the end. Only a text view can take more frames, since
 * GTK measures its lines a few at a time.
 *
 * @param view The list view or the scrolled window to keep at its end, or `null` to keep none.
 */
function useStickToEnd(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView | Gtk.ScrolledWindow | null): void {
    const window = view instanceof Gtk.ScrolledWindow ? view : null;
    const content = useProperty(window, "child") ?? null;
    const shown = window === null ? view : content;
    const list = isItemView(shown) ? shown : null;
    useFollower(list, "end");
    useContentFollower(list === null ? window : null);
}

export { useStickToEnd, useStickyEdge };
