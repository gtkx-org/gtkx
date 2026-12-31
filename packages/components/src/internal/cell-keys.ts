import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, typeName } from "@gtkx/runtime";
import { keepWrapper } from "@gtkx/runtime/internal";

const CELL_TYPE_NAME = "GtkColumnViewCellWidget";
const ACTIVATE_KEYS = "Return|ISO_Enter|KP_Enter";

const SELECT_KEYS = ["space", "KP_Space"]
    .flatMap((key) => ["", "<Control>", "<Shift>", "<Control><Shift>"].map((modifiers) => `${modifiers}${key}`))
    .join("|");

const passingCells: WeakSet<Gtk.Widget> = new WeakSet();

const isCell = (widget: Gtk.Widget): boolean => typeName(getInstanceType(widget)) === CELL_TYPE_NAME;

const isShownRow = (widget: Gtk.Widget): boolean => {
    const list = widget.getParent();

    return list instanceof Gtk.ListBase && list.getRealized();
};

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

function passCellKeys(window: Gtk.Window): void {
    const passFocusedKeys = (): void => {
        const focus = window.getFocus();

        for (let widget = focus; widget !== null; widget = widget.getParent()) {
            if (isCell(widget) && !passingCells.has(widget)) {
                passKeys(widget);
            }

            if (isShownRow(widget)) {
                focus?.realize();
            }
        }
    };

    window.connect("notify::focus-widget", passFocusedKeys);
    passFocusedKeys();
}

export { passCellKeys };
