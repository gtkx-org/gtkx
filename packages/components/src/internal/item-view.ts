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

/**
 * Whether a child of a list is one of its rows or section headers. The rubberband of a selection and the popovers of
 * the view, such as the menu of its rows, are children of the list too.
 */
const isRowOrHeader = (child: Gtk.Widget): boolean =>
    child.getCssName() !== "rubberband" && !(child instanceof Gtk.Popover);

/** Whether GTK has torn down the list items of the view, as it does while the view is hidden or in no window. */
function isInert(view: ItemView): boolean {
    return !view.getVisible() || view.getRoot() === null;
}

export { findItemView, isInert, isRowOrHeader, type ItemView };
