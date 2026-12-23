import type * as Gtk from "@gtkx/gi/gtk";

/** Runs `callback` at once when the widget is mapped, and otherwise when it is next mapped. */
function whenMapped(widget: Gtk.Widget, callback: () => void): void {
    if (widget.getMapped()) {
        callback();
    } else {
        widget.once("map", callback);
    }
}

/**
 * Runs `callback` once GTK has next laid out the mapped widget, within the frame that does, before it is painted. It
 * runs before the actions of `useAfterLayout`, so a scroll the app makes in one replaces the callback's own.
 */
function afterLayout(widget: Gtk.Widget, callback: () => void): void {
    widget.getNative()?.getSurface()?.once("layout", callback).requestLayout();
}

export { afterLayout, whenMapped };
