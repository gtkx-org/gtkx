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

const settle = async (widget: Gtk.Widget, read: () => number): Promise<void> => {
    let settled = -1;

    while (read() === 0 || read() !== settled) {
        settled = read();
        await frames(widget, 5);
    }
};

export { frames, settle };
