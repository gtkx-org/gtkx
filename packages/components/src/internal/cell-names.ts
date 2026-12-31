import * as Gtk from "@gtkx/gi/gtk";

const namedCells: WeakSet<Gtk.ColumnViewCell> = new WeakSet();

function findCellWidget(cell: Gtk.ListItem): Gtk.Widget | null {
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

function nameCell(cell: Gtk.ColumnViewCell): void {
    namedCells.add(cell);
    setNames(cell, cell.accessibleLabel, cell.accessibleDescription);
}

function restoreCellNames(cell: Gtk.ColumnViewCell): void {
    if (namedCells.has(cell)) {
        nameCell(cell);
    }
}

function clearCellNames(cell: Gtk.ColumnViewCell): void {
    if (namedCells.has(cell)) {
        setNames(cell, null, null);
    }
}

export { clearCellNames, findCellWidget, nameCell, restoreCellNames };
