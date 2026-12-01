import type { NavigationState } from "@react-navigation/core";

type RootStateListener = () => void;

type RootStateEntry = {
    state: NavigationState | undefined;
    listeners: Set<RootStateListener>;
};

const entries: WeakMap<object, RootStateEntry> = new WeakMap();

const entryFor = (containerRef: object): RootStateEntry =>
    entries.getOrInsertComputed(containerRef, () => ({ state: undefined, listeners: new Set() }));

/**
 * Records the root state of the container `containerRef` is attached to, or `undefined` once that container is
 * gone, and notifies the readers of that ref.
 */
const publishRootState = (containerRef: object, state: NavigationState | undefined): void => {
    const entry = entryFor(containerRef);
    entry.state = state;

    for (const listener of entry.listeners) {
        listener();
    }
};

const subscribeToRootState = (containerRef: object, listener: RootStateListener): (() => void) => {
    const { listeners } = entryFor(containerRef);
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

const readRootState = (containerRef: object): NavigationState | undefined => entries.get(containerRef)?.state;

export { publishRootState, readRootState, subscribeToRootState };
