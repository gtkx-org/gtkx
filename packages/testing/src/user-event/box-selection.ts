import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType } from "@gtkx/runtime";
import { blockHandlers, unblockHandlers } from "./blocked-handlers.js";
import { selectContainerChild, unselectContainerChild } from "./indexed-children.js";

type RowInListBox = { row: Gtk.ListBoxRow; listBox: Gtk.ListBox };
type ChildInFlowBox = { child: Gtk.FlowBoxChild; flowBox: Gtk.FlowBox };
type SelectionBox = Gtk.ListBox | Gtk.FlowBox;
type BoxChild = Gtk.ListBoxRow | Gtk.FlowBoxChild;
type BoxSelection = { change: "replace" | "toggle" | "extend"; selected: BoxChild[]; anchor: BoxChild | null };

const modifiedSelections: WeakMap<SelectionBox, BoxSelection> = new WeakMap();

const getSelectionModifiers = (modifiers: Gdk.ModifierType): { modify: boolean; extend: boolean } => ({
    modify: (modifiers & Gdk.ModifierType.CONTROL_MASK) !== 0,
    extend: (modifiers & Gdk.ModifierType.SHIFT_MASK) !== 0,
});

const getSelection = (box: SelectionBox): BoxChild[] =>
    box instanceof Gtk.ListBox ? box.getSelectedRows() : box.getSelectedChildren();

const findAnchor = (box: SelectionBox, selected: BoxChild[]): BoxChild | null => {
    const modified = modifiedSelections.get(box);

    if (
        modified?.selected.length === selected.length &&
        modified.selected.every((child, index) => child === selected[index])
    ) {
        return modified.anchor;
    }

    return box instanceof Gtk.ListBox
        ? box.getSelectedRow()
        : (selected.at(selected[0] === box.getFocusChild() ? -1 : 0) ?? null);
};

const getRange = (box: SelectionBox, from: BoxChild, to: BoxChild): BoxChild[] => {
    const range: BoxChild[] = [];
    const last = Math.max(from.getIndex(), to.getIndex());

    for (let index = Math.min(from.getIndex(), to.getIndex()); index <= last; index++) {
        const child = box instanceof Gtk.ListBox ? box.getRowAtIndex(index) : box.getChildAtIndex(index);

        if (child?.getMapped() === true) {
            range.push(child);
        }
    }

    return range;
};

const selectionAfterClick = (box: SelectionBox, child: BoxChild, modifiers: Gdk.ModifierType): BoxSelection => {
    const { modify, extend } = getSelectionModifiers(modifiers);
    const mode = box.getSelectionMode();
    const isMultiple = mode === Gtk.SelectionMode.MULTIPLE;
    const selected = getSelection(box);
    const anchor = findAnchor(box, selected);

    if (isMultiple && extend) {
        return anchor === null
            ? { change: "replace", selected: [child], anchor: child }
            : { change: "extend", selected: getRange(box, anchor, child), anchor };
    }

    if (modify && child.isSelected() && mode !== Gtk.SelectionMode.BROWSE) {
        return { change: "toggle", selected: selected.filter((other) => other !== child), anchor };
    }

    return modify && isMultiple
        ? { change: "toggle", selected: [...selected, child], anchor }
        : { change: "replace", selected: [child], anchor: child };
};

const applySelection = (box: SelectionBox, selection: BoxSelection): void => {
    const { change, selected, anchor } = selection;
    box.unselectAll();

    for (const child of selected.filter((other) => other !== anchor)) {
        selectContainerChild(box, child);
    }

    if (anchor !== null) {
        selectContainerChild(box, anchor);
    }

    if (anchor !== null && !selected.includes(anchor)) {
        unselectContainerChild(box, anchor);
    }

    if (change === "replace") {
        modifiedSelections.delete(box);
    } else {
        modifiedSelections.set(box, { ...selection, selected: getSelection(box) });
    }
};

const changeSilently = (box: SelectionBox, signals: string[], change: () => void): void => {
    const signalIds = signals.map((signal) => GObject.signalLookup(signal, getInstanceType(box)));

    for (const signalId of signalIds) {
        blockHandlers(box, signalId);
    }

    try {
        change();
    } finally {
        for (const signalId of signalIds) {
            unblockHandlers(box, signalId);
        }
    }
};

const focusListBoxRow = (row: Gtk.ListBoxRow): void => {
    const focused = row.getRoot()?.getFocus();

    if (row.getFocusOnClick() && focused?.isAncestor(row) !== true) {
        row.grabFocus();
    }
};

const focusFlowBoxChild = (child: Gtk.FlowBoxChild): void => {
    if (child.getFocusable() && child.getFocusChild() === null) {
        child.childFocus(Gtk.DirectionType.DOWN);
    } else {
        child.grabFocus();
    }
};

const selectListBoxRow = ({ row, listBox }: RowInListBox, modifiers: Gdk.ModifierType): void => {
    focusListBoxRow(row);

    if (listBox.getSelectionMode() === Gtk.SelectionMode.NONE || !row.getSelectable()) {
        return;
    }

    const selection = selectionAfterClick(listBox, row, modifiers);

    changeSilently(listBox, ["row-selected", "selected-rows-changed"], () => {
        applySelection(listBox, selection);
    });

    if (selection.change !== "extend") {
        listBox.emit("row-selected", row.isSelected() ? row : null);
    }

    listBox.emit("selected-rows-changed");
};

const selectFlowBoxChild = ({ child, flowBox }: ChildInFlowBox, modifiers: Gdk.ModifierType): void => {
    const isSelecting = flowBox.getSelectionMode() !== Gtk.SelectionMode.NONE;
    const selection = selectionAfterClick(flowBox, child, modifiers);

    changeSilently(flowBox, ["selected-children-changed"], () => {
        focusFlowBoxChild(child);

        if (isSelecting) {
            applySelection(flowBox, selection);
        }
    });

    if (isSelecting) {
        flowBox.emit("selected-children-changed");
    }
};

export { type ChildInFlowBox, getSelectionModifiers, type RowInListBox, selectFlowBoxChild, selectListBoxRow };
