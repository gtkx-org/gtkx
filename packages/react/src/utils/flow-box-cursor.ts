import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { focusWithin } from "../reconciler/focus.js";
import { elementNodes } from "../reconciler/node.js";
import { whileSilenced } from "../reconciler/signals.js";

const CURSOR_SIGNALS: ReadonlySet<string> = new Set(["move-cursor", "activate-cursor-child", "toggle-cursor-child"]);
const unsettledCursors: WeakSet<Gtk.FlowBox> = new WeakSet();
const movingCursors: WeakSet<Gtk.FlowBox> = new WeakSet();

const takesCursor = (child: Gtk.Widget | null): boolean =>
    child !== null && child.getVisible() && child.getChildVisible() && child.isSensitive();

const findCurrentChild = (flow: Gtk.FlowBox): Gtk.FlowBoxChild | null => {
    let child = focusWithin(flow);

    while (child !== null && child.getParent() !== flow) {
        child = child.getParent();
    }

    return child instanceof Gtk.FlowBoxChild && takesCursor(child)
        ? child
        : (flow.getSelectedChildren().find(takesCursor) ?? null);
};

const countBefore = (flow: Gtk.FlowBox, child: Gtk.FlowBoxChild): number => {
    let count = 0;

    for (let index = child.getIndex() - 1; index >= 0; index--) {
        count += takesCursor(flow.getChildAtIndex(index)) ? 1 : 0;
    }

    return count;
};

const moveCursorTo = (flow: Gtk.FlowBox, child: Gtk.FlowBoxChild): void => {
    const count = countBefore(flow, child);
    const isVertical = flow.getOrientation() === Gtk.Orientation.VERTICAL;
    const step = isVertical ? Gtk.MovementStep.DISPLAY_LINES : Gtk.MovementStep.VISUAL_POSITIONS;
    const canFocus = flow.getCanFocus();
    flow.setCanFocus(false);
    flow.emit("move-cursor", Gtk.MovementStep.BUFFER_ENDS, -1, false, true);

    if (count > 0) {
        flow.emit("move-cursor", step, flow.getDirection() === Gtk.TextDirection.RTL ? -count : count, false, true);
    }

    flow.setCanFocus(canFocus);
};

const settleCursor = (flow: Gtk.FlowBox, signal: string): void => {
    if (!unsettledCursors.has(flow)) {
        return;
    }

    const child = findCurrentChild(flow);

    if (child === null) {
        GObject.signalStopEmissionByName(flow, signal);

        return;
    }

    const node = elementNodes.get(flow);
    unsettledCursors.delete(flow);
    movingCursors.add(flow);

    whileSilenced(node === undefined ? [] : [node], () => {
        moveCursorTo(flow, child);
    });

    movingCursors.delete(flow);
};

const watchFlowBoxCursor = (flow: Gtk.FlowBox): void => {
    flow.on("move-cursor", (step) => {
        if (step !== Gtk.MovementStep.BUFFER_ENDS) {
            settleCursor(flow, "move-cursor");
        }

        return false;
    });

    for (const signal of ["activate-cursor-child", "toggle-cursor-child"] as const) {
        flow.on(signal, () => {
            settleCursor(flow, signal);
        });
    }

    flow.on("keynav-failed", () => movingCursors.has(flow));
};

const stopDragSelection = (flow: Gtk.FlowBox): void => {
    const controllers = flow.observeControllers();

    for (let index = controllers.getNItems() - 1; index >= 0; index--) {
        const controller = controllers.getItem(index);

        if (controller instanceof Gtk.EventControllerKey) {
            controller.emit("key-pressed", Gdk.KEY_Escape, 0, Gdk.ModifierType.NO_MODIFIER_MASK);

            return;
        }
    }
};

/**
 * TODO: GTK 4.22 moves neither the keyboard cursor of a flow box nor the ends of a selection dragged with the pointer
 * when their child is removed, and Glitter clears them, also for a child that GTKX moves. The next keyboard command
 * therefore starts from the child that has the focus, or else from the selected one, and the drag starts over at the
 * next motion of the pointer. Keep only the cursor of a moved child once every GTK release that GTKX supports clears
 * both, or GTKX requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/3981
 */
const unsettleCursor = (flow: Gtk.FlowBox): void => {
    unsettledCursors.add(flow);
};

const removeFlowBoxChild = (flow: Gtk.FlowBox, child: Gtk.Widget): void => {
    stopDragSelection(flow);
    unsettleCursor(flow);
    flow.remove(child);
    const emission = GObject.signalGetInvocationHint(flow);
    const signal = emission === null ? null : GObject.signalName(emission.signalId);

    if (signal !== null && CURSOR_SIGNALS.has(signal)) {
        settleCursor(flow, signal);
    }
};

export { removeFlowBoxChild, unsettleCursor, watchFlowBoxCursor };
