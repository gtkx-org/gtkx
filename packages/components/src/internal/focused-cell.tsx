import * as Gtk from "@gtkx/gi/gtk";
import { useSignal } from "@gtkx/react";
import { useRootWindow } from "@gtkx/react/internal";
import { type ReactNode, useLayoutEffect, useReducer, useRef } from "react";
import type { FocusedCell, FocusedCellProps } from "../types.js";
import { findCell, findRowPosition } from "../item-factory.js";
import { findCellWidget } from "./cell-names.js";
import { type CollectionState, idAt } from "./collection.js";
import { getColumns } from "./columns.js";
import { findFocusedRow } from "./list-focus.js";

type FocusedCellReporterProps = FocusedCellProps & {
    view: Gtk.ColumnView | null;
    state: CollectionState;
};

type ReporterProps = {
    view: Gtk.ColumnView;
    state: CollectionState;
    onChanged: (cell: FocusedCell | null) => void;
};

function findFocusedCell(view: Gtk.ColumnView, state: CollectionState): FocusedCell | null {
    const row = findFocusedRow(view);
    const widget = row?.getFocusChild() ?? null;
    const position = row === null || widget === null ? null : findRowPosition(row);
    const item = position === null ? null : state.model.getItem(position);

    if (position === null || item === null) {
        return null;
    }

    const column = getColumns(view).find((candidate) => {
        const cell = findCell(candidate.getFactory(), item);

        return cell !== null && findCellWidget(cell) === widget;
    });

    const itemId = idAt(state, position);
    const columnId = column?.getId() ?? null;

    return itemId === null || columnId === null ? null : { itemId, columnId };
}

function Reporter({ view, state, onChanged }: ReporterProps): null {
    const [, revisit] = useReducer((count: number) => count + 1, 0);
    const reported = useRef<FocusedCell | null>(null);
    useSignal(useRootWindow(view), "notify::focus-widget", revisit);
    useSignal(state.model, "items-changed", revisit);

    useLayoutEffect(() => {
        const cell = findFocusedCell(view, state);
        const previous = reported.current;

        if (cell?.itemId !== previous?.itemId || cell?.columnId !== previous?.columnId) {
            reported.current = cell;
            onChanged(cell);
        }
    });

    return null;
}

function FocusedCellReporter({ view, state, onFocusedCellChanged }: FocusedCellReporterProps): ReactNode {
    return view === null || onFocusedCellChanged == null ? null : (
        <Reporter view={view} state={state} onChanged={onFocusedCellChanged} />
    );
}

export { FocusedCellReporter };
