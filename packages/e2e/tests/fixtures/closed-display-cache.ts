import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { setTimeout as delay } from "node:timers/promises";

const [method] = process.argv.slice(2);

Gtk.init();
keepAlive(true);
const display = Gdk.Display.open(null);

if (display === null) {
    throw new Error("This program requires a display");
}

const texture = Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, new Uint8Array(4).fill(255), 4);
const window = new Gtk.Window({ child: Gtk.Picture.newForPaintable(texture), display });
window.present();
await delay(200);

if (method === "runDispose") {
    display.runDispose();
} else {
    display.close();
}

await delay(4000);
process.stdout.write("running");
quit();
