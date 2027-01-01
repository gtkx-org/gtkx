import type { ComponentProps, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkColumnView, GtkColumnViewColumn, GtkCustomSorter } from "@gtkx/jsx/gtk";
import { useSignal } from "@gtkx/react";
import { applyWrite, isApplyingWrite } from "@gtkx/react/internal";
import { omit } from "@gtkx/utils";
import { useMemo } from "react";
import type { Collection } from "./internal/collection.js";
import type {
    ColumnOrderProps,
    ColumnViewColumn,
    ColumnViewProps,
    ExpanderDescriptions,
    ListRowPropsResolver,
    SortProps,
} from "./types.js";
import { useCollectionCells, useCollectionHeaders, useCollectionRows } from "./internal/collection-cells.js";
import { findColumn, useColumnOrder } from "./internal/columns.js";
import { useControlledSync } from "./internal/controlled-sync.js";
import { useFirstHeader } from "./internal/first-header.js";
import { FocusedCellReporter } from "./internal/focused-cell.js";
import { getMenuModel, HeaderMenus, opensOwnMenu } from "./internal/header-menu.js";
import { RowMenu } from "./internal/row-menu.js";
import { useCollection } from "./internal/use-collection.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";
import { ViewabilityReporters } from "./internal/viewable-items.js";
import { watchRoot } from "./item-factory.js";
import { useStickyEdge } from "./use-stick-to-end.js";

type SortTarget = { view: Gtk.ColumnView; column: Gtk.ColumnViewColumn | null };
type SortRequest = Pick<SortProps, "sortColumn" | "sortOrder">;

type ColumnCellsProps = {
    column: ColumnViewColumn<never>;
    hasExpander: boolean;
    collection: Collection;
    expanderDescriptions: ExpanderDescriptions | null | undefined;
    rowProps: ListRowPropsResolver<never> | null | undefined;
    height: number;
    shouldRecycle: boolean | undefined;
};

type ColumnListProps = Omit<ColumnCellsProps, "column" | "hasExpander"> & {
    columns: readonly ColumnViewColumn<never>[];
    expanderIndex: number;
};

type ReportersProps = ComponentProps<typeof ViewabilityReporters> & ComponentProps<typeof FocusedCellReporter>;

/** Call signature of {@link ColumnView}, generic in the item value, section value and item id types. */
type ColumnViewComponent = <T = unknown, S = unknown, I extends string = string>(
    props: ColumnViewProps<T, S, I>,
) => ReactNode;

const COLUMN_VIEW_PROPS = [
    "items",
    "sections",
    "isFlat",
    "renderHeader",
    "rowProps",
    "columns",
    "selectedIds",
    "defaultSelectedIds",
    "onSelectionChanged",
    "selectionMode",
    "expandedIds",
    "defaultExpandedIds",
    "onExpandedChange",
    "expanderDescriptions",
    "shouldRecycle",
    "shouldStickToEnd",
    "shouldStickToStart",
    "onFollowingChanged",
    "onEndReached",
    "onEndReachedThreshold",
    "onStartReached",
    "onStartReachedThreshold",
    "onViewableItemsChanged",
    "rowMenu",
    "rowMenuCustomChildren",
    "onSetupRowMenu",
    "sortColumn",
    "sortOrder",
    "onSortChanged",
    "onColumnOrderChanged",
    "onFocusedCellChanged",
    "hasUnfocusableHeaders",
    "estimatedItemHeight",
    "ref",
] as const satisfies (keyof ColumnViewProps)[];

/**
 * Renders a Gtk.ColumnView from declarative items or sections and a columns array,
 * with controlled selection, expansion, and sorting, per-column header menus,
 * section header rendering, and per-row props such as a screen-reader label.
 *
 * The view scrolls only inside a `GtkScrolledWindow`; anywhere else it asks for the height of all its rows. GTK keeps
 * about 200 items bound around the rows on screen, and each of them has a mounted cell in every visible column.
 */
const ColumnView: ColumnViewComponent = function ColumnView(props: ColumnViewProps): ReactNode {
    const { renderHeader, rowProps, columns, expanderDescriptions, shouldRecycle, ref } = props;
    const rest = omit(props, COLUMN_VIEW_PROPS);
    const height = props.estimatedItemHeight ?? -1;
    const [view, refCallback, viewRef] = useWidgetRef<Gtk.ColumnView>(ref);
    const follower = useStickyEdge(view, props);
    useFirstHeader(viewRef, props, follower);
    const { collection, selection } = useCollection({ ...props, componentName: "ColumnView", view });
    const columnList = columns as readonly ColumnViewColumn<never>[];
    const expanderIndex = expanderIndexFor(columnList);
    const [headerFactory, headers] = useCollectionHeaders({ collection, render: renderHeader, width: -1, height });

    const [rowFactory, rows] = useCollectionRows({
        collection,
        rowProps,
        hasExpander: expanderIndex !== -1,
    });

    useColumnsState(view, props, columnList);
    useWatchedRoot(view);

    return (
        <>
            <GtkColumnView
                ref={refCallback}
                model={selection}
                headerFactory={renderHeader == null ? null : headerFactory}
                rowFactory={rowFactory}
                {...rest}
                controllers={
                    <>
                        {props.controllers}
                        <RowMenu {...props} view={view} state={collection.state} />
                        <HeaderMenus {...props} view={view} columns={columnList} />
                    </>
                }
            >
                <ColumnList
                    columns={columnList}
                    expanderIndex={expanderIndex}
                    collection={collection}
                    expanderDescriptions={expanderDescriptions}
                    rowProps={rowProps}
                    height={height}
                    shouldRecycle={shouldRecycle}
                />
            </GtkColumnView>
            {headers}
            {rows}
            <Reporters {...props} view={view} state={collection.state} />
        </>
    );
} as ColumnViewComponent;

const expanderIndexFor = (columns: readonly ColumnViewColumn<never>[]): number => {
    const marked = columns.findIndex((column) => column.hasExpander === true && column.visible !== false);

    return marked === -1 ? columns.findIndex((column) => column.visible !== false) : marked;
};

const getSortTarget = (view: Gtk.ColumnView | null, sortColumn: string | null | undefined): SortTarget | null => {
    if (view === null || sortColumn === undefined) {
        return null;
    }

    if (sortColumn === null) {
        return { view, column: null };
    }

    const column = findColumn(view, sortColumn);

    return column === null ? null : { view, column };
};

const didEmitSortChanged = (sorter: Gtk.ColumnViewSorter | null, sort: SortProps): boolean => {
    if (sorter === null || isApplyingWrite()) {
        return false;
    }

    sort.onSortChanged?.(sorter.getPrimarySortColumn()?.getId() ?? null, sorter.getPrimarySortOrder());

    return true;
};

const syncSort = (
    view: Gtk.ColumnView | null,
    sortColumn: string | null | undefined,
    sortOrder: Gtk.SortType | null | undefined,
): void => {
    const target = getSortTarget(view, sortColumn);

    if (target === null) {
        return;
    }

    applyWrite("sortColumn", () => {
        target.view.sortByColumn(target.column, sortOrder ?? Gtk.SortType.ASCENDING);
    });
};

const useColumnSorting = (
    view: Gtk.ColumnView | null,
    sort: SortProps,
    columns: readonly ColumnViewColumn<never>[],
): void => {
    const sorter = view?.getSorter() ?? null;
    const columnSorter = sorter instanceof Gtk.ColumnViewSorter ? sorter : null;
    const { sortColumn, sortOrder } = sort;
    const request = useMemo<SortRequest>(() => ({ sortColumn, sortOrder }), [sortColumn, sortOrder]);

    const { markDrift } = useControlledSync({
        value: request,
        source: columns,
        target: view,
        apply: (value) => {
            syncSort(view, value.sortColumn, value.sortOrder);
        },
    });

    useSignal(columnSorter, "changed", (): void => {
        const didEmit = didEmitSortChanged(columnSorter, sort);

        if (sortColumn !== undefined && didEmit) {
            markDrift();
        }
    });
};

const useColumnsState = (
    view: Gtk.ColumnView | null,
    props: SortProps & ColumnOrderProps,
    columns: readonly ColumnViewColumn<never>[],
): void => {
    useColumnSorting(view, props, columns);
    useColumnOrder(view, columns, props.onColumnOrderChanged);
};

const useWatchedRoot = (view: Gtk.ColumnView | null): void => {
    const watch = (): void => {
        if (view !== null) {
            watchRoot(view);
        }
    };

    useSignal(view, "realize", watch, { isImmediate: true });
};

const Reporters = (props: ReportersProps): ReactNode => (
    <>
        <ViewabilityReporters {...props} />
        <FocusedCellReporter {...props} />
    </>
);

const ColumnCells = ({
    column,
    hasExpander,
    collection,
    expanderDescriptions,
    rowProps,
    height,
    shouldRecycle,
}: ColumnCellsProps): ReactNode => {
    const [factory, cells] = useCollectionCells({
        collection,
        render: column.renderCell,
        hasExpander,
        expanderDescriptions,
        rowProps: hasExpander ? rowProps : undefined,
        width: -1,
        height,
        shouldRecycle,
        isFocusable: column.isFocusable === true,
    });

    const rest = omit(column, [
        "id",
        "renderCell",
        "isSortable",
        "isFocusable",
        "hasExpander",
        "headerMenuCustomChildren",
    ]);

    return (
        <>
            <GtkColumnViewColumn
                id={column.id}
                factory={factory}
                sorter={column.isSortable === true ? <GtkCustomSorter /> : null}
                {...rest}
                headerMenu={opensOwnMenu(column) ? null : getMenuModel(column)}
            />
            {cells}
        </>
    );
};

const ColumnList = ({ columns, expanderIndex, ...cells }: ColumnListProps): ReactNode =>
    columns.map((column, index) => (
        <ColumnCells key={column.id} column={column} hasExpander={index === expanderIndex} {...cells} />
    ));

export { ColumnView };
