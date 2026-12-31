import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import { setObjectProperty } from "@gtkx/runtime/internal";
import type { AnyNode } from "./node.js";
import { focusWithin, removedWidgets } from "./focus.js";
import { applyMutation } from "./signals.js";

const closingWidgets: Map<Gtk.Widget, (() => void)[]> = new Map();
const unmountingWidgets: Set<Gtk.Widget> = new Set();

const isClosing = (widget: Gtk.Widget): boolean => closingWidgets.has(widget);

const finishClosing = (widget: Gtk.Widget): void => {
    const removals = closingWidgets.get(widget) ?? [];
    closingWidgets.delete(widget);

    for (const remove of removals) {
        remove();
    }
};

const presentDialog = (dialog: Adw.Dialog, parent: Gtk.Window | null): void => {
    finishClosing(dialog);
    dialog.present(parent);

    if (parent?.getMapped() === false) {
        dialog.grabFocus();
    }
};

const closeWidget = (widget: Gtk.Widget, close: () => void): void => {
    applyMutation(close);

    if (widget.getMapped() && !isClosing(widget)) {
        closingWidgets.set(widget, []);
        unmountingWidgets.add(widget);

        onceSignal(widget, "notify::root", () => {
            finishClosing(widget);
        });
    }
};

const findOwnWindow = (object: GObject.Object): Gtk.Window | null => {
    const window = object instanceof Adw.Dialog ? object.getParent() : object;

    return window instanceof Gtk.Window ? window : null;
};

const closeSheet = (dialog: Adw.Dialog): void => {
    for (let child = dialog.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const sheet = child instanceof Adw.BreakpointBin ? child.getChild() : null;

        if (sheet !== null) {
            setObjectProperty(sheet, "open", false);
        }
    }
};

const closeUnshownSheet = (dialog: Adw.Dialog): void => {
    const focus = dialog.getFocus();

    if (focusWithin(dialog) !== null) {
        dialog.getRoot()?.setFocus(null);
    }

    closeSheet(dialog);
    dialog.setFocus(focus);
};

const closeDialog = (dialog: Adw.Dialog): void => {
    closeWidget(dialog, () => {
        const window = findOwnWindow(dialog);

        if (window !== null) {
            window.setVisible(false);
        } else if (dialog.getMapped()) {
            closeSheet(dialog);
        } else if (dialog.getParent() !== null) {
            closeUnshownSheet(dialog);
        }
    });
};

const removeOnceClosed = (node: AnyNode, remove: () => void): boolean => {
    const widgets = removedWidgets(node);

    for (const [closing, removals] of closingWidgets) {
        const isWidget = widgets.includes(closing);

        if (isWidget || (unmountingWidgets.has(closing) && widgets.some((widget) => widget.isAncestor(closing)))) {
            removals.push(remove);

            if (isWidget) {
                unmountingWidgets.delete(closing);
            }

            return true;
        }
    }

    return false;
};

const settleClosingWidgets = (): void => {
    unmountingWidgets.clear();
};

export {
    closeDialog,
    closeWidget,
    findOwnWindow,
    finishClosing,
    isClosing,
    presentDialog,
    removeOnceClosed,
    settleClosingWidgets,
};
