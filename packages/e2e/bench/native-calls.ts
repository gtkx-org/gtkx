import * as Gtk from "@gtkx/gi/gtk";

const REPEATS = 1000;

/** A function that calls `run` enough times for one measurement to outweigh the cost of measuring. */
const repeat = (run: (index: number) => void) => (): void => {
    for (let index = 0; index < REPEATS; index += 1) {
        run(index);
    }
};

const label = new Gtk.Label({ label: "Label" });
new Gtk.Box().append(label);

/** Native method calls, by the kind of value they pass or return. */
const NATIVE_CALLS: [name: string, run: () => void][] = [
    ["return a number", repeat(() => void label.getWidthChars())],
    ["return a string", repeat(() => void label.getLabel())],
    ["return an object", repeat(() => void label.getParent())],
    ["return several values", repeat(() => void label.measure(Gtk.Orientation.HORIZONTAL, -1))],
    ["pass a number", repeat((index) => label.setXalign(index % 2))],
    ["pass a string", repeat((index) => label.setName(index % 2 === 0 ? "even" : "odd"))],
    ["pass an enum", repeat(() => label.setJustify(Gtk.Justification.CENTER))],
];

export { NATIVE_CALLS, repeat };
