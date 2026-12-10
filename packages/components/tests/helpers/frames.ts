import type * as Gtk from "@gtkx/gi/gtk";
import { act } from "@gtkx/testing";

const nextFrame = (widget: Gtk.Widget): Promise<void> =>
    new Promise((resolve) => {
        widget.addTickCallback(() => {
            resolve();

            return false;
        });
    });

/** Waits, inside `act`, for the given number of frames of the widget's frame clock. */
const frames = async (widget: Gtk.Widget, count: number): Promise<void> => {
    await act(async () => {
        for (let frame = 0; frame < count; frame++) {
            await nextFrame(widget);
        }
    });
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
