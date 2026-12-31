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

const boxedProperty = (name: string, type: bigint) =>
    GObject.paramSpecBoxed(name, null, null, type, GObject.ParamFlags.READWRITE);

class DocumentBase extends GObject.Object {
    declare data: GLib.Bytes | null;
    declare thumbnail: Uint8Array | null;
}

const Document = registerClass(DocumentBase, {
    properties: {
        data: boxedProperty("data", GLib.Bytes.prototype.__type__),
        thumbnail: boxedProperty("thumbnail", GObject.typeFromName("GByteArray")),
    },
});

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
    });

    test("takes a Uint8Array in an assignment", () => {
        expectTypeOf<Gdk.MemoryTextureBuilder["bytes"]>().toEqualTypeOf<GLib.Bytes | null>();
        const builder = new Gdk.MemoryTextureBuilder();
        builder.bytes = new Uint8Array(BYTES);
        expect(contents(builder.bytes)).toEqual(BYTES);
    });

    test("reads back as a GLib.Bytes from a class registered in JavaScript", () => {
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

    test("fill a GByteArray property from a Uint8Array", () => {
        const document = new Document();
        document.thumbnail = runInNewContext("new Uint8Array([1])") as Uint8Array;
        expect(document.getProperty("thumbnail")).toEqual(new Uint8Array([1]));
    });
});
