import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { useLatestRef } from "@gtkx/react/internal";
import { registerClass } from "@gtkx/runtime";
import { getSharedClass } from "@gtkx/runtime/internal";
import { useLayoutEffect, useState } from "react";
import type { ItemKey, ListModelOptions } from "./types.js";
import { type Change, changingRows, IMMEDIATELY, type RenewedRow } from "./internal/announcer.js";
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
    type SpliceRun,
    toRun,
} from "./internal/keyed-splice.js";
import { pairKeys } from "./internal/keys.js";
import { joinSection } from "./internal/shown-rows.js";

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

    const { items, positions } = model.latest;
    const latest = positions.get(key);
    const value = latest === undefined ? array.items[index] : items[latest];
    const created = new ItemObjectClass(array.itemKeys[index] as ItemKey, value as T);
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

function findRenewedRows<T>({ current, latest, objects }: KeyedListModel<T>): RenewedRow[] {
    const rows: RenewedRow[] = [];

    for (const [key, object] of objects) {
        const position = latest.positions.get(key);
        const value = position === undefined ? object.value : latest.items[position];

        if (!Object.is(object.value, value)) {
            rows.push({ object, value, findPosition: () => current.positions.get(key) });
        }
    }

    return rows;
}

function dropObjects<T>({ current, objects }: KeyedListModel<T>): void {
    for (const key of objects.keys()) {
        if (!current.positions.has(key)) {
            objects.delete(key);
        }
    }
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
    runs: readonly SpliceRun[],
    { announce }: Change,
): void {
    if (!model.shouldSplitMoves) {
        const spans = runs.map(({ span }) => span);
        const rows = findRowsAddedFirst(spans, model.current, next);

        renewObjects(
            model,
            rows.map((row) => next.keys[row] as ItemKey),
        );
    }

    for (const { span, splices } of runs) {
        announce(span, () => {
            for (const { start, previousStart, removed, added } of splices) {
                model.splicing = { next, end: start + added, previousEnd: previousStart + removed };
                model.itemsChanged(start, removed, added);
            }
        });
    }

    model.splicing = null;
    model.leaving = new Map();
    model.current = next;
    dropObjects(model);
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
    model: ListModelStore<T>,
    items: readonly T[],
    key: KeyGetter<T>,
    change: Change = IMMEDIATELY,
): void {
    if (items === model.latest.items) {
        return;
    }

    const itemKeys = items.map(key);
    const next = { items, itemKeys, ...toKeyedRows(itemKeys) };
    const { shouldSplitMoves } = model;
    model.latest = next;
    change.renew(model, findRenewedRows(model), change.announce);
    const changes = keyedSplices(model.current, next, shouldSplitMoves);
    const shown = withLeavingRows(model, next, changes, change);
    const splices = shown === next ? changes : keyedSplices(model.current, shown, shouldSplitMoves);
    const bounded = boundedSplices(splices, ({ added }) => added, SEARCH_LIMIT);
    const runs = joinSplices(bounded);
    spliceItems(model, shown, shouldSplitMoves ? runs : runs.map(({ span }) => toRun(span)), change);

    if (shown !== next) {
        change.later(() => {
            spliceItems(model, next, keyedSplices(shown, next, shouldSplitMoves).map(toRun), IMMEDIATELY);
        });
    }
}

function hasObject(model: GObject.Object | null, object: GObject.Object): boolean {
    return (
        model instanceof KeyedListModelClass &&
        object instanceof ItemObjectClass &&
        model.objects.get(object.key) === object
    );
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
 * Before the rows change, the model emits `items-changed` for the objects whose `value` changed, as rows replaced by
 * themselves. Each object takes its new `value` in the emission that announces it, so a sort or filter model around the
 * model places and tests it again, and a list keeps its cells, selection and focus. Plain objects and arrays compare by
 * their contents and everything else by identity, so an item that a render builds again with the same data is not
 * announced. An item that holds a new function or class instance on every render is announced each time. Keep those
 * stable, or a handler of `items-changed` that sets state renders the component without end.
 *
 * Rows that leave the array while a cell from {@link useItemFactory} shows them are removed last, in emissions that
 * only remove rows, so that the next remaining row takes the place of the first visible one. The model holds them until
 * then.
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
    section: ItemObject | null = null;
    shouldSplitMoves = false;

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
    createListModel,
    hasObject,
    ItemObject,
    ItemObjectClass,
    toKeyedRows,
    useListModel,
    type KeyGetter,
    type ListModelStore,
};
