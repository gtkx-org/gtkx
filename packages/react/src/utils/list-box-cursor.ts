import type { SignalHandlerId } from "@gtkx/runtime";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { findNativeSignalHandler, getHandle } from "@gtkx/runtime/internal";
import { elementNodes } from "../reconciler/node.js";
import { whileSilenced } from "../reconciler/signals.js";

const isShown = (row: Gtk.ListBoxRow): boolean => row.getVisible() && row.getChildVisible();

const countLinesTo = (list: Gtk.ListBox, row: Gtk.ListBoxRow): number => {
    const rows = Array.from({ length: row.getIndex() }, (_, index) => list.getRowAtIndex(index));
    const shown = rows.filter((other) => other !== null && isShown(other));
    const first = shown.findIndex((other) => other?.isSensitive());

    return first === -1 ? 0 : shown.length - first;
};

const findKeynavHandler = (list: Gtk.ListBox): SignalHandlerId => {
    const match = GObject.SignalMatchType.ID | GObject.SignalMatchType.UNBLOCKED;
    const signal = { id: GObject.signalLookup("keynav-failed", Gtk.ListBox), detail: 0 };

    return findNativeSignalHandler(getHandle(list), match, signal, null);
};

const withoutKeynavFailure = (list: Gtk.ListBox, move: () => void): void => {
    const blocked: SignalHandlerId[] = [];

    for (let id = findKeynavHandler(list); id !== 0n; id = findKeynavHandler(list)) {
        GObject.signalHandlerBlock(list, id);
        blocked.push(id);
    }

    const ownHandler = list.connect("keynav-failed", () => true);
    move();
    GObject.signalHandlerDisconnect(list, ownHandler);

    for (const id of blocked) {
        GObject.signalHandlerUnblock(list, id);
    }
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
