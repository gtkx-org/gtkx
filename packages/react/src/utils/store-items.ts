import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import { elementNodes } from "../reconciler/node.js";

type Items = readonly GObject.Object[];
type StoreEdit = { current: Items; next: GObject.Object[] };

const storeEdits: WeakMap<Gio.ListStore, StoreEdit> = new WeakMap();

const readItems = (store: Gio.ListStore): StoreEdit => {
    const current = Array.from({ length: store.getNItems() }, (_, position) => store.getItem(position)).filter(
        (item) => item !== null,
    );

    return { current, next: [...current] };
};

const editedItems = (store: Gio.ListStore): GObject.Object[] | null =>
    elementNodes.has(store) ? storeEdits.getOrInsertComputed(store, readItems).next : null;

const countSharedEnd = (current: Items, next: Items): number => {
    const overlap = Math.min(current.length, next.length);
    let shared = 0;

    while (shared < overlap && current.at(-1 - shared) === next.at(-1 - shared)) {
        shared += 1;
    }

    return shared;
};

const countOutside = (items: Items, start: number, others: ReadonlySet<GObject.Object>): number => {
    let end = start;

    for (let item = items[end]; item !== undefined && !others.has(item); item = items[end]) {
        end += 1;
    }

    return end - start;
};

const spliceItems = (store: Gio.ListStore, current: Items, next: Items): void => {
    const currentItems = new Set(current);
    const nextItems = new Set(next);
    let position = 0;
    let previous = 0;

    while (position < next.length || previous < current.length) {
        if (next[position] === current[previous]) {
            position += 1;
            previous += 1;
            continue;
        }

        let removed = countOutside(current, previous, nextItems);
        let added = countOutside(next, position, currentItems);

        if (removed === 0 && added === 0) {
            removed = current.length - previous;
            added = next.length - position;
        }

        store.splice(position, removed, next.slice(position, position + added));
        position += added;
        previous += removed;
    }
};

const applyStoreEdits = (store: Gio.ListStore): void => {
    const edit = storeEdits.get(store);
    storeEdits.delete(store);

    if (edit !== undefined) {
        const { current, next } = edit;
        const shared = countSharedEnd(current, next);
        spliceItems(store, current.slice(0, current.length - shared), next.slice(0, next.length - shared));
    }
};

export { applyStoreEdits, editedItems };
