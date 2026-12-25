import type * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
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

const closeDialog = (dialog: Adw.Dialog): void => {
    closeWidget(dialog, () => {
        dialog.forceClose();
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

export { closeDialog, closeWidget, finishClosing, isClosing, presentDialog, removeOnceClosed, settleClosingWidgets };
