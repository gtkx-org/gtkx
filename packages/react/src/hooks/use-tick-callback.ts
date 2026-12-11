import type * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import type * as Gtk from "@gtkx/gi/gtk";
import { useEffectEvent, useLayoutEffect } from "react";

/**
 * Adds a tick callback to a widget for the lifetime of the component, moving it when the widget changes. GTK runs it
 * once in every frame of the widget's frame clock while the widget is realized, before it lays out and draws the
 * frame; `frameClock.getFrameTime()` gives the frame's time in microseconds.
 *
 * Each frame runs the callback from the latest committed render, so it does not have to be stable and a changing
 * callback is never added again. Unlike a callback passed to `addTickCallback`, it returns nothing: it runs until the
 * component unmounts or `widget` becomes `null`, so pass `null` to stop it. Pass the instance itself, such as state
 * set from a callback ref; a mutable ref object is not a target.
 *
 * @param widget The widget whose frame clock drives the callback, or `null` to run none.
 * @param callback Receives the widget and its frame clock.
 */
function useTickCallback<W extends Gtk.Widget>(
    widget: W | null | undefined,
    callback: (widget: W, frameClock: Gdk.FrameClock) => void,
): void {
    const tick = useEffectEvent(callback);

    useLayoutEffect(() => {
        if (widget == null) {
            return;
        }

        const id = widget.addTickCallback((_widget, frameClock) => {
            tick(widget, frameClock);

            return GLib.SOURCE_CONTINUE;
        });

        return () => {
            widget.removeTickCallback(id);
        };
    }, [widget]);
}

export { useTickCallback };
