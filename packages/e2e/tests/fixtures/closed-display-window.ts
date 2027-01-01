import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { setTimeout as delay } from "node:timers/promises";

const [method, content] = process.argv.slice(2);

Gtk.init();
keepAlive(true);
const display = Gdk.Display.open(null);

if (display === null) {
    throw new Error("This program requires a display");
}

const popover = new Gtk.Popover({ child: new Gtk.Label({ label: "Popover" }) });
const button = new Gtk.MenuButton({ popover });
const window = new Gtk.Window({ child: button, display });
window.present();

if (content === "popover") {
    await delay(200);
    popover.popup();
}

await delay(200);

if (method === "runDispose") {
    display.runDispose();
} else {
    display.close();
}

process.stdout.write(Gtk.Window.listToplevels().includes(window) ? "open" : "destroyed");
window.destroy();
await delay(50);
quit();
