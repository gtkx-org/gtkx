import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import { useEffectEvent, useLayoutEffect } from "react";

/**
 * Runs an action once GTK has laid out a widget, such as scrolling a newly mounted row into view or focusing it.
 * Effects run before GTK allocates the widgets a commit adds, so a call that reads a new widget's bounds, such as
 * `Gtk.Viewport.scrollTo`, has nothing to read there yet.
 *
 * Once the widget is mapped, the action runs in the next frame that lays out its window or popover, after GTK has
 * allocated the widget and before it draws the frame, so the frame already shows what the action changes. It runs
 * once for each widget the hook is given, from the latest committed render. Pass the instance itself, such as state
 * set from a callback ref; a mutable ref object is not a target.
 *
 * @param widget The widget to wait for, or `null` to wait for none.
 * @param action Receives the widget once GTK has laid it out.
 */
function useAfterLayout<W extends Gtk.Widget>(widget: W | null | undefined, action: (widget: W) => void): void {
    const run = useEffectEvent(action);

    useLayoutEffect(() => {
        if (widget == null) {
            return;
        }

        let surface: Gdk.Surface | null = null;
        const onLayout = (): void => {
            run(widget);
        };
        const onMap = (): void => {
            surface = widget.getNative()?.getSurface() ?? null;
            surface?.once("layout", onLayout).requestLayout();
        };

        if (widget.getMapped()) {
            onMap();
        } else {
            widget.once("map", onMap);
        }

        return () => {
            widget.off("map", onMap);
            surface?.off("layout", onLayout);
        };
    }, [widget]);
}

export { useAfterLayout };
