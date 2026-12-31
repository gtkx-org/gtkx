import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Pango from "@gtkx/gi/pango";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { type ReadonlyView, registerClass } from "@gtkx/runtime";
import { getHandle, t, write } from "@gtkx/runtime/internal";
import { assert, expect, test } from "vitest";

const context = PangoCairo.FontMap.getDefault().createContext();

const firstItem = (): Pango.Item => {
    const [item] = Pango.itemize(context, "Hello", 0, 5, Pango.AttrList.new(), null);

    if (item === undefined) {
        throw new Error("Pango itemized no text");
    }

    return item;
};

const firstFormat = (): GdkPixbuf.PixbufFormat => {
    const [format] = GdkPixbuf.Pixbuf.getFormats();

    if (format === undefined) {
        throw new Error("GdkPixbuf lists no image formats");
    }

    return format;
};

const firstLine = (layout: Pango.Layout): Pango.LayoutLine => {
    const line = layout.getLine(0);

    if (line === null) {
        throw new Error("The layout has no lines");
    }

    return line;
};

test("a field that points to an object its record owns reads the object and cannot be assigned", () => {
    const item = firstItem();
    const font = item.analysis.font;
    expect(font).toBeInstanceOf(Pango.Font);
    expect(Reflect.set(item.analysis, "font", font)).toBe(false);
    expect(item.analysis.font).toBe(font);
});

test("a field that points to an object its record borrows reads the object, then null once cleared", () => {
    const layout = Pango.Layout.new(context);
    layout.setText("Hello", -1);
    const line = firstLine(layout);
    expect(line.layout).toBe(layout);
    expect(Reflect.set(line, "layout", layout)).toBe(false);
    layout.setText("World", -1);
    expect(line.layout).toBeNull();
});

test("a field that points to a struct holding pointers reads the struct and cannot be assigned", () => {
    const attribute = Pango.attrWeightNew(Pango.Weight.BOLD);
    const klass = attribute.klass;
    assert(klass !== null);
    expect(klass.type).toBe(Pango.AttrType.WEIGHT);
    expect(Reflect.set(attribute, "klass", klass)).toBe(false);
});

test("a field that points to a record its library declares const reads it in place, and assigning its fields throws", () => {
    const attribute = Pango.attrWeightNew(Pango.Weight.BOLD);
    const klass = attribute.klass;
    assert(klass !== null);

    expect(() => {
        (klass as Pango.AttrClass).type = Pango.AttrType.FAMILY;
    }).toThrow();

    expect(() => Reflect.set(Pango.AttrClass.prototype, "type", Pango.AttrType.FAMILY, klass)).toThrow();

    expect(() => {
        write(getHandle(klass), t.int32, 0, Pango.AttrType.FAMILY);
    }).toThrow();

    expect(klass.type).toBe(Pango.AttrType.WEIGHT);
    expect(klass).toBeInstanceOf(Pango.AttrClass);
    expect(attribute.asInt()?.value).toBe(Pango.Weight.BOLD);
});

test("a const record a library returns and keeps reads in place, and assigning its fields throws", () => {
    const list = new Gio.FileAttributeInfoList();
    list.add("custom::name", Gio.FileAttributeType.STRING, Gio.FileAttributeInfoFlags.NONE);
    const info = list.lookup("custom::name");

    expect(() => {
        (info as Gio.FileAttributeInfo).type = Gio.FileAttributeType.INT32;
    }).toThrow();

    expect(list.lookup("custom::name").type).toBe(Gio.FileAttributeType.STRING);
});

test("a callback reads a record its library lends as const in place, while one the app makes stays writable", () => {
    const location = new Gsk.ParseLocation();
    location.lines = 3;
    const lent: { refused: boolean; bytes: number; isLocation: boolean }[] = [];

    Gsk.RenderNode.deserialize(GLib.Bytes.new(new TextEncoder().encode("color { bounds: 0 0 a 10; }")), (start) => {
        let refused = false;

        try {
            (start as Gsk.ParseLocation).bytes = 0;
        } catch {
            refused = true;
        }

        lent.push({ refused, bytes: start.bytes, isLocation: start instanceof Gsk.ParseLocation });
    });

    expect(location.lines).toBe(3);
    expect(lent).toEqual([{ refused: true, bytes: 20, isLocation: true }]);
});

test("a view its library declares const passes to calls that take it as const, and is refused by the others", () => {
    const getNodeColor = t.fn("libgtk-4.so.1", "gsk_color_node_get_color", {
        args: [
            {
                type: t.fundamental("libgtk-4.so.1", "gsk_render_node_ref", "gsk_render_node_unref", {
                    ownership: "borrowed",
                    typeName: "GskRenderNode",
                }),
            },
        ],
        returns: t.struct("borrowed", { size: 16, wrapperClass: Gdk.RGBA, isConst: true }),
    });

    const color = new Gdk.RGBA({ red: 1, alpha: 1 });
    const node = Gsk.ColorNode.new(color, new Graphene.Rect());
    const view = getNodeColor(node);
    assert(view instanceof Gdk.RGBA);
    expect(view.equal(color)).toBe(true);
    expect(color.equal(view)).toBe(true);
    expect(() => view.parse("blue")).toThrow();
    expect(node.getColor().equal(color)).toBe(true);
});

test("the value tables of an enumeration refuse field writes", () => {
    const spec = GObject.paramSpecEnum(
        "family",
        null,
        null,
        Gio.SocketFamily,
        Gio.SocketFamily.IPV4,
        GObject.ParamFlags.READWRITE,
    );

    assert(spec instanceof GObject.ParamSpecEnum);
    const enumClass = spec.enumClass;
    assert(enumClass !== null);
    const value = GObject.enumGetValue(enumClass, Gio.SocketFamily.IPV4);
    assert(value !== null);

    expect(() => {
        (enumClass as GObject.EnumClass).maximum = 0;
    }).toThrow();

    expect(() => {
        (value as GObject.EnumValue).value = 99;
    }).toThrow();

    expect(GObject.enumGetValue(enumClass, Gio.SocketFamily.IPV4)?.valueNick).toBe("ipv4");
    expect(GObject.enumGetValue(enumClass, 99)).toBeNull();
});

test("the class of an enumeration or a set of flags lists all of its values", () => {
    const { READWRITE } = GObject.ParamFlags;
    const fileType = GObject.paramSpecEnum("file-type", null, null, Gio.FileType, Gio.FileType.REGULAR, READWRITE);
    const flags = GObject.paramSpecFlags("flags", null, null, Gio.ApplicationFlags, 0, READWRITE);
    assert(fileType instanceof GObject.ParamSpecEnum);
    assert(flags instanceof GObject.ParamSpecFlags);

    expect(fileType.enumClass?.values.map((value) => value.valueNick)).toEqual(
        expect.arrayContaining(["directory", "mountable"]),
    );

    expect(flags.flagsClass?.values.map((value) => value.valueNick)).toEqual(
        expect.arrayContaining(["is-service", "non-unique"]),
    );
});

test("the signature of an image format a library lists refuses field writes", () => {
    const png = () => GdkPixbuf.Pixbuf.getFormats().find((format) => format.getName() === "png");
    const signature = png()?.signature;
    assert(signature !== undefined && signature !== null);
    const relevance = signature.relevance;

    expect(() => {
        (signature as GdkPixbuf.PixbufModulePattern).relevance = 0;
    }).toThrow();

    expect(png()?.signature?.relevance).toBe(relevance);
});

test("a method that only reads takes a record its library lends as const, and one that writes refuses it", () => {
    const calls: unknown[] = [];

    const Frames = registerClass(
        class extends GdkPixbuf.PixbufAnimationIter {
            protected override vfuncAdvance(currentTime: ReadonlyView<GLib.TimeVal> | null): boolean {
                assert(currentTime !== null);
                calls.push(currentTime.toIso8601());
                expect(() => currentTime.add(1)).toThrow();

                return false;
            }
        },
        { typeName: "GtkxReadingFrames" },
    );

    new Frames().advance(new GLib.TimeVal({ tvSec: 86400 }));
    const first = Gsk.Path.parse("M 0 0 L 10 10");
    const second = Gsk.Path.parse("M 0 10 L 10 0");
    assert(first !== null && second !== null);

    first.foreachIntersection(second, (_path, point) => {
        calls.push(point.copy().getPosition(first).x);

        return true;
    });

    expect(calls).toEqual(["1970-01-02T00:00:00Z", 5]);
});

test("a record the app owns keeps its setters, and its writes reach C", () => {
    const attribute = Pango.attrWeightNew(Pango.Weight.BOLD);
    attribute.startIndex = 1;
    attribute.endIndex = 3;
    const list = Pango.AttrList.new();
    list.insert(attribute);
    const [inserted] = list.getAttributes();
    expect(inserted?.startIndex).toBe(1);
    expect(inserted?.endIndex).toBe(3);
});

test("a string field of a record a library returns reads its value and cannot be assigned", () => {
    const format = firstFormat();
    const name = format.getName();
    expect(Object.getOwnPropertyDescriptor(GdkPixbuf.PixbufFormat.prototype, "name")?.set).toBeUndefined();
    expect(Reflect.set(format, "name", "renamed")).toBe(false);
    expect(format.name).toBe(name);
    expect(format.getName()).toBe(name);
});

test("a field of a reference-counted record a library shares reads its value and cannot be assigned", () => {
    const node = Gio.DBusNodeInfo.newForXml(
        '<node><interface name="org.gtkx.Example"><method name="Run"/></interface></node>',
    );

    const info = node.lookupInterface("org.gtkx.Example");
    assert(info !== null);
    const count = info.refCount;
    expect(Object.getOwnPropertyDescriptor(Gio.DBusInterfaceInfo.prototype, "refCount")?.set).toBeUndefined();
    expect(Reflect.set(info, "refCount", 1)).toBe(false);

    expect(() => {
        write(getHandle(info), t.int32, 0, 1);
    }).toThrow();

    expect(info.refCount).toBe(count);
});

test("a constructor takes no value for the count of an array its record points to", () => {
    const glyphs: unknown = Reflect.construct(Pango.GlyphString, [{ numGlyphs: 1_000_000 }]);
    assert(glyphs instanceof Pango.GlyphString);
    expect(glyphs.numGlyphs).toBe(0);
});
