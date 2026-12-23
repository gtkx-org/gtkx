import type { ReactElement } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkMultiSelection, GtkNoSelection, GtkSingleSelection } from "@gtkx/jsx/gtk";
import { useState } from "react";
import type { Collection, MatchedRows } from "./collection.js";
import { idsAt, isIdle, rowsFor } from "./collection.js";
import { hasSameIds, useControlledSync, useHeldIds } from "./controlled-sync.js";
import { joinParts } from "./keys.js";
import type { ItemView } from "./item-view.js";
import { PlaceKeeper } from "./place-keeper.js";

type SelectionOptions = {
    collection: Collection;
    /** Another object each time the expansion is applied: GTK deselects the rows that a collapse hides. */
    expansion: object;
    view: ItemView | null;
    selectedIds?: readonly string[] | null | undefined;
    defaultSelectedIds?: readonly string[] | undefined;
    onSelectionChanged?: ((ids: string[]) => void) | null | undefined;
    selectionMode?: Gtk.SelectionMode | null | undefined;
};

type LastSelection = {
    selection: Gtk.SelectionModel | null;
    /** The ids the app holds: those it passed last, or those reported to it since. */
    key: string | null;
    /** The ids the app passed last. */
    requested: readonly string[];
};

type ApplyState = {
    isApplying: boolean;
};

type SelectionContext = {
    selection: Gtk.SelectionModel | null;
    collection: Collection;
    last: LastSelection;
    state: ApplyState;
    onSelectionChanged?: ((ids: string[]) => void) | null | undefined;
};

type PositionRun = {
    start: number;
    length: number;
};

type SelectionElementProps = {
    ref: (value: Gtk.SelectionModel | null) => void;
    model: Gtk.FlattenListModel;
    onSelectionChanged: () => void;
};

function contiguousPositions(bitset: Gtk.Bitset, size: number): number[] | null {
    const first = bitset.getMinimum();

    if (bitset.getMaximum() - first + 1 !== size) {
        return null;
    }

    return Array.from({ length: size }, (_, offset) => first + offset);
}

function selectedPositions(selection: Gtk.SelectionModel): number[] {
    const bitset = selection.getSelection();
    const size = Number(bitset.getSize());

    if (size === 0) {
        return [];
    }

    const contiguous = contiguousPositions(bitset, size);

    if (contiguous !== null) {
        return contiguous;
    }

    const positions: number[] = [];

    for (let index = 0; index < size; index++) {
        positions.push(bitset.getNth(index));
    }

    return positions;
}

function plannedSelection(context: SelectionContext, ids: readonly string[]): MatchedRows | null {
    const { selection, collection } = context;

    if (selection === null || selection instanceof Gtk.NoSelection) {
        return null;
    }

    const rows = rowsFor(collection.state, ids);

    if (selection instanceof Gtk.SingleSelection) {
        return { positions: rows.positions.slice(0, 1), ids: rows.ids.slice(0, 1) };
    }

    return rows;
}

function applySingleSelection(selection: Gtk.SingleSelection, positions: number[]): void {
    const [first] = positions;

    if (first === undefined) {
        selection.unselectAll();

        return;
    }

    selection.selectItem(first, true);
}

function positionRuns(positions: number[]): PositionRun[] {
    const runs: PositionRun[] = [];

    for (const position of positions) {
        const last = runs.at(-1);

        if (last !== undefined && last.start + last.length === position) {
            last.length += 1;
        } else {
            runs.push({ start: position, length: 1 });
        }
    }

    return runs;
}

function positionBitset(positions: number[]): Gtk.Bitset {
    const selected = Gtk.Bitset.newEmpty();

    for (const run of positionRuns(positions)) {
        selected.addRange(run.start, run.length);
    }

    return selected;
}

function applySelection(selection: Gtk.SelectionModel, positions: number[]): Gtk.Bitset {
    const selected = positionBitset(positions);

    if (selection instanceof Gtk.SingleSelection) {
        applySingleSelection(selection, positions);
    } else {
        selection.setSelection(selected, Gtk.Bitset.newRange(0, selection.getNItems()));
    }

    return selected;
}

function rememberSelection(context: SelectionContext, ids: string[]): boolean {
    const key = joinParts(ids);
    const isKnown = context.last.selection === context.selection && context.last.key === key;
    context.last.selection = context.selection;
    context.last.key = key;

    return isKnown;
}

function reportSelection(context: SelectionContext, ids: string[]): void {
    if (!rememberSelection(context, ids)) {
        context.onSelectionChanged?.(ids);
    }
}

function settleSelection(context: SelectionContext, ids: string[], selectedIds: readonly string[]): void {
    const { last } = context;

    if (!hasSameIds(selectedIds, last.requested)) {
        last.requested = selectedIds;
        last.key = joinParts(selectedIds);
    }

    if (hasSameIds(ids, selectedIds)) {
        rememberSelection(context, ids);
    } else {
        reportSelection(context, ids);
    }
}

function hasSelectionDrifted(actual: number[], planned: number[]): boolean {
    return actual.length !== planned.length || planned.some((position, index) => actual[index] !== position);
}

/**
 * The mode a view shows its selection in. Given neither ids nor a handler, the view holds an empty selection that
 * nothing reads, so it selects nothing: GTK's arrow keys select an unselected focused row instead of moving the focus,
 * and move it only when the row cannot be selected.
 */
function shownMode(
    mode: Gtk.SelectionMode | null | undefined,
    selectedIds: readonly string[] | null | undefined,
    onSelectionChanged: ((ids: string[]) => void) | null | undefined,
): Gtk.SelectionMode | null | undefined {
    return selectedIds === undefined && onSelectionChanged == null ? Gtk.SelectionMode.NONE : mode;
}

function selectionElement(mode: Gtk.SelectionMode | null | undefined, props: SelectionElementProps): ReactElement {
    if (mode === Gtk.SelectionMode.MULTIPLE) {
        return <GtkMultiSelection {...props} />;
    }

    if (mode === Gtk.SelectionMode.NONE) {
        return <GtkNoSelection {...props} />;
    }

    return <GtkSingleSelection {...props} autoselect={false} canUnselect />;
}

function didApplyPlanned(context: SelectionContext, selection: Gtk.SelectionModel, positions: number[]): boolean {
    const { state } = context;
    state.isApplying = true;

    try {
        const selected = applySelection(selection, positions);

        return selection.getSelection().equals(selected);
    } finally {
        state.isApplying = false;
    }
}

function applyControlledSelection(context: SelectionContext, selectedIds: readonly string[] | null | undefined): void {
    const { selection, collection } = context;

    if (selection === null || selection.getNItems() === 0) {
        return;
    }

    const requested = selectedIds ?? [];
    const planned = plannedSelection(context, requested);

    if (planned !== null && didApplyPlanned(context, selection, planned.positions)) {
        settleSelection(context, planned.ids, requested);

        return;
    }

    settleSelection(context, idsAt(collection.state, selectedPositions(selection)), requested);
}

function reportDrift(
    context: SelectionContext,
    selectedIds: readonly string[] | null | undefined,
    positions: number[],
    onDrift: () => void,
): void {
    const planned = plannedSelection(context, selectedIds ?? []);

    if (planned !== null && hasSelectionDrifted(positions, planned.positions)) {
        onDrift();
    }
}

function observeSelection(
    context: SelectionContext,
    selectedIds: readonly string[] | null | undefined,
    onDrift: () => void,
): void {
    const { selection, collection, state } = context;

    if (selection === null || state.isApplying || !isIdle(collection.state)) {
        return;
    }

    const positions = selectedPositions(selection);
    reportSelection(context, idsAt(collection.state, positions));
    reportDrift(context, selectedIds, positions, onDrift);
}

function newLastSelection(): LastSelection {
    return { selection: null, key: null, requested: [] };
}

function newApplyState(): ApplyState {
    return { isApplying: false };
}

function useSelection(options: SelectionOptions): ReactElement {
    const { collection, expansion, view, selectionMode } = options;
    const { value: selectedIds, onChange: onSelectionChanged } = useHeldIds({
        value: options.selectedIds,
        defaultValue: options.defaultSelectedIds,
        onChange: options.onSelectionChanged,
        names: ["selectedIds", "defaultSelectedIds", "onSelectionChanged"],
    });
    const [selection, setSelection] = useState<Gtk.SelectionModel | null>(null);
    const [last] = useState<LastSelection>(newLastSelection);
    const [state] = useState<ApplyState>(newApplyState);
    const context: SelectionContext = { selection, collection, last, state, onSelectionChanged };

    const { markDrift } = useControlledSync({
        value: selectedIds,
        source: expansion,
        target: selection,
        apply: (value) => {
            applyControlledSelection(context, value);
        },
    });

    const element = selectionElement(shownMode(selectionMode, selectedIds, onSelectionChanged), {
        ref: setSelection,
        model: collection.state.model,
        onSelectionChanged: () => {
            observeSelection(context, selectedIds, markDrift);
        },
    });

    return <PlaceKeeper view={view} selection={element} />;
}

export { useSelection };
