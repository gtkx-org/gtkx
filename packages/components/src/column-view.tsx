import type { ReactNode, RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkColumnView, GtkColumnViewColumn, GtkCustomSorter } from "@gtkx/jsx/gtk";
import { useSignal } from "@gtkx/react";
import { omit } from "@gtkx/utils";
import { useMemo, useRef } from "react";
import type { CollectionState } from "./internal/collection.js";
import type { ColumnViewColumn, ColumnViewProps, ExpanderDescriptions, SortProps } from "./types.js";
import { useCollectionCells, useCollectionHeaders, useCollectionRows } from "./internal/collection-cells.js";
import { useControlledSync } from "./internal/controlled-sync.js";
import { useCollection } from "./internal/use-collection.js";
import { useFirstHeader } from "./internal/first-header.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";
import { useFollower } from "./use-stick-to-end.js";

type SortTarget = { view: Gtk.ColumnView; column: Gtk.ColumnViewColumn | null };
type SortRequest = Pick<SortProps, "sortColumn" | "sortOrder">;

type ColumnCellsProps = {
    column: ColumnViewColumn<never>;
    hasExpander: boolean;
    state: CollectionState;
    expanderDescriptions: ExpanderDescriptions | null | undefined;
    height: number;
    shouldRecycle: boolean | undefined;
};

type ColumnListProps = Omit<ColumnCellsProps, "column" | "hasExpander"> & {
    columns: readonly ColumnViewColumn<never>[];
    expanderIndex: number;
};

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
    "sortColumn",
    "sortOrder",
    "onSortChanged",
    "estimatedItemHeight",
    "ref",
] as const satisfies (keyof ColumnViewProps)[];

const expanderIndexFor = (columns: readonly ColumnViewColumn<never>[]): number => {
    const marked = columns.findIndex((column) => column.hasExpander === true && column.visible !== false);

    return marked === -1 ? columns.findIndex((column) => column.visible !== false) : marked;
};

const columnById = (view: Gtk.ColumnView, id: string): Gtk.ColumnViewColumn | null => {
    const columns = view.getColumns();

    for (let index = 0; index < columns.getNItems(); index++) {
        const column = columns.getItem(index);

        if (column instanceof Gtk.ColumnViewColumn && column.getId() === id) {
            return column;
        }
    }

    return null;
};

const getSortTarget = (view: Gtk.ColumnView | null, sortColumn: string | null | undefined): SortTarget | null => {
    if (view === null || sortColumn === undefined) {
        return null;
    }

    if (sortColumn === null) {
        return { view, column: null };
    }

    const column = columnById(view, sortColumn);

    return column === null ? null : { view, column };
};

const applySort = (
    sorting: RefObject<boolean>,
    view: Gtk.ColumnView,
    column: Gtk.ColumnViewColumn | null,
    order: Gtk.SortType | null | undefined,
): void => {
    sorting.current = true;

    try {
        view.sortByColumn(column, order ?? Gtk.SortType.ASCENDING);
    } finally {
        sorting.current = false;
    }
};

const didEmitSortChanged = (
    sorter: Gtk.ColumnViewSorter | null,
    sorting: RefObject<boolean>,
    sort: SortProps,
): boolean => {
    if (sorter === null || sorting.current) {
        return false;
    }

    sort.onSortChanged?.(sorter.getPrimarySortColumn()?.getId() ?? null, sorter.getPrimarySortOrder());

    return true;
};

const syncSort = (
    sorting: RefObject<boolean>,
    view: Gtk.ColumnView | null,
    sortColumn: string | null | undefined,
    sortOrder: Gtk.SortType | null | undefined,
): void => {
    const target = getSortTarget(view, sortColumn);

    if (target === null) {
        return;
    }

    applySort(sorting, target.view, target.column, sortOrder);
};

const useColumnSorting = (
    view: Gtk.ColumnView | null,
    sort: SortProps,
    columns: readonly ColumnViewColumn<never>[],
): void => {
    const sorting = useRef(false);
    const sorter = view?.getSorter() ?? null;
    const columnSorter = sorter instanceof Gtk.ColumnViewSorter ? sorter : null;
    const { sortColumn, sortOrder } = sort;
    const request = useMemo<SortRequest>(() => ({ sortColumn, sortOrder }), [sortColumn, sortOrder]);
    const { markDrift } = useControlledSync({
        value: request,
        source: columns,
        target: view,
        apply: (value) => {
            syncSort(sorting, view, value.sortColumn, value.sortOrder);
        },
    });

    useSignal(columnSorter, "changed", (): void => {
        const didEmit = didEmitSortChanged(columnSorter, sorting, sort);

        if (sortColumn !== undefined && didEmit) {
            markDrift();
        }
    });
};

const ColumnCells = ({
    column,
    hasExpander,
    state,
    expanderDescriptions,
    height,
    shouldRecycle,
}: ColumnCellsProps): ReactNode => {
    const [factory, cells] = useCollectionCells({
        state,
        render: column.renderCell,
        hasExpander,
        expanderDescriptions,
        width: -1,
        height,
        shouldRecycle,
    });
    const rest = omit(column, ["id", "renderCell", "isSortable", "hasExpander"]);

    return (
        <>
            <GtkColumnViewColumn
                id={column.id}
                factory={factory}
                sorter={column.isSortable === true ? <GtkCustomSorter /> : null}
                {...rest}
            />
            {cells}
        </>
    );
};

const ColumnList = ({ columns, expanderIndex, ...cells }: ColumnListProps): ReactNode =>
    columns.map((column, index) => (
        <ColumnCells key={column.id} column={column} hasExpander={index === expanderIndex} {...cells} />
    ));

/** Call signature of {@link ColumnView}, generic in the item value, section value and item id types. */
type ColumnViewComponent = <T = unknown, S = unknown, I extends string = string>(
    props: ColumnViewProps<T, S, I>,
) => ReactNode;

/**
 * Renders a Gtk.ColumnView from declarative items or sections and a columns array,
 * with controlled selection, expansion, and sorting, per-column header menus,
 * section header rendering, and per-row props such as a screen-reader label.
 */
const ColumnView: ColumnViewComponent = ColumnViewImpl as ColumnViewComponent;

function ColumnViewImpl(props: ColumnViewProps): ReactNode {
    const { renderHeader, rowProps, columns, expanderDescriptions, shouldRecycle } = props;
    const { sortColumn, sortOrder, onSortChanged, ref } = props;
    const rest = omit(props, COLUMN_VIEW_PROPS);
    const height = props.estimatedItemHeight ?? -1;
    const [view, refCallback, viewRef] = useWidgetRef<Gtk.ColumnView>(ref);
    const follower = useFollower(props.shouldStickToEnd === true ? view : null);
    useFirstHeader(viewRef, props, follower);
    const { collection, selection } = useCollection({ ...props, componentName: "ColumnView", view });
    const columnList = columns as readonly ColumnViewColumn<never>[];
    const expanderIndex = expanderIndexFor(columnList);
    const [headerFactory, headers] = useCollectionHeaders({ render: renderHeader, width: -1, height });
    const [rowFactory, rows] = useCollectionRows({
        state: collection.state,
        rowProps,
        hasExpander: expanderIndex !== -1,
    });
    useColumnSorting(view, { sortColumn, sortOrder, onSortChanged }, columnList);

    return (
        <>
            <GtkColumnView
                ref={refCallback}
                model={selection}
                headerFactory={renderHeader == null ? null : headerFactory}
                rowFactory={rowFactory}
                {...rest}
            >
                <ColumnList
                    columns={columnList}
                    expanderIndex={expanderIndex}
                    state={collection.state}
                    expanderDescriptions={expanderDescriptions}
                    height={height}
                    shouldRecycle={shouldRecycle}
                />
            </GtkColumnView>
            {headers}
            {rows}
        </>
    );
}

export { ColumnView };
