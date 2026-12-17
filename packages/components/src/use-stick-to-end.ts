import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import { findList } from "./internal/first-header.js";
import { findFocusedRow } from "./internal/list-focus.js";

type StickyView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type Follower = {
    view: StickyView | null;
    clock: Gdk.FrameClock | null;
    /** Whether the user left the view at its end, so that it follows its items. */
    isFollowing: boolean;
    /** Whether a frame of the view's clock is running, during which only GTK's layout and animations scroll. */
    isInFrame: boolean;
    /**
     * Whether GTK settles the view at its end in this frame: items arrived, the viewport resized, the view reached its
     * end or the focus moved to its last row since the last frame ended, so that GTK measures rows and moves the view.
     */
    isMoving: boolean;
    /** Whether GTK changed the bounds of the view's vertical adjustment in this frame, as it does when it measures rows. */
    isMeasuring: boolean;
    /**
     * Whether GTK left the view short of its end in this frame as it measured rows, so that the view follows on only if
     * it still shows its last row once GTK has laid the rows out.
     */
    isCheckingEnd: boolean;
    /**
     * Whether GTK scrolls to a row other than the last in this frame, because the user moved the focus to it since the
     * last frame ended, so that the frame's scrolls show where the user went.
     */
    isGoingToFocus: boolean;
    /** The row that last held the focus in the view, which GTK focuses again without scrolling when it returns. */
    focusedRow: Gtk.Widget | null;
    onBeforePaint: () => void;
    onLayout: () => void;
    onAfterPaint: () => void;
};

/** How far short of its end a view still counts as at its end: GTK places it to the whole pixel. */
const END_TOLERANCE = 1;

const isAtEnd = (adjustment: Gtk.Adjustment): boolean =>
    adjustment.getValue() >= adjustment.getUpper() - adjustment.getPageSize() - END_TOLERANCE;

/**
 * Whether the view shows the start of its last row. GTK keeps the item a view scrolled to in place as it measures rows,
 * such as rows that change height once their content renders, so only the user or the app scrolls that row away. GTK
 * keeps a view's rows in the order of their items.
 */
function isLastRowShown(view: StickyView, adjustment: Gtk.Adjustment): boolean {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const row = list?.getLastChild() ?? null;

    if (list === null || row === null) {
        return false;
    }

    const [, bounds] = row.computeBounds(list);
    const end = adjustment.getValue() + bounds.getY() + bounds.getHeight();

    return bounds.getY() < adjustment.getPageSize() && end >= adjustment.getUpper() - END_TOLERANCE;
}

/** Scrolls the view, and only vertically, so that its last item ends at the end of the viewport. */
function scrollToEnd(view: StickyView): void {
    const last = (view.getModel()?.getNItems() ?? 0) - 1;
    const scroll = new Gtk.ScrollInfo();
    scroll.setEnableHorizontal(false);

    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(last, null, Gtk.ListScrollFlags.NONE, scroll);
    } else {
        view.scrollTo(last, Gtk.ListScrollFlags.NONE, scroll);
    }
}

function createFollower(): Follower {
    const follower: Follower = {
        view: null,
        clock: null,
        isFollowing: true,
        isInFrame: false,
        isMoving: false,
        isMeasuring: false,
        isCheckingEnd: false,
        isGoingToFocus: false,
        focusedRow: null,
        onBeforePaint: () => {
            follower.isInFrame = true;
        },
        onLayout: () => {
            const { view } = follower;
            const adjustment = view?.getVadjustment() ?? null;

            if (view === null || adjustment === null) {
                return;
            }

            if (follower.isCheckingEnd) {
                follower.isCheckingEnd = false;
                follower.isFollowing = isLastRowShown(view, adjustment);
            }

            if (follower.isFollowing && !isAtEnd(adjustment)) {
                scrollToEnd(view);
            }
        },
        onAfterPaint: () => {
            follower.isInFrame = false;
            follower.isMoving = false;
            follower.isMeasuring = false;
            follower.isCheckingEnd = false;
            follower.isGoingToFocus = false;
        },
    };

    return follower;
}

function expectMove(follower: Follower): void {
    follower.isMoving ||= follower.isFollowing && !follower.isGoingToFocus;
}

/**
 * Follows the end once the focus moves to the last row, as the End key moves it, and leaves the decision to the next
 * frame once it moves to another row. GTK scrolls to the focused row in that frame and can stop short of the end:
 * items that arrive first lie past the row, and it places a row it has not shown by an estimated height. GTK keeps
 * widgets only for the focused row and the rows around the item it is anchored at, so a focused row that no row
 * follows is checked again once the view is anchored at its last item. `scrollTo` with the focus flag moves the focus
 * before it scrolls, so its own scroll replaces that anchor. Focus that returns to the row that last held it leaves the
 * view where it is, as GTK does.
 */
function observeFocus(follower: Follower, view: StickyView): void {
    const row = findFocusedRow(view);

    if (row === null || row === follower.focusedRow) {
        return;
    }

    follower.focusedRow = row;

    if (row.getNextSibling() === null) {
        scrollToEnd(view);
    }

    follower.isGoingToFocus = row.getNextSibling() !== null;

    if (follower.isGoingToFocus) {
        follower.isMoving = false;
    } else {
        follower.isFollowing = true;
        expectMove(follower);
    }
}

function observeScroll(follower: Follower, adjustment: Gtk.Adjustment): void {
    if (follower.isInFrame && follower.isMoving) {
        return;
    }

    if (follower.isInFrame && follower.isMeasuring && follower.isFollowing && !isAtEnd(adjustment)) {
        follower.isCheckingEnd = true;
    } else {
        follower.isFollowing = isAtEnd(adjustment);
        expectMove(follower);
    }
}

function observeBounds(follower: Follower): void {
    follower.isMeasuring ||= follower.isInFrame;
}

function follow(follower: Follower, view: StickyView | null): void {
    const clock = view?.getFrameClock() ?? null;

    if (clock === follower.clock) {
        return;
    }

    follower.clock
        ?.off("before-paint", follower.onBeforePaint)
        .off("layout", follower.onLayout)
        .off("after-paint", follower.onAfterPaint);
    follower.view = view;
    follower.clock = clock;
    follower.isInFrame = false;
    clock
        ?.on("before-paint", follower.onBeforePaint)
        .on("layout", follower.onLayout)
        .on("after-paint", follower.onAfterPaint)
        .requestPhase(Gdk.FrameClockPhase.LAYOUT);
}

/**
 * Keeps a list view at the end of its items while they arrive, as a chat or a log does. The view starts at its end,
 * stops following once the user scrolls away from it, by pointer, keyboard or `scrollTo`, and follows again when the
 * user scrolls back to it or moves the focus to its last item, as the End key does. It also stays at its end when its
 * viewport resizes and when rows change height. The view moves within the frame that lays out the new items, once GTK
 * has set the bounds of its vertical adjustment, so it never shows them short of the end.
 *
 * @param view The view to keep at its end, or `null` to keep none.
 */
function useStickToEnd(view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView | null): void {
    const adjustment = useProperty(view, "vadjustment") ?? null;
    const model = useProperty(view, "model") ?? null;
    const root = useProperty(view, "root") ?? null;
    const [follower] = useState(createFollower);

    useSignal(view, "realize", () => follow(follower, view), { isImmediate: true });
    useSignal(view, "unrealize", () => follow(follower, null));
    useLayoutEffect(() => () => follow(follower, null), [follower, view]);
    useSignal(model, "items-changed", () => expectMove(follower));
    useSignal(adjustment, "notify::page-size", () => expectMove(follower));
    useSignal(adjustment, "changed", () => observeBounds(follower));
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
}

export { useStickToEnd };
