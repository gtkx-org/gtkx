import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { ancestorFor, children, descendants } from "../traversal.js";
import { getWidgetTypeName } from "../widget-getters.js";

/** How long GTK waits after a motion over a menu item, in milliseconds, until the item takes the focus. */
const REST_DELAY_MS = 80;

let lastRest: Promise<void> = Promise.resolve();

/** Whether a widget is an item of a popover menu. */
const isMenuItem = (widget: Gtk.Widget): boolean => getWidgetTypeName(widget) === "GtkModelButton";

/**
 * Responds to the pointer entering an item of a popover menu as GTK's own handler does for a real pointer: the item
 * takes the focus and opens its submenu. While another submenu of the menu is open, GTK waits for a timer instead,
 * which the motion that follows starts.
 */
const enterMenuItem = (item: Gtk.Widget): void => {
    const menu = ancestorFor(item, Gtk.PopoverMenu);

    if (menu === null || descendants(menu).some((widget) => widget instanceof Gtk.PopoverMenu && widget.getVisible())) {
        return;
    }

    item.grabFocus();

    if (children(item).some((child) => child instanceof Gtk.PopoverMenu)) {
        item.childFocus(Gtk.DirectionType.RIGHT);
    }
};

/**
 * Follows the timer that GTK starts at a motion over a menu item. When it runs, the item takes the focus back from the
 * item that a key moved it to. GLib runs timers with the same delay in the order they were added, GTK's first.
 */
const trackMenuItemRest = (): void => {
    lastRest = new Promise((resolve) => {
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, REST_DELAY_MS, () => {
            resolve();

            return GLib.SOURCE_REMOVE;
        });
    });
};

/** Waits until the pointer has rested on the menu item it last moved over, as it has when a user turns to the keyboard. */
const waitForMenuItemRest = (): Promise<void> => lastRest;

export { enterMenuItem, isMenuItem, trackMenuItemRest, waitForMenuItemRest };
