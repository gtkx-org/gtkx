import * as Gtk from "@gtkx/gi/gtk";
import { ancestorFor, children, descendants } from "../traversal.js";
import { getWidgetTypeName } from "../widget-getters.js";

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

export { enterMenuItem, isMenuItem };
