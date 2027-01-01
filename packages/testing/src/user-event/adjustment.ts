import * as Gtk from "@gtkx/gi/gtk";
import { usageError } from "../usage-error.js";
import { getTypeTag } from "../widget-getters.js";
import { wrapPointerEvent } from "./event-wrapper.js";

const READ_ONLY_ROLES: Set<Gtk.AccessibleRole> = new Set([Gtk.AccessibleRole.METER, Gtk.AccessibleRole.PROGRESS_BAR]);

const slide = (widget: Gtk.Widget, value: number): Promise<void> =>
    wrapPointerEvent(widget, () => {
        if (widget instanceof Gtk.Range) {
            widget.emit("change-value", Gtk.ScrollType.JUMP, value);

            return;
        }

        if (!(widget instanceof Gtk.AccessibleRange) || READ_ONLY_ROLES.has(widget.getAccessibleRole())) {
            throw usageError(
                new TypeError(
                    "userEvent.slide requires a widget that implements Gtk.AccessibleRange and lets the user set its " +
                        `value, such as a Gtk.Scale, got ${getTypeTag(widget)}`,
                ),
            );
        }

        if (!widget.vfuncSetCurrentValue(value)) {
            throw usageError(new Error(`The ${getTypeTag(widget)} refused the value ${String(value)}`));
        }
    });

export { slide };
