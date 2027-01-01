import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkPopoverMenu, type GtkPopoverMenuProps } from "@gtkx/jsx/gtk";
import { createPortal } from "@gtkx/react";
import type { ItemView } from "./item-view.js";

type ViewMenuProps = Pick<GtkPopoverMenuProps, "ref" | "menuModel" | "customChildren" | "onClosed"> & {
    view: ItemView;
    place: Gdk.Rectangle | null;
};

const MENU_KEYS = "Menu|<Shift>F10";

function findChildAt(widget: Gtk.Widget, parent: Gtk.Widget | null, x: number, y: number): Gtk.Widget | null {
    let child = widget.pick(x, y, Gtk.PickFlags.DEFAULT);

    while (child !== null && child.getParent() !== parent) {
        child = child.getParent();
    }

    return child;
}

const getPointArea = (x: number, y: number): Gdk.Rectangle =>
    new Gdk.Rectangle({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 });

function getShownArea(view: ItemView, child: Gtk.Widget): Gdk.Rectangle {
    const [, bounds] = child.computeBounds(view);

    const area = new Gdk.Rectangle({
        x: Math.round(bounds.getX()),
        y: Math.round(bounds.getY()),
        width: Math.round(bounds.getWidth()),
        height: Math.round(bounds.getHeight()),
    });

    const [, shown] = area.intersect(new Gdk.Rectangle({ width: view.getWidth(), height: view.getHeight() }));

    return shown;
}

function ViewMenu({ view, place, ...menu }: ViewMenuProps): ReactNode {
    return createPortal(
        <GtkPopoverMenu
            {...menu}
            visible={place !== null}
            pointingTo={place}
            hasArrow={false}
            halign={Gtk.Align.START}
            textDirection={view.getDirection()}
        />,
        view,
    );
}

export { findChildAt, getPointArea, getShownArea, MENU_KEYS, ViewMenu };
