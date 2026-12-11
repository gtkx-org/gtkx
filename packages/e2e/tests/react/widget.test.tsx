import type * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { AdwActionRow } from "@gtkx/jsx/adw";
import { GdkCursor } from "@gtkx/jsx/gdk";
import { GThemedIcon } from "@gtkx/jsx/gio";
import {
    GtkBox,
    type GtkBoxProps,
    GtkButton,
    GtkDrawingArea,
    GtkDropDown,
    GtkImage,
    GtkLabel,
    GtkListBox,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { expect, it } from "vitest";

it("updates native props on the same widget and restores omitted defaults", async () => {
    const ref = createRef<Gtk.Label>();
    const { rerender, unmount } = await render(
        <GtkLabel ref={ref} selectable ellipsize={Pango.EllipsizeMode.END} xalign={0.9} widthRequest={200}>
            Before
        </GtkLabel>,
    );
    const widget = ref.current;
    expect(widget).toHaveObjectProperty("selectable", true);
    expect(widget).toHaveObjectProperty("ellipsize", Pango.EllipsizeMode.END);
    expect(widget).toHaveObjectProperty("widthRequest", 200);
    await rerender(<GtkLabel ref={ref}>After</GtkLabel>);
    expect(ref.current).toBe(widget);
    expect(widget).toHaveTextContent("After");
    expect(widget).toHaveObjectProperty("selectable", false);
    expect(widget).toHaveObjectProperty("ellipsize", Pango.EllipsizeMode.NONE);
    expect(widget).toHaveObjectProperty("xalign", 0.5);
    expect(widget).toHaveObjectProperty("widthRequest", -1);
    await unmount();
    expect(ref.current).toBeNull();
});

it("restores native defaults that the GIR does not record", async () => {
    const ref = createRef<Adw.ActionRow>();
    const row = (subtitle?: string) => (
        <GtkListBox>
            <AdwActionRow ref={ref} title="Phone" subtitle={subtitle} />
        </GtkListBox>
    );
    const { rerender } = await render(row("Enter a valid number"));
    expect(ref.current).toHaveObjectProperty("subtitle", "Enter a valid number");
    await rerender(row());
    expect(ref.current).toHaveObjectProperty("subtitle", "");
});

it("replaces mutually exclusive properties and coerces native numeric ranges", async () => {
    const ref = createRef<Gtk.Button>();
    const { rerender } = await render(
        <GtkButton ref={ref} iconName="list-add-symbolic" opacity={1.5} marginTop={-4} />,
    );
    expect(ref.current).toHaveObjectProperty("iconName", "list-add-symbolic");
    expect(ref.current).toHaveObjectProperty("opacity", 1);
    expect(ref.current).toHaveObjectProperty("marginTop", 0);
    await rerender(<GtkButton ref={ref} label="Cancel" opacity={-0.5} marginTop={2.4} />);
    expect(ref.current).toHaveTextContent("Cancel");
    expect(ref.current).toHaveObjectProperty("iconName", null);
    expect(ref.current).toHaveObjectProperty("opacity", 0);
    expect(ref.current).toHaveObjectProperty("marginTop", 2);
});

class NumberSinkBase extends Gtk.Box {
    declare char: number;
    declare uchar: number;
    declare int: number;
    declare uint: number;
    declare long: number;
    declare ulong: number;
    declare int64: number;
    declare uint64: number;
    declare justification: Gtk.Justification;
    declare bindingFlags: GObject.BindingFlags;
}

const NumberSink = registerClass(NumberSinkBase, {
    typeName: "GtkxNumberSink",
    properties: {
        char: GObject.paramSpecChar("char", null, null, -128, 127, 0, GObject.ParamFlags.READWRITE),
        uchar: GObject.paramSpecUchar("uchar", null, null, 0, 255, 0, GObject.ParamFlags.READWRITE),
        int: GObject.paramSpecInt("int", null, null, -(2 ** 31), 2 ** 31 - 1, 0, GObject.ParamFlags.READWRITE),
        uint: GObject.paramSpecUint("uint", null, null, 0, 2 ** 32 - 1, 0, GObject.ParamFlags.READWRITE),
        long: GObject.paramSpecLong("long", null, null, -(2n ** 63n), 2n ** 63n - 1n, 0, GObject.ParamFlags.READWRITE),
        ulong: GObject.paramSpecUlong("ulong", null, null, 0, 2n ** 64n - 1n, 0, GObject.ParamFlags.READWRITE),
        int64: GObject.paramSpecInt64(
            "int64",
            null,
            null,
            -(2n ** 63n),
            2n ** 63n - 1n,
            0,
            GObject.ParamFlags.READWRITE,
        ),
        uint64: GObject.paramSpecUint64("uint64", null, null, 0, 2n ** 64n - 1n, 0, GObject.ParamFlags.READWRITE),
        justification: GObject.paramSpecEnum(
            "justification",
            null,
            null,
            Gtk.Justification,
            Gtk.Justification.LEFT,
            GObject.ParamFlags.READWRITE,
        ),
        bindingFlags: GObject.paramSpecFlags(
            "binding-flags",
            null,
            null,
            GObject.BindingFlags,
            GObject.BindingFlags.DEFAULT,
            GObject.ParamFlags.READWRITE,
        ),
    },
});

type NumberSink = InstanceType<typeof NumberSink>;

const NUMBER_PROPS = [
    "spacing",
    "char",
    "uchar",
    "int",
    "uint",
    "long",
    "ulong",
    "int64",
    "uint64",
    "justification",
    "bindingFlags",
] as const;

type NumberProps = Partial<Record<(typeof NUMBER_PROPS)[number], number>>;

const NumberSinkElement = createElementComponent<GtkBoxProps<NumberSink> & NumberProps>("GtkxNumberSink", NumberSink);

const numberProps = (value: number): NumberProps => Object.fromEntries(NUMBER_PROPS.map((name) => [name, value]));

const readNumbers = (sink: NumberSink | null): Record<string, unknown> =>
    Object.fromEntries(NUMBER_PROPS.map((name) => [name, sink?.[name]]));

it.each([
    {
        value: 2.5,
        fitted: {
            spacing: 2,
            char: 2,
            uchar: 2,
            int: 2,
            uint: 2,
            long: 2,
            ulong: 2,
            int64: 2,
            uint64: 2,
            justification: Gtk.Justification.CENTER,
            bindingFlags: GObject.BindingFlags.SYNC_CREATE,
        },
    },
    {
        value: -2.5,
        fitted: {
            spacing: 0,
            char: -2,
            uchar: 0,
            int: -2,
            uint: 0,
            long: -2,
            ulong: 0,
            int64: -2,
            uint64: 0,
            justification: Gtk.Justification.LEFT,
            bindingFlags: GObject.BindingFlags.DEFAULT,
        },
    },
    {
        value: 2 ** 40,
        fitted: {
            spacing: 2 ** 31 - 1,
            char: 127,
            uchar: 255,
            int: 2 ** 31 - 1,
            uint: 2 ** 32 - 1,
            long: 2 ** 40,
            ulong: 2 ** 40,
            int64: 2 ** 40,
            uint64: 2 ** 40,
            justification: Gtk.Justification.LEFT,
            bindingFlags:
                GObject.BindingFlags.BIDIRECTIONAL |
                GObject.BindingFlags.SYNC_CREATE |
                GObject.BindingFlags.INVERT_BOOLEAN,
        },
    },
    {
        value: -(2 ** 40),
        fitted: {
            spacing: 0,
            char: -128,
            uchar: 0,
            int: -(2 ** 31),
            uint: 0,
            long: -(2 ** 40),
            ulong: 0,
            int64: -(2 ** 40),
            uint64: 0,
            justification: Gtk.Justification.LEFT,
            bindingFlags: GObject.BindingFlags.DEFAULT,
        },
    },
])("fits $value to integer, enum and flags props at mount as an update fits it", async ({ value, fitted }) => {
    const mounted = createRef<NumberSink>();
    const updated = createRef<NumberSink>();
    const sinks = (props?: NumberProps) => (
        <GtkBox>
            <NumberSinkElement ref={updated} {...props} />
            {props === undefined ? null : <NumberSinkElement ref={mounted} {...props} />}
        </GtkBox>
    );
    const { rerender } = await render(sinks());
    await rerender(sinks(numberProps(value)));
    expect(readNumbers(mounted.current)).toEqual(fitted);
    expect(readNumbers(updated.current)).toEqual(fitted);
});

it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects %d for integer props at mount as an update does",
    async (value) => {
        await expect(render(<NumberSinkElement {...numberProps(value)} />)).rejects.toThrow(RangeError);
        const { rerender } = await render(<NumberSinkElement />);
        await expect(rerender(<NumberSinkElement {...numberProps(value)} />)).rejects.toThrow(RangeError);
    },
);

it("requires a new key when a construct-only property changes", async () => {
    const ref = createRef<Gtk.Box>();
    const { rerender } = await render(<GtkBox ref={ref} cssName="initial-name" />);
    expect(ref.current).toHaveObjectProperty("cssName", "initial-name");
    await expect(rerender(<GtkBox ref={ref} cssName="changed-name" />)).rejects.toThrow();
});

it("keeps an object whose construct-only string list is recreated with equal items", async () => {
    const ref = createRef<Gtk.StringList>();
    const units = ["Meters", "Feet"];
    const { rerender } = await render(
        <GtkDropDown model={<GtkStringList ref={ref} strings={units.map((u) => u)} />} />,
    );
    const model = ref.current;
    await rerender(<GtkDropDown model={<GtkStringList ref={ref} strings={units.map((u) => u)} />} />);
    expect(ref.current).toBe(model);
    await expect(rerender(<GtkDropDown model={<GtkStringList ref={ref} strings={["Meters"]} />} />)).rejects.toThrow();
});

it("remounts with new constructor values when its key changes", async () => {
    const ref = createRef<Gtk.Box>();
    const { rerender } = await render(<GtkBox key="first" ref={ref} cssName="initial-name" />);
    const first = ref.current;
    await rerender(<GtkBox key="second" ref={ref} cssName="changed-name" />);
    expect(ref.current).not.toBe(first);
    expect(ref.current).toHaveObjectProperty("cssName", "changed-name");
});

it("builds a new cursor when its props change and moves its ref to it", async () => {
    const area = createRef<Gtk.DrawingArea>();
    const refs: (Gdk.Cursor | null)[] = [];
    const recordRef = (cursor: Gdk.Cursor | null) => {
        refs.push(cursor);
    };
    const pixels = () => Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, new Uint8Array(4), 4);
    const [first, second] = [pixels(), pixels()];
    const canvas = (cursor: { name?: string; texture?: Gdk.Texture }) => (
        <GtkDrawingArea ref={area} cursor={<GdkCursor ref={recordRef} {...cursor} />} />
    );
    const { rerender } = await render(canvas({ name: "crosshair" }));
    const crosshair = area.current?.getCursor();
    await rerender(canvas({ name: "crosshair" }));
    expect(area.current?.getCursor()).toBe(crosshair);

    await rerender(canvas({ name: "wait" }));
    const wait = area.current?.getCursor();
    expect(wait?.getName()).toBe("wait");
    expect(refs).toEqual([crosshair, null, wait]);

    await rerender(canvas({ texture: first }));
    expect(area.current?.getCursor()?.getTexture()).toBe(first);
    await rerender(canvas({ texture: second }));
    expect(area.current?.getCursor()?.getTexture()).toBe(second);
    expect(refs.at(-1)).toBe(area.current?.getCursor());
});

it("builds a new themed icon when its names change", async () => {
    const image = createRef<Gtk.Image>();
    const status = (name: string) => <GtkImage ref={image} gicon={<GThemedIcon names={[name]} />} />;
    const { rerender } = await render(status("network-offline"));
    const offline = image.current?.getGicon();
    await rerender(status("network-offline"));
    expect(image.current?.getGicon()).toBe(offline);

    await rerender(status("network-wired"));
    const icon = image.current?.getGicon();
    expect(icon instanceof Gio.ThemedIcon ? icon.getNames()[0] : null).toBe("network-wired");
});

const ExpandingBox = registerClass(
    class extends Gtk.Box {
        protected override vfuncComputeExpand(): [boolean, boolean] {
            const [hexpand, vexpand] = super.vfuncComputeExpand();

            return [!hexpand, vexpand];
        }
    },
    { typeName: "GtkxExpandingBox" },
);

it("computes expansion through an overridden compute_expand that chains up", () => {
    const box = new ExpandingBox();
    const child = new Gtk.Label();
    const expansion = (): boolean[] => [
        box.computeExpand(Gtk.Orientation.HORIZONTAL),
        box.computeExpand(Gtk.Orientation.VERTICAL),
    ];
    box.append(child);

    child.setHexpand(true);
    expect(expansion()).toEqual([false, false]);

    child.setVexpand(true);
    expect(expansion()).toEqual([false, true]);

    child.setHexpand(false);
    expect(expansion()).toEqual([true, true]);
});
