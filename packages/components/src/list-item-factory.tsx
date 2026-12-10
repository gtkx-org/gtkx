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
    trackPosition,
} from "./item-factory.js";

function listItemArgs<T extends GObject.Object>(
    store: CellStore<Gtk.ListItem>,
    record: CellRecord<Gtk.ListItem>,
    { object, row }: BoundItem,
): ListItemRenderArgs<T> {
    const listItem = record.host;

    return {
        item: (row ?? object) as T,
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
            const content = renderItem(listItemArgs<T>(store, record, bound));

            return content == null || typeof content === "boolean" ? (
                <GtkBox widthRequest={estimatedItemWidth} heightRequest={estimatedItemHeight} />
            ) : (
                content
            );
        },
        [store, renderItem, estimatedItemWidth, estimatedItemHeight],
    );
    const resolveRow = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem) =>
            resolveRowProps(rowProps?.(listItemArgs<T>(store, record, bound)) ?? {}, false),
        [store, rowProps],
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
