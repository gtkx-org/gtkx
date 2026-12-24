import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import {
    closeDisplayPointer,
    type DisplayPointer,
    isHeadlessDisplay,
    isReachable,
    openDisplayPointer,
    reach,
} from "./display-pointer.js";
import {
    findDismissedPopovers,
    lendPointer,
    type PointerOptions,
    pointerPoint,
    pressTargetFor,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";

/**
 * Whether a helper can press or scroll at a point of the widget, or its center, with the headless display's pointer:
 * the point is in view, no open popover takes the press, and the user holds no button or modifier, which that
 * pointer's events would not carry.
 */
const canUseDisplayPointer = (state: UserEventState, widget: Gtk.Widget, at: PointerOptions = {}): boolean =>
    isHeadlessDisplay() &&
    state.modifierState === 0 &&
    state.heldButtons.size === 0 &&
    isReachable(widget, pointerPoint(widget, at)) &&
    findDismissedPopovers(pressTargetFor(widget, at)).length === 0;

/**
 * Moves the headless display's pointer onto a point of the widget, or its center, runs `act` there and moves the
 * pointer off the window again. GTK handles its input as a user's, so handlers read a real event.
 */
const useDisplayPointer = async (
    state: UserEventState,
    widget: Gtk.Widget,
    at: PointerOptions | undefined,
    act: (pointer: DisplayPointer, display: Gdk.Display) => Promise<void>,
): Promise<void> => {
    const pointer = await openDisplayPointer();
    const display = widget.getDisplay();
    state.hideTooltip?.();

    await lendPointer(state, async () => {
        try {
            await reach(pointer, widget, pointerPoint(widget, at));
            await act(pointer, display);
        } finally {
            await closeDisplayPointer(pointer, display);
        }
    });
};

export { canUseDisplayPointer, useDisplayPointer };
