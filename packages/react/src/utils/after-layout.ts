import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";

/**
 * Runs `action` once `widget` is mapped, in the next frame that lays out its window or popover, after GTK has allocated
 * the widget and before it draws the frame. Returns a function that cancels it.
 */
const afterLayout = (widget: Gtk.Widget, action: () => void): (() => void) => {
    let surface: Gdk.Surface | null = null;
    const onMap = (): void => {
        surface = widget.getNative()?.getSurface() ?? null;
        surface?.once("layout", action).requestLayout();
    };

    if (widget.getMapped()) {
        onMap();
    } else {
        widget.once("map", onMap);
    }

    return () => {
        widget.off("map", onMap);
        surface?.off("layout", action);
    };
};

export { afterLayout };
