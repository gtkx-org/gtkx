import type * as Gtk from "@gtkx/gi/gtk";
import { onTestFinished } from "vitest";

const recordPaints = <T>(widget: Gtk.Widget, read: () => T): T[] => {
    const paints: T[] = [];
    const clock = widget.getFrameClock();

    if (clock === null) {
        throw new Error("Expected the widget to be realized");
    }

    const onPaint = (): void => {
        paints.push(read());
    };

    clock.on("paint", onPaint);

    onTestFinished(() => {
        clock.off("paint", onPaint);
    });

    return paints;
};

export { recordPaints };
