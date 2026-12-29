import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { ancestorFor, children, descendants } from "../traversal.js";
import { getWidgetTypeName } from "../widget-getters.js";

const REST_DELAY_MS = 80;

let lastRest: Promise<void> = Promise.resolve();

const isMenuItem = (widget: Gtk.Widget): boolean => getWidgetTypeName(widget) === "GtkModelButton";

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

const trackMenuItemRest = (): void => {
    lastRest = new Promise((resolve) => {
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, REST_DELAY_MS, () => {
            resolve();

            return GLib.SOURCE_REMOVE;
        });
    });
};

const waitForMenuItemRest = (): Promise<void> => lastRest;

export { enterMenuItem, isMenuItem, trackMenuItemRest, waitForMenuItemRest };
