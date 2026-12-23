import * as Gtk from "@gtkx/gi/gtk";
import * as GLib from "@gtkx/gi/glib";
import { once } from "@gtkx/utils";
import { cancelTimeout, scheduleTimeout } from "./timers.js";

const CLOCK_STALL_FALLBACK_MS = 500;

const hasFrameClock = (widget: Gtk.Widget | null): widget is Gtk.Widget => widget?.getFrameClock() != null;

/** Calls back once a frame finds the widget ready, the widget is hidden or destroyed, or the timeout elapses. */
const runUntilReady = (widget: Gtk.Widget, isReady: () => boolean, timeout: number, finish: () => void): void => {
    const stop = (): void => {
        cancelTimeout(fallback);
        widget.off("unmap", stop);
        widget.removeTickCallback(tickId);
        finish();
    };

    const fallback = scheduleTimeout(stop, timeout);

    const tickId = widget.addTickCallback(() => {
        if (isReady()) {
            stop();
        }

        return GLib.SOURCE_CONTINUE;
    });

    widget.on("unmap", stop);
};

const scheduleNextFrame = (widget: Gtk.Widget): Promise<void> =>
    new Promise((resolve) => {
        const finish = once(resolve);

        if (!hasFrameClock(widget)) {
            queueMicrotask(finish);

            return;
        }

        runUntilReady(widget, () => true, CLOCK_STALL_FALLBACK_MS, finish);
    });

/**
 * Resolves after the next frame of every mapped window, in which GTK lays out what changed before it, such as the
 * rows a list view binds after its model changed.
 */
const scheduleNextFrames = async (): Promise<void> => {
    await Promise.all(
        Gtk.Window.listToplevels()
            .filter((window) => window.getMapped())
            .map(scheduleNextFrame),
    );
};

const scheduleWhenWindowReady = (
    window: Gtk.Window | null,
    isReady: (window: Gtk.Window) => boolean,
    timeout: number,
    callback: () => void,
): void => {
    const finish = once(callback);

    if (!hasFrameClock(window) || isReady(window)) {
        queueMicrotask(finish);

        return;
    }

    runUntilReady(window, () => isReady(window), timeout, finish);
};

export { scheduleNextFrame, scheduleNextFrames, scheduleWhenWindowReady };
