import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, test } from "vitest";

const BYTES = [1, 2, 3, 4];

const inOtherContext = (code: string): unknown => runInNewContext(code, { Gio, GLib });
const contents = (bytes: GLib.Bytes | null): number[] => [...(bytes?.getData() ?? [])];

const texture = (builder: Gdk.MemoryTextureBuilder): number[] => {
    builder.width = 1;
    builder.height = 1;
    builder.stride = 4n;
    builder.format = Gdk.MemoryFormat.R8G8B8A8_PREMULTIPLIED;
    const [bytes] = new Gdk.TextureDownloader(builder.build()).downloadBytes();

    return contents(bytes);
};

describe("a function that takes over its bytes", () => {
    test.each([
        ["Uint8Array", new Uint8Array(BYTES)],
        ["Uint8ClampedArray", new Uint8ClampedArray(BYTES)],
        ["Buffer", Buffer.from(BYTES)],
        ["view into a larger buffer", new Uint8Array([0, ...BYTES, 5]).subarray(1, 5)],
        ["view of a SharedArrayBuffer", new Uint8Array(new SharedArrayBuffer(4))],
    ])("copies a %s", (_, view) => {
        view.set(BYTES);
        const bytes = GLib.Bytes.newTake(view);
        view.fill(0);
        expect(contents(bytes)).toEqual(BYTES);
    });

    test("copies an empty Uint8Array", () => {
        expect(GLib.Bytes.newTake(new Uint8Array()).getSize()).toBe(0);
    });
});

describe("a property that holds a GBytes", () => {
    test("takes a Uint8Array in a constructor", () => {
        const icon: Gio.BytesIcon = Reflect.construct(Gio.BytesIcon, [{ bytes: new Uint8Array(BYTES) }]);
        expect(contents(icon.getBytes())).toEqual(BYTES);
        const builder: Gdk.MemoryTextureBuilder = Reflect.construct(Gdk.MemoryTextureBuilder, [
            { bytes: new Uint8Array(BYTES) },
        ]);
        expect(texture(builder)).toEqual(BYTES);
    });

    test("takes a Uint8Array in an assignment", () => {
        expectTypeOf<Gdk.MemoryTextureBuilder["bytes"]>().toEqualTypeOf<GLib.Bytes | null>();
        const builder = new Gdk.MemoryTextureBuilder();
        builder.bytes = new Uint8Array(BYTES);
        expect(texture(builder)).toEqual(BYTES);
        expect(contents(builder.bytes)).toEqual(BYTES);
    });

    test("reads back as a GLib.Bytes from a class registered in JavaScript", () => {
        class DocumentBase extends GObject.Object {
            declare data: GLib.Bytes | null;
        }

        const Document = registerClass(DocumentBase, {
            properties: {
                data: GObject.paramSpecBoxed(
                    "data",
                    null,
                    null,
                    GLib.Bytes.prototype.__type__,
                    GObject.ParamFlags.READWRITE,
                ),
            },
        });

        const document = new Document();
        Reflect.set(document, "data", new Uint8Array(BYTES));
        expect(document.data).toBeInstanceOf(GLib.Bytes);
        expect(contents(document.data)).toEqual(BYTES);
    });

    test("refuses a value that holds no bytes", () => {
        expect(() => Reflect.construct(Gio.BytesIcon, [{ bytes: new Float32Array(1) }])).toThrow(TypeError);
        expect(() => Reflect.construct(Gio.BytesIcon, [{ bytes: BYTES }])).toThrow(TypeError);
    });
});

describe("values made in another node:vm context", () => {
    test.each([
        ["a{sv}", "{}", "{}"],
        ["a{si}", "{ width: 1 }", "{'width': 1}"],
        ["a{si}", "Object.create(null)", "{}"],
        ["ay", "new Uint8Array([1])", "[0x01]"],
        ["aay", "[new Uint8Array([1])]", "[[0x01]]"],
    ])("fill a variant of type %s from %s", (type, value, text) => {
        expect(inOtherContext(`new GLib.Variant("${type}", ${value}).print(false)`)).toBe(text);
    });

    test.each(["new Map()", "new (class Options {})()", "[]", "new Date(0)"])(
        "are refused for a dictionary when they are not plain objects: %s",
        (value) => {
            expect(() => inOtherContext(`new GLib.Variant("a{sv}", ${value})`)).toThrow();
        },
    );

    test("fill a GBytes parameter from a Uint8Array", () => {
        expect(inOtherContext("Gio.BytesIcon.new(new Uint8Array([1])).getBytes().getSize()")).toBe(1);
    });

    test("fill a GBytes property from a Uint8Array", () => {
        expect(inOtherContext("new Gio.BytesIcon({ bytes: new Uint8Array([1]) }).getBytes().getSize()")).toBe(1);
    });

    test("fill a GObject.Value of a byte array from a Uint8Array", () => {
        const value = new GObject.Value();
        value.init(GObject.typeFromName("GByteArray"));
        value.setBoxed(runInNewContext("new Uint8Array([1])") as Uint8Array);
        expect(value.getBoxed()).toEqual(new Uint8Array([1]));
    });
});
