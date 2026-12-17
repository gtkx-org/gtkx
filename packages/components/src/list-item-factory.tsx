import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkBox, GtkSignalListItemFactory } from "@gtkx/jsx/gtk";
import { useCallback } from "react";
import type { ListItemFactoryProps, ListItemRenderArgs } from "./types.js";
import { resolveRowProps, RowProps } from "./internal/row-props.js";
import { useSizedCells } from "./internal/sized-cells.js";
import {
    type BoundItem,
    type CellRecord,
    type CellStore,
    createCellStore,
    isListItem,
    ItemCells,
    requireItem,
    trackPosition,
} from "./item-factory.js";

function listItemArgs<T extends GObject.Object>(
    store: CellStore<Gtk.ListItem>,
    record: CellRecord<Gtk.ListItem>,
    { object, row }: BoundItem,
    itemClass: (abstract new (...args: never[]) => T) | undefined,
): ListItemRenderArgs<T> {
    const listItem = record.host;

    return {
        item: requireItem("ListItemFactory", row ?? object, itemClass),
        get index() {
            trackPosition(store, record);

            return listItem.getPosition();
        },
    };
}

/**
 * Creates a Gtk.SignalListItemFactory that renders objects from an existing native model with React.
 */
function ListItemFactory<T extends GObject.Object>({
    itemClass,
    renderItem,
    rowProps,
    shouldRecycle = false,
    estimatedItemHeight = -1,
    estimatedItemWidth = -1,
}: ListItemFactoryProps<T>): ReactNode {
    const { store } = useSizedCells(
        (options) => ({ store: createCellStore(isListItem, options) }),
        estimatedItemWidth,
        estimatedItemHeight,
    );
    const render = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem): ReactNode => {
            const content = renderItem(listItemArgs(store, record, bound, itemClass));

            return content == null || typeof content === "boolean" ? (
                <GtkBox widthRequest={estimatedItemWidth} heightRequest={estimatedItemHeight} />
            ) : (
                content
            );
        },
        [store, itemClass, renderItem, estimatedItemWidth, estimatedItemHeight],
    );
    const resolveRow = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem) =>
            resolveRowProps(rowProps?.(listItemArgs(store, record, bound, itemClass)) ?? {}, false),
        [store, itemClass, rowProps],
    );

    return (
        <>
            <GtkSignalListItemFactory {...store.handlers} />
            <ItemCells store={store} render={render} shouldRecycle={shouldRecycle} />
            {rowProps != null && <RowProps store={store} resolve={resolveRow} />}
        </>
    );
}

export { ListItemFactory };
