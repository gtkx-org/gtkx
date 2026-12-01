import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";

const isCancellation = (error: unknown): boolean =>
    Gtk.DialogError.isDismissal(error) ||
    (error instanceof Gio.IOErrorEnum && error.code === Gio.IOErrorEnum.CANCELLED);

export { isCancellation };
