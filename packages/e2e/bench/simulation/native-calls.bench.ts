import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { test } from "vitest";
import { NATIVE_CALLS, repeat } from "../native-calls.js";

test("native calls", async ({ bench }) => {
    for (const [name, run] of NATIVE_CALLS) {
        await bench(name, run).run();
    }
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
