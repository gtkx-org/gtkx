import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";

const afterLayout = (widget: Gtk.Widget, action: () => void): (() => void) => {
    let surface: Gdk.Surface | null = null;

    const onMap = (): void => {
        surface = widget.getNative()?.getSurface() ?? null;
        surface?.once("layout", action, true).requestLayout();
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
