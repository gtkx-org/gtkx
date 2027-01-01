import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { setTimeout as delay } from "node:timers/promises";

const [method] = process.argv.slice(2);

Gtk.init();
keepAlive(true);
const context = Gdk.Display.getDefault()?.createGlContext();
const display = Gdk.Display.open(null);

if (context === undefined || display === null) {
    throw new Error("This program requires a display");
}

const window = new Gtk.Window({ child: new Gtk.Label({ label: "Window" }), display });
window.present();
await delay(200);
display.getDmabufFormats();

if (method === "runDispose") {
    display.runDispose();
} else {
    display.close();
}

context.makeCurrent();
process.stdout.write(Gdk.GLContext.getCurrent() === context ? "current" : "replaced");
quit();
