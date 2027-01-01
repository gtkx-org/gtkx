import type * as Gtk from "@gtkx/gi/gtk";
import { act } from "@gtkx/testing";

const frames = async (widget: Gtk.Widget, count: number): Promise<void> => {
    await act(
        () =>
            new Promise<void>((resolve) => {
                let remaining = count;

                widget.addTickCallback(() => {
                    remaining -= 1;

                    if (remaining > 0) {
                        return true;
                    }

                    resolve();

                    return false;
                });
            }),
    );
};

export { frames };
