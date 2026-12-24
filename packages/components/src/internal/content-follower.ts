import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import { getEnd, isAtEnd, isNear } from "./scrolling.js";

/** The line at the top of a text view. */
type TopLine = {
    mark: Gtk.TextMark;
    /** The end of the line, which meets its start once the line has left, or `null` for an empty last line. */
    endMark: Gtk.TextMark | null;
    /** Where the line starts, in pixels from the start of the viewport. */
    start: number;
};

type ContentFollower = {
    window: Gtk.ScrolledWindow | null;
    surface: Gdk.Surface | null;
    /** Whether the user left the window at its end, so that it follows its content. */
    isFollowing: boolean;
    /** The top line of a text view that the window follows, or `null` until the window has moved to its end. */
    topLine: TopLine | null;
    /** Where the end was when GTK last set the bounds of the adjustment. */
    end: number;
    /** Whether the follower itself is moving the window. */
    isMoving: boolean;
    /** Whether the window waits for the next frame to move on to an end that its last move put further on. */
    isWaiting: boolean;
    onLayout: () => void;
};

function forgetTopLine(follower: ContentFollower): void {
    for (const mark of [follower.topLine?.mark, follower.topLine?.endMark]) {
        mark?.getBuffer()?.deleteMark(mark);
    }

    follower.topLine = null;
}

/** Records the line that is at the top of a text view, or will be once it has moved to the value. */
function recordTopLine(follower: ContentFollower, window: Gtk.ScrolledWindow, value: number): void {
    const view = window.getChild();
    forgetTopLine(follower);

    if (view instanceof Gtk.TextView) {
        const buffer = view.getBuffer();
        const [line, top] = view.getLineAtY(value);
        const mark = buffer.createMark(null, line, true);
        const hasText = !line.isEnd();
        line.forwardLine();
        follower.topLine = { mark, endMark: hasText ? buffer.createMark(null, line, true) : null, start: top - value };
    }
}

/**
 * Whether a move off the end is GTK's own. A text view moves itself, inside and outside frames, to keep its top line in
 * place as the lines above it change height or leave, and to another line once that line has left. A scroll by the user
 * or the app moves the line.
 */
function hasKeptTopLine({ topLine }: ContentFollower, window: Gtk.ScrolledWindow): boolean {
    const view = window.getChild();

    if (!(view instanceof Gtk.TextView)) {
        return false;
    }

    const buffer = view.getBuffer();

    if (topLine?.mark.getBuffer() !== buffer) {
        return true;
    }

    const line = buffer.getIterAtMark(topLine.mark);

    if (topLine.endMark !== null && line.equal(buffer.getIterAtMark(topLine.endMark))) {
        return true;
    }

    const [top] = view.getLineYrange(line);

    return isNear(top - window.getVadjustment().getValue(), topLine.start);
}

function observeScroll(follower: ContentFollower, window: Gtk.ScrolledWindow): void {
    const adjustment = window.getVadjustment();

    if (follower.isMoving) {
        return;
    }

    follower.isFollowing = isAtEnd(adjustment) || (follower.isFollowing && hasKeptTopLine(follower, window));

    if (follower.isFollowing) {
        recordTopLine(follower, window, adjustment.getValue());
    }
}

/**
 * Moves a window that follows its content back to its end once GTK has laid it out. A text view measures lines as it
 * comes to show them, and then ends further on. The window moves on to that end in the next frame, since GTK lays out a
 * frame only so many times, and a text view can take one line more each time. The top line is recorded before the move,
 * since GTK keeps the line that it finds there before it has measured it, and again after it if the lines turned out
 * shorter and GTK moved the window back to their end.
 */
function settle(follower: ContentFollower, window: Gtk.ScrolledWindow): void {
    const adjustment = window.getVadjustment();
    const clock = window.getFrameClock();

    if (!follower.isFollowing || isAtEnd(adjustment) || clock === null || follower.isWaiting) {
        return;
    }

    const end = getEnd(adjustment);
    recordTopLine(follower, window, end);
    follower.isMoving = true;
    adjustment.setValue(end);
    follower.isMoving = false;

    if (adjustment.getValue() !== end) {
        recordTopLine(follower, window, adjustment.getValue());
    }

    if (!isAtEnd(adjustment)) {
        follower.isWaiting = true;
        clock.once("after-paint", () => {
            follower.isWaiting = false;
            follower.surface?.requestLayout();
        });
    }
}

/**
 * Follows on when GTK sets other bounds for a window that was at its end until then. A text view that measures lines
 * above its top line, or that takes another size, keeps to the end it had before, and only then sets the bounds of the
 * new one. It also measures lines, and so moves its end on, while the user or the app is scrolling it there. All of this
 * can happen outside frames, so this asks for the layout that moves the window.
 */
function observeBounds(follower: ContentFollower, window: Gtk.ScrolledWindow): void {
    const adjustment = window.getVadjustment();

    if (!isAtEnd(adjustment)) {
        if (!follower.isMoving && isNear(adjustment.getValue(), follower.end)) {
            follower.isFollowing = true;
            recordTopLine(follower, window, adjustment.getValue());
        }

        if (follower.isFollowing) {
            follower.surface?.requestLayout();
        }
    }

    follower.end = getEnd(adjustment);
}

function createFollower(): ContentFollower {
    const follower: ContentFollower = {
        window: null,
        surface: null,
        isFollowing: false,
        topLine: null,
        end: 0,
        isMoving: false,
        isWaiting: false,
        onLayout: () => {
            if (follower.window !== null) {
                settle(follower, follower.window);
            }
        },
    };

    return follower;
}

function detach(follower: ContentFollower): void {
    follower.surface?.off("layout", follower.onLayout);
    follower.window = null;
    follower.surface = null;
    follower.isFollowing = false;
    follower.isWaiting = false;
    forgetTopLine(follower);
}

function attach(follower: ContentFollower, window: Gtk.ScrolledWindow | null): void {
    const surface = window?.getNative()?.getSurface() ?? null;
    detach(follower);

    if (window === null || surface === null) {
        return;
    }

    const adjustment = window.getVadjustment();
    follower.window = window;
    follower.surface = surface;
    follower.isFollowing = isAtEnd(adjustment) || adjustment.getPageSize() === 0;
    surface.on("layout", follower.onLayout);

    follower.end = getEnd(adjustment);

    if (follower.isFollowing) {
        recordTopLine(follower, window, adjustment.getValue());
        surface.requestLayout();
    }
}

/** Keeps a scrolled window at the end of content that is not a list view, as `useStickToEnd` does. */
function useContentFollower(window: Gtk.ScrolledWindow | null): void {
    const adjustment = useProperty(window, "vadjustment") ?? null;
    const [follower] = useState(createFollower);

    useSignal(window, "realize", () => attach(follower, window));
    useSignal(window, "unrealize", () => detach(follower));
    useLayoutEffect(() => {
        attach(follower, window);

        return () => detach(follower);
    }, [follower, window]);
    useSignal(adjustment, "changed", () => {
        if (window !== null) {
            observeBounds(follower, window);
        }
    });
    useSignal(adjustment, "value-changed", () => {
        if (window !== null) {
            observeScroll(follower, window);
        }
    });
}

export { useContentFollower };
