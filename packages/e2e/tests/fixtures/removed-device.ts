import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { setTimeout as delay } from "node:timers/promises";

Gtk.init();
keepAlive(true);
const shown = Gdk.Display.getDefault();
const other = Gdk.Display.open(null);
const seat = shown?.getDefaultSeat();
const pointer = seat?.getPointer();

if (!shown || !other || !seat || !pointer) {
    throw new Error("This program requires a display with a pointer");
}

const showOnOther = (): void => {
    const window = new Gtk.Window({ display: other });
    window.destroy();
};

showOnOther();
const returned = new Gtk.Window();
returned.setDisplay(other);
returned.setDisplay(shown);

for (let round = 0; round < 10; round++) {
    globalThis.gc?.();
    await delay(10);
}

seat.emit("device-removed", pointer);
process.stdout.write("removed");
returned.destroy();
quit();
