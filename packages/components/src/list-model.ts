import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { useLatestRef } from "@gtkx/react/internal";
import { registerClass } from "@gtkx/runtime";
import { useLayoutEffect, useState } from "react";
import type { ItemKey, ListModelOptions } from "./types.js";
import { boundedSplices, keyedSplices, SEARCH_LIMIT } from "./internal/keyed-splice.js";

/** Returns the key of an item from the item, its index and the whole array, as `Array.prototype.map` passes them. */
type KeyOf<T> = (item: T, index: number, items: readonly T[]) => ItemKey;

type ItemArray<T> = {
    items: readonly T[];
    keys: readonly ItemKey[];
};

type Splicing<T> = {
    previous: ItemArray<T>;
    next: ItemArray<T>;
    end: number;
    previousEnd: number;
};

type ValuesListener = (changed: ReadonlySet<GObject.Object>, removed: ReadonlySet<GObject.Object>) => void;

type ObjectChanges = {
    changed: Set<GObject.Object>;
    removed: Set<GObject.Object>;
};

type ListModelStore<T> = Gio.ListModel & KeyedListModel<T>;

/**
 * The GObject a model from {@link useListModel} holds for one array item. The model creates one for a key when GTK
 * first asks for its row, and keeps it while the key stays in the array.
 */
class ItemObject<T = unknown> extends GObject.Object {
    /** The array item, as of the latest commit. */
    readonly value: T;
    /** The item's key. */
    readonly key: ItemKey;

    /**
     * Creates the object for one item. {@link useListModel} creates them; an app reads them from the model.
     *
     * @param key The item's key.
     * @param value The array item.
     */
    constructor(key: ItemKey, value: T) {
        super();
        this.key = key;
        this.value = value;
    }
}

class KeyedListModel<T> extends GObject.Object implements Gio.ListModelImpl {
    declare itemsChanged: Gio.ListModel["itemsChanged"];
    current: ItemArray<T> = { items: [], keys: [] };
    positions: Map<ItemKey, number> = new Map();
    objects: Map<ItemKey, ItemObject<T>> = new Map();
    splicing: Splicing<T> | null = null;
    section: ItemObject | null = null;
    shouldSplitMoves = false;
    isSameValue: (previous: T, next: T) => boolean = Object.is;

    vfuncGetItemType(): typeof ItemObject {
        return ItemObjectClass;
    }

    vfuncGetNItems(): number {
        const { splicing } = this;

        return splicing === null
            ? this.current.keys.length
            : splicing.end + splicing.previous.keys.length - splicing.previousEnd;
    }

    vfuncGetItem(position: number): ItemObject<T> | null {
        return itemAt(this, position);
    }
}

const ItemObjectClass: typeof ItemObject = sharedClass(Symbol.for("gtkx.components.item-object"), ItemObject, () =>
    registerClass(ItemObject, { typeName: "GtkxItemObject" }),
);
const KeyedListModelClass = sharedClass(Symbol.for("gtkx.components.keyed-list-model"), KeyedListModel, () =>
    registerClass(KeyedListModel, { typeName: "GtkxKeyedListModel", implements: [Gio.ListModel] }),
);
const valuesListeners: Set<ValuesListener> = new Set();
const NO_OBJECTS: ReadonlySet<GObject.Object> = new Set();
const sections: WeakMap<GObject.Object, ItemObject> = new WeakMap();

function sharedClass<C>(key: symbol, klass: C, register: () => unknown): C {
    const cached: unknown = Reflect.get(globalThis, key);

    if (typeof cached === "function") {
        return cached as C;
    }

    register();
    Reflect.set(globalThis, key, klass);

    return klass;
}

function itemAt<T>(model: KeyedListModel<T>, position: number): ItemObject<T> | null {
    const { splicing } = model;
    const [array, index] =
        splicing === null
            ? [model.current, position]
            : position < splicing.end
              ? [splicing.next, position]
              : [splicing.previous, position - splicing.end + splicing.previousEnd];
    const key = array.keys[index];

    if (key === undefined) {
        return null;
    }

    const existing = model.objects.get(key);

    if (existing !== undefined) {
        return existing;
    }

    const created = new ItemObjectClass(key, array.items[index] as T);
    model.objects.set(key, created);

    if (model.section !== null) {
        sections.set(created, model.section);
    }

    return created;
}

function positionsOf(keys: readonly ItemKey[]): Map<ItemKey, number> {
    const positions = new Map(keys.map((key, position) => [key, position]));

    if (process.env.NODE_ENV !== "production" && positions.size !== keys.length) {
        const repeated = keys.find((key, position) => positions.get(key) !== position);

        throw new Error(
            `A list model was given the key ${JSON.stringify(repeated)} for more than one item of the same list. Give ` +
                "each item a key of its own.",
        );
    }

    return positions;
}

function assignValue<T>(object: ItemObject<T>, value: T): void {
    const target: { value: T } = object;
    target.value = value;
}

/** Gives an object its item's latest value, and counts it as changed unless the model finds both values the same. */
function refreshValue<T>(
    model: KeyedListModel<T>,
    object: ItemObject<T>,
    value: T,
    changed: Set<GObject.Object>,
): void {
    if (Object.is(object.value, value)) {
        return;
    }

    if (!model.isSameValue(object.value, value)) {
        changed.add(object);
    }

    assignValue(object, value);
}

function refreshObjects<T>(model: KeyedListModel<T>): ObjectChanges {
    const changes: ObjectChanges = { changed: new Set(), removed: new Set() };

    for (const [key, object] of model.objects) {
        const position = model.positions.get(key);

        if (position === undefined) {
            model.objects.delete(key);
            changes.removed.add(object);
        } else {
            refreshValue(model, object, model.current.items[position] as T, changes.changed);
        }
    }

    return changes;
}

function applyItems<T>(model: KeyedListModel<T>, items: readonly T[], key: KeyOf<T>): void {
    const previous = model.current;

    if (items === previous.items) {
        return;
    }

    const next = { items, keys: items.map(key) };
    const positions = positionsOf(next.keys);

    const splices = keyedSplices(previous.keys, next.keys, model.positions, positions, model.shouldSplitMoves);

    for (const splice of boundedSplices(splices, ({ added }) => added, SEARCH_LIMIT)) {
        model.splicing = {
            previous,
            next,
            end: splice.start + splice.added,
            previousEnd: splice.previousStart + splice.removed,
        };
        model.itemsChanged(splice.start, splice.removed, splice.added);
    }

    model.splicing = null;
    model.current = next;
    model.positions = positions;
    const { changed, removed } = refreshObjects(model);
    notifyValues(changed, removed);
}

function createListModel<T>(items: readonly T[], key: KeyOf<T>): ListModelStore<T> {
    const model = new KeyedListModelClass() as ListModelStore<T>;
    applyItems(model, items, key);

    return model;
}

function notifyValues(changed: ReadonlySet<GObject.Object>, removed: ReadonlySet<GObject.Object> = NO_OBJECTS): void {
    if (changed.size > 0 || removed.size > 0) {
        for (const listener of valuesListeners) {
            listener(changed, removed);
        }
    }
}

/** The section object of an item of a section from {@link useFlattenListModel}, and `null` for any other object. */
function sectionOf(object: GObject.Object): ItemObject | null {
    return sections.get(object) ?? null;
}

/**
 * Calls `listener` with the item objects whose value a model changed and the item objects it removed, after each change
 * that changed or removed any.
 */
function subscribeItemValues(listener: ValuesListener): () => void {
    valuesListeners.add(listener);

    return () => {
        valuesListeners.delete(listener);
    };
}

/**
 * Returns a `Gio.ListModel` that holds one {@link ItemObject} per item of `items`, for a list view's `model` or a
 * selection model around it. Position `n` of the model is `items[n]`.
 *
 * The model is created once per component and never changes. It holds the first array before the first commit, and
 * takes a later array in a layout effect of the commit that rendered it. An item keeps its object while its key stays
 * in the array, so GTK keeps its row, selection and focus. An item that is no longer `Object.is`-equal to the previous
 * one under its key becomes the object's new `value`, and only the cells bound to that object render again.
 *
 * A change emits `items-changed` for each stretch of rows that changed, and nothing for the rows between them that kept
 * their place. A stretch spans every row a moved key crosses, so that GTK finds the moved row among the rows the same
 * emission adds and keeps its list item, selection and focus. When a stretch removes the focused, selected or first
 * visible row, GTK reads every row the stretch adds to find it again, so a reorder costs time in proportion to the rows
 * it moves. A stretch of more than 4,096 rows is spliced in blocks of 4,096 rows instead, which bounds what GTK reads:
 * a row that moves out of its block loses its list item, selection and focus, and the view keeps its position rather
 * than its rows.
 *
 * The model reads the array by position after the commit, so pass a new array for a change rather than mutating one.
 *
 * @param items The items, one row each.
 * @param options `key` returns the key of an item.
 * @returns The model.
 * @throws In development, when two items have the same key.
 */
function useListModel<T>(items: readonly T[], options: ListModelOptions<T>): Gio.ListModel {
    const key = useLatestRef(options.key);
    const [model] = useState(() => createListModel(items, options.key));

    useLayoutEffect(() => {
        applyItems(model, items, key.current);
    }, [model, items, key]);

    return model;
}

export {
    applyItems,
    assignValue,
    createListModel,
    ItemObject,
    ItemObjectClass,
    notifyValues,
    positionsOf,
    sectionOf,
    subscribeItemValues,
    useListModel,
    type KeyOf,
    type ListModelStore,
};
