import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { queryAllControllers } from "./controller.js";
import {
    closeDisplayPointer,
    type DisplayPointer,
    getAim,
    isHeadlessDisplay,
    isReachable,
    openDisplayPointer,
    reach,
} from "./display-pointer.js";
import {
    findDismissedPopovers,
    lendPointer,
    mappedPath,
    type PointerOptions,
    type Point,
    pointerPoint,
    pressTargetFor,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";

const canUseDisplayPointer = (state: UserEventState, widget: Gtk.Widget, at: PointerOptions = {}): boolean =>
    isHeadlessDisplay() &&
    state.modifierState === 0 &&
    state.heldButtons.size === 0 &&
    isReachable(widget, pointerPoint(widget, at)) &&
    findDismissedPopovers(pressTargetFor(widget, at)).length === 0;

const useDisplayPointer = async (
    state: UserEventState,
    widget: Gtk.Widget,
    at: PointerOptions | undefined,
    act: (pointer: DisplayPointer, display: Gdk.Display, from: Point) => Promise<void>,
): Promise<void> => {
    const pointer = await openDisplayPointer();
    const display = widget.getDisplay();
    state.hideTooltip?.();

    await lendPointer(state, async () => {
        try {
            const from = await reach(pointer, getAim(widget, pointerPoint(widget, at)));
            await act(pointer, display, from);
        } finally {
            await closeDisplayPointer(pointer, display);
        }
    });
};

const createPressReset = (widget: Gtk.Widget, at?: PointerOptions): (() => void) => {
    const gestures = mappedPath(pressTargetFor(widget, at)).flatMap((owner) =>
        queryAllControllers(owner, Gtk.GestureClick),
    );

    return () => {
        for (const gesture of gestures) {
            gesture.reset();
        }
    };
};

export { canUseDisplayPointer, createPressReset, useDisplayPointer };
