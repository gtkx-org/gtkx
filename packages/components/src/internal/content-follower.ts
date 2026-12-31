import * as Gtk from "@gtkx/gi/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { useLayoutEffect, useState } from "react";
import { type Following, reportAfterPaint, reportFollowing } from "./following.js";
import { getEnd, isAtEnd, isNear } from "./scrolling.js";

type TopLine = {
    mark: Gtk.TextMark;
    endMark: Gtk.TextMark | null;
    start: number;
};

type ContentFollower = Following & {
    window: Gtk.ScrolledWindow | null;
    topLine: TopLine | null;
    end: number;
    isMoving: boolean;
    isWaiting: boolean;
    onLayout: () => void;
};

function forgetTopLine(follower: ContentFollower): void {
    for (const mark of [follower.topLine?.mark, follower.topLine?.endMark]) {
        mark?.getBuffer()?.deleteMark(mark);
    }

    follower.topLine = null;
}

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

function createFollower(onChanged: (isFollowing: boolean) => void): ContentFollower {
    const follower: ContentFollower = {
        window: null,
        surface: null,
        isFollowing: false,
        isReported: false,
        onChanged,
        topLine: null,
        end: 0,
        isMoving: false,
        isWaiting: false,
        onLayout: () => {
            if (follower.window !== null) {
                settle(follower, follower.window);
                reportAfterPaint(follower, follower.window);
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

    if (window !== null) {
        const adjustment = window.getVadjustment();
        follower.isFollowing = isAtEnd(adjustment) || adjustment.getPageSize() === 0;

        if (surface !== null) {
            follower.window = window;
            follower.surface = surface;
            surface.on("layout", follower.onLayout);
            follower.end = getEnd(adjustment);

            if (follower.isFollowing) {
                recordTopLine(follower, window, adjustment.getValue());
                surface.requestLayout();
            }
        }
    }

    reportFollowing(follower);
}

function useContentFollower(window: Gtk.ScrolledWindow | null): boolean {
    const adjustment = useProperty(window, "vadjustment") ?? null;
    const [isFollowing, setIsFollowing] = useState(false);
    const [follower] = useState(() => createFollower(setIsFollowing));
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

    return isFollowing;
}

export { useContentFollower };
