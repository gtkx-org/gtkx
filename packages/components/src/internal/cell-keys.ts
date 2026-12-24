import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, typeName } from "@gtkx/runtime";
import { keepWrapper } from "@gtkx/runtime/internal";

/** GTK's private widget around the content of a column view cell. */
const CELL_TYPE_NAME = "GtkColumnViewCellWidget";
const ACTIVATE_KEYS = "Return|ISO_Enter|KP_Enter";
const SELECT_KEYS = ["space", "KP_Space"]
    .flatMap((key) => ["", "<Control>", "<Shift>", "<Control><Shift>"].map((modifiers) => `${modifiers}${key}`))
    .join("|");

const passingCells: WeakSet<Gtk.Widget> = new WeakSet();

const isCell = (widget: Gtk.Widget): boolean => typeName(getInstanceType(widget)) === CELL_TYPE_NAME;

const activateRow = (cell: Gtk.Widget): boolean => cell.getParent()?.activate() ?? false;

const selectRow = (cell: Gtk.Widget): boolean =>
    cell.getParent()?.activateAction("listitem.select", new GLib.Variant("(bb)", [true, false])) ?? false;

const createShortcut = (keys: string, run: (cell: Gtk.Widget) => boolean): Gtk.Shortcut =>
    Gtk.Shortcut.new(Gtk.ShortcutTrigger.parseString(keys), Gtk.CallbackAction.new(run));

function passKeys(cell: Gtk.Widget): void {
    const controller = new Gtk.ShortcutController();
    controller.addShortcut(createShortcut(ACTIVATE_KEYS, activateRow));
    controller.addShortcut(createShortcut(SELECT_KEYS, selectRow));
    cell.addController(controller);
    passingCells.add(cell);
    keepWrapper(cell);
}

/**
 * Lets Enter activate and Space select a row of a column view while the keyboard focus of the window is in one of the
 * row's cells: on the cell itself, on its tree expander, or on content that leaves the key alone.
 *
 * TODO: GTK 4.22 gives a cell the key bindings of a row, but a cell cannot be activated or selected, so it takes both
 * keys, does nothing, and keeps them from the row. Remove once a GTK release passes them on and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2822
 */
function passCellKeys(window: Gtk.Window): void {
    const passFocusedKeys = (): void => {
        for (let widget = window.getFocus(); widget !== null; widget = widget.getParent()) {
            if (isCell(widget) && !passingCells.has(widget)) {
                passKeys(widget);
            }
        }
    };

    window.connect("notify::focus-widget", passFocusedKeys);
    passFocusedKeys();
}

export { passCellKeys };
