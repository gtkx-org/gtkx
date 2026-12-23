import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { ancestors } from "../traversal.js";
import { callBooleanGetter, hasWidgetMethod } from "../widget-getters.js";
import type { NativeGesture } from "./pointer-sequence.js";

const SELECT_ACTION = "listitem.select";
const SINGLE_CLICK_ACTIVATE_GETTER = "getSingleClickActivate";
const ACTIVATABLE_CLASS = "activatable";

const viewFor = (row: Gtk.Widget): Gtk.Widget | null => {
    for (const ancestor of ancestors(row)) {
        if (hasWidgetMethod(ancestor, SINGLE_CLICK_ACTIVATE_GETTER)) {
            return ancestor;
        }
    }

    return null;
};

const isViewSingleClickActivating = (row: Gtk.Widget): boolean => {
    const view = viewFor(row);

    return view !== null && (callBooleanGetter(view, SINGLE_CLICK_ACTIVATE_GETTER) ?? false);
};

const hasModifier = (modifiers: Gdk.ModifierType, mask: Gdk.ModifierType): boolean => (modifiers & mask) !== 0;

const selectRow = (row: Gtk.Widget, modifiers: Gdk.ModifierType): void => {
    const modify = hasModifier(modifiers, Gdk.ModifierType.CONTROL_MASK);
    const extend = hasModifier(modifiers, Gdk.ModifierType.SHIFT_MASK);

    row.activateAction(
        SELECT_ACTION,
        GLib.Variant.newTuple([GLib.Variant.newBoolean(modify), GLib.Variant.newBoolean(extend)]),
    );
};

/**
 * GTK's own click gesture of a list, grid or column view row, whose press handler needs no real event. A press focuses
 * the row, after a second press claimed the sequence and activated the row when the view does not activate rows on a
 * single click. A release selects the row and, after a single click, claims the sequence and activates the row when the
 * view does.
 */
const listRowClickGesture = (row: Gtk.Widget, gesture: Gtk.GestureClick): NativeGesture => {
    const isActivatedBy = (isSingleClick: boolean): boolean =>
        row.hasCssClass(ACTIVATABLE_CLASS) && isViewSingleClickActivating(row) === isSingleClick;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            if (nPress === 2 && isActivatedBy(false)) {
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
            }

            gesture.emit("pressed", nPress, x, y);
        },
        released: (nPress) => {
            selectRow(row, gesture.getCurrentEventState());

            if (nPress === 1 && isActivatedBy(true)) {
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
                Gtk.Widget.prototype.activate.call(row);
            }
        },
    };
};

export { listRowClickGesture };
