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

/** The children a click leaves selected in a box, and the one a click with Shift held extends the selection from. */
type BoxSelection = { change: "replace" | "toggle" | "extend"; selected: BoxChild[]; anchor: BoxChild | null };

/** The selection a click with a modifier held left in each box, which does not tell its anchor. */
const modifiedSelections: WeakMap<SelectionBox, BoxSelection> = new WeakMap();

/** How GTK changes a selection for a click with these modifiers held. */
const getSelectionModifiers = (modifiers: Gdk.ModifierType): { modify: boolean; extend: boolean } => ({
    modify: (modifiers & Gdk.ModifierType.CONTROL_MASK) !== 0,
    extend: (modifiers & Gdk.ModifierType.SHIFT_MASK) !== 0,
});

const getSelection = (box: SelectionBox): BoxChild[] =>
    box instanceof Gtk.ListBox ? box.getSelectedRows() : box.getSelectedChildren();

/**
 * The child GTK extends the selection of a box from. GTK exposes it for a list box only, so that of a flow box is the
 * one the last click left while the selection is still the same, and otherwise the end of the selection the focus is
 * not on.
 */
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

/** The children on screen from one child of the box to another, whichever comes first. */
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

/**
 * The selection GTK gives a box when its child is clicked: Shift extends a multiple selection to the child, Control
 * adds the child or removes it, and any other click replaces the selection.
 */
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

/** Selects these children of the box alone, the anchor last, as GTK extends from the child it selected last. */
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

/** Runs a change of the box's selection without its signals, which GTK emits once for a click. */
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

/** Focuses a list box row as a click does in GTK, unless a widget inside it has the focus or a click never focuses it. */
const focusListBoxRow = (row: Gtk.ListBoxRow): void => {
    const focused = row.getRoot()?.getFocus();

    if (row.getFocusOnClick() && focused?.isAncestor(row) !== true) {
        row.grabFocus();
    }
};

/**
 * Focuses a flow box child as a click does in GTK, which also moves the cursor there that the arrow keys start from.
 * Only GTK's own focus movement does both, and it selects the child too.
 */
const focusFlowBoxChild = (child: Gtk.FlowBoxChild): void => {
    if (child.getFocusable() && child.getFocusChild() === null) {
        child.childFocus(Gtk.DirectionType.DOWN);
    } else {
        child.grabFocus();
    }
};

/**
 * Focuses the row and changes the list box's selection as a click with these modifiers held does in GTK, which reports
 * the selection even when it stays the same.
 */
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

/**
 * Focuses the child and changes the flow box's selection as a click with these modifiers held does in GTK, which
 * reports the selection even when it stays the same.
 */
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
