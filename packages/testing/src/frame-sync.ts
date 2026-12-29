import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { once } from "@gtkx/utils";
import { cancelTimeout, scheduleTimeout } from "./timers.js";

const CLOCK_STALL_FALLBACK_MS = 500;

const hasFrameClock = (widget: Gtk.Widget | null): widget is Gtk.Widget => widget?.getFrameClock() != null;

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
        const clock = widget.getFrameClock();

        if (clock === null) {
            queueMicrotask(resolve);

            return;
        }

        let isFlushed = false;

        const flushId = clock.connect("flush-events", () => {
            isFlushed = true;
        });

        clock.requestPhase(Gdk.FrameClockPhase.FLUSH_EVENTS);

        runUntilReady(
            widget,
            () => isFlushed,
            CLOCK_STALL_FALLBACK_MS,
            () => {
                clock.disconnect(flushId);
                resolve();
            },
        );
    });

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
