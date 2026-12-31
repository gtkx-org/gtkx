import type * as Gtk from "@gtkx/gi/gtk";
import * as Gdk from "@gtkx/gi/gdk";
import { act } from "@gtkx/testing";
import { closeDisplayPointer, getAim, openDisplayPointer, reach, setButton } from "@gtkx/testing/internal";

const clickWithPointer = async (widget: Gtk.Widget, button: number = Gdk.BUTTON_PRIMARY): Promise<void> => {
    const display = widget.getDisplay();
    const pointer = await openDisplayPointer();

    try {
        await act(async () => {
            await reach(pointer, getAim(widget, { x: widget.getWidth() / 2, y: widget.getHeight() / 2 }));
            await setButton(pointer, display, true, button);
            await setButton(pointer, display, false, button);
        });
    } finally {
        await closeDisplayPointer(pointer, display);
    }
};

export { clickWithPointer };
