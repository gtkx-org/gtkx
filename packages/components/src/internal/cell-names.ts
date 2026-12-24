import * as Gtk from "@gtkx/gi/gtk";

/** The column view cells that row props name or describe. */
const namedCells: WeakSet<Gtk.ColumnViewCell> = new WeakSet();

/** Finds GTK's private widget around the content of a cell: the parent of its child, or of a blank one in an empty cell. */
function findCellWidget(cell: Gtk.ColumnViewCell): Gtk.Widget | null {
    const child = cell.getChild();

    if (child !== null) {
        return child.getParent();
    }

    const blank = new Gtk.Box();
    cell.setChild(blank);
    const widget = blank.getParent();
    cell.setChild(null);

    return widget;
}

function setText(widget: Gtk.Widget, property: Gtk.AccessibleProperty, text: string | null): void {
    if (text === null) {
        widget.resetProperty(property);
    } else {
        widget.updateProperty([property], [text]);
    }
}

function setNames(cell: Gtk.ColumnViewCell, label: string | null, description: string | null): void {
    const widget = findCellWidget(cell);

    if (widget !== null) {
        setText(widget, Gtk.AccessibleProperty.LABEL, label);
        setText(widget, Gtk.AccessibleProperty.DESCRIPTION, description);
    }
}

/**
 * Gives the widget of a column view cell the accessible label and description of its list item.
 *
 * TODO: GTK 4.22 gives the widget of a list view's row the accessible strings of its list item, but not the widget of
 * a column view's cell. Remove this module once a GTK release does and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/3112
 */
function nameCell(cell: Gtk.ColumnViewCell): void {
    namedCells.add(cell);
    setNames(cell, cell.accessibleLabel, cell.accessibleDescription);
}

/** Names the widget of a cell again when GTK binds the cell to another item. */
function restoreCellNames(cell: Gtk.ColumnViewCell): void {
    if (namedCells.has(cell)) {
        nameCell(cell);
    }
}

/** Clears the names of the widget of an unbound cell, since GTK gives the widget to another list item without them. */
function clearCellNames(cell: Gtk.ColumnViewCell): void {
    if (namedCells.has(cell)) {
        setNames(cell, null, null);
    }
}

export { clearCellNames, nameCell, restoreCellNames };
