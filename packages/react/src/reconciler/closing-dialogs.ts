import type * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import type { AnyNode } from "./node.js";
import { removedWidgets } from "./focus.js";
import { applyMutation } from "./signals.js";

/** The dialogs that libadwaita is fading out, each with the removals that wait until it has left its window. */
const closingDialogs: Map<Adw.Dialog, (() => void)[]> = new Map();

/** The closing dialogs whose content React may still be removing, which it does before it removes the dialog. */
const unmountingDialogs: Set<Adw.Dialog> = new Set();

const finishClosing = (dialog: Adw.Dialog): void => {
    const removals = closingDialogs.get(dialog) ?? [];
    closingDialogs.delete(dialog);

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
 * Closes `dialog`. One that is over a window stays on screen until its animation ends, and what React removes with it
 * stays in it until then, as {@link removeOnceClosed} says.
 */
const closeDialog = (dialog: Adw.Dialog): void => {
    applyMutation(() => {
        dialog.forceClose();
    });

    if (dialog.getMapped() && !closingDialogs.has(dialog)) {
        closingDialogs.set(dialog, []);
        unmountingDialogs.add(dialog);
        onceSignal(dialog, "notify::root", () => {
            finishClosing(dialog);
        });
    }
};

/**
 * Makes `remove`, which takes `node` out, wait until the dialog that React removes with `node` has closed. Returns
 * whether it waits. The removal of an element that leaves others mounted in a closing dialog, such as the children of a
 * portal, does not wait, because React goes on placing elements beside it.
 */
const removeOnceClosed = (node: AnyNode, remove: () => void): boolean => {
    const widgets = removedWidgets(node);

    for (const [dialog, removals] of closingDialogs) {
        const isDialog = widgets.includes(dialog);

        if (isDialog || (unmountingDialogs.has(dialog) && widgets.some((widget) => widget.isAncestor(dialog)))) {
            removals.push(remove);

            if (isDialog) {
                unmountingDialogs.delete(dialog);
            }

            return true;
        }
    }

    return false;
};

/** Ends the commit for the closing dialogs: React has removed what it removes with them. */
const settleClosingDialogs = (): void => {
    unmountingDialogs.clear();
};

export { closeDialog, presentDialog, removeOnceClosed, settleClosingDialogs };
