import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { test } from "vitest";

const REPEATS = 1000;

const repeat = (run: (index: number) => void) => (): void => {
    for (let index = 0; index < REPEATS; index += 1) {
        run(index);
    }
};

test("native calls", async ({ bench }) => {
    const label = new Gtk.Label({ label: "Label" });
    const box = new Gtk.Box();
    box.append(label);

    await bench(
        "return a number",
        repeat(() => void label.getWidthChars()),
    ).run();
    await bench(
        "return a string",
        repeat(() => void label.getLabel()),
    ).run();
    await bench(
        "return an object",
        repeat(() => void label.getParent()),
    ).run();
    await bench(
        "return several values",
        repeat(() => void label.measure(Gtk.Orientation.HORIZONTAL, -1)),
    ).run();
    await bench(
        "pass a number",
        repeat((index) => label.setXalign(index % 2)),
    ).run();
    await bench(
        "pass a string",
        repeat((index) => label.setName(index % 2 === 0 ? "even" : "odd")),
    ).run();
    await bench(
        "pass an enum",
        repeat(() => label.setJustify(Gtk.Justification.CENTER)),
    ).run();
});

test("native objects", async ({ bench }) => {
    const color = new Gdk.RGBA({ red: 1, green: 0.5, blue: 0, alpha: 1 });
    const bounds = new Graphene.Rect().init(0, 0, 10, 10);
    const nodes = Array.from({ length: 10 }, () => Gsk.ColorNode.new(color, bounds));
    const container = Gsk.ContainerNode.new(nodes);

    await bench(
        "create a widget",
        repeat(() => void new Gtk.Label()),
    ).run();
    await bench(
        "create a boxed value",
        repeat(() => void new Graphene.Point()),
    ).run();
    await bench(
        "create a boxed value with fields",
        repeat(() => void new Gdk.RGBA({ red: 1, green: 0.5, blue: 0, alpha: 1 })),
    ).run();
    await bench(
        "create a render node",
        repeat(() => void Gsk.ColorNode.new(color, bounds)),
    ).run();
    await bench(
        "return a render node",
        repeat((index) => void container.getChild(index % 10)),
    ).run();
});

test("signals", async ({ bench }) => {
    const adjustment = new Gtk.Adjustment({ upper: 2 });
    const onChanged = (): void => undefined;
    adjustment.on("value-changed", onChanged);

    await bench(
        "call a signal handler",
        repeat((index) => adjustment.setValue(index % 2)),
    ).run();

    await bench(
        "connect and disconnect a signal handler",
        repeat(() => adjustment.disconnect(adjustment.connect("changed", onChanged))),
    ).run();
});
