import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { reportDroppedInstanceClass } from "@gtkx/runtime/internal";
import { useMemo } from "react";
import { useObjectValue } from "./use-object-value.js";

const readItems = (model: Gio.ListModel | null): GObject.Object[] | undefined =>
    model === null ? undefined : [...model];

const isSameItems = (previous: GObject.Object[] | undefined, next: GObject.Object[] | undefined): boolean =>
    previous === next ||
    (previous !== undefined &&
        next !== undefined &&
        previous.length === next.length &&
        previous.every((item, index) => item === next[index]));

/**
 * Returns the items of a `Gio.ListModel` as an array, re-rendering when the model emits `items-changed`. The array
 * keeps its identity until the model changes. Pass the instance itself; a mutable ref object is not a subscription
 * target.
 *
 * The hook copies the whole model into a new array on every change. Give a large model, such as a `Gtk.DirectoryList`
 * of a big folder, to a `GtkListView` or `GtkGridView` instead: they read only the rows they show.
 *
 * @param itemClass The class every item is an instance of, which types the array's items. Defaults to `GObject.Object`.
 * @returns The current items.
 * @throws A `TypeError` when an item is not an instance of `itemClass`.
 * @example
 * const monitors = useListModelItems(display.getMonitors(), Gdk.Monitor);
 */
function useListModelItems<T extends GObject.Object = GObject.Object>(
    model: Gio.ListModel,
    itemClass?: abstract new (...args: never[]) => T,
): T[];
/**
 * Returns the items of a `Gio.ListModel` that may be null as an array, re-rendering when the model emits
 * `items-changed`. The array keeps its identity until the model changes. Pass the instance itself; a mutable ref
 * object is not a subscription target.
 *
 * The hook copies the whole model into a new array on every change. Give a large model, such as a `Gtk.DirectoryList`
 * of a big folder, to a `GtkListView` or `GtkGridView` instead: they read only the rows they show.
 *
 * @param itemClass The class every item is an instance of, which types the array's items. Defaults to `GObject.Object`.
 * @returns The current items, or `undefined` while the model is null.
 * @throws A `TypeError` when an item is not an instance of `itemClass`.
 */
function useListModelItems<T extends GObject.Object = GObject.Object>(
    model: Gio.ListModel | null | undefined,
    itemClass?: abstract new (...args: never[]) => T,
): T[] | undefined;
function useListModelItems(
    model: Gio.ListModel | null | undefined,
    itemClass: abstract new (...args: never[]) => GObject.Object = GObject.Object,
): GObject.Object[] | undefined {
    const items = useObjectValue(model, "items-changed", readItems, isSameItems);

    const isOfItemClass = useMemo(() => {
        if (itemClass === GObject.Object) {
            items?.forEach(reportDroppedInstanceClass);
        }

        return items?.every((item) => item instanceof itemClass) !== false;
    }, [items, itemClass]);

    if (!isOfItemClass) {
        throw new TypeError(`useListModelItems: the model holds an item that is not an instance of ${itemClass.name}`);
    }

    return items;
}

export { useListModelItems };
