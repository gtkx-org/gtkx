import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { type RefObject, useLayoutEffect, useState } from "react";
import type { ItemKey, TreeListModelOptions } from "./types.js";
import { type Announce, announcingSplices, type Change, createAnnouncer } from "./internal/announcer.js";
import { trackRow } from "./item-factory.js";
import {
    applyItems,
    createListModel,
    type ItemObject,
    ItemObjectClass,
    type KeyGetter,
    type ListModelStore,
} from "./list-model.js";

type TreeOptions<T> = Omit<TreeListModelOptions<T>, "key"> & {
    key: KeyGetter<T>;
};

type TreeState<T> = {
    root: ListModelStore<T>;
    children: WeakMap<GObject.Object, ListModelStore<T> | null>;
    options: RefObject<TreeOptions<T>>;
};

type FindRow = (index: number) => Gtk.TreeListRow | null;

type AnsweredItem<T> = {
    key: ItemKey;
    index: number;
    object: ItemObject<T>;
    children: ListModelStore<T> | null;
};

type Tree<T> = {
    state: TreeState<T>;
    model: Gtk.TreeListModel;
};

const NO_ITEMS: readonly never[] = [];

function createLevel<T>(items: readonly T[], key: KeyGetter<T>): ListModelStore<T> {
    const level = createListModel(items, key);
    level.shouldSplitMoves = true;

    return level;
}

function childModel<T>(state: TreeState<T> | undefined, object: GObject.Object): ListModelStore<T> | null {
    if (state === undefined || !(object instanceof ItemObjectClass)) {
        return null;
    }

    const answered = state.children.get(object);

    if (answered !== undefined) {
        return answered;
    }

    const { getChildren, key } = state.options.current;
    const items = getChildren(object.value as T);
    const model = items == null ? null : createLevel(items, key);
    state.children.set(object, model);

    return model;
}

function* answeredItems<T>(state: TreeState<T>, model: ListModelStore<T>): Generator<AnsweredItem<T>> {
    for (const [index, key] of model.current.keys.entries()) {
        const object = model.objects.get(key);
        const children = object === undefined ? undefined : state.children.get(object);

        if (object !== undefined && children !== undefined) {
            yield { key, index, object, children };
        }
    }
}

function changeLevel(model: Gtk.TreeListModel, findRow: FindRow, change: Change, announce: Announce): Change {
    return {
        ...change,
        announce,
        renew: (_level, rows) => {
            const placed = rows.map(({ findPosition, ...row }) => ({
                ...row,
                findPosition: () => findRow(findPosition() ?? -1)?.getPosition(),
            }));

            change.renew(model, placed, change.announce);
        },
    };
}

function changeRoots(model: Gtk.TreeListModel, change: Change): Change {
    const findRow: FindRow = (index) => model.getChildRow(index);

    return changeLevel(model, findRow, change, (rows, splice) => {
        change.announce({ ...rows, start: findRow(rows.start)?.getPosition() ?? model.getNItems() }, splice);
    });
}

function changeBranch(model: Gtk.TreeListModel, findBranch: () => Gtk.TreeListRow | null, change: Change): Change {
    const findRow: FindRow = (index) => findBranch()?.getChildRow(index) ?? null;

    return changeLevel(model, findRow, change, (rows, splice) => {
        const row = findBranch();

        if (row?.getExpanded() === true) {
            const start = findRow(rows.start)?.getPosition() ?? row.getPosition() + 1 + rows.start;
            change.announce({ ...rows, start }, splice);
        } else {
            splice();
        }
    });
}

function syncRoots<T>(tree: Tree<T>, items: readonly T[], key: KeyGetter<T>, change: Change): void {
    const { state, model } = tree;
    applyItems(state.root, items, key, changeRoots(model, change));
    syncChildren(tree, state.root, (index) => model.getChildRow(index), change);
}

function replaceRow<T>(
    model: ListModelStore<T>,
    { key, index, object }: AnsweredItem<T>,
    row: Gtk.TreeListRow | null,
    change: Change,
): void {
    const replace = (): void => {
        model.itemsChanged(model.current.positions.get(key) ?? index, 1, 1);
    };

    if (row !== null && change.isShown(object)) {
        change.later(replace);
    } else if (row !== null) {
        change.announce({ start: row.getPosition(), removed: 1, added: 1 }, replace);
    }
}

function syncChildren<T>(tree: Tree<T>, level: ListModelStore<T>, findRow: FindRow, change: Change): void {
    const { state, model } = tree;
    const { getChildren, key } = state.options.current;

    for (const answered of answeredItems(state, level)) {
        const { index, object, children } = answered;
        const isLeaving = !level.latest.positions.has(answered.key);
        const items = isLeaving ? children && NO_ITEMS : getChildren(object.value);

        if (children !== null && items != null) {
            applyItems(
                children,
                items,
                key,
                changeBranch(model, () => findRow(index), change),
            );

            syncChildren(tree, children, (child) => findRow(index)?.getChildRow(child) ?? null, change);
        } else if (children !== null || items != null) {
            state.children.delete(object);
            replaceRow(level, answered, findRow(index), change);
        }
    }
}

function findObjectRow<T>(
    state: TreeState<T>,
    level: ListModelStore<T>,
    object: ItemObject,
    findRow: FindRow,
): Gtk.TreeListRow | null {
    const position = level.current.positions.get(object.key);

    if (position !== undefined && level.objects.get(object.key) === object) {
        return findRow(position);
    }

    for (const { index, children } of answeredItems(state, level)) {
        const parent = children === null ? null : findRow(index);
        const row = children && parent && findObjectRow(state, children, object, (child) => parent.getChildRow(child));

        if (row !== null) {
            return row;
        }
    }

    return null;
}

function createTree<T>(root: ListModelStore<T>, options: RefObject<TreeOptions<T>>): Tree<T> {
    const state: TreeState<T> = { root, children: new WeakMap(), options };
    const owner = new WeakRef(state);

    const model = Gtk.TreeListModel.new(state.root, false, options.current.autoexpand ?? false, (object) =>
        childModel(owner.deref(), object),
    );

    return { state, model };
}

const hasTreeRow = (model: Gtk.TreeListModel, item: GObject.Object): boolean =>
    item instanceof Gtk.TreeListRow && model.getRow(item.getPosition()) === item;

/**
 * Returns a `Gtk.TreeListModel` over nested arrays, for a list view's or column view's `model` or a selection model
 * around it. Its items are `Gtk.TreeListRow`s, which `GtkTreeExpander` takes as `listRow`. Each level holds one
 * {@link ItemObject} per item, as a model from {@link useListModel} does, and {@link useItemFactory} passes each cell
 * its item and its row.
 *
 * The model is created once per component and never changes. It holds the first array before the first commit, and
 * takes a later array in a layout effect of the commit that rendered it. GTK asks for a row's children when it shows
 * or expands the row, and the array `getChildren` returns becomes that level's model. When `items` or `getChildren`
 * changes, every level GTK asked for takes the children `getChildren` now returns. A row that turns from a leaf into a
 * row that can expand, or back, is removed and added again, so that GTK asks again and shows or hides its expander.
 * Keep `getChildren` stable with the React Compiler or `useCallback`, or every render reads the children of every row
 * GTK asked for.
 *
 * GTK expands and collapses rows: call `row.setExpanded`, render a `GtkTreeExpander`, and read the state with
 * `useProperty(row, "expanded")`. A change splices each level by key and keeps in place the longest run of rows that
 * kept their order: a row that moves is removed at its old place and added at its new one, and the rows it crosses keep
 * their `Gtk.TreeListRow` and their expanded state. Changes are joined, rows that are shown leave last, and changed
 * values are announced as in a model from {@link useListModel}, also across branches. GTK creates a new row for every
 * item a change adds, so a moved row, and a row whose children turn on or off, lose their selection and start collapsed
 * again unless `autoexpand` is set. In a view that takes its cells from {@link useItemFactory}, the focus stays on a
 * row that moves, and the view does not scroll to it. When the focused row leaves, the row that takes its place gets the
 * focus.
 *
 * @param items The top-level items, one row each.
 * @param options `key` returns the key of an item, `getChildren` its children, and `autoexpand` expands every new row.
 * @returns The model.
 * @throws In development, when two items of the same level have the same key. In production, each of them has a row of
 * its own, as in a model from {@link useListModel}.
 */
function useTreeListModel<T>(items: readonly T[], options: TreeListModelOptions<T>): Gtk.TreeListModel {
    const latest = useLatestRef(options);

    const [{ state, model, announcer }] = useState(() => {
        const tree = createTree(createLevel(items, options.key), latest);

        return { ...tree, announcer: createAnnouncer(tree.model) };
    });

    const { getChildren, autoexpand = false } = options;

    useLayoutEffect(() => {
        const findPosition = (object: GObject.Object): number =>
            object instanceof ItemObjectClass
                ? (findObjectRow(state, state.root, object, (index) => model.getChildRow(index))?.getPosition() ?? -1)
                : -1;

        announcingSplices(
            announcer,
            (change) => {
                syncRoots({ state, model }, items, latest.current.key, change);
            },
            { trackRow: (row) => trackRow(row, { hasItem: (item) => hasTreeRow(model, item), findPosition }) },
        );
    }, [state, model, announcer, items, getChildren, latest]);

    useLayoutEffect(() => {
        model.setAutoexpand(autoexpand);
    }, [model, autoexpand]);

    return model;
}

export { createTree, hasTreeRow, syncRoots, useTreeListModel, type Tree };
