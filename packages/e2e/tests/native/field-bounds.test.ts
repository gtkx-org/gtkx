import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import {
    bindFunction,
    bindCall,
    compileDescriptor,
    createFunction,
    type DecodedCallback,
    type Descriptor as NativeDescriptor,
    getTypeClass,
} from "@gtkx/native";
import { typeFromName } from "@gtkx/runtime";
import {
    alloc,
    type Descriptor,
    type ExternalObject,
    fromValue,
    getHandle,
    type Handle,
    read,
    readPointerField,
    t,
    toValueHandle,
    wrapHandle,
    write,
    writePointerField,
} from "@gtkx/runtime/internal";
import { assert, expect, test } from "vitest";
import { expectReleased } from "./helpers/memory.js";

const glib = "libglib-2.0.so.0";
const gobject = "libgobject-2.0.so.0";

const refuses = (action: () => unknown): boolean => {
    try {
        action();
    } catch {
        return true;
    }

    return false;
};

const rewriteLastByte = (handle: ExternalObject<Handle>, size: number): void => {
    writePointerField(handle, t.uint8, size - 1, readPointerField(handle, t.uint8, size - 1));
};

const boundsOutcomes = (handle: ExternalObject<Handle>, size: number): boolean[] => {
    rewriteLastByte(handle, size);

    return [
        refuses(() => readPointerField(handle, t.uint8, size)),
        refuses(() => writePointerField(handle, t.uint8, size, 0)),
        refuses(() => readPointerField(handle, t.uint32, size - 3)),
        refuses(() => writePointerField(handle, t.uint32, size - 3, 0)),
    ];
};

const readOnlyBoundsOutcomes = (handle: ExternalObject<Handle>, size: number): boolean[] => {
    const last = readPointerField(handle, t.uint8, size - 1);

    return [
        refuses(() => readPointerField(handle, t.uint8, size)),
        refuses(() => readPointerField(handle, t.uint32, size - 3)),
        refuses(() => writePointerField(handle, t.uint8, size - 1, last)),
    ];
};

const valueAccessOutcomes = (handle: ExternalObject<Handle>): boolean[] => {
    const current = readPointerField(handle, t.uint8, 0);

    return [
        refuses(() => read(handle, t.uint8, 0)),
        refuses(() => write(handle, t.uint8, 0, current)),
        refuses(() => t.field(t.uint8, 0).read(handle)),
        refuses(() => t.fieldAt(t.uint8).write(handle, 0, current)),
    ];
};

test("an allocated record is read and written up to its last byte and no further", () => {
    const record = alloc(16);

    write(record, t.uint32, 12, 7);
    expect(read(record, t.uint32, 12)).toBe(7);
    expect(boundsOutcomes(record, 16)).toEqual([true, true, true, true]);
    expect(read(record, t.uint32, 12)).toBe(7);
});

test("read, write and fields refuse memory that may hold a pointer or a GType", () => {
    const outcomes: boolean[][] = [];
    const iface = GObject.typeDefaultInterfaceRef(typeFromName("GListModel"));

    try {
        outcomes.push(
            valueAccessOutcomes(getHandle(new GObject.Value())),
            valueAccessOutcomes(getHandle(GIMarshallingTests.BoxedStruct.returnv())),
            valueAccessOutcomes(getHandle(iface)),
            valueAccessOutcomes(getTypeClass(typeFromName("GEnum"))),
            valueAccessOutcomes(getHandle(GObject.signalQuery(GObject.signalLookup("notify", GObject.Object)))),
        );
        GIMarshallingTests.callbackOwnedBoxed((box) => {
            outcomes.push(valueAccessOutcomes(getHandle(box)));
        });
    } finally {
        GObject.typeDefaultInterfaceUnref(iface);
    }

    expect(outcomes).toEqual(Array.from({ length: 6 }, () => [true, true, true, true]));
});

test("read and write reach a record from C whose layout holds plain values only", () => {
    const record = getHandle(GIMarshallingTests.SimpleStruct.returnv());

    write(record, t.int8, 8, -5);
    expect(read(record, t.int8, 8)).toBe(-5);
});

test("a record returned from C is bounded by its layout size", () => {
    expect(boundsOutcomes(getHandle(GIMarshallingTests.SimpleStruct.returnv()), 16)).toEqual([true, true, true, true]);
    expect(boundsOutcomes(getHandle(GIMarshallingTests.BoxedStruct.returnv()), 24)).toEqual([true, true, true, true]);
});

test("a record lent to a callback is read up to its layout size and refuses writes", () => {
    const outcomes: boolean[][] = [];

    GIMarshallingTests.callbackOwnedBoxed((box) => {
        outcomes.push(readOnlyBoundsOutcomes(getHandle(box), 24));
    });

    expect(outcomes).toEqual([[true, true, true]]);
});

test("a class structure is read up to its class size and refuses writes", () => {
    expect(readOnlyBoundsOutcomes(getTypeClass(typeFromName("GEnum")), 32)).toEqual([true, true, true]);
});

test("a boxed value converted from a GValue is bounded by its record size, or refused without one", () => {
    const object = new GIMarshallingTests.PropertiesObject({
        someBoxedStruct: new GIMarshallingTests.BoxedStruct({ long: 6n }),
    });
    const boxed = object.someBoxedStruct;
    assert(boxed !== null);
    const bytes = fromValue(toValueHandle(GIMarshallingTests.gbytesFullReturn())) as object;

    expect(boundsOutcomes(getHandle(boxed), 24)).toEqual([true, true, true, true]);
    expect(() => readPointerField(getHandle(bytes), t.uint8, 0)).toThrow();
});

test("a boxed value with no known layout refuses field access", () => {
    const bytes = getHandle(GIMarshallingTests.gbytesFullReturn());

    expect(() => readPointerField(bytes, t.uint8, 0)).toThrow();
    expect(() => writePointerField(bytes, t.uint8, 0, 0)).toThrow();
});

test("a GObject instance refuses field access", () => {
    const object = getHandle(new GIMarshallingTests.Object({ int: 42 }));

    expect(() => readPointerField(object, t.int32, 0)).toThrow();
    expect(() => writePointerField(object, t.int32, 0, 0)).toThrow();
});

test("a pointer the buffer codec decodes refuses field access", () => {
    const duplicate = t.bind(glib, "g_strdup", [t.string()], t.buffer);
    const free = t.bind(glib, "g_free", [t.buffer], t.void);
    const copy = duplicate("bounded") as ExternalObject<Handle>;

    try {
        expect(() => readPointerField(copy, t.uint8, 0)).toThrow();
        expect(() => writePointerField(copy, t.uint8, 0, 0)).toThrow();
    } finally {
        free(copy);
    }
});

test("the user data of a callback a C caller passes refuses field access", () => {
    const callback: NativeDescriptor = {
        kind: "callback",
        signature: bindFunction(
            [compileDescriptor({ kind: "buffer", ownership: "borrowed" })],
            compileDescriptor({ kind: "int32" }),
            "user data callback",
            { argOrder: [0] },
            { userDataIndex: 0 },
        ),
        hasDestroy: false,
        destroyKind: "destroyNotify",
        hasUserData: true,
        scope: "call",
        releaseWithCompletion: false,
    };
    const signature = bindFunction([compileDescriptor(callback)], compileDescriptor({ kind: "void" }), "receiver", {
        argOrder: [0, 1],
    });
    const outcomes: boolean[] = [];
    const receiver = createFunction(
        signature,
        ({ userData }: DecodedCallback) => {
            if (userData !== null) {
                outcomes.push(
                    refuses(() => readPointerField(userData, t.int32, 0)),
                    refuses(() => writePointerField(userData, t.int32, 0, 0)),
                );
            }
        },
        { kind: "pointer" },
    );

    bindCall(signature, receiver)(undefined, undefined, () => 0);

    expect(outcomes).toEqual([true, true]);
});

const pointerDescriptors: [string, Descriptor][] = [
    ["string", t.string()],
    ["buffer", t.buffer],
    ["object", t.object()],
    ["boxed", t.boxed("GValue", { sharedLibrary: gobject, getTypeFnName: "g_value_get_type", size: 24 })],
    ["struct pointer", t.struct("borrowed", { size: 8 })],
    ["fundamental", t.fundamental(glib, "g_variant_ref", "g_variant_unref")],
    ["match info", t.matchInfo()],
    ["array", t.fixedArray(t.int32, 2)],
    ["list", t.list(t.int32)],
    ["hash table", t.hashTable(t.int32, t.int32)],
    ["callback", t.callback([], t.void)],
    ["reference", t.ref(t.int32)],
    ["indirect value", t.indirect(t.int32)],
    ["inline record holding pointers", t.struct("borrowed", { isInline: true, size: 8 })],
];

test.each(pointerDescriptors)("read, write and fields refuse a %s descriptor", (_, descriptor) => {
    const record = alloc(64);

    expect(() => read(record, descriptor, 0)).toThrow(TypeError);
    expect(() => write(record, descriptor, 0, null)).toThrow(TypeError);
    expect(() => t.field(descriptor, 0)).toThrow(TypeError);
    expect(() => t.fieldAt(descriptor)).toThrow(TypeError);
});

const valueDescriptors: [string, Descriptor, unknown][] = [
    ["int8", t.int8, -5],
    ["uint64", t.uint64, 2 ** 40],
    ["biguint64", t.biguint64, 2n ** 63n],
    ["float64", t.float64, 1.5],
    ["boolean", t.boolean, true],
    ["unichar", t.unichar, "é"],
    ["enum", t.enum(gobject, "g_unicode_type_get_type", false), 2],
    ["flags", t.flags(gobject, "g_binding_flags_get_type", false), 3],
    ["pointer value", t.pointerValue(t.uint32), 7],
];

test.each(valueDescriptors)("read and write accept a %s descriptor", (_, descriptor, value) => {
    const record = alloc(8);

    write(record, descriptor, 0, value);
    expect(read(record, descriptor, 0)).toEqual(value);
});

test("an inline record that holds no pointers reads as a view bounded by its size", () => {
    const record = alloc(16);
    const inline = t.struct("borrowed", { isInline: true, isValueSafe: true, size: 8 });
    write(record, t.int32, 12, 9);

    const view = read(record, inline, 8) as ExternalObject<Handle>;

    expect(read(view, t.int32, 4)).toBe(9);
    expect(() => read(view, t.int32, 8)).toThrow();
    expect(() => read(record, inline, 9)).toThrow();
});

test("generated accessors read string fields and object fields", () => {
    const box = GIMarshallingTests.BoxedStruct.returnv();
    const record = wrapHandle(alloc(40), Regress.TestStructD);

    expect(box.string).toBe("hello");
    expect(record.field).toBeNull();
});

test("field.read object none: an object field reads as the object's wrapper, which is released with the record", async () => {
    await expectReleased(() => {
        const record = wrapHandle(alloc(16), Regress.TestStructC);
        const object = new GObject.Object();
        writePointerField(getHandle(record), t.object(), 8, getHandle(object));
        expect(record.obj).toBe(object);
        return [record, object];
    });
});

test("a string field of a record reads its value and takes no assignment or constructor value", () => {
    const returned = GIMarshallingTests.BoxedStruct.returnv();
    // @ts-expect-error a string field takes no value at construction
    const constructed = new GIMarshallingTests.BoxedStruct({ long: 1n, string: "ignored" });

    expect(Object.getOwnPropertyDescriptor(GIMarshallingTests.BoxedStruct.prototype, "string")?.set).toBeUndefined();
    expect(Reflect.set(returned, "string", "renamed")).toBe(false);
    expect(returned.string).toBe("hello");
    expect(constructed.long).toBe(1n);
    expect(constructed.string).toBeNull();
});

test("a string field of a record a library lends reads its value and cannot be assigned", () => {
    const spec = GObject.paramSpecEnum(
        "kind",
        null,
        null,
        Gio.FileType,
        Gio.FileType.DIRECTORY,
        GObject.ParamFlags.READWRITE,
    );
    assert(spec instanceof GObject.ParamSpecEnum);
    const { enumClass } = spec;
    assert(enumClass !== null);
    const value = GObject.enumGetValue(enumClass, Gio.FileType.DIRECTORY);
    assert(value !== null);

    expect(Object.getOwnPropertyDescriptor(GObject.EnumValue.prototype, "valueNick")?.set).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(GObject.EnumClass.prototype, "values")?.set).toBeUndefined();
    expect(Reflect.set(value, "valueNick", "renamed")).toBe(false);
    expect(value.valueNick).toBe("directory");
    expect(GObject.enumGetValue(enumClass, Gio.FileType.DIRECTORY)?.valueNick).toBe("directory");
});

test("Cairo paths and clip rectangle lists yield exactly the elements they store", () => {
    const context = Regress.testCairoContextNoneReturn();
    context.save();
    context.newPath();

    try {
        context.moveTo(0, 0);
        for (let index = 1; index <= 40; index++) {
            context.lineTo(index, index % 2 === 0 ? 0 : 5);
        }
        const segments = context.copyPath().toData();
        context.newPath();
        context.rectangle(0, 0, 2, 2);
        context.rectangle(4, 4, 2, 2);
        context.rectangle(8, 8, 2, 2);
        context.clip();

        expect(segments).toHaveLength(41);
        expect(segments.at(-1)).toEqual({ type: "lineTo", x: 40, y: 0 });
        expect(context.copyClipRectangleList()).toEqual([
            { x: 0, y: 0, width: 2, height: 2 },
            { x: 4, y: 4, width: 2, height: 2 },
            { x: 8, y: 8, width: 2, height: 2 },
        ]);
    } finally {
        context.restore();
        context.newPath();
    }
});
