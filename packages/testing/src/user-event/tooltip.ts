import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { locatePress, mappedPath, pointInWidget, type PointerOptions, type PressLocation } from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";

/**
 * Asks the widget at a location, then its ancestors up to the native, for a tooltip as GTK does: a widget without
 * `hasTooltip` is skipped, and the first whose `query-tooltip` handler returns true is the one the tooltip is for.
 */
const queryTooltip = (location: PressLocation, tooltip: Gtk.Tooltip): Gtk.Widget | null => {
    const path = mappedPath(location.target);

    for (const owner of path.slice(0, path.indexOf(location.native) + 1)) {
        const { x, y } = pointInWidget(location.widget, location.point, owner);

        if (owner.getHasTooltip() && owner.emit("query-tooltip", Math.round(x), Math.round(y), false, tooltip)) {
            return owner;
        }
    }

    return null;
};

/**
 * Takes the box with the icon, text and custom widget of a tooltip out of the tooltip's own window, which GTK shows only
 * where the display's pointer is.
 */
const takeContent = (tooltip: Gtk.Tooltip): Gtk.Widget | null => {
    const probe = new Gtk.Label();
    tooltip.setCustom(probe);
    const content = probe.getParent();
    tooltip.setCustom(null);
    content?.unparent();

    return content;
};

/**
 * Shows the tooltip of the widget GTK picks at a point of the widget, or at its center, if it has one, without the
 * delay a resting pointer waits for. It is styled as GTK's and in the same window, and stays until the state's
 * `hideTooltip` runs or its widget is no longer on screen. GTK picks insensitive widgets for tooltips, and shows none
 * while a button is held.
 */
const showTooltip = (state: UserEventState, widget: Gtk.Widget, at: PointerOptions): void => {
    const location = locatePress(widget, at, Gtk.PickFlags.INSENSITIVE);

    if (location === null || state.heldButtons.size > 0) {
        return;
    }

    const tooltip = new Gtk.Tooltip();
    const content = takeContent(tooltip);
    const owner = queryTooltip(location, tooltip);

    if (owner === null) {
        return;
    }

    const popover = new Gtk.Popover({
        accessibleRole: Gtk.AccessibleRole.GENERIC,
        autohide: false,
        canTarget: false,
        child: content,
        cssName: "tooltip",
        hasArrow: false,
    });
    const { x, y } = pointInWidget(location.widget, location.point, location.native);
    popover.setParent(location.native);
    popover.setPointingTo(new Gdk.Rectangle({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 }));
    const handlerId = owner.connect("unmap", () => {
        state.hideTooltip?.();
    });
    state.hideTooltip = () => {
        state.hideTooltip = null;
        owner.disconnect(handlerId);
        popover.popdown();
        tooltip.setCustom(null);
        popover.unparent();
    };
    popover.popup();
};

export { showTooltip };
