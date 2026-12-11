import * as Gtk from "@gtkx/gi/gtk";
import { scheduleNextFrame } from "../frame-sync.js";
import { getTypeTag } from "../widget-getters.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { usageError } from "../usage-error.js";

/** A scroll distance in pixels along each axis. */
type ScrollDelta = {
    /** Distance added to the horizontal adjustment. */
    x?: number | undefined;
    /** Distance added to the vertical adjustment. */
    y?: number | undefined;
};

type ScrollAdjustments = {
    horizontal: Gtk.Adjustment | null;
    vertical: Gtk.Adjustment | null;
};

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

const resolveScrollAdjustments = (widget: Gtk.Widget): ScrollAdjustments | null => {
    for (let current: Gtk.Widget | null = widget; current; current = current.getParent()) {
        if (current instanceof Gtk.ScrolledWindow) {
            return { horizontal: current.getHadjustment(), vertical: current.getVadjustment() };
        }

        if (current instanceof Gtk.Scrollable) {
            return { horizontal: current.getHadjustment(), vertical: current.getVadjustment() };
        }
    }

    return null;
};

const stepToward = (adjustment: Gtk.Adjustment, target: number, step: number): number => {
    const value = adjustment.getValue();
    adjustment.setValue(value < target ? Math.min(value + step, target) : Math.max(value - step, target));

    return adjustment.getValue();
};

const rampTo = (adjustment: Gtk.Adjustment, target: number, step: number): void => {
    let value = adjustment.getValue();

    while (value !== target) {
        const moved = stepToward(adjustment, target, step);

        if (moved === value) {
            return;
        }

        value = moved;
    }
};

const applyScrollDelta = (adjustment: Gtk.Adjustment | null, delta: number): void => {
    if (!adjustment || delta === 0) {
        return;
    }

    const pageSize = adjustment.getPageSize();
    rampTo(adjustment, adjustment.getValue() + delta, pageSize > 0 ? pageSize : Math.abs(delta));
};

/** Scrolls the widget or its nearest scrollable ancestor. */
const scroll = (widget: Gtk.Widget, delta: ScrollDelta): Promise<void> =>
    wrapPointerEvent(widget, async () => {
        const adjustments = resolveScrollAdjustments(widget);

        if (!adjustments) {
            throw usageError(
                new Error(
                    "userEvent.scroll: no Gtk.ScrolledWindow or Gtk.Scrollable found on the widget or its ancestors",
                ),
            );
        }

        applyScrollDelta(adjustments.horizontal, delta.x ?? 0);
        applyScrollDelta(adjustments.vertical, delta.y ?? 0);
        await scheduleNextFrame(widget);
    });

export { slide, scroll, type ScrollDelta };
