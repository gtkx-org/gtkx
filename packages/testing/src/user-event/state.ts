import type * as Gtk from "@gtkx/gi/gtk";
import type { Point, PointerSequence } from "./pointer-sequence.js";

type UserEventState = {
    modifierState: number;
    shiftedKeys: Set<number>;
    heldButtons: Map<number, PointerSequence>;
    presses: Set<PointerSequence>;
    active: Gtk.Widget[];
    hovered: Gtk.Widget[];
    pointerFocus: Map<Gtk.EventControllerMotion, () => void>;
    position: { native: Gtk.Native & Gtk.Widget; point: Point } | null;
    unwatchTarget: (() => void) | null;
    hideTooltip: (() => void) | null;
};

const createInitialState = (): UserEventState => ({
    modifierState: 0,
    shiftedKeys: new Set(),
    heldButtons: new Map(),
    presses: new Set(),
    active: [],
    hovered: [],
    pointerFocus: new Map(),
    position: null,
    unwatchTarget: null,
    hideTooltip: null,
});

const defaultState: UserEventState = createInitialState();

export { createInitialState, defaultState, type UserEventState };
