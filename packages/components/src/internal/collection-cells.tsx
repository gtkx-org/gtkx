import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkTreeExpander } from "@gtkx/jsx/gtk";
import { createContext, type ReactNode, use, useCallback, useLayoutEffect, useMemo, useState } from "react";
import type {
    ExpanderDescriptions,
    ListItem,
    ListItemRenderArgs,
    ListItemRenderer,
    ListRowPropsResolver,
    ListSection,
    ListSectionRenderer,
} from "../types.js";
import {
    type BoundItem,
    type CellRecord,
    type CellRender,
    type CellStore,
    type CellValues,
    createCellFactory,
    getPosition,
    handOverCells,
    isListItem,
    ItemCells,
    touch,
    trackExpanded,
    trackPosition,
} from "../item-factory.js";
import { ItemObjectClass } from "../list-model.js";
import {
    type Collection,
    type CollectionState,
    findItem,
    findListSection,
    indexFor,
    isSameItem,
    toggleRow,
} from "./collection.js";
import {
    createRowPropsResolver,
    findRowWidget,
    resolveRowProps,
    RowProps,
    type RowPropsResolver,
    RowWidgets,
} from "./row-props.js";
import { useSizedCells } from "./sized-cells.js";

type RowHost = Gtk.ListItem | Gtk.ColumnViewRow;
type ToggleRow = (row: Gtk.TreeListRow) => void;

type CellContext<H extends RowHost> = {
    store: CellStore<H>;
    onToggle: ToggleRow | undefined;
};

type DrawnItem = {
    item: ListItem;
    getIndex: (position: number) => number;
};

type CollectionCellsOptions = {
    collection: Collection;
    render: ListItemRenderer<never>;
    hasExpander: boolean;
    expanderDescriptions?: ExpanderDescriptions | null | undefined;
    width: number;
    height: number;
    shouldRecycle?: boolean | undefined;
    isFocusable?: boolean | undefined;
    isRow?: boolean | undefined;
    rowProps?: ListRowPropsResolver<never> | null | undefined;
    isFiltered?: boolean | undefined;
};

type CollectionHeadersOptions = {
    collection: Collection;
    render: ListSectionRenderer<never> | null | undefined;
    width: number;
    height: number;
};

type CollectionRowsOptions = {
    collection: Collection;
    rowProps: ListRowPropsResolver<never> | null | undefined;
    hasExpander: boolean;
};

type RowExpanderProps = {
    record: CellRecord<Gtk.ListItem>;
    drawn: DrawnItem;
    listRow: Gtk.TreeListRow;
    description: string | undefined;
};

type Cells = [factory: Gtk.SignalListItemFactory, cells: ReactNode];

const NO_ROW_PROPS = {};
const RowPropsContext = createContext<RowPropsResolver<Gtk.ListItem, DrawnItem>>(() => null);

const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
const isColumnViewRow = (object: GObject.Object): object is Gtk.ColumnViewRow => object instanceof Gtk.ColumnViewRow;
const isSameDrawnItem = (previous: DrawnItem, next: DrawnItem): boolean => isSameItem(previous.item, next.item);
const isSameSection = (previous: ListSection, next: ListSection): boolean => Object.is(previous.value, next.value);

function getDrawnItem(collection: Collection, { object, row }: BoundItem): DrawnItem | null {
    const item = findItem(collection.source, object, row);

    return item === null || !(object instanceof ItemObjectClass)
        ? null
        : { item, getIndex: (position) => indexFor(collection, object, position) };
}

function useDrawnItems(collection: Collection): CellValues<DrawnItem> {
    return useMemo(
        () => ({ getValue: (bound) => getDrawnItem(collection, bound), isSameValue: isSameDrawnItem }),
        [collection],
    );
}

function renderArgs<H extends RowHost>(
    { store, onToggle }: CellContext<H>,
    record: CellRecord<H>,
    { row }: BoundItem,
    drawn: DrawnItem,
): ListItemRenderArgs<unknown> {
    const item = drawn.item.value;

    const readIndex = (): number => {
        trackPosition(store, record);
        record.index = drawn.getIndex(getPosition(record));

        return record.index;
    };

    if (row === null) {
        return {
            item,
            get index() {
                return readIndex();
            },
        };
    }

    const depth = row.getDepth();

    if (!row.isExpandable()) {
        return {
            item,
            depth,
            get index() {
                return readIndex();
            },
        };
    }

    return {
        item,
        depth,
        get index() {
            return readIndex();
        },
        get isExpanded() {
            trackExpanded(store, record, onToggle);

            return row.getExpanded();
        },
    };
}

function expanderDescription(
    args: ListItemRenderArgs<unknown>,
    descriptions: ExpanderDescriptions | null | undefined,
): string | undefined {
    if (descriptions == null) {
        return undefined;
    }

    const { isExpanded } = args;

    if (isExpanded === undefined) {
        return undefined;
    }

    return isExpanded ? descriptions.collapse : descriptions.expand;
}

function useToggleRow(state: CollectionState, hasExpander: boolean): ToggleRow | undefined {
    const [toggle] = useState(() => (row: Gtk.TreeListRow) => {
        toggleRow(state, row);
    });

    return hasExpander ? toggle : undefined;
}

function refreshIndexes(store: CellStore<Gtk.ListItem>, collection: Collection): void {
    for (const record of store.records.values()) {
        const drawn = record.bound === null ? null : getDrawnItem(collection, record.bound);

        if (record.index !== null && drawn !== null && record.index !== drawn.getIndex(record.index)) {
            touch(store, record);
        }
    }
}

function useHandOver(store: CellStore<Gtk.ListItem>, state: CollectionState, isFiltered: boolean): void {
    useLayoutEffect(
        () =>
            state.subscribe(() => {
                handOverCells(store);

                if (isFiltered) {
                    refreshIndexes(store, { state, source: state.source });
                }
            }),
        [state, store, isFiltered],
    );
}

function useRowResolver<H extends RowHost>(
    { store, onToggle }: CellContext<H>,
    rowProps: ListRowPropsResolver<never> | null | undefined,
    hasExpander: boolean,
): RowPropsResolver<H, DrawnItem> {
    return useMemo(
        () =>
            createRowPropsResolver((record: CellRecord<H>, bound, drawn: DrawnItem) => {
                const resolve = rowProps as ListRowPropsResolver<unknown> | null | undefined;
                const props = resolve?.(renderArgs({ store, onToggle }, record, bound, drawn)) ?? NO_ROW_PROPS;

                return resolveRowProps(record.host, props, hasExpander && bound.row !== null);
            }, isSameDrawnItem),
        [store, onToggle, rowProps, hasExpander],
    );
}

/* TODO: Reset the relation until GTK stops naming a tree expander by each child it gets, whatever its label says.
 * https://github.com/gtkx-org/gtkx/issues/3826
 */
function nameByLabel(expander: Gtk.TreeExpander): () => void {
    const leaveContent = (): void => {
        expander.resetRelation(Gtk.AccessibleRelation.LABELLED_BY);
    };

    const handler = expander.connect("notify::child", leaveContent);
    leaveContent();

    return () => {
        expander.disconnect(handler);
    };
}

function RowExpander({ record, drawn, listRow, description }: RowExpanderProps): ReactNode {
    const { item } = drawn;
    const props = use(RowPropsContext)(record, drawn);
    const label = props?.accessibleLabel ?? null;
    const descriptions = [props?.accessibleDescription, description].filter((text) => text != null);

    return (
        <GtkTreeExpander
            ref={label === null ? null : nameByLabel}
            listRow={listRow}
            hideExpander={item.shouldHideExpander ?? false}
            indentForDepth={item.shouldIndentForDepth ?? true}
            indentForIcon={item.shouldIndentForIcon ?? true}
            accessibleLabel={label}
            accessibleDescription={descriptions.length === 0 ? null : descriptions.join(", ")}
        />
    );
}

function useCellRenderer(
    { store, onToggle }: CellContext<Gtk.ListItem>,
    render: ListItemRenderer<never>,
): CellRender<Gtk.ListItem, DrawnItem> {
    return useCallback(
        (record, bound, drawn) =>
            (render as ListItemRenderer<unknown>)(renderArgs({ store, onToggle }, record, bound, drawn)),
        [store, onToggle, render],
    );
}

function useExpanderRenderer(
    { store, onToggle }: CellContext<Gtk.ListItem>,
    descriptions: ExpanderDescriptions | null | undefined,
): CellRender<Gtk.ListItem, DrawnItem> {
    return useCallback(
        (record, bound, drawn) => {
            if (bound.row === null) {
                return null;
            }

            trackExpanded(store, record, onToggle);
            const args = renderArgs({ store, onToggle }, record, bound, drawn);

            return (
                <RowExpander
                    record={record}
                    drawn={drawn}
                    listRow={bound.row}
                    description={expanderDescription(args, descriptions)}
                />
            );
        },
        [store, onToggle, descriptions],
    );
}

function useCollectionCells(options: CollectionCellsOptions): Cells {
    const { collection, render, hasExpander, expanderDescriptions, shouldRecycle = false } = options;
    const { rowProps, isRow = false, isFiltered = false } = options;
    const { state } = collection;
    const values = useDrawnItems(collection);
    const { store, factory } = useSizedCells((setup) => createCellFactory(isListItem, setup), options);
    const onToggle = useToggleRow(state, hasExpander);
    const resolveRow = useRowResolver({ store, onToggle }, rowProps, hasExpander);
    const hasHostProps = isRow && (rowProps != null || hasExpander);
    const renderCell = useCellRenderer({ store, onToggle }, render);
    const renderExpander = useExpanderRenderer({ store, onToggle }, expanderDescriptions);
    useHandOver(store, state, isFiltered);

    const cells = useMemo(
        () => (
            <RowPropsContext value={resolveRow}>
                <ItemCells
                    store={store}
                    values={values}
                    render={renderCell}
                    renderExpander={hasExpander ? renderExpander : undefined}
                    shouldRecycle={shouldRecycle}
                />
                {hasHostProps && <RowProps store={store} values={values} resolve={resolveRow} />}
                {rowProps != null && (
                    <RowWidgets
                        store={store}
                        values={values}
                        resolve={resolveRow}
                        findWidget={isRow ? undefined : findRowWidget}
                    />
                )}
            </RowPropsContext>
        ),
        [
            store,
            values,
            renderCell,
            hasExpander,
            renderExpander,
            shouldRecycle,
            hasHostProps,
            resolveRow,
            rowProps,
            isRow,
        ],
    );

    return [factory, cells];
}

function useCollectionHeaders({ collection, render, width, height }: CollectionHeadersOptions): Cells {
    const { store, factory } = useSizedCells((setup) => createCellFactory(isListHeader, setup), { width, height });

    const renderHeader = useCallback(
        (_record: CellRecord<Gtk.ListHeader>, _bound: BoundItem, { value }: ListSection): ReactNode =>
            render == null ? null : (render as ListSectionRenderer<unknown>)({ section: value }),
        [render],
    );

    const values = useMemo<CellValues<ListSection>>(
        () => ({
            getValue: ({ section }) => (section === null ? null : findListSection(collection.source, section)),
            isSameValue: isSameSection,
        }),
        [collection],
    );

    const headers = useMemo(
        () => <ItemCells store={store} values={values} render={renderHeader} shouldRecycle={false} />,
        [store, values, renderHeader],
    );

    return [factory, headers];
}

function useCollectionRows({ collection, rowProps, hasExpander }: CollectionRowsOptions): Cells {
    const [{ store, factory }] = useState(() => createCellFactory(isColumnViewRow));
    const values = useDrawnItems(collection);
    const resolveRow = useRowResolver({ store, onToggle: undefined }, rowProps, hasExpander);

    const rows = useMemo(
        () => <RowProps store={store} values={values} resolve={resolveRow} />,
        [store, values, resolveRow],
    );

    return [factory, rows];
}

export { useCollectionCells, useCollectionHeaders, useCollectionRows };
