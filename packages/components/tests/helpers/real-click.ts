import type * as Gtk from "@gtkx/gi/gtk";
import { act } from "@gtkx/testing";
import { closeDisplayPointer, getAim, openDisplayPointer, reach, setButton } from "@gtkx/testing/internal";

const clickWithPointer = async (widget: Gtk.Widget): Promise<void> => {
    const display = widget.getDisplay();
    const pointer = await openDisplayPointer();

    try {
        await act(async () => {
            await reach(pointer, getAim(widget, { x: widget.getWidth() / 2, y: widget.getHeight() / 2 }));
            await setButton(pointer, display, true);
            await setButton(pointer, display, false);
        });
    } finally {
        await closeDisplayPointer(pointer, display);
    }
};

export { clickWithPointer };
