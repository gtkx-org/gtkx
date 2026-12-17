import * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";

/** Runs `callback` at once when the widget is mapped, and otherwise when it is next mapped. */
function whenMapped(widget: Gtk.Widget, callback: () => void): void {
    if (widget.getMapped()) {
        callback();
    } else {
        widget.once("map", callback);
    }
}

/** Runs `callback` once GTK has next laid out the mapped widget, within the frame that does, before it is painted. */
function afterLayout(widget: Gtk.Widget, callback: () => void): void {
    widget.getFrameClock()?.once("layout", callback).requestPhase(Gdk.FrameClockPhase.LAYOUT);
}

export { afterLayout, whenMapped };
