import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkBox, GtkSignalListItemFactory } from "@gtkx/jsx/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { useCallback, useLayoutEffect, useState } from "react";
import type { ListItemFactoryProps, ListItemRenderArgs, ListRowProps } from "./types.js";
import {
    type CellSize,
    prepareCell,
    resolveRowProps,
    useAppliedRowProps,
    warnEstimatedSize,
} from "./internal/cells.js";
import {
    type BoundItem,
    type CellRecord,
    type CellStore,
    createCellStore,
    isListItem,
    ItemCells,
    trackPosition,
} from "./item-factory.js";

type AppliedRowPropsProps = {
    listItem: Gtk.ListItem;
    props: ListRowProps;
};

function AppliedRowProps({ listItem, props }: AppliedRowPropsProps): ReactNode {
    useAppliedRowProps(listItem, resolveRowProps(props));

    return null;
}

function useSizedCells(width: number, height: number): CellStore<Gtk.ListItem> {
    const size = useLatestRef<CellSize>({ width, height });
    const [store] = useState(() =>
        createCellStore(isListItem, (listItem) => {
            prepareCell(listItem, size.current);
        }),
    );

    useLayoutEffect(() => {
        warnEstimatedSize(size.current);

        for (const listItem of store.records.keys()) {
            prepareCell(listItem, size.current);
        }
    }, [store, size, width, height]);

    return store;
}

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
    const store = useSizedCells(estimatedItemWidth, estimatedItemHeight);
    const render = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem): ReactNode => {
            const args = listItemArgs<T>(store, record, bound);
            const content = renderItem(args);
            const body =
                content == null || typeof content === "boolean" ? (
                    <GtkBox widthRequest={estimatedItemWidth} heightRequest={estimatedItemHeight} />
                ) : (
                    content
                );

            return rowProps == null ? (
                body
            ) : (
                <>
                    {body}
                    <AppliedRowProps listItem={record.host} props={rowProps(args)} />
                </>
            );
        },
        [store, renderItem, rowProps, estimatedItemWidth, estimatedItemHeight],
    );

    return (
        <>
            <GtkSignalListItemFactory {...store.handlers} />
            <ItemCells store={store} render={render} shouldRecycle={shouldRecycle} />
        </>
    );
}

export { ListItemFactory };
