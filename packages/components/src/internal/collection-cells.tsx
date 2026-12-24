import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkTreeExpander } from "@gtkx/jsx/gtk";
import { type ReactNode, useCallback, useLayoutEffect, useMemo, useState } from "react";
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
    type CellStore,
    createCellFactory,
    getPosition,
    handOverCells,
    isListItem,
    ItemCells,
    touch,
    trackExpanded,
    trackPosition,
} from "../item-factory.js";
import { type ItemObject, ItemObjectClass } from "../list-model.js";
import { type CollectionState, indexOf, toggleRow } from "./collection.js";
import { type ResolvedRowProps, resolveRowProps, RowProps } from "./row-props.js";
import { useSizedCells } from "./sized-cells.js";

type RowHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ToggleRow = (row: Gtk.TreeListRow) => void;

type RowResolver<H extends RowHost> = (record: CellRecord<H>, bound: BoundItem) => ResolvedRowProps;

/** What the cells or rows of one store read beside their record. */
type CellContext<H extends RowHost> = {
    store: CellStore<H>;
    state: CollectionState;
    /** Tells the collection that a tree row expanded or collapsed; given in the cells that draw the expanders. */
    onToggle: ToggleRow | undefined;
};

type CollectionCellsOptions = {
    state: CollectionState;
    render: ListItemRenderer<never>;
    hasExpander: boolean;
    expanderDescriptions?: ExpanderDescriptions | null | undefined;
    width: number;
    height: number;
    shouldRecycle?: boolean | undefined;
    /** Whether the cells of a column view's column take the keyboard focus. */
    isFocusable?: boolean | undefined;
    /** The cells are the view's rows, which take `rowProps`, as in a list view and a grid view. */
    isRow?: boolean | undefined;
    rowProps?: ListRowPropsResolver<never> | null | undefined;
    /**
     * Renders the cells again whose `index` a change of the data moves: a filtered view, such as a drop-down's popup,
     * moves an item's index without moving its row.
     */
    isFiltered?: boolean | undefined;
};

type CollectionHeadersOptions = {
    render: ListSectionRenderer<never> | null | undefined;
    width: number;
    height: number;
};

type CollectionRowsOptions = {
    state: CollectionState;
    rowProps: ListRowPropsResolver<never> | null | undefined;
    hasExpander: boolean;
};

type Cells = [factory: Gtk.SignalListItemFactory, cells: ReactNode];

const NO_ROW_PROPS = {};

const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
const isColumnViewRow = (object: GObject.Object): object is Gtk.ColumnViewRow => object instanceof Gtk.ColumnViewRow;

function getItemObject({ object }: BoundItem): ItemObject<ListItem> | null {
    return object instanceof ItemObjectClass ? (object as ItemObject<ListItem>) : null;
}

/**
 * The arguments of a cell renderer or a row props resolver. Reading `index` makes the record follow its position, and
 * reading `isExpanded` makes it follow its tree row's expansion.
 */
function renderArgs<H extends RowHost>(
    { store, state, onToggle }: CellContext<H>,
    record: CellRecord<H>,
    object: ItemObject<ListItem>,
    row: Gtk.TreeListRow | null,
): ListItemRenderArgs<unknown> {
    const item = object.value.value;
    const readIndex = (): number => {
        trackPosition(store, record);
        record.index = indexOf(state, object, getPosition(record));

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

/** Renders the cells again whose items have another index than the one their render read. */
function refreshIndexes(store: CellStore<Gtk.ListItem>, state: CollectionState): void {
    for (const record of store.records.values()) {
        const object = record.bound === null ? null : getItemObject(record.bound);

        if (record.index !== null && object !== null && record.index !== indexOf(state, object, record.index)) {
            touch(store, record);
        }
    }
}

/** Resolves the props of a row, whose expander, when it draws one, takes the keyboard focus by default. */
function useRowResolver<H extends RowHost>(
    { store, state, onToggle }: CellContext<H>,
    rowProps: ListRowPropsResolver<never> | null | undefined,
    hasExpander: boolean,
): RowResolver<H> {
    return useCallback(
        (record: CellRecord<H>, bound: BoundItem) => {
            const object = getItemObject(bound);
            const resolve = rowProps as ListRowPropsResolver<unknown> | null | undefined;
            const props =
                resolve == null || object === null
                    ? NO_ROW_PROPS
                    : resolve(renderArgs({ store, state, onToggle }, record, object, bound.row));

            return resolveRowProps(record.host, props, hasExpander && bound.row !== null);
        },
        [store, state, onToggle, rowProps, hasExpander],
    );
}

/**
 * Returns the item factory of a list component and the element that renders its cells. A cell renders again only when
 * GTK binds its list item to another item, when its item's value changes, and when a position or an expansion that
 * its render read changes.
 */
function useCollectionCells(options: CollectionCellsOptions): Cells {
    const { state, render, hasExpander, expanderDescriptions, shouldRecycle = false, isFiltered = false } = options;
    const { store, factory } = useSizedCells((setup) => createCellFactory(isListItem, setup), options);
    const onToggle = useToggleRow(state, hasExpander);
    const resolveRow = useRowResolver({ store, state, onToggle }, options.rowProps, hasExpander);
    const hasRowProps = options.isRow === true && (options.rowProps != null || hasExpander);

    const renderCell = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem): ReactNode => {
            const object = getItemObject(bound);

            return object === null
                ? null
                : (render as ListItemRenderer<unknown>)(
                      renderArgs({ store, state, onToggle }, record, object, bound.row),
                  );
        },
        [store, state, onToggle, render],
    );

    /** The cell follows its row's expansion and tells the collection, which sees no change when an empty row expands. */
    const renderExpander = useCallback(
        (record: CellRecord<Gtk.ListItem>, bound: BoundItem): ReactNode => {
            const object = getItemObject(bound);

            if (object === null || bound.row === null) {
                return null;
            }

            trackExpanded(store, record, onToggle);
            const item = object.value;
            const args = renderArgs({ store, state, onToggle }, record, object, bound.row);

            return (
                <GtkTreeExpander
                    listRow={bound.row}
                    hideExpander={item.shouldHideExpander ?? false}
                    indentForDepth={item.shouldIndentForDepth ?? true}
                    indentForIcon={item.shouldIndentForIcon ?? true}
                    accessibleDescription={expanderDescription(args, expanderDescriptions)}
                />
            );
        },
        [store, state, onToggle, expanderDescriptions],
    );

    useLayoutEffect(
        () =>
            state.subscribe(() => {
                handOverCells(store);

                if (isFiltered) {
                    refreshIndexes(store, state);
                }
            }),
        [state, store, isFiltered],
    );

    const cells = useMemo(
        () => (
            <>
                <ItemCells
                    store={store}
                    render={renderCell}
                    renderExpander={hasExpander ? renderExpander : undefined}
                    shouldRecycle={shouldRecycle}
                />
                {hasRowProps && <RowProps store={store} resolve={resolveRow} />}
            </>
        ),
        [store, renderCell, hasExpander, renderExpander, shouldRecycle, hasRowProps, resolveRow],
    );

    return [factory, cells];
}

/** Returns the header factory of a list component and the element that renders a header per section. */
function useCollectionHeaders({ render, width, height }: CollectionHeadersOptions): Cells {
    const { store, factory } = useSizedCells((setup) => createCellFactory(isListHeader, setup), { width, height });

    const renderHeader = useCallback(
        (_record: CellRecord<Gtk.ListHeader>, { section }: BoundItem): ReactNode =>
            render == null || section === null
                ? null
                : (render as ListSectionRenderer<unknown>)({ section: (section.value as ListSection).value }),
        [render],
    );

    const headers = useMemo(
        () => <ItemCells store={store} render={renderHeader} shouldRecycle={false} />,
        [store, renderHeader],
    );

    return [factory, headers];
}

/** Returns the row factory of a column view and the element that applies the props of its rows. */
function useCollectionRows({ state, rowProps, hasExpander }: CollectionRowsOptions): Cells {
    const [{ store, factory }] = useState(() => createCellFactory(isColumnViewRow));
    const resolveRow = useRowResolver({ store, state, onToggle: undefined }, rowProps, hasExpander);
    const rows = useMemo(() => <RowProps store={store} resolve={resolveRow} />, [store, resolveRow]);

    return [factory, rows];
}

export { useCollectionCells, useCollectionHeaders, useCollectionRows };
