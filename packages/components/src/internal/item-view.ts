import * as Gtk from "@gtkx/gi/gtk";

/** A widget that shows the items of a model through a factory. */
type ItemView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

/** Finds the view that shows the widget in one of its rows: the column view itself, rather than the list inside it. */
function findItemView(widget: Gtk.Widget): ItemView | null {
    const list = widget.getAncestor(Gtk.ListBase);
    const parent = list?.getParent();

    if (parent instanceof Gtk.ColumnView) {
        return parent;
    }

    return list instanceof Gtk.ListView || list instanceof Gtk.GridView ? list : null;
}

/** Whether GTK has torn down the list items of the view, as it does while the view is hidden or in no window. */
function isInert(view: ItemView): boolean {
    return !view.getVisible() || view.getRoot() === null;
}

export { findItemView, isInert, type ItemView };
