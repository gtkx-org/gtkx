import type * as Gtk from "@gtkx/gi/gtk";
import { act } from "@gtkx/testing";
import { TestRunner } from "vitest";

const nextFrame = (widget: Gtk.Widget): Promise<void> =>
    new Promise((resolve) => {
        widget.addTickCallback(() => {
            resolve();

            return false;
        });
    });

/**
 * Waits, inside `act`, for the given number of frames of the widget's frame clock. Rejects when the test runs out of
 * time: an `act` that is still open when the cleanup opens its own keeps React from committing what later tests render.
 */
const frames = async (widget: Gtk.Widget, count: number): Promise<void> => {
    const signal = TestRunner.getCurrentTest()?.context.signal;
    const timeout = Promise.withResolvers<never>();
    const onAbort = (): void => {
        timeout.reject(signal?.reason);
    };
    signal?.throwIfAborted();
    signal?.addEventListener("abort", onAbort);

    try {
        await act(async () => {
            for (let frame = 0; frame < count; frame++) {
                await Promise.race([nextFrame(widget), timeout.promise]);
            }
        });
    } finally {
        signal?.removeEventListener("abort", onAbort);
    }
};

/** Waits until `read` is above zero and returns the same value across five frames. */
const settle = async (widget: Gtk.Widget, read: () => number): Promise<void> => {
    let settled = -1;

    while (read() === 0 || read() !== settled) {
        settled = read();
        await frames(widget, 5);
    }
};

export { frames, settle };
