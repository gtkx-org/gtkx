import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as Pango from "@gtkx/gi/pango";
import * as PangoCairo from "@gtkx/gi/pangocairo";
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
