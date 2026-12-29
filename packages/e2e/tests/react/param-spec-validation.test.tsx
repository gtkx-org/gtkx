import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEntry } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

describe("property writes the ParamSpec rejects", () => {
    it.each([
        { name: "an orientation GTK does not declare", make: () => new Gtk.Box(), key: "orientation", value: 99 },
        {
            name: "input hints outside their mask",
            make: () => new Gtk.IMMulticontext(),
            key: "inputHints",
            value: 2 ** 30,
        },
        {
            name: "digits above their maximum",
            make: () => new Gtk.CellRendererSpin(),
            key: "digits",
            value: 99,
        },
        {
            name: "a climb rate below its minimum",
            make: () => new Gtk.CellRendererSpin(),
            key: "climbRate",
            value: -1,
        },
        {
            name: "a float above its maximum",
            make: () => new Gtk.CellRendererProgress(),
            key: "textXalign",
            value: 2,
        },
        {
            name: "a character that is a lone surrogate",
            make: () => new Gtk.Entry(),
            key: "invisibleChar",
            value: 0xd8_00,
        },
    ])("throw for $name through every write path", async ({ make, key, value }) => {
        const object: GObject.Object = make();
        const before: unknown = Reflect.get(object, key);

        const writes = [
            () => {
                Reflect.set(object, key, value);
            },
            () => {
                Reflect.apply(GObject.setProperty, undefined, [object, key, value]);
            },
            () => {
                object.setProperty(key, value);
            },
            () => {
                Reflect.construct(object.constructor, [{ [key]: value }]);
            },
        ];

        const criticals = await collectCriticals(() => {
            for (const write of writes) {
                expect(write).toThrow(RangeError);
            }
        });

        expect(criticals).toEqual([]);
        expect(Reflect.get(object, key)).toEqual(before);
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY])(
        "throw for %d given to a float prop at mount and on update",
        async (value) => {
            const held: { entry: Gtk.Entry | null } = { entry: null };

            const onRef = (entry: Gtk.Entry | null): void => {
                held.entry ??= entry;
            };

            const criticals = await collectCriticals(async () => {
                await expect(render(<GtkEntry xalign={value} />)).rejects.toThrow(RangeError);
                const { rerender } = await render(<GtkEntry ref={onRef} xalign={0.25} />);
                await expect(rerender(<GtkEntry ref={onRef} xalign={value} />)).rejects.toThrow(RangeError);
            });

            expect(criticals).toEqual([]);
            expect(held.entry?.xalign).toBe(0.25);
        },
    );

    it("keep the value a setter or the renderer fits to the property", async () => {
        const button = new Gtk.Button();
        const ref = createRef<Gtk.Entry>();

        const criticals = await collectCriticals(async () => {
            button.opacity = 5;
            await render(<GtkEntry ref={ref} xalign={2} />);
        });

        expect(criticals).toEqual([]);
        expect([button.opacity, ref.current?.xalign]).toEqual([1, 1]);
    });
});

describe("property writes of an instance of another class", () => {
    it("throw a TypeError through every write path", async () => {
        const label: GObject.Object = new Gtk.Label();
        const menu = new Gio.Menu();

        const writes = [
            () => {
                Reflect.set(label, "mnemonicWidget", menu);
            },
            () => {
                Reflect.apply(GObject.setProperty, undefined, [label, "mnemonicWidget", menu]);
            },
            () => {
                label.setProperty("mnemonicWidget", menu);
            },
            () => {
                Reflect.construct(Gtk.Label, [{ mnemonicWidget: menu }]);
            },
        ];

        const criticals = await collectCriticals(() => {
            for (const write of writes) {
                expect(write).toThrow(TypeError);
            }
        });

        expect(criticals).toEqual([]);
        expect(Reflect.get(label, "mnemonicWidget")).toBeNull();
    });
});
