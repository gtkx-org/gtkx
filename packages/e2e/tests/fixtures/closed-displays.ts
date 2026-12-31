import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const countThreads = (): number => readdirSync("/proc/self/task").length;

const openAndClose = async (): Promise<void> => {
    const display = Gdk.Display.open(null);
    await delay(10);
    display?.close();
    await delay(10);
};

Gtk.init();
keepAlive(true);
await openAndClose();
const threads = countThreads();

for (let closed = 0; closed < Number(process.argv[2]); closed++) {
    await openAndClose();
}

process.stdout.write(String(countThreads() - threads));
quit();
