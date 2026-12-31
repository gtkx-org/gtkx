import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { useLatestRef } from "@gtkx/react/internal";
import { registerClass } from "@gtkx/runtime";
import { getSharedClass } from "@gtkx/runtime/internal";
import { useLayoutEffect, useState } from "react";
import type { ItemKey, ListModelOptions } from "./types.js";
import { announceValues, type Change, changingRows, IMMEDIATELY } from "./internal/announcer.js";
import {
    boundedSplices,
    findLeavingRows,
    findRowsAddedFirst,
    indexKeys,
    insertRows,
    joinSplices,
    type KeyedRows,
    type KeyedSplice,
    keyedSplices,
    SEARCH_LIMIT,
} from "./internal/keyed-splice.js";
import { pairKeys } from "./internal/keys.js";
import { joinSection, notifyValues } from "./internal/shown-rows.js";

type KeyGetter<T> = (item: T, index: number, items: readonly T[]) => ItemKey;

type ItemArray<T> = KeyedRows & {
    items: readonly T[];
    itemKeys: readonly ItemKey[];
};

type RowObjects<T> = Map<ItemKey, ItemObject<T> | undefined>;

type Splicing<T> = {
    next: ItemArray<T>;
    end: number;
    previousEnd: number;
};

type Row<T> = {
    array: ItemArray<T>;
    index: number;
    objects: RowObjects<T>;
};

type ListModelStore<T> = Gio.ListModel & KeyedListModel<T>;

const NO_ROWS: ItemArray<never> = { items: [], itemKeys: [], keys: [], positions: new Map() };

function rowAt<T>({ current, objects, leaving, splicing }: KeyedListModel<T>, position: number): Row<T> {
    if (splicing !== null && position < splicing.end) {
        return { array: splicing.next, index: position, objects };
    }

    const index = splicing === null ? position : position - splicing.end + splicing.previousEnd;
    const key = current.keys[index];

    return { array: current, index, objects: key !== undefined && leaving.has(key) ? leaving : objects };
}

function itemAt<T>(model: KeyedListModel<T>, position: number): ItemObject<T> | null {
    const { array, index, objects } = rowAt(model, position);
    const key = array.keys[index];

    if (key === undefined) {
        return null;
    }

    const existing = objects.get(key);

    if (existing !== undefined) {
        return existing;
    }

    const created = new ItemObjectClass(array.itemKeys[index] as ItemKey, array.items[index] as T);
    objects.set(key, created);

    if (model.section !== null) {
        joinSection(created, model.section);
    }

    return created;
}

function toKeyedRows(keys: readonly ItemKey[]): KeyedRows {
    const rows = indexKeys(keys);
    const { positions } = rows;

    if (positions.size === keys.length) {
        return rows;
    }

    if (process.env.NODE_ENV !== "production") {
        const repeated = keys.find((key, position) => positions.get(key) !== position);

        throw new Error(
            `A list model was given the key ${JSON.stringify(repeated)} for more than one item of the same list. Give ` +
                "each item a key of its own.",
        );
    }

    return toKeyedRows(pairKeys(keys));
}

function assignValue<T>(object: ItemObject<T>, value: T): void {
    const target: { value: T } = object;
    target.value = value;
}

function takesValue<T>(model: KeyedListModel<T>, object: ItemObject<T>, value: T): boolean {
    const previous = object.value;

    if (Object.is(previous, value)) {
        return false;
    }

    assignValue(object, value);

    return !model.isSameValue(previous, value);
}

function refreshValues<T>(model: KeyedListModel<T>): void {
    const { items, positions } = model.current;
    const changed: Set<GObject.Object> = new Set();

    for (const [key, object] of model.objects) {
        const position = positions.get(key);

        if (position === undefined) {
            model.objects.delete(key);
        } else if (takesValue(model, object, items[position] as T)) {
            changed.add(object);
            model.renewed.push(key);
        }
    }

    notifyValues(changed);
}

function renewObjects<T>(model: KeyedListModel<T>, keys: readonly ItemKey[]): void {
    model.leaving = new Map(keys.map((key) => [key, model.objects.get(key)]));

    for (const key of keys) {
        model.objects.delete(key);
    }
}

function spliceItems<T>(
    model: KeyedListModel<T>,
    next: ItemArray<T>,
    splices: readonly KeyedSplice[],
    { announce }: Change,
): void {
    if (!model.shouldSplitMoves) {
        const rows = findRowsAddedFirst(splices, model.current, next);

        renewObjects(
            model,
            rows.map((row) => next.keys[row] as ItemKey),
        );
    }

    for (const { start, previousStart, removed, added } of splices) {
        announce({ start, removed, added }, () => {
            model.splicing = { next, end: start + added, previousEnd: previousStart + removed };
            model.itemsChanged(start, removed, added);
        });
    }

    model.splicing = null;
    model.leaving = new Map();
    model.current = next;
    refreshValues(model);
}

function withLeavingRows<T>(
    { current, objects }: KeyedListModel<T>,
    next: ItemArray<T>,
    splices: readonly KeyedSplice[],
    { isShown }: Change,
): ItemArray<T> {
    const leaving = findLeavingRows(splices, current, next, (key) => {
        const object = objects.get(key);

        return object !== undefined && isShown(object);
    });

    const isReplaced = splices.length === 1 && splices[0]?.added !== 0;

    if (leaving.length === 0 || isReplaced) {
        return next;
    }

    return {
        items: insertRows(leaving, current.items, next.items),
        itemKeys: insertRows(leaving, current.itemKeys, next.itemKeys),
        ...indexKeys(insertRows(leaving, current.keys, next.keys)),
    };
}

function applyItems<T>(
    model: KeyedListModel<T>,
    items: readonly T[],
    key: KeyGetter<T>,
    change: Change = IMMEDIATELY,
): void {
    model.renewed = [];

    if (items === model.latest.items) {
        return;
    }

    const itemKeys = items.map(key);
    const next = { items, itemKeys, ...toKeyedRows(itemKeys) };
    const { shouldSplitMoves } = model;
    model.latest = next;
    const changes = keyedSplices(model.current, next, shouldSplitMoves);
    const shown = withLeavingRows(model, next, changes, change);
    const splices = shown === next ? changes : keyedSplices(model.current, shown, shouldSplitMoves);
    const bounded = boundedSplices(splices, ({ added }) => added, SEARCH_LIMIT);
    spliceItems(model, shown, shouldSplitMoves ? bounded : joinSplices(bounded), change);

    if (shown !== next) {
        change.later(() => {
            spliceItems(model, next, keyedSplices(shown, next, shouldSplitMoves), IMMEDIATELY);
        });
    }
}

function findRenewedPositions<T>({ current, renewed }: KeyedListModel<T>): number[] {
    return renewed.flatMap((key) => current.positions.get(key) ?? []);
}

function createListModel<T>(items: readonly T[], key: KeyGetter<T>): ListModelStore<T> {
    const model = new KeyedListModelClass() as ListModelStore<T>;
    applyItems(model, items, key);

    return model;
}

/**
 * Returns a `Gio.ListModel` that holds one {@link ItemObject} per item of `items`, for a list view's `model` or a
 * selection model around it. Position `n` of the model is `items[n]`.
 *
 * The model is created once per component and never changes. It holds the first array before the first commit, and
 * takes a later array in a layout effect of the commit that rendered it. An item keeps its object while its key stays
 * in the array, so GTK keeps its row, selection and focus. When a change removes the row that holds the focus, the
 * focus moves to the row that takes its place. An item that is no longer `Object.is`-equal to the previous one under
 * its key becomes the object's new `value`, and only the cells bound to that object render again.
 *
 * A change emits `items-changed` for each stretch of rows that changed. A stretch spans every row a moved key crosses,
 * so that GTK finds the moved row among the rows the same emission adds and keeps its list item, selection and focus.
 * It also spans the rows kept between two changes when they are no more than the rows the second change removes and
 * adds, or when the change has many stretches, up to 4,096 rows: GTK fills the view after each emission, and each
 * emission takes time. When a stretch removes the focused, selected or first visible row, GTK reads every row the
 * stretch adds to find it again, so a reorder costs time in proportion to the rows it moves. A stretch of more than
 * 4,096 rows is spliced in blocks of 4,096 rows instead, which bounds what GTK reads: a row that moves out of its block
 * loses its list item, selection and focus, and the view keeps its position rather than its rows. A row that moves to
 * an earlier block also gets a new object.
 *
 * Rows that leave the array while a cell from {@link useItemFactory} shows them are removed last, in emissions that
 * only remove rows, so that the next remaining row takes the place of the first visible one. The model holds them until
 * then. Last of all, the model emits `items-changed` for the objects whose `value` changed, as rows replaced by
 * themselves: a sort or filter model around it places and tests them again, and a list keeps their cells, selection and
 * focus. A handler of `items-changed` that sets state must not lead to new item values on every render, or the
 * component renders without end.
 *
 * The model reads the array by position after the commit, so pass a new array for a change rather than mutating one.
 *
 * @param items The items, one row each.
 * @param options `key` returns the key of an item.
 * @returns The model.
 * @throws In development, when two items have the same key. In production, each of them has an object of its own, and an
 * update pairs them with the previous ones by their order.
 */
function useListModel<T>(items: readonly T[], options: ListModelOptions<T>): Gio.ListModel {
    const key = useLatestRef(options.key);
    const [model] = useState(() => createListModel(items, options.key));

    useLayoutEffect(() => {
        changingRows((change) => {
            applyItems(model, items, key.current, change);

            change.later(() => {
                announceValues(model, findRenewedPositions(model));
            });
        });
    }, [model, items, key]);

    return model;
}

/**
 * The GObject a model from {@link useListModel} holds for one array item. The model creates one for a key when GTK
 * first asks for its row, and keeps it while the key stays in the array.
 */
class ItemObject<T = unknown> extends GObject.Object {
    /**
     * The array item, as of the latest commit. It is a JavaScript field, not a GObject property, so a
     * `Gtk.PropertyExpression` cannot read it.
     */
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
    current: ItemArray<T> = NO_ROWS;
    latest: ItemArray<T> = NO_ROWS;
    objects: Map<ItemKey, ItemObject<T>> = new Map();
    leaving: RowObjects<T> = new Map();
    splicing: Splicing<T> | null = null;
    renewed: ItemKey[] = [];
    section: ItemObject | null = null;
    shouldSplitMoves = false;
    isSameValue: (previous: T, next: T) => boolean = Object.is;

    vfuncGetItemType(): typeof ItemObject {
        return ItemObjectClass;
    }

    vfuncGetNItems(): number {
        const { current, splicing } = this;

        return splicing === null ? current.keys.length : splicing.end + current.keys.length - splicing.previousEnd;
    }

    vfuncGetItem(position: number): ItemObject<T> | null {
        return itemAt(this, position);
    }
}

const ItemObjectClass: typeof ItemObject = getSharedClass(Symbol.for("gtkx.components.item-object"), ItemObject, () =>
    registerClass(ItemObject, { typeName: "GtkxItemObject" }),
);

const KeyedListModelClass = getSharedClass(Symbol.for("gtkx.components.keyed-list-model"), KeyedListModel, () =>
    registerClass(KeyedListModel, { typeName: "GtkxKeyedListModel", implements: [Gio.ListModel] }),
);

export {
    applyItems,
    assignValue,
    createListModel,
    findRenewedPositions,
    ItemObject,
    ItemObjectClass,
    toKeyedRows,
    useListModel,
    type KeyGetter,
    type ListModelStore,
};
