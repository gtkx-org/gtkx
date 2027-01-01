import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkBox, GtkSignalListItemFactory } from "@gtkx/jsx/gtk";
import { useCallback, useMemo } from "react";
import type { ListItemFactoryProps, ListItemRenderArgs } from "./types.js";
import { createRowPropsResolver, resolveRowProps, RowProps, RowWidgets } from "./internal/row-props.js";
import { useSizedCells } from "./internal/sized-cells.js";
import {
    BOUND_VALUES,
    type BoundItem,
    type CellRecord,
    type CellStore,
    createCellStore,
    getPosition,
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
    return {
        item: requireItem("ListItemFactory", row ?? object, itemClass),
        get index() {
            trackPosition(store, record);

            return getPosition(record);
        },
    };
}

/**
 * Creates a Gtk.SignalListItemFactory that renders objects from an existing native model with React. It is the element
 * form of {@link useItemFactory}, for a place where a hook cannot be called, such as one column for each entry of an
 * array. Like the hook's factory, it renders list items only, and not the `rowFactory` of a `GtkColumnView`.
 */
function ListItemFactory<T extends GObject.Object>({
    itemClass,
    renderItem,
    rowProps,
    shouldRecycle = false,
    estimatedItemHeight = -1,
    estimatedItemWidth = -1,
}: ListItemFactoryProps<T>): ReactNode {
    const { store } = useSizedCells((options) => ({ store: createCellStore(isListItem, options) }), {
        width: estimatedItemWidth,
        height: estimatedItemHeight,
    });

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

    const resolveRow = useMemo(
        () =>
            createRowPropsResolver(
                (record: CellRecord<Gtk.ListItem>, bound) =>
                    resolveRowProps(
                        record.host,
                        rowProps?.(listItemArgs(store, record, bound, itemClass)) ?? {},
                        false,
                    ),
                BOUND_VALUES.isSameValue,
            ),
        [store, itemClass, rowProps],
    );

    return (
        <>
            <GtkSignalListItemFactory {...store.handlers} />
            <ItemCells store={store} values={BOUND_VALUES} render={render} shouldRecycle={shouldRecycle} />
            {rowProps != null && (
                <>
                    <RowProps store={store} values={BOUND_VALUES} resolve={resolveRow} />
                    <RowWidgets store={store} values={BOUND_VALUES} resolve={resolveRow} />
                </>
            )}
        </>
    );
}

export { ListItemFactory };
