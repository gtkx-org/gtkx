import type { NavigationState } from "@react-navigation/core";
import type { HeaderOptions } from "./types.js";

type RootSnapshot = {
    state: NavigationState | undefined;
    options: HeaderOptions | undefined;
};

type RootListener = () => void;

type RootEntry = {
    snapshot: RootSnapshot;
    listeners: Set<RootListener>;
};

const EMPTY_SNAPSHOT: RootSnapshot = { state: undefined, options: undefined };

const entries: WeakMap<object, RootEntry> = new WeakMap();

const entryFor = (containerRef: object): RootEntry =>
    entries.getOrInsertComputed(containerRef, () => ({ snapshot: EMPTY_SNAPSHOT, listeners: new Set() }));

/**
 * Records what changed in the container `containerRef` is attached to, its root state or the options of its focused
 * screen, and notifies the readers of that ref.
 */
const publishRoot = (containerRef: object, changes: Partial<RootSnapshot>): void => {
    const entry = entryFor(containerRef);
    entry.snapshot = { ...entry.snapshot, ...changes };

    for (const listener of entry.listeners) {
        listener();
    }
};

/** Forgets the container `containerRef` was attached to, once it is gone, and notifies the readers of that ref. */
const clearRoot = (containerRef: object): void => {
    publishRoot(containerRef, EMPTY_SNAPSHOT);
};

const subscribeToRoot = (containerRef: object, listener: RootListener): (() => void) => {
    const { listeners } = entryFor(containerRef);
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

const readRoot = (containerRef: object): RootSnapshot => entries.get(containerRef)?.snapshot ?? EMPTY_SNAPSHOT;

export { clearRoot, publishRoot, readRoot, subscribeToRoot };
