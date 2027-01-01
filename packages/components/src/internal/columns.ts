import * as Gtk from "@gtkx/gi/gtk";
import { useSignal } from "@gtkx/react";
import { applyWrite, isApplyingWrite, orderColumns } from "@gtkx/react/internal";
import type { ColumnOrderProps, ColumnViewColumn } from "../types.js";
import { useControlledSync } from "./controlled-sync.js";
import { isSameList } from "./keys.js";

const getColumns = (view: Gtk.ColumnView): Gtk.ColumnViewColumn[] =>
    [...view.getColumns()].filter((column) => column instanceof Gtk.ColumnViewColumn);

const getOrder = (columns: readonly Gtk.ColumnViewColumn[]): string[] => columns.map((column) => column.getId() ?? "");

const findColumn = (view: Gtk.ColumnView, id: string): Gtk.ColumnViewColumn | null =>
    getColumns(view).find((column) => column.getId() === id) ?? null;

function restoreOrder(view: Gtk.ColumnView, ids: readonly string[]): void {
    const columns = getColumns(view);

    if (isSameList(getOrder(columns), ids)) {
        return;
    }

    applyWrite("columns", () => {
        orderColumns(
            view,
            ids.flatMap((id) => columns.find((column) => column.getId() === id) ?? []),
        );
    });
}

function useColumnOrder(
    view: Gtk.ColumnView | null,
    columns: readonly ColumnViewColumn<never>[],
    onColumnOrderChanged: ColumnOrderProps["onColumnOrderChanged"],
): void {
    const ids = columns.map(({ id }) => id);

    const { markDrift } = useControlledSync({
        value: onColumnOrderChanged == null ? null : columns,
        target: view,
        apply: (requested) => {
            if (view !== null && requested !== null) {
                restoreOrder(view, ids);
            }
        },
    });

    useSignal(view?.getColumns(), "items-changed", (_position, _removed, added) => {
        if (view === null || added === 0 || isApplyingWrite()) {
            return;
        }

        const order = getOrder(getColumns(view));

        if (onColumnOrderChanged != null && !isSameList(order, ids)) {
            onColumnOrderChanged(order);
            markDrift();
        }
    });
}

export { findColumn, getColumns, useColumnOrder };
