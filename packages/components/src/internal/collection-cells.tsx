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
    state: CollectionState;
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
    isFocusable?: boolean | undefined;
    isRow?: boolean | undefined;
    rowProps?: ListRowPropsResolver<never> | null | undefined;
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

type RowExpanderProps = {
    record: CellRecord<Gtk.ListItem>;
    item: ListItem;
    listRow: Gtk.TreeListRow;
    description: string | undefined;
};

type Cells = [factory: Gtk.SignalListItemFactory, cells: ReactNode];

const NO_ROW_PROPS = {};
const RowPropsContext = createContext<RowPropsResolver<Gtk.ListItem>>(() => null);

const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
const isColumnViewRow = (object: GObject.Object): object is Gtk.ColumnViewRow => object instanceof Gtk.ColumnViewRow;

function getItemObject({ object }: BoundItem): ItemObject<ListItem> | null {
    return object instanceof ItemObjectClass ? (object as ItemObject<ListItem>) : null;
}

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

function refreshIndexes(store: CellStore<Gtk.ListItem>, state: CollectionState): void {
    for (const record of store.records.values()) {
        const object = record.bound === null ? null : getItemObject(record.bound);

        if (record.index !== null && object !== null && record.index !== indexOf(state, object, record.index)) {
            touch(store, record);
        }
    }
}

function useRowResolver<H extends RowHost>(
    { store, state, onToggle }: CellContext<H>,
    rowProps: ListRowPropsResolver<never> | null | undefined,
    hasExpander: boolean,
): RowPropsResolver<H> {
    return useMemo(
        () =>
            createRowPropsResolver((record: CellRecord<H>, bound) => {
                const object = getItemObject(bound);
                const resolve = rowProps as ListRowPropsResolver<unknown> | null | undefined;

                const props =
                    resolve == null || object === null
                        ? NO_ROW_PROPS
                        : resolve(renderArgs({ store, state, onToggle }, record, object, bound.row));

                return resolveRowProps(record.host, props, hasExpander && bound.row !== null);
            }),
        [store, state, onToggle, rowProps, hasExpander],
    );
}

/**
 * TODO: GTK names a `Gtk.TreeExpander` by each child it gets, and ignores the label set on it
 * (https://github.com/gtkx-org/gtkx/issues/3826). Remove this once every GTK release that GTKX supports names an
 * expander by its label, or GTKX requires a Glitter that does.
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

function RowExpander({ record, item, listRow, description }: RowExpanderProps): ReactNode {
    const props = use(RowPropsContext)(record);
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

function useExpanderRenderer(
    { store, state, onToggle }: CellContext<Gtk.ListItem>,
    descriptions: ExpanderDescriptions | null | undefined,
): CellRender<Gtk.ListItem> {
    return useCallback(
        (record, bound) => {
            const object = getItemObject(bound);

            if (object === null || bound.row === null) {
                return null;
            }

            trackExpanded(store, record, onToggle);
            const args = renderArgs({ store, state, onToggle }, record, object, bound.row);

            return (
                <RowExpander
                    record={record}
                    item={object.value}
                    listRow={bound.row}
                    description={expanderDescription(args, descriptions)}
                />
            );
        },
        [store, state, onToggle, descriptions],
    );
}

function useCollectionCells(options: CollectionCellsOptions): Cells {
    const { state, render, hasExpander, expanderDescriptions, shouldRecycle = false, isFiltered = false } = options;
    const { rowProps, isRow = false } = options;
    const { store, factory } = useSizedCells((setup) => createCellFactory(isListItem, setup), options);
    const onToggle = useToggleRow(state, hasExpander);
    const resolveRow = useRowResolver({ store, state, onToggle }, rowProps, hasExpander);
    const hasHostProps = isRow && (rowProps != null || hasExpander);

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

    const renderExpander = useExpanderRenderer({ store, state, onToggle }, expanderDescriptions);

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
            <RowPropsContext value={resolveRow}>
                <ItemCells
                    store={store}
                    render={renderCell}
                    renderExpander={hasExpander ? renderExpander : undefined}
                    shouldRecycle={shouldRecycle}
                />
                {hasHostProps && <RowProps store={store} resolve={resolveRow} />}
                {rowProps != null && (
                    <RowWidgets store={store} resolve={resolveRow} findWidget={isRow ? undefined : findRowWidget} />
                )}
            </RowPropsContext>
        ),
        [store, renderCell, hasExpander, renderExpander, shouldRecycle, hasHostProps, resolveRow, rowProps, isRow],
    );

    return [factory, cells];
}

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

function useCollectionRows({ state, rowProps, hasExpander }: CollectionRowsOptions): Cells {
    const [{ store, factory }] = useState(() => createCellFactory(isColumnViewRow));
    const resolveRow = useRowResolver({ store, state, onToggle: undefined }, rowProps, hasExpander);
    const rows = useMemo(() => <RowProps store={store} resolve={resolveRow} />, [store, resolveRow]);

    return [factory, rows];
}

export { useCollectionCells, useCollectionHeaders, useCollectionRows };
