import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";

import * as GObject from "@gtkx/gi/gobject";

import * as Regress from "@gtkx/gi/regress";

import { expect, test } from "vitest";

test("marshalling enum members mirror the C header values", () => {
    expect(GIMarshallingTests.Enum.VALUE1).toBe(0);
    expect(GIMarshallingTests.Enum.VALUE2).toBe(1);
    expect(GIMarshallingTests.Enum.VALUE3).toBe(42);
    expect(GIMarshallingTests.GEnum.VALUE1).toBe(0);
    expect(GIMarshallingTests.GEnum.VALUE2).toBe(1);
    expect(GIMarshallingTests.GEnum.VALUE3).toBe(42);
    expect(GIMarshallingTests.SecondEnum.SECONDVALUE1).toBe(0);
    expect(GIMarshallingTests.SecondEnum.SECONDVALUE2).toBe(1);
    expect(GIMarshallingTests.ExtraEnum.VALUE1).toBe(0);
    expect(GIMarshallingTests.ExtraEnum.VALUE2).toBe(1);
    expect(GIMarshallingTests.ExtraEnum.VALUE3).toBe(42);
});

test("marshalling flags members mirror the C header values including masks", () => {
    expect(GIMarshallingTests.Flags.VALUE1).toBe(1);
    expect(GIMarshallingTests.Flags.VALUE2).toBe(2);
    expect(GIMarshallingTests.Flags.VALUE3).toBe(4);
    expect(GIMarshallingTests.Flags.MASK).toBe(3);
    expect(GIMarshallingTests.Flags.MASK2).toBe(3);
    expect(GIMarshallingTests.NoTypeFlags.VALUE1).toBe(1);
    expect(GIMarshallingTests.NoTypeFlags.VALUE2).toBe(2);
    expect(GIMarshallingTests.NoTypeFlags.VALUE3).toBe(4);
    expect(GIMarshallingTests.NoTypeFlags.MASK).toBe(3);
    expect(GIMarshallingTests.NoTypeFlags.MASK2).toBe(3);
    expect(GIMarshallingTests.ExtraFlags.VALUE1).toBe(0);
    expect(GIMarshallingTests.ExtraFlags.VALUE2).toBe(2_147_483_648);
});

test("regress enum members carry negative, character and unsigned values", () => {
    expect(Regress.TestEnum.VALUE1).toBe(0);
    expect(Regress.TestEnum.VALUE2).toBe(1);
    expect(Regress.TestEnum.VALUE3).toBe(-1);
    expect(Regress.TestEnum.VALUE4).toBe(48);
    expect(Regress.TestEnum.VALUE5).toBe(49);
    expect(Regress.TestEnumUnsigned.VALUE1).toBe(1);
    expect(Regress.TestEnumUnsigned.VALUE2).toBe(2_147_483_648);
    expect(Regress.TestEnumNoGEnum.EVALUE1).toBe(0);
    expect(Regress.TestEnumNoGEnum.EVALUE2).toBe(42);
    expect(Regress.TestEnumNoGEnum.EVALUE3).toBe(48);
    expect(Regress.TestReferenceEnum.ZERO).toBe(4);
    expect(Regress.TestReferenceEnum.ONE).toBe(2);
    expect(Regress.TestReferenceEnum.TWO).toBe(54);
    expect(Regress.TestReferenceEnum.THREE).toBe(4);
    expect(Regress.TestReferenceEnum.FOUR).toBe(216);
    expect(Regress.TestReferenceEnum.FIVE).toBe(-217);
});

test("registered enums, flags and error domains carry their GType and stand in for it", () => {
    expect(GObject.typeName(GIMarshallingTests.GEnum.__type__)).toBe("GIMarshallingTestsGEnum");
    expect(GObject.typeName(GIMarshallingTests.Flags.__type__)).toBe("GIMarshallingTestsFlags");
    expect(GObject.typeName(Regress.TestError.__type__)).toBe("RegressTestError");
    expect(GObject.typeIsA(GIMarshallingTests.GEnum, GObject.typeFromName("GEnum"))).toBe(true);
    expect(GObject.typeIsA(GIMarshallingTests.Flags, GObject.typeFromName("GFlags"))).toBe(true);
    expect(Object.keys(GIMarshallingTests.GEnum)).toEqual(["0", "1", "42", "VALUE1", "VALUE2", "VALUE3"]);
    expect("__type__" in GIMarshallingTests.Enum).toBe(false);
});

test("plain enums round trip through return, in, out and inout", () => {
    expect(GIMarshallingTests.enumReturnv()).toBe(GIMarshallingTests.Enum.VALUE3);
    GIMarshallingTests.enumIn(GIMarshallingTests.Enum.VALUE3);
    expect(GIMarshallingTests.enumOut()).toBe(GIMarshallingTests.Enum.VALUE3);
    expect(GIMarshallingTests.enumInout(GIMarshallingTests.Enum.VALUE3)).toBe(GIMarshallingTests.Enum.VALUE1);
});

test("registered genums round trip through return, in, out and inout", () => {
    expect(GIMarshallingTests.genumReturnv()).toBe(GIMarshallingTests.GEnum.VALUE3);
    GIMarshallingTests.genumIn(GIMarshallingTests.GEnum.VALUE3);
    expect(GIMarshallingTests.genumOut()).toBe(GIMarshallingTests.GEnum.VALUE3);
    expect(GIMarshallingTests.genumInout(GIMarshallingTests.GEnum.VALUE3)).toBe(GIMarshallingTests.GEnum.VALUE1);
});

test("registered flags round trip through return, in, out and inout", () => {
    expect(GIMarshallingTests.flagsReturnv()).toBe(GIMarshallingTests.Flags.VALUE2);
    GIMarshallingTests.flagsIn(GIMarshallingTests.Flags.VALUE2);
    // @ts-expect-error zero is not a declared Flags member
    GIMarshallingTests.flagsInZero(0);
    expect(GIMarshallingTests.flagsOut()).toBe(GIMarshallingTests.Flags.VALUE2);
    expect(GIMarshallingTests.flagsInout(GIMarshallingTests.Flags.VALUE2)).toBe(GIMarshallingTests.Flags.VALUE1);
});

test("flags without a gtype round trip through return, in, out and inout", () => {
    expect(GIMarshallingTests.noTypeFlagsReturnv()).toBe(GIMarshallingTests.NoTypeFlags.VALUE2);
    GIMarshallingTests.noTypeFlagsIn(GIMarshallingTests.NoTypeFlags.VALUE2);
    // @ts-expect-error zero is not a declared NoTypeFlags member
    GIMarshallingTests.noTypeFlagsInZero(0);
    expect(GIMarshallingTests.noTypeFlagsOut()).toBe(GIMarshallingTests.NoTypeFlags.VALUE2);
    expect(GIMarshallingTests.noTypeFlagsInout(GIMarshallingTests.NoTypeFlags.VALUE2)).toBe(
        GIMarshallingTests.NoTypeFlags.VALUE1,
    );
});

test("extra enum arrays and large unsigned flags values marshal", () => {
    expect(GIMarshallingTests.enumArrayReturnType()).toEqual([
        GIMarshallingTests.ExtraEnum.VALUE1,
        GIMarshallingTests.ExtraEnum.VALUE2,
        GIMarshallingTests.ExtraEnum.VALUE3,
    ]);
    GIMarshallingTests.extraFlagsLargeIn(GIMarshallingTests.ExtraFlags.VALUE2);
});

test("regress enum params resolve to their registered nicks", () => {
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE1)).toBe("value1");
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE2)).toBe("value2");
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE3)).toBe("value3");
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE4)).toBe("value4");
    expect(Regress.testUnsignedEnumParam(Regress.TestEnumUnsigned.VALUE1)).toBe("value1");
});

test("functions GIR attaches to an enum or error domain are also its statics", () => {
    expect(Regress.TestEnum.param(Regress.TestEnum.VALUE2)).toBe("value2");
    expect(GIMarshallingTests.GEnum.returnv()).toBe(GIMarshallingTests.GEnum.VALUE3);
    expect(GIMarshallingTests.Flags.returnv()).toBe(GIMarshallingTests.flagsReturnv());
    expect(Regress.TestError.quark()).toBe(Regress.testErrorQuark());
    expect(Regress.TestEnum[Regress.TestEnum.VALUE2]).toBe("VALUE2");
    expect(Object.keys(Regress.TestEnum)).not.toContain("param");
    expect(Object.keys(Regress.TestError)).not.toContain("quark");
});

test("flags out slots decode combined and private bits", () => {
    expect(Regress.globalGetFlagsOut()).toBe(Regress.TestFlags.FLAG1 | Regress.TestFlags.FLAG3);
    expect(Regress.globalGetFlagsOut()).toBe(5);
    expect(Regress.testDiscontinuous1WithPrivateValues()).toBe(
        (1 << 3) | Regress.TestDiscontinuousFlags.DISCONTINUOUS1,
    );
    expect(Regress.testDiscontinuous2WithPrivateValues()).toBe(
        (1 << 30) | Regress.TestDiscontinuousFlags.DISCONTINUOUS2,
    );
});

test("flags combinations are accepted through method arguments", () => {
    const object = new GIMarshallingTests.PropertiesAccessorsObject({});
    object.setFlags(GIMarshallingTests.Flags.VALUE1 | GIMarshallingTests.Flags.VALUE3);
    expect(object.getFlags()).toBe(GIMarshallingTests.Flags.VALUE1 | GIMarshallingTests.Flags.VALUE3);
    object.setEnum(GIMarshallingTests.GEnum.VALUE3);
    expect(object.getEnum()).toBe(GIMarshallingTests.GEnum.VALUE3);
});

test("foo enum helpers convert between ints and members", () => {
    expect(Regress.fooEnumTypeMethod(Regress.FooEnumType.ALPHA)).toBe(1);
    expect(Regress.fooEnumTypeMethod(Regress.FooEnumType.BETA)).toBe(2);
    expect(Regress.fooEnumTypeReturnv(0)).toBe(Regress.FooEnumType.BETA);
    expect(Regress.fooEnumTypeReturnv(2)).toBe(Regress.FooEnumType.ALPHA);
});

test("enum arguments reject wrong types and out-of-range values", () => {
    const object = new GIMarshallingTests.PropertiesAccessorsObject({});

    for (const value of [null, undefined]) {
        expect(() => {
            Reflect.apply(GIMarshallingTests.enumIn, null, [value]);
        }).toThrow();
        expect(() => {
            Reflect.apply(GIMarshallingTests.flagsInZero, null, [value]);
        }).toThrow();
        expect(() => {
            Reflect.apply(GIMarshallingTests.noTypeFlagsInZero, null, [value]);
        }).toThrow();
        expect(() => {
            Reflect.apply(object.setFlags.bind(object), null, [value]);
        }).toThrow();
    }

    expect(() => {
        // @ts-expect-error 1.5 is not an Enum member
        GIMarshallingTests.enumIn(1.5);
    }).toThrow();
    expect(() => {
        // @ts-expect-error -1 is not an Enum member
        GIMarshallingTests.enumIn(-1);
    }).toThrow();
    expect(() => {
        GIMarshallingTests.enumIn(2 ** 32);
    }).toThrow();
    expect(() => {
        // @ts-expect-error a string is not an Enum member
        GIMarshallingTests.enumIn("VALUE3");
    }).toThrow();
    expect(() => {
        // @ts-expect-error a symbol is not an Enum member
        GIMarshallingTests.enumIn(Symbol("nope"));
    }).toThrow();
    expect(() => Regress.testEnumParam(2 ** 31)).toThrow();
    expect(() => {
        // @ts-expect-error the flags parameter is not optional
        GIMarshallingTests.flagsInZero();
    }).toThrow();
});

test("an enum with no registered GType validates membership from the GIR", () => {
    GIMarshallingTests.enumIn(GIMarshallingTests.Enum.VALUE3);
    expect(GIMarshallingTests.enumInout(GIMarshallingTests.Enum.VALUE3)).toBe(GIMarshallingTests.Enum.VALUE1);

    expect(() => {
        // @ts-expect-error 9999 is not an Enum member
        GIMarshallingTests.enumIn(9999);
    }).toThrow();
    expect(() => {
        // @ts-expect-error 2 is not an Enum member
        GIMarshallingTests.enumIn(2);
    }).toThrow();
});

test("an unregistered enum argument rejects a value outside its members", () => {
    const union = GIMarshallingTests.StructuredUnion.new(GIMarshallingTests.StructuredUnionType.SIMPLE_STRUCT);
    expect(union.type()).toBe(GIMarshallingTests.StructuredUnionType.SIMPLE_STRUCT);

    // @ts-expect-error 99 is not a StructuredUnionType member
    expect(() => GIMarshallingTests.StructuredUnion.new(99)).toThrow();
});

test("the argument path and the field path reject the same enum value", () => {
    const struct = new Regress.TestStructA({});
    struct.someEnum = Regress.TestEnum.VALUE2;
    expect(struct.someEnum).toBe(Regress.TestEnum.VALUE2);
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE2)).toBe("value2");

    // @ts-expect-error 12345 is not a TestEnum member
    expect(() => Regress.testEnumParam(12_345)).toThrow();
    expect(() => {
        // @ts-expect-error 12345 is not a TestEnum member
        struct.someEnum = 12_345;
    }).toThrow();
});

test("registered enum arguments reject non-member values", () => {
    expect(() => {
        // @ts-expect-error 9999 is not a GEnum member
        GIMarshallingTests.genumIn(9999);
    }).toThrow();
    expect(() => {
        // @ts-expect-error 2 is not a GEnum member
        GIMarshallingTests.genumIn(2);
    }).toThrow();
    // @ts-expect-error 9999 is not a TestEnum member
    expect(() => Regress.testEnumParam(9999)).toThrow();
    // @ts-expect-error 2 is not a TestEnum member
    expect(() => Regress.testEnumParam(2)).toThrow();
    // @ts-expect-error 9999 is not a TestEnumUnsigned member
    expect(() => Regress.testUnsignedEnumParam(9999)).toThrow();
});

test("registered enum arguments reject an undeclared value after accepting declared ones", () => {
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE2)).toBe("value2");
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE2)).toBe("value2");
    const passUndeclared = (): void => {
        Reflect.apply(Regress.testEnumParam, null, [3]);
    };
    expect(passUndeclared).toThrow(RangeError);
    expect(passUndeclared).toThrow(RangeError);
    expect(Regress.testEnumParam(Regress.TestEnum.VALUE4)).toBe("value4");
});

test("flags arguments reject bits outside the mask", () => {
    expect(() => {
        // @ts-expect-error 8 is not a Flags member
        GIMarshallingTests.flagsIn(8);
    }).toThrow();
    expect(() => {
        GIMarshallingTests.flagsIn(GIMarshallingTests.Flags.VALUE1 | 8);
    }).toThrow();
    expect(() => {
        // @ts-expect-error -1 is not a Flags member
        GIMarshallingTests.flagsIn(-1);
    }).toThrow();
    expect(() => {
        // @ts-expect-error 16 is not a NoTypeFlags member
        GIMarshallingTests.noTypeFlagsIn(16);
    }).toThrow();
    expect(() => {
        GIMarshallingTests.extraFlagsLargeIn(GIMarshallingTests.ExtraFlags.VALUE2 + 1);
    }).toThrow();
});
