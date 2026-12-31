import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import type { UserEventState } from "./state.js";
import { locatePress, mappedPath, pointInWidget, type PointerOptions, type PressLocation } from "./pointer-sequence.js";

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

const findContent = (tooltip: Gtk.Tooltip): Gtk.Widget | null => {
    const probe = new Gtk.Label();
    tooltip.setCustom(probe);
    const content = probe.getParent();
    tooltip.setCustom(null);

    return content;
};

const showTooltip = (state: UserEventState, widget: Gtk.Widget, at: PointerOptions): void => {
    const location = locatePress(widget, at, Gtk.PickFlags.INSENSITIVE);

    if (location === null || state.heldButtons.size > 0) {
        return;
    }

    const tooltip = new Gtk.Tooltip();
    const content = findContent(tooltip);
    const tooltipWindow = content?.getParent() ?? null;
    const owner = queryTooltip(location, tooltip);

    if (content === null || tooltipWindow === null || owner === null) {
        return;
    }

    content.unparent();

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
        popover.setChild(null);
        content.setParent(tooltipWindow);
        popover.unparent();
    };

    popover.popup();
};

export { showTooltip };
