import * as GObject from "@gtkx/gi/gobject";
import {
    alloc,
    bindFunction,
    bindCall,
    compileDescriptor,
    createFunction,
    type Descriptor,
    type ExternalObject,
    type Handle,
    openLibrary,
    readField,
    resolveSymbol,
    setValuePointer,
    writeField,
} from "@gtkx/native";
import { getHandle, t } from "@gtkx/runtime/internal";
import { assert, expect, test } from "vitest";
import { didSettle, expectReleased } from "./helpers/memory.js";

const glib = "libglib-2.0.so.0";
const variant = t.fundamental(glib, "g_variant_ref", "g_variant_unref");
const newVariant = t.bind(glib, "g_variant_new_int32", [t.int32], { ...variant, ownership: "full" });

const symbol = (library: string, name: string): ExternalObject<Handle> => {
    const handle = resolveSymbol(openLibrary(library), name, false);

    if (handle == null) {
        throw new Error(`Missing native function ${name}`);
    }

    return handle;
};

test("one compiled descriptor serves fields, function signatures, and pointer values, and the variants it reads are released", async () => {
    const descriptor = compileDescriptor({
        kind: "fundamental",
        ownership: "borrowed",
        isCallerAllocated: false,
        isInline: false,
        isValueSafe: false,
        refResolver: () => symbol(glib, "g_variant_ref"),
        unrefResolver: () => symbol(glib, "g_variant_unref"),
        unrefLabel: "g_variant_unref",
    });

    const integer = compileDescriptor({ kind: "int32" });
    const readVariant = bindFunction([descriptor], integer, "g_variant_get_int32", { argOrder: [0] });

    const readPointer = bindFunction(
        [compileDescriptor({ kind: "buffer", ownership: "borrowed" })],
        descriptor,
        "g_value_get_pointer",
        {
            argOrder: [0],
        },
    );

    const variantTarget = symbol(glib, "g_variant_get_int32");
    const pointerTarget = symbol("libgobject-2.0.so.0", "g_value_get_pointer");

    await expectReleased(() => {
        const source = newVariant(42);
        const field = alloc(8);
        writeField(descriptor, field, 0, source);
        const value = new GObject.Value();
        value.init(GObject.typeFromName("gpointer"));
        setValuePointer(getHandle(value), descriptor, source, false);
        const fromField = readField(descriptor, field, 0);
        const fromValue = bindCall(readPointer, pointerTarget)(undefined, undefined, getHandle(value));
        expect(bindCall(readVariant, variantTarget)(undefined, undefined, fromField)).toBe(42);
        expect(bindCall(readVariant, variantTarget)(undefined, undefined, fromValue)).toBe(42);
        expect(bindCall(readVariant, variantTarget)(undefined, undefined, source)).toBe(42);
        const variants = [source, fromField, fromValue];
        assert(variants.every((variant) => typeof variant === "object" && variant !== null));

        return variants;
    });
});

test("buffer descriptors pass pointers as opaque handles and refuse addresses", () => {
    const quark = t.bind(glib, "g_quark_from_string", [t.string()], t.uint32);
    const name = t.bind(glib, "g_quark_to_string", [t.uint32], t.buffer);
    const same = t.bind(glib, "g_str_equal", [t.buffer, t.buffer], t.boolean);
    const directHash = t.bind(glib, "g_direct_hash", [t.buffer], t.uint32);
    const gtkx = name(quark("gtkx"));
    expect(typeof gtkx).toBe("object");
    expect(same(gtkx, name(quark("gtkx")))).toBe(true);
    expect(same(gtkx, name(quark("other")))).toBe(false);
    expect(() => directHash(0x1234n)).toThrow();
});

test("compiled descriptor trees preserve their snapshot after JavaScript mutation", () => {
    const raw: Descriptor = {
        kind: "array",
        itemDescriptor: { kind: "int32" },
        arrayKind: "fixed",
        fixedSize: 2,
        ownership: "borrowed",
        elementOwnership: "separate",
        isBytes: false,
        isCallerAllocated: false,
        isZeroTerminated: false,
    };

    const descriptor = compileDescriptor(raw);
    raw.itemDescriptor = { kind: "uint8" };
    raw.fixedSize = 1;
    const field = alloc(8);
    const elements = alloc(8);
    const integer = compileDescriptor({ kind: "int32" });
    writeField(integer, elements, 0, 512);
    writeField(integer, elements, 4, -7);
    writeField(compileDescriptor({ kind: "buffer", ownership: "borrowed" }), field, 0, elements);
    expect(readField(descriptor, field, 0)).toEqual([512, -7]);
    expect(readField(integer, elements, 4)).toBe(-7);
});

test("calls and callbacks retain compiled metadata after their original handles are collected", async () => {
    const { signature, callback, references } = (() => {
        const raw: Descriptor = { kind: "int32" };
        const descriptor = compileDescriptor(raw);
        const signature = bindFunction([descriptor], descriptor, "retained call", { argOrder: [0] });
        const callbackSignature = bindFunction([descriptor], descriptor, "retained callback", { argOrder: [0] });
        const callback = createFunction(callbackSignature, (value: number) => value * 3, { kind: "pointer" });

        return {
            signature,
            callback,
            references: [new WeakRef(raw), new WeakRef(descriptor), new WeakRef(callbackSignature)],
        };
    })();

    expect(await didSettle(() => references.every((reference) => reference.deref() === undefined))).toBe(true);
    expect(bindCall(signature, callback)(undefined, undefined, 14)).toBe(42);
    expect(bindCall(signature, symbol("libc.so.6", "abs"))(undefined, undefined, -17)).toBe(17);
});

test("descriptor compilation rejects invalid nested storage before native use", () => {
    expect(() =>
        compileDescriptor({
            kind: "array",
            itemDescriptor: { kind: "int32" },
            arrayKind: "fixed",
            fixedSize: 2,
            ownership: "borrowed",
            elementOwnership: "separate",
            isBytes: true,
            isCallerAllocated: false,
            isZeroTerminated: false,
        }),
    ).toThrow();
});
