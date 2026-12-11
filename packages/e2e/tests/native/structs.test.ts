import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";

import * as Regress from "@gtkx/gi/regress";

import { getHandle, wrapHandle } from "@gtkx/runtime/internal";

import { expect, test } from "vitest";

import { didSettle, drainGC } from "./helpers/memory.js";

test("SimpleStruct round trips through construction, methods, and returnv", () => {
    const constructed = new GIMarshallingTests.SimpleStruct({ long: 6n, int8: 7 });
    constructed.inv();
    constructed.method();
    expect(constructed.long).toBe(6n);
    expect(constructed.int8).toBe(7);
    const returned = GIMarshallingTests.SimpleStruct.returnv();
    expect(returned.long).toBe(6n);
    expect(returned.int8).toBe(7);
    returned.inv();
});

test("SimpleStruct returnv returns a copy detached from the C singleton", () => {
    const first = GIMarshallingTests.SimpleStruct.returnv();
    first.long = 999n;
    expect(first.long).toBe(999n);
    const second = GIMarshallingTests.SimpleStruct.returnv();
    expect(second.long).toBe(6n);
    expect(second.int8).toBe(7);
});

test("SimpleStruct field writes land in the native memory C reads", () => {
    const struct = new GIMarshallingTests.SimpleStruct({});
    struct.long = 6;
    struct.int8 = 7;
    expect(struct.long).toBe(6n);
    expect(struct.int8).toBe(7);
    struct.inv();
    struct.method();
});

test("NestedStruct inline struct field reads alias the owner", () => {
    const nested = new GIMarshallingTests.NestedStruct({
        simpleStruct: new GIMarshallingTests.SimpleStruct({ long: 1n, int8: 2 }),
    });
    expect(nested.simpleStruct.long).toBe(1n);
    expect(nested.simpleStruct.int8).toBe(2);
    const inner = nested.simpleStruct;
    inner.long = 55n;
    expect(nested.simpleStruct.long).toBe(55n);
    expect(nested.simpleStruct.int8).toBe(2);
});

test("an embedded pointer-carrying struct view keeps its parent's memory alive", async () => {
    const finalized: string[] = [];
    const registry = new FinalizationRegistry((name: string) => finalized.push(name));
    const view = (() => {
        const union = GIMarshallingTests.StructuredUnion.new(GIMarshallingTests.StructuredUnionType.BOXED_STRUCT);
        const member = wrapHandle(getHandle(union), GIMarshallingTests.StructuredUnionBoxedStruct);
        registry.register(union, "union");
        registry.register(member, "member");
        return member.parent;
    })();
    expect(await didSettle(() => finalized.length === 2)).toBe(true);
    expect([view.long, view.string]).toEqual([42n, "hello"]);
    view.inv();
});

test("NestedStruct inline struct field writes copy the donor struct", () => {
    const donor = new GIMarshallingTests.SimpleStruct({ long: 9n, int8: 4 });
    const nested = new GIMarshallingTests.NestedStruct({});
    nested.simpleStruct = donor;
    donor.long = 400n;
    expect(nested.simpleStruct.long).toBe(9n);
    expect(nested.simpleStruct.int8).toBe(4);
});

test("PointerStruct returnv exposes the expected field and passes inv", () => {
    const struct = GIMarshallingTests.PointerStruct.returnv();
    expect(struct.long).toBe(42n);
    struct.inv();
});

test("a pointer registered struct constructs from props", () => {
    const empty = new GIMarshallingTests.PointerStruct({});
    expect(empty.long).toBe(0n);

    const filled = new GIMarshallingTests.PointerStruct({ long: 42n });
    expect(filled.long).toBe(42n);
    filled.inv();

    filled.long = 43n;
    expect(filled.long).toBe(43n);
    expect(GIMarshallingTests.PointerStruct.returnv().long).toBe(42n);
});

test("many pointer registered structs survive collection", async () => {
    for (let index = 0; index < 1000; index += 1) {
        expect(new GIMarshallingTests.PointerStruct({ long: BigInt(index) }).long).toBe(BigInt(index));
    }

    await drainGC(5);
});

test("a pointer registered struct rejects field writes it cannot hold", () => {
    expect(() => new GIMarshallingTests.PointerStruct({ long: 1.5 })).toThrow();
    // @ts-expect-error a string is not a long field value
    expect(() => new GIMarshallingTests.PointerStruct({ long: "nope" })).toThrow();
    const struct = new GIMarshallingTests.PointerStruct({});
    expect(() => {
        // @ts-expect-error a symbol is not a long field value
        struct.long = Symbol("nope");
    }).toThrow();
});

test("Union round trips through returnv, construction, and field writes", () => {
    const returned = GIMarshallingTests.Union.returnv();
    expect(returned.long).toBe(42n);
    returned.inv();
    returned.method();
    const constructed = new GIMarshallingTests.Union({ long: 42n });
    expect(constructed.long).toBe(42n);
    constructed.inv();
    const written = new GIMarshallingTests.Union({});
    written.long = 42n;
    expect(written.long).toBe(42n);
    written.method();
});

test("StructuredUnion constructs each plain variant and reports its type", () => {
    const cases = [
        GIMarshallingTests.StructuredUnionType.NONE,
        GIMarshallingTests.StructuredUnionType.SIMPLE_STRUCT,
        GIMarshallingTests.StructuredUnionType.NESTED_STRUCT,
        GIMarshallingTests.StructuredUnionType.POINTER_STRUCT,
    ];
    for (const type of cases) {
        const union = GIMarshallingTests.StructuredUnion.new(type);
        expect(union.type()).toBe(type);
        expect(new GIMarshallingTests.StructuredUnion(type).type()).toBe(type);
    }
});

test("StructuredUnion sub-struct wrappers expose inline parent fields as aliases", () => {
    const sub = new GIMarshallingTests.StructuredUnionSimpleStruct({
        type: GIMarshallingTests.StructuredUnionType.SIMPLE_STRUCT,
        parent: new GIMarshallingTests.SimpleStruct({ long: 6n, int8: 7 }),
    });
    expect(sub.type).toBe(GIMarshallingTests.StructuredUnionType.SIMPLE_STRUCT);
    expect(sub.parent.long).toBe(6n);
    expect(sub.parent.int8).toBe(7);
    const parent = sub.parent;
    parent.long = 12n;
    expect(sub.parent.long).toBe(12n);
});

test("TestStructA clone caller-allocates a deep copy", () => {
    const original = new Regress.TestStructA({
        someInt: 10,
        someInt8: 11,
        someDouble: 1.5,
        someEnum: Regress.TestEnum.VALUE2,
    });
    const clone = original.clone();
    expect(clone.someInt).toBe(10);
    expect(clone.someInt8).toBe(11);
    expect(clone.someDouble).toBe(1.5);
    expect(clone.someEnum).toBe(Regress.TestEnum.VALUE2);
    original.someInt = 77;
    expect(clone.someInt).toBe(10);
    clone.someInt = 500;
    expect(original.someInt).toBe(77);
});

test("TestStructA parse fills a caller-allocated out struct", () => {
    const parsed = Regress.TestStructA.parse("ignored");
    expect(parsed.someInt).toBe(23);
});

test("TestStructB clone deep copies the inline nested struct", () => {
    const original = new Regress.TestStructB({
        someInt8: 3,
        nestedA: new Regress.TestStructA({
            someInt: 5,
            someInt8: 6,
            someDouble: 2.5,
            someEnum: Regress.TestEnum.VALUE1,
        }),
    });
    const clone = original.clone();
    expect(clone.someInt8).toBe(3);
    expect(clone.nestedA.someInt).toBe(5);
    expect(clone.nestedA.someInt8).toBe(6);
    expect(clone.nestedA.someDouble).toBe(2.5);
    expect(clone.nestedA.someEnum).toBe(Regress.TestEnum.VALUE1);
    original.nestedA.someInt = 100;
    expect(clone.nestedA.someInt).toBe(5);
    expect(original.nestedA.someInt).toBe(100);
});

test("TestStructFixedArray frob fills the fixed array field", () => {
    const struct = new Regress.TestStructFixedArray({});
    struct.frob();
    expect(struct.justInt).toBe(7);
    expect(struct.array).toEqual([42, 43, 44, 45, 46, 47, 48, 49, 50, 51]);
});

test("a fixed-size array field round-trips exactly its own length", () => {
    const struct = new Regress.TestStructFixedArray({});
    struct.justInt = 5;
    expect(struct.justInt).toBe(5);
    struct.array = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    expect(struct.array).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const readBack = struct.array;
    struct.array = readBack;
    expect(struct.array).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(struct.justInt).toBe(5);
});

const mismatchedFixedArrays: [number[]][] = [[[9, 8]], [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]], [[]]];

test.each(mismatchedFixedArrays)("a fixed-size array field rejects the mismatched length %#", (value) => {
    const struct = new Regress.TestStructFixedArray({});

    expect(() => {
        struct.array = value;
    }).toThrow();
});

test("the fixed-size argument path rejects the same length mismatch", () => {
    GIMarshallingTests.arrayFixedIntIn([-1, 0, 1, 2]);

    expect(() => {
        GIMarshallingTests.arrayFixedIntIn([-1, 0, 1]);
    }).toThrow();
    expect(() => {
        GIMarshallingTests.arrayFixedIntIn([-1, 0, 1, 2, 3]);
    }).toThrow();
});

test("foo unions read back the member that was written", () => {
    const boxedUnion = Regress.FooBUnion.new();
    expect(boxedUnion.type).toBe(0);
    expect(boxedUnion.v).toBe(0);
    boxedUnion.type = 13;
    expect(boxedUnion.type).toBe(13);
    boxedUnion.v = 2.75;
    expect(boxedUnion.v).toBe(2.75);
    const plainUnion = new Regress.FooUnion({ regressFoo: 5 });
    expect(plainUnion.regressFoo).toBe(5);
    plainUnion.regressFoo = 9;
    expect(plainUnion.regressFoo).toBe(9);
});

test("plain object literals are rejected where a struct is expected", () => {
    // @ts-expect-error an object literal is not a SimpleStruct
    expect(() => new GIMarshallingTests.NestedStruct({ simpleStruct: { long: 3n, int8: 4 } })).toThrow();
    const nested = new GIMarshallingTests.NestedStruct({});
    expect(() => {
        // @ts-expect-error an object literal is not a SimpleStruct
        nested.simpleStruct = { long: 9n, int8: 1 };
    }).toThrow();
    expect(() => {
        GIMarshallingTests.SimpleStruct.prototype.inv.call({ long: 6n, int8: 7 });
    }).toThrow();
});

test("null is rejected for inline struct fields", () => {
    expect(() => {
        Reflect.construct(GIMarshallingTests.NestedStruct, [{ simpleStruct: null }]);
    }).toThrow();
    const nested = new GIMarshallingTests.NestedStruct({});
    expect(() => {
        // @ts-expect-error an inline struct field is not nullable
        nested.simpleStruct = null;
    }).toThrow();
});

test("struct field writes reject out-of-range and mistyped values", () => {
    const simple = new GIMarshallingTests.SimpleStruct({});
    expect(() => {
        simple.int8 = 128;
    }).toThrow();
    expect(() => {
        simple.int8 = -129;
    }).toThrow();
    expect(() => {
        // @ts-expect-error a symbol is not an int8 field value
        simple.int8 = Symbol("nope");
    }).toThrow();
    expect(() => {
        simple.long = 1.5;
    }).toThrow();
    // @ts-expect-error a string is not a long field value
    expect(() => new GIMarshallingTests.SimpleStruct({ long: "nope" })).toThrow();
    const structA = new Regress.TestStructA({});
    expect(() => {
        // @ts-expect-error 12345 names no TestEnum member
        structA.someEnum = 12_345;
    }).toThrow();
});

test("abstract structs and unions cannot be constructed", () => {
    const abstractRecords: (new () => object)[] = [
        // @ts-expect-error NotSimpleStruct is abstract
        GIMarshallingTests.NotSimpleStruct,
        // @ts-expect-error UnregisteredUnion is abstract
        GIMarshallingTests.UnregisteredUnion,
        // @ts-expect-error TestStructC is abstract
        Regress.TestStructC,
        // @ts-expect-error TestStructD is abstract
        Regress.TestStructD,
        // @ts-expect-error TestStructE is abstract
        Regress.TestStructE,
        // @ts-expect-error TestStructF is abstract
        Regress.TestStructF,
    ];

    for (const AbstractRecord of abstractRecords) {
        expect(() => new AbstractRecord()).toThrow();
    }
});

test("a struct that holds no pointer and has no constructor is allocated zero-filled", () => {
    const empty = new Regress.TestPrivateStruct();
    const filled = new Regress.TestPrivateStruct({ thisIsPublicBefore: 5 });
    expect([empty.thisIsPublicBefore, empty.thisIsPublicAfter, filled.thisIsPublicBefore]).toEqual([0, 0, 5]);
});

test("a struct method whose C symbol is missing throws", () => {
    const union = Regress.FooBUnion.new();
    expect(() => union.getContainedType()).toThrow("regress_foo_bunion_get_contained_type");
});

test("functions GIR moves onto a record, union or interface keep their flat namespace names", () => {
    const original = GIMarshallingTests.BoxedStruct.new();
    original.long = 42n;
    expect(GIMarshallingTests.boxedStructInout(original).long).toBe(0n);
    expect(GIMarshallingTests.boxedStructOut().long).toBe(42n);
    expect(GIMarshallingTests.boxedStructOutUninitialized()).toEqual([false, null]);
    expect(GIMarshallingTests.boxedStructReturnv().long).toBe(42n);
    expect(GIMarshallingTests.overridesStructReturnv().method()).toBe(42n);
    expect(GIMarshallingTests.pointerArrayStructWithUint8Array().refCount).toBe(1);
    expect(GIMarshallingTests.pointerStructReturnv().long).toBe(42n);
    expect(GIMarshallingTests.simpleStructReturnv().int8).toBe(7);
    expect(GIMarshallingTests.unionReturnv().long).toBe(42n);
    expect(Regress.testSimpleBoxedAConstReturn().someInt).toBe(5);
    expect(Regress.testStructAParse("ignored").someInt).toBe(23);
    expect(Regress.fooInterfaceStaticMethod(42)).toBeUndefined();
});
