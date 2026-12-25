import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import { setObjectProperty } from "@gtkx/runtime/internal";
import type { AnyNode } from "./node.js";
import { removedWidgets } from "./focus.js";
import { applyMutation } from "./signals.js";

/**
 * The dialogs that libadwaita is fading out and the subpages of dialogs that it is sliding out, each with the removals
 * that wait until it has left its window.
 */
const closingWidgets: Map<Gtk.Widget, (() => void)[]> = new Map();

/** The closing widgets whose content React may still be removing, which it does before it removes the widget. */
const unmountingWidgets: Set<Gtk.Widget> = new Set();

const isClosing = (widget: Gtk.Widget): boolean => closingWidgets.has(widget);

/** Runs the removals that wait for `widget`, which has left its window or is shown again. */
const finishClosing = (widget: Gtk.Widget): void => {
    const removals = closingWidgets.get(widget) ?? [];
    closingWidgets.delete(widget);

    for (const remove of removals) {
        remove();
    }
};

/** Shows `dialog` over `parent`, also while libadwaita still closes it, as when an `Activity` boundary reveals it. */
const presentDialog = (dialog: Adw.Dialog, parent: Gtk.Window | null): void => {
    finishClosing(dialog);
    dialog.present(parent);
};

/**
 * Takes `widget` off the screen with `close`. One that libadwaita animates stays there until its animation ends, and
 * what React removes with it stays in it until then, as {@link removeOnceClosed} says.
 */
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

/** The window that goes with `object`: a window itself, or the one libadwaita makes for a dialog it shows alone. */
const findOwnWindow = (object: GObject.Object): Gtk.Window | null => {
    const window = object instanceof Adw.Dialog ? object.getParent() : object;

    return window instanceof Gtk.Window ? window : null;
};

/** Closes the sheet that shows `dialog` over a window of the app, as Escape does. */
const closeSheet = (dialog: Adw.Dialog): void => {
    for (let child = dialog.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const sheet = child instanceof Adw.BreakpointBin ? child.getChild() : null;

        if (sheet !== null) {
            setObjectProperty(sheet, "open", false);
        }
    }
};

/**
 * Takes `dialog` off the screen in a way that lets {@link presentDialog} show it again. A dialog in a window of its own
 * keeps that window, hidden, until React removes it.
 *
 * TODO: after `adw_dialog_force_close` closed a dialog, libadwaita 1.9 gives it no focus when it is presented again,
 * never opens it if it had not opened yet, and shows a destroyed window if it had one of its own. Call that function
 * here once a libadwaita release resets what it leaves behind and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/3185
 */
const closeDialog = (dialog: Adw.Dialog): void => {
    closeWidget(dialog, () => {
        const window = findOwnWindow(dialog);

        if (window !== null) {
            window.setVisible(false);
        } else if (dialog.getParent() !== null) {
            closeSheet(dialog);
        }
    });
};

/**
 * Makes `remove`, which takes `node` out, wait until the dialog or the subpage that React removes with `node` has
 * closed. Returns whether it waits. The removal of an element that leaves others mounted in a closing dialog, such as
 * the children of a portal, does not wait, because React goes on placing elements beside it.
 */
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

/** Ends the commit for the closing widgets: React has removed what it removes with them. */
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
