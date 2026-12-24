import type * as Gtk from "@gtkx/gi/gtk";
import type { Point, PointerSequence } from "./pointer-sequence.js";

type UserEventState = {
    modifierState: number;
    /** The keys pressed with a Shift press of their own, because the keyboard layout types them only with Shift. */
    shiftedKeys: Set<number>;
    heldButtons: Map<number, PointerSequence>;
    /** The widgets the pointer is over after a `hover`, innermost first: the widget GTK picked there, then its ancestors. */
    hovered: Gtk.Widget[];
    /** The motion controllers that hold the pointer, each with what restores its `containsPointer` and `isPointer`. */
    pointerFocus: Map<Gtk.EventControllerMotion, () => void>;
    /** Where the pointer is over `hovered`: a point of a native widget, in that widget's coordinates. */
    position: { native: Gtk.Native & Gtk.Widget; point: Point } | null;
    /** Stops re-picking the pointer when the widget it is over unmaps. */
    unwatchTarget: (() => void) | null;
    /** Hides the tooltip the last `hover` showed, while it shows. */
    hideTooltip: (() => void) | null;
};

const createInitialState = (): UserEventState => ({
    modifierState: 0,
    shiftedKeys: new Set(),
    heldButtons: new Map(),
    hovered: [],
    pointerFocus: new Map(),
    position: null,
    unwatchTarget: null,
    hideTooltip: null,
});

/** The state of `userEvent` itself, rather than of an instance `userEvent.setup()` creates. */
const defaultState: UserEventState = createInitialState();

export { createInitialState, defaultState, type UserEventState };
