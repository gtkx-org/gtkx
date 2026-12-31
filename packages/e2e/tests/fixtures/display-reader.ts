import * as Gtk from "@gtkx/gi/gtk";
import { keepAlive, quit } from "@gtkx/runtime";
import { t } from "@gtkx/runtime/internal";

const FRAMES = 120;
const library = process.argv[2];

if (library === undefined) {
    throw new Error("The display reader fixture needs the path of its native library");
}

const readDisplay = t.bind(library, "gtkx_read_display", [], t.void);
const window = new Gtk.Window();
const area = new Gtk.DrawingArea();
let frames = 0;

keepAlive(true);
window.setChild(area);
window.present();
readDisplay();

area.addTickCallback(() => {
    frames += 1;
    area.queueDraw();

    if (frames === FRAMES) {
        process.stdout.write("DREW EVERY FRAME\n");
        quit();
    }

    return frames < FRAMES;
});
