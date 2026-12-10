import type { PointerSequence } from "./pointer-sequence.js";

type UserEventState = {
    modifierState: number;
    heldButtons: Map<number, PointerSequence>;
};

const createInitialState = (): UserEventState => ({ modifierState: 0, heldButtons: new Map() });

export { createInitialState, type UserEventState };
