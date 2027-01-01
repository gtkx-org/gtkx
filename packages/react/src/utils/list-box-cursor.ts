import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { elementNodes } from "../reconciler/node.js";
import { whileSilenced } from "../reconciler/signals.js";
import { blockSignals } from "./blocked-signals.js";

const isShown = (row: Gtk.ListBoxRow): boolean => row.getVisible() && row.getChildVisible();

const countLinesTo = (list: Gtk.ListBox, row: Gtk.ListBoxRow): number => {
    const rows = Array.from({ length: row.getIndex() }, (_, index) => list.getRowAtIndex(index));
    const shown = rows.filter((other) => other !== null && isShown(other));
    const first = shown.findIndex((other) => other?.isSensitive());

    return first === -1 ? 0 : shown.length - first;
};

const withoutKeynavFailure = (list: Gtk.ListBox, move: () => void): void => {
    const unblock = blockSignals(list, Gtk.ListBox, ["keynav-failed"]);
    const ownHandler = list.connect("keynav-failed", () => true);
    move();
    GObject.signalHandlerDisconnect(list, ownHandler);
    unblock();
};

const moveCursorTo = (list: Gtk.ListBox, row: Gtk.ListBoxRow): void => {
    const node = elementNodes.get(list);
    const lines = countLinesTo(list, row);
    const adjustment = list.getAdjustment();
    const canFocus = list.getCanFocus();

    whileSilenced(node === undefined ? [] : [node], () => {
        list.setAdjustment(null);
        list.setCanFocus(false);

        withoutKeynavFailure(list, () => {
            list.emit("move-cursor", Gtk.MovementStep.BUFFER_ENDS, -1, false, true);

            if (lines > 0) {
                list.emit("move-cursor", Gtk.MovementStep.DISPLAY_LINES, lines, false, true);
            }
        });

        list.setCanFocus(canFocus);
        list.setAdjustment(adjustment);
    });
};

export { isShown, moveCursorTo };
