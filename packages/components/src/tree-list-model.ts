import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { type RefObject, useLayoutEffect, useState } from "react";
import type { TreeListModelOptions } from "./types.js";
import { keepingListFocus } from "./internal/list-focus.js";
import { applyItems, createListModel, ItemObjectClass, type KeyGetter, type ListModelStore } from "./list-model.js";

type TreeOptions<T> = Omit<TreeListModelOptions<T>, "key"> & {
    key: KeyGetter<T>;
    /** Whether an item renders the same as the item it replaces under its key; `Object.is` when not given. */
    isSameValue?: ((previous: T, next: T) => boolean) | undefined;
};

type TreeState<T> = {
    root: ListModelStore<T>;
    children: WeakMap<GObject.Object, ListModelStore<T> | null>;
    options: RefObject<TreeOptions<T>>;
};

type Tree<T> = {
    state: TreeState<T>;
    model: Gtk.TreeListModel;
};

/** A level of the tree: a keyed store whose moves leave the rows they cross in place, so those keep their tree rows. */
function createLevel<T>(
    items: readonly T[],
    key: KeyGetter<T>,
    isSameValue: (previous: T, next: T) => boolean = Object.is,
): ListModelStore<T> {
    const level = createListModel(items, key);
    level.shouldSplitMoves = true;
    level.isSameValue = isSameValue;

    return level;
}

/** Answers GTK's question whether a row can expand, with the model of its children, and remembers the answer. */
function childModel<T>(state: TreeState<T> | undefined, object: GObject.Object): ListModelStore<T> | null {
    if (state === undefined || !(object instanceof ItemObjectClass)) {
        return null;
    }

    const answered = state.children.get(object);

    if (answered !== undefined) {
        return answered;
    }

    const { getChildren, key, isSameValue } = state.options.current;
    const items = getChildren(object.value as T);
    const model = items == null ? null : createLevel(items, key, isSameValue);
    state.children.set(object, model);

    return model;
}

/**
 * Gives every level GTK asked about the children `getChildren` now returns. GTK remembers that a row cannot expand, so
 * a row that turns from a leaf into a row that can expand, or back, is removed and added again for GTK to ask anew.
 */
function syncChildren<T>(state: TreeState<T>, model: ListModelStore<T>): void {
    const { getChildren, key } = state.options.current;
    const changed: number[] = [];

    for (const [itemKey, object] of model.objects) {
        const answered = state.children.get(object);
        const position = model.positions.get(itemKey);

        if (answered === undefined || position === undefined) {
            continue;
        }

        const items = getChildren(object.value);

        if (answered !== null && items != null) {
            applyItems(answered, items, key);
            syncChildren(state, answered);
        } else if (answered !== null || items != null) {
            state.children.delete(object);
            changed.push(position);
        }
    }

    keepingListFocus(() => {
        for (const position of changed) {
            model.itemsChanged(position, 1, 1);
        }
    });
}

/**
 * GTK keeps the function that creates a row's children for as long as the tree model lives, and the options it reads
 * can reach the tree model through the component's closures, so the function reaches `state` only weakly: a strong
 * reference would keep the tree model alive after the component unmounts.
 */
function createTree<T>(root: ListModelStore<T>, options: RefObject<TreeOptions<T>>): Tree<T> {
    const state: TreeState<T> = { root, children: new WeakMap(), options };
    const owner = new WeakRef(state);
    const model = Gtk.TreeListModel.new(state.root, false, options.current.autoexpand ?? false, (object) =>
        childModel(owner.deref(), object),
    );

    return { state, model };
}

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
 * kept their order: a row that moves is removed at its old place and added at its new one, and the rows it crosses
 * keep their `Gtk.TreeListRow` and their expanded state. GTK creates a new row for every item a change adds, so a
 * moved row, and a row whose children turn on or off, lose their selection and start collapsed again unless
 * `autoexpand` is set. The focus stays at the position of a row that leaves, on the row that takes its place.
 *
 * @param items The top-level items, one row each.
 * @param options `key` returns the key of an item, `getChildren` its children, and `autoexpand` expands every new row.
 * @returns The model.
 * @throws In development, when two items of the same level have the same key.
 */
function useTreeListModel<T>(items: readonly T[], options: TreeListModelOptions<T>): Gtk.TreeListModel {
    const latest = useLatestRef(options);
    const [{ state, model }] = useState(() => createTree(createLevel(items, options.key), latest));
    const { getChildren, autoexpand = false } = options;

    useLayoutEffect(() => {
        applyItems(state.root, items, latest.current.key);
        syncChildren(state, state.root);
    }, [state, items, getChildren, latest]);

    useLayoutEffect(() => {
        model.setAutoexpand(autoexpand);
    }, [model, autoexpand]);

    return model;
}

export { createLevel, createTree, syncChildren, useTreeListModel, type Tree };
