import type * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { AdwActionRow, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GdkCursor } from "@gtkx/jsx/gdk";
import { GBytesIcon, GEmblem, GEmblemedIcon, GFileIcon, GMenu, GMenuItem, GThemedIcon } from "@gtkx/jsx/gio";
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
import { createElementComponent, createPortal, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render } from "@gtkx/testing";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { createRef, type ElementType, type ReactElement, type ReactNode, useEffect } from "react";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

type NumberSink = InstanceType<typeof NumberSink>;
type NumberProps = Partial<Record<(typeof NUMBER_PROPS)[number], number>>;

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

const UNDECLARED_MODE: number = 99;
const activatedTargets: unknown[] = [];

const numberProps = (value: number): NumberProps => Object.fromEntries(NUMBER_PROPS.map((name) => [name, value]));

const readNumbers = (sink: NumberSink | null): Record<string, unknown> =>
    Object.fromEntries(NUMBER_PROPS.map((name) => [name, sink?.[name]]));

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

const NumberSinkElement = createElementComponent<GtkBoxProps<NumberSink> & NumberProps>("GtkxNumberSink", NumberSink);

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

it("builds a new string list when its strings change and moves its ref and handlers to it", async () => {
    const dropDown = createRef<Gtk.DropDown>();
    const ref = createRef<Gtk.StringList>();
    const changed: Gtk.StringList[] = [];

    const units = (strings: string[]) => (
        <GtkDropDown
            ref={dropDown}
            model={
                <GtkStringList
                    ref={ref}
                    strings={strings.map((unit) => unit)}
                    onItemsChanged={(_position, _removed, _added, self) => changed.push(self)}
                />
            }
        />
    );

    const { rerender } = await render(units(["Meters", "Feet"]));
    const model = ref.current;
    await rerender(units(["Meters", "Feet"]));
    expect(ref.current).toBe(model);
    await rerender(units(["Meters"]));
    const list = ref.current;
    expect(list).not.toBe(model);
    expect(dropDown.current?.getModel()).toBe(list);
    expect(list?.getNItems()).toBe(1);
    model?.append("Inches");
    list?.append("Inches");
    expect(changed).toEqual([list]);
});

it("remounts with new constructor values when its key changes", async () => {
    const ref = createRef<Gtk.Box>();
    const { rerender } = await render(<GtkBox key="first" ref={ref} cssName="initial-name" />);
    const first = ref.current;
    await rerender(<GtkBox key="second" ref={ref} cssName="changed-name" />);
    expect(ref.current).not.toBe(first);
    expect(ref.current).toHaveObjectProperty("cssName", "changed-name");
});

it.each([
    {
        parent: "a box",
        child: <GtkLabel label="Editor" />,
        one: (child: ReactNode) => <GtkBox>{child}</GtkBox>,
        several: (child: ReactNode) => (
            <GtkBox>
                {child}
                <GtkLabel label="Preview" />
            </GtkBox>
        ),
    },
    {
        parent: "a preferences group whose header suffix changes too",
        child: <AdwActionRow title="Editor" />,
        one: (child: ReactNode) => <AdwPreferencesGroup>{child}</AdwPreferencesGroup>,
        several: (child: ReactNode) => (
            <AdwPreferencesGroup headerSuffix={<GtkButton label="Reset" />}>
                {child}
                <AdwActionRow title="Preview" />
            </AdwPreferencesGroup>
        ),
    },
    {
        parent: "a menu",
        child: <GMenuItem label="Editor" />,
        one: (child: ReactNode) => createPortal(<GMenu>{child}</GMenu>, rootElement),
        several: (child: ReactNode) =>
            createPortal(
                <GMenu>
                    {child}
                    <GMenuItem label="Preview" />
                </GMenu>,
                rootElement,
            ),
    },
])("keeps the first child of $parent mounted when a second one comes and goes", async ({ child, one, several }) => {
    const mounted = vi.fn();

    const Session = () => {
        useEffect(() => {
            mounted();
        }, []);

        return child;
    };

    const { rerender } = await render(one(<Session />));
    await rerender(several(<Session />));
    await rerender(one(<Session />));
    expect(mounted).toHaveBeenCalledOnce();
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

it("builds a new cursor when a fallback without an equal method is a new object", async () => {
    const area = createRef<Gtk.DrawingArea>();

    const canvas = (fallback: Gdk.Cursor | null) => (
        <GtkDrawingArea ref={area} cursor={<GdkCursor name="wait" fallback={fallback} />} />
    );

    const fallback = Gdk.Cursor.newFromName("default", null);
    const { rerender } = await render(canvas(fallback));
    const cursor = area.current?.getCursor();
    await rerender(canvas(fallback));
    expect(area.current?.getCursor()).toBe(cursor);
    const other = Gdk.Cursor.newFromName("default", null);
    await rerender(canvas(other));
    expect(area.current?.getCursor()).not.toBe(cursor);
    expect(area.current?.getCursor()?.getFallback()).toBe(other);
});

describe("icons whose props are all construct-only", () => {
    let directory = "";

    const pixels = (color: number): Gdk.Texture =>
        Gdk.MemoryTexture.new(2, 2, Gdk.MemoryFormat.R8G8B8A8, new Uint8Array(16).fill(color), 8);

    const pngBytes = (color: number): GLib.Bytes => pixels(color).saveToPngBytes();

    const pngFile = (name: string, color: number): string => {
        const path = join(directory, name);
        pixels(color).saveToPng(path);

        return path;
    };

    const recordIcons = (image: Gtk.Image | null): (Gio.Icon | null)[] => {
        const icons: (Gio.Icon | null)[] = [];

        image?.on("notify::gicon", () => {
            icons.push(image.getGicon());
        });

        return icons;
    };

    const filePath = (icon: Gio.Icon | null | undefined): string | null =>
        icon instanceof Gio.FileIcon ? icon.getFile().getPath() : null;

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "gtkx-icons-"));
    });

    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
    });

    it("builds a new themed icon when its names change and sets the image's icon once", async () => {
        const image = createRef<Gtk.Image>();
        const status = (name: string) => <GtkImage ref={image} gicon={<GThemedIcon names={[name]} />} />;
        const { rerender } = await render(status("network-offline"));
        const offline = image.current?.getGicon();
        const icons = recordIcons(image.current);
        await rerender(status("network-offline"));
        expect(image.current?.getGicon()).toBe(offline);
        expect(icons).toEqual([]);
        await rerender(status("network-wired"));
        const [icon] = icons;
        expect(icons).toHaveLength(1);
        expect(icon instanceof Gio.ThemedIcon ? icon.getNames()?.[0] : null).toBe("network-wired");
    });

    it("builds a new file icon when its file's location changes and releases the old one", async () => {
        const [first, second] = [pngFile("first.png", 0), pngFile("second.png", 255)];
        const image = createRef<Gtk.Image>();
        const refs: (string | null)[] = [];

        const recordRef = (icon: Gio.FileIcon | null) => {
            refs.push(filePath(icon));
        };

        const picture = (path: string) => (
            <GtkImage ref={image} gicon={<GFileIcon ref={recordRef} file={Gio.File.newForPath(path)} />} />
        );

        const { rerender } = await render(picture(first));
        const replaced = new WeakRef(image.current?.getGicon() ?? {});
        const icons = recordIcons(image.current);
        await rerender(picture(first));
        expect(icons).toEqual([]);
        await rerender(picture(second));
        expect(icons.map(filePath)).toEqual([second]);
        expect(image.current?.getGicon()).toBe(icons[0]);
        expect(refs).toEqual([first, null, second]);
        await gcUntil(() => replaced.deref() === undefined);
        expect(replaced.deref()).toBeUndefined();
    });

    it("compares a bytes icon's bytes by content", async () => {
        const image = createRef<Gtk.Image>();
        const picture = (color: number) => <GtkImage ref={image} gicon={<GBytesIcon bytes={pngBytes(color)} />} />;
        const { rerender } = await render(picture(0));
        const icons = recordIcons(image.current);
        await rerender(picture(0));
        expect(icons).toEqual([]);
        await rerender(picture(255));
        const [icon] = icons;
        expect(icons).toHaveLength(1);
        expect(icon instanceof Gio.BytesIcon && icon.getBytes()?.equal(pngBytes(255))).toBe(true);
    });

    it("takes a Uint8Array for a bytes icon and compares it by content", async () => {
        const image = createRef<Gtk.Image>();
        const BytesIcon: ElementType = GBytesIcon;
        const picture = (bytes: unknown) => <GtkImage ref={image} gicon={<BytesIcon bytes={bytes} />} />;
        const { rerender } = await render(picture(new Uint8Array([1, 2])));
        const icons = recordIcons(image.current);
        await rerender(picture(new Uint8Array([1, 2])));
        await rerender(picture(runInNewContext("new Uint8Array([1, 2])")));
        expect(icons).toEqual([]);
        await rerender(picture(new Uint8Array([3])));
        const [icon] = icons;
        expect(icons).toHaveLength(1);
        expect(icon instanceof Gio.BytesIcon && icon.getBytes()?.getData()).toEqual(new Uint8Array([3]));
    });

    it.each<{ form: string; wrap: (icon: ReactElement) => ReactElement }>([
        { form: "element", wrap: (icon) => icon },
        { form: "fragment", wrap: (icon) => <>{icon}</> },
    ])("builds a new emblemed icon exactly when the icon $form it wraps builds a new one", async ({ wrap }) => {
        const [first, second] = [pngFile("first.png", 0), pngFile("second.png", 255)];
        const image = createRef<Gtk.Image>();

        const picture = (path: string) => (
            <GtkImage
                ref={image}
                gicon={<GEmblemedIcon gicon={wrap(<GFileIcon file={Gio.File.newForPath(path)} />)} />}
            />
        );

        const { rerender } = await render(picture(first));
        const icons = recordIcons(image.current);
        await rerender(picture(first));
        expect(icons).toEqual([]);
        await rerender(picture(second));
        const [icon] = icons;
        expect(icons).toHaveLength(1);
        expect(icon instanceof Gio.EmblemedIcon ? filePath(icon.getIcon()) : null).toBe(second);
    });

    it("builds a new emblem when its icon or origin changes", async () => {
        const ref = createRef<Gio.Emblem>();

        const emblem = (name: string, origin: Gio.EmblemOrigin) =>
            createPortal(<GEmblem ref={ref} icon={Gio.ThemedIcon.new(name)} origin={origin} />, rootElement);

        const { rerender } = await render(emblem("starred", Gio.EmblemOrigin.DEVICE));
        const starred = ref.current;
        await rerender(emblem("starred", Gio.EmblemOrigin.DEVICE));
        expect(ref.current).toBe(starred);
        await rerender(emblem("starred", Gio.EmblemOrigin.TAG));
        expect(ref.current).not.toBe(starred);
        expect(ref.current?.getOrigin()).toBe(Gio.EmblemOrigin.TAG);
        await rerender(emblem("emblem-shared", Gio.EmblemOrigin.TAG));
        const icon = ref.current?.getIcon();
        expect(icon instanceof Gio.ThemedIcon ? icon.getNames()?.[0] : null).toBe("emblem-shared");
    });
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

const ChainingLabel = registerClass(
    class extends Gtk.Label {
        clearFocusChild(): void {
            super.vfuncSetFocusChild(null);
        }

        drawNowhere(): void {
            // @ts-expect-error a snapshot is required
            super.vfuncSnapshot(null);
        }
    },
    { typeName: "GtkxChainingLabel" },
);

it("refuses null where a parent virtual function requires a value, and passes it where one is optional", () => {
    const label = new ChainingLabel();
    const store = new Gtk.ListStore();
    const actions = new Gio.SimpleActionGroup();
    const activated: (GLib.Variant | null)[] = [];
    const action = new Gio.SimpleAction({ name: "run" });
    action.on("activate", (parameter) => activated.push(parameter));
    actions.addAction(action);

    expect(() => {
        label.drawNowhere();
    }).toThrow(TypeError);

    // @ts-expect-error an iterator is required
    expect(() => store.vfuncGetPath(null)).toThrow(TypeError);

    expect(() => {
        // @ts-expect-error a name is required
        actions.vfuncActivateAction(null, null);
    }).toThrow(TypeError);

    label.clearFocusChild();
    actions.vfuncActivateAction("run", null);
    expect(activated).toEqual([null]);
});

const UndeclaredModeWidget = registerClass(
    class extends Gtk.Widget {
        protected override vfuncGetRequestMode(): Gtk.SizeRequestMode {
            return UNDECLARED_MODE;
        }
    },
    { typeName: "GtkxUndeclaredModeWidget" },
);

it("throws a RangeError for a number a virtual function returns that its type cannot hold", () => {
    expect(() => new UndeclaredModeWidget().getRequestMode()).toThrow(RangeError);
});

class MenuChildWidget extends Gtk.Widget {}

Reflect.defineProperty(MenuChildWidget.prototype, "vfuncGetFirstAccessibleChild", {
    value: () => new Gio.Menu(),
    writable: true,
    configurable: true,
});

const RegisteredMenuChildWidget = registerClass(MenuChildWidget, { typeName: "GtkxMenuChildWidget" });

it("throws a TypeError for an object of another class a virtual function returns", () => {
    expect(() => new RegisteredMenuChildWidget().getFirstAccessibleChild()).toThrow(TypeError);
});

const ActionWidget = registerClass(class extends Gtk.Widget {}, {
    typeName: "GtkxActionWidget",
    classInit(klass) {
        klass.installAction("probe.run", "s", (_widget, _name, parameter) => {
            activatedTargets.push(parameter?.unpack());
        });
    },
});

it("installs a class action with a parameter type and refuses a type string that is not valid", () => {
    new ActionWidget().activateAction("probe.run", new GLib.Variant("s", "target"));
    expect(activatedTargets).toEqual(["target"]);
    expect(() => Gtk.WidgetClass.peek(ActionWidget).installAction("probe.fail", "(", () => undefined)).toThrow(Error);
});

it("throws a TypeError for an object of another class a list model callback returns, and the row gets no children", () => {
    const tree: unknown = Reflect.apply(Gtk.TreeListModel.new, Gtk.TreeListModel, [
        Gtk.StringList.new(["a"]),
        false,
        false,
        () => new Gtk.Label(),
    ]);

    assert(tree instanceof Gtk.TreeListModel);
    const row = tree.getRow(0);
    assert(row !== null);

    expect(() => {
        row.setExpanded(true);
    }).toThrow(TypeError);

    expect(row.getChildren()).toBeNull();
});
