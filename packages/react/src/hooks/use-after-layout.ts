import type * as Gtk from "@gtkx/gi/gtk";
import { type DependencyList, useEffectEvent, useLayoutEffect, useRef } from "react";
import { afterLayout } from "../utils/after-layout.js";

type ScheduledAction = { inputs: DependencyList; cancel: (() => void) | undefined };

const isSameList = (previous: DependencyList, next: DependencyList): boolean =>
    previous.length === next.length && previous.every((value, index) => Object.is(value, next[index]));

/**
 * Runs an action once GTK has laid out a widget, such as scrolling a newly mounted row into view or focusing it.
 * Effects run before GTK allocates the widgets a commit adds, so a call that reads a new widget's bounds, such as
 * `Gtk.Viewport.scrollTo`, has nothing to read there yet.
 *
 * Once the widget is mapped, the action runs in the next frame that lays out its window or popover, after GTK has
 * allocated the widget and before it draws the frame, so the frame already shows what the action changes. It runs
 * once for each widget the hook is given, from the latest committed render. With `dependencies`, it also runs after
 * each commit that changes one of them, such as a scroll offset set together with the size of the widget's content.
 * Pass the instance itself, such as state set from a callback ref; a mutable ref object is not a target.
 *
 * @param widget The widget to wait for, or `null` to wait for none.
 * @param action Receives the widget once GTK has laid it out.
 * @param dependencies The values that make the action run again when a commit changes them, compared as React compares
 * the dependencies of an effect. An action that sets one of them runs again after each layout until the value settles.
 * Since 2.10.
 */
function useAfterLayout<W extends Gtk.Widget>(
    widget: W | null | undefined,
    action: (widget: W) => void,
    dependencies: DependencyList = [],
): void {
    const run = useEffectEvent(action);
    const scheduledRef = useRef<ScheduledAction | null>(null);

    useLayoutEffect(() => {
        const inputs = [widget, ...dependencies];

        if (scheduledRef.current !== null && isSameList(scheduledRef.current.inputs, inputs)) {
            return;
        }

        scheduledRef.current?.cancel?.();

        scheduledRef.current = {
            inputs,
            cancel:
                widget == null
                    ? undefined
                    : afterLayout(widget, () => {
                          run(widget);
                      }),
        };
    });

    useLayoutEffect(
        () => () => {
            scheduledRef.current?.cancel?.();
            scheduledRef.current = null;
        },
        [],
    );
}

export { useAfterLayout };
