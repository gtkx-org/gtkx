import type * as Gtk from "@gtkx/gi/gtk";

function whenMapped(widget: Gtk.Widget, callback: () => void): void {
    if (widget.getMapped()) {
        callback();
    } else {
        widget.once("map", callback);
    }
}

function afterLayout(widget: Gtk.Widget, callback: () => void): void {
    widget.getNative()?.getSurface()?.once("layout", callback).requestLayout();
}

export { afterLayout, whenMapped };
