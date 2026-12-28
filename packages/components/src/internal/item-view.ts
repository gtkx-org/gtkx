import * as Gtk from "@gtkx/gi/gtk";

type ItemView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

function findItemView(widget: Gtk.Widget): ItemView | null {
    const list = widget.getAncestor(Gtk.ListBase);
    const parent = list?.getParent();

    if (parent instanceof Gtk.ColumnView) {
        return parent;
    }

    return list instanceof Gtk.ListView || list instanceof Gtk.GridView ? list : null;
}

const isRowOrHeader = (child: Gtk.Widget): boolean =>
    child.getCssName() !== "rubberband" && !(child instanceof Gtk.Popover);

function isInert(view: ItemView): boolean {
    return !view.getVisible() || view.getRoot() === null;
}

export { findItemView, isInert, isRowOrHeader, type ItemView };
