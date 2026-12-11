import * as Gtk from "@gtkx/gi/gtk";
import { getTypeTag } from "../widget-getters.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { usageError } from "../usage-error.js";

/** Moves a range to a value. */
const slide = (widget: Gtk.Widget, value: number): Promise<void> =>
    wrapPointerEvent(widget, () => {
        if (!(widget instanceof Gtk.Range)) {
            throw usageError(
                new TypeError(`userEvent.slide requires a Gtk.Range (e.g. Gtk.Scale), got ${getTypeTag(widget)}`),
            );
        }

        widget.emit("change-value", Gtk.ScrollType.JUMP, value);
    });

export { slide };
