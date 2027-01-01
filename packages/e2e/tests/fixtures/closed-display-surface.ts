import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { setTimeout as delay } from "node:timers/promises";

Gtk.init();
keepAlive(true);
const display = Gdk.Display.open(null);

if (display === null) {
    throw new Error("This program requires a display");
}

const surface = Gdk.Surface.newToplevel(display);
await delay(10);
surface.destroy();
display.close();
surface.runDispose();
process.stdout.write("disposed");
quit();
