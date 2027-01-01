import * as Gtk from "@gtkx/gi/gtk";
import { isSameNativeValue } from "../reconciler/native-values.js";
import { blockSignals } from "./blocked-signals.js";

const withLast = <C extends Gtk.Widget>(selected: readonly C[], last: C): C[] =>
    selected.toSorted((first, second) => Number(first === last) - Number(second === last));

const holdRows = (list: Gtk.ListBox, focused: Gtk.ListBoxRow): (() => void) => {
    const selected = list.getSelectedRows();
    const unblock = blockSignals(list, Gtk.ListBox, ["row-selected", "selected-rows-changed"]);

    return () => {
        if (!isSameNativeValue(list.getSelectedRows(), selected)) {
            list.selectRow(null);

            for (const row of withLast(selected, focused)) {
                list.selectRow(row);
            }
        }

        unblock();
    };
};

const holdChildren = (flow: Gtk.FlowBox, focused: Gtk.FlowBoxChild): (() => void) => {
    const selected = flow.getSelectedChildren();
    const unblock = blockSignals(flow, Gtk.FlowBox, ["selected-children-changed"]);

    return () => {
        if (!isSameNativeValue(flow.getSelectedChildren(), selected)) {
            flow.unselectChild(focused);

            for (const child of withLast(selected, focused)) {
                flow.selectChild(child);
            }
        }

        unblock();
    };
};

const holdSelection = (focus: Gtk.Widget | null): (() => void) => {
    const box = focus?.getParent();

    if (box instanceof Gtk.ListBox && focus instanceof Gtk.ListBoxRow) {
        return holdRows(box, focus);
    }

    if (box instanceof Gtk.FlowBox && focus instanceof Gtk.FlowBoxChild) {
        return holdChildren(box, focus);
    }

    return () => undefined;
};

const keepingSelection = <T>(root: Gtk.Root, moveFocus: () => T): T => {
    let restore = (): void => undefined;

    const handler = root.connect("notify::focus-widget", () => {
        restore();
        restore = holdSelection(root.getFocus());
    });

    try {
        return moveFocus();
    } finally {
        root.disconnect(handler);
        restore();
    }
};

export { keepingSelection };
