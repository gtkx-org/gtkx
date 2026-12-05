import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

const target = (): Adw.CallbackAnimationTarget => Adw.CallbackAnimationTarget.new(() => {});

it.each([
    {
        name: "TimedAnimation.new",
        create: (widget: Gtk.Widget) => Adw.TimedAnimation.new(widget, 0, 1, 100, target()),
    },
    {
        name: "SpringAnimation.new",
        create: (widget: Gtk.Widget) =>
            Adw.SpringAnimation.new(widget, 0, 1, Adw.SpringParams.new(1, 1, 100), target()),
    },
])("collects an animation from $name once nothing refers to it", async ({ create }) => {
    const animation = new WeakRef(create(new Gtk.Label()));
    await gcUntil(() => animation.deref() === undefined);

    expect(animation.deref()).toBeUndefined();
});
