import type * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import type { Splice } from "./internal/keyed-splice.js";
import type { StickToEndProps, StickToStartProps } from "./types.js";
import { useContentFollower } from "./internal/content-follower.js";
import { findList, isPastFirstHeader, isSectionHeader } from "./internal/first-header.js";
import { isRowOrHeader, type ItemView } from "./internal/item-view.js";
import { findFocusedRow, isKeepingListFocus } from "./internal/list-focus.js";
import { findRowPlace, isAtEnd, isNear, isOnScreen, type RowPlace, scrollToPosition } from "./internal/scrolling.js";

type Edge = "start" | "end";

type Place = RowPlace & {
    position: number;
    pageSize: number;
    isAtOtherEdge: boolean;
};

type Anchor = "edge" | "unmeasured-edge" | "former-edge" | "other";

type Follower = {
    view: ItemView | null;
    edge: Edge;
    surface: Gdk.Surface | null;
    isFollowing: boolean;
    anchor: Anchor;
    hasNewItems: boolean;
    place: Place | null;
    focusedRow: Gtk.Widget | null;
    onLayout: () => void;
};

const isAtStart = (list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    adjustment.getValue() === 0 || (list instanceof Gtk.ListView && isPastFirstHeader(list));

const isAtEdge = (edge: Edge, adjustment: Gtk.Adjustment): boolean =>
    edge === "end" ? isAtEnd(adjustment) : isNear(adjustment.getValue(), 0);

const isAtOtherEdge = (edge: Edge, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    edge === "end" ? isAtStart(list, adjustment) : isAtEnd(adjustment);

function getEdgePosition(view: ItemView, edge: Edge): number {
    const last = (view.getModel()?.getNItems() ?? 0) - 1;

    return edge === "end" ? last : Math.min(0, last);
}

function findEdgeRow(list: Gtk.Widget, edge: Edge): Gtk.Widget | null {
    if (edge === "end") {
        let last = list.getLastChild();

        while (last !== null && !isRowOrHeader(last)) {
            last = last.getPrevSibling();
        }

        return last;
    }

    const first = list.getFirstChild();

    return first !== null && isSectionHeader(first) ? first.getNextSibling() : first;
}

function isEdgeRow(row: Gtk.Widget, edge: Edge): boolean {
    const list = row.getParent();

    return list !== null && row === findEdgeRow(list, edge);
}

function scrollToEdgeItem(follower: Follower, view: ItemView): void {
    const position = getEdgePosition(view, follower.edge);

    if (position < 0 || view.getVadjustment()?.getPageSize() === 0) {
        return;
    }

    scrollToPosition(view, position);
    follower.anchor = follower.hasNewItems ? "unmeasured-edge" : "edge";
}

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

function follow(follower: Follower, view: ItemView): void {
    follower.isFollowing = true;
    follower.place = null;
    scrollToEdgeItem(follower, view);
}

function observeItems(follower: Follower, view: ItemView, { start, removed, added }: Splice): void {
    const { place } = follower;
    const adjustment = view.getVadjustment();
    follower.hasNewItems = true;

    if (!follower.isFollowing || adjustment === null || (place !== null && start > place.position)) {
        return;
    }

    if (place !== null && start + removed <= place.position) {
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

function isLosingRow(view: ItemView, row: Gtk.Widget | null): boolean {
    const model = view.getModel();

    return row?.getParent() === null && model !== null && GObject.signalGetInvocationHint(model) !== null;
}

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

    useSignal(model, "items-changed", (start, removed, added) => {
        if (view !== null) {
            observeItems(follower, view, { start, removed, added });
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
