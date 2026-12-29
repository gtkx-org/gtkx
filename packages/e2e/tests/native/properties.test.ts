import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import { type JsValue, registerClass } from "@gtkx/runtime";
import { constructFitted, toClosure, wrapHandle } from "@gtkx/runtime/internal";
import { expect, expectTypeOf, test } from "vitest";
import { expectReleased } from "./helpers/memory.js";

const intGvalue = (contents: number): GObject.Value => {
    const value = new GObject.Value();
    value.init(GObject.typeFromName("gint"));
    value.setInt(contents);

    return value;
};

test("PropertiesObject starts with its default property values", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    expect(po.someBoolean).toBe(false);
    expect(po.someChar).toBe(0);
    expect(po.someUchar).toBe(0);
    expect(po.someInt).toBe(0);
    expect(po.someUint).toBe(0);
    expect(po.someLong).toBe(0n);
    expect(po.someUlong).toBe(0n);
    expect(po.someInt64).toBe(0n);
    expect(po.someUint64).toBe(0n);
    expect(po.someFloat).toBe(0);
    expect(po.someDouble).toBe(0);
    expect(po.someString).toBeNull();
    expect(po.someStrv).toBeNull();
    expect(po.someBoxedStruct).toBeNull();
    expect(po.someGvalue).toBeNull();
    expect(po.someVariant).toBeNull();
    expect(po.someObject).toBeNull();
    expect(po.someByteArray).toBeNull();
    expect(po.someFlags).toBe(GIMarshallingTests.Flags.VALUE1);
    expect(po.someEnum).toBe(GIMarshallingTests.GEnum.VALUE1);
    expect(po.someReadonly).toBe(42);
    expect(po.someDeprecatedInt).toBe(0);
});

test("PropertiesObject sets every supported property at construct time", () => {
    const owned = new GObject.Object({});
    const held = intGvalue(11);
    const boxed = GIMarshallingTests.BoxedStruct.returnv();
    boxed.long = 6n;

    const po = new GIMarshallingTests.PropertiesObject({
        someBoolean: true,
        someChar: -66,
        someUchar: 200,
        someInt: -42,
        someUint: 4_000_000_000,
        someLong: -5n,
        someUlong: 12n,
        someInt64: -(2n ** 62n),
        someUint64: 2n ** 63n,
        someFloat: 0.5,
        someDouble: 1.25,
        someString: "ctor",
        someStrv: ["x", "y"],
        someBoxedStruct: boxed,
        someVariant: GLib.Variant.newString("hello"),
        someObject: owned,
        someFlags: GIMarshallingTests.Flags.VALUE2,
        someEnum: GIMarshallingTests.GEnum.VALUE3,
        someByteArray: new Uint8Array([1, 2, 255]),
        someGvalue: held,
        someDeprecatedInt: 3,
    });

    expect(po.someBoolean).toBe(true);
    expect(po.someChar).toBe(-66);
    expect(po.someUchar).toBe(200);
    expect(po.someInt).toBe(-42);
    expect(po.someUint).toBe(4_000_000_000);
    expect(po.someLong).toBe(-5n);
    expect(po.someUlong).toBe(12n);
    expect(po.someInt64).toBe(-(2n ** 62n));
    expect(po.someUint64).toBe(2n ** 63n);
    expect(po.someFloat).toBe(0.5);
    expect(po.someDouble).toBe(1.25);
    expect(po.someString).toBe("ctor");
    expect(po.someStrv).toEqual(["x", "y"]);
    expect(po.someBoxedStruct?.long).toBe(6n);
    expect(po.someBoxedStruct?.string).toBe("hello");
    expect(po.someVariant?.getString()[0]).toBe("hello");
    expect(po.someObject).toBe(owned);
    expect(po.someFlags).toBe(GIMarshallingTests.Flags.VALUE2);
    expect(po.someEnum).toBe(GIMarshallingTests.GEnum.VALUE3);
    expect(po.someByteArray).toEqual(new Uint8Array([1, 2, 255]));
    expect(po.someGvalue?.getInt()).toBe(11);
    expect(po.someDeprecatedInt).toBe(3);
});

test("PropertiesObject scalar properties round trip at their bounds", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    po.someBoolean = true;
    expect(po.someBoolean).toBe(true);
    po.someBoolean = false;
    expect(po.someBoolean).toBe(false);
    po.someChar = -128;
    expect(po.someChar).toBe(-128);
    po.someChar = 127;
    expect(po.someChar).toBe(127);
    po.someUchar = 255;
    expect(po.someUchar).toBe(255);
    po.someInt = 2 ** 31 - 1;
    expect(po.someInt).toBe(2 ** 31 - 1);
    po.someInt = -(2 ** 31);
    expect(po.someInt).toBe(-(2 ** 31));
    po.someUint = 2 ** 32 - 1;
    expect(po.someUint).toBe(2 ** 32 - 1);
    po.someLong = 2n ** 63n - 1n;
    expect(po.someLong).toBe(2n ** 63n - 1n);
    po.someLong = -(2n ** 63n);
    expect(po.someLong).toBe(-(2n ** 63n));
    po.someUlong = 2n ** 64n - 1n;
    expect(po.someUlong).toBe(2n ** 64n - 1n);
    po.someInt64 = 2n ** 63n - 1n;
    expect(po.someInt64).toBe(2n ** 63n - 1n);
    po.someUint64 = 2n ** 64n - 1n;
    expect(po.someUint64).toBe(2n ** 64n - 1n);
    po.someFloat = 3.4028234663852886e38;
    expect(po.someFloat).toBe(3.4028234663852886e38);
    po.someDouble = Number.MAX_VALUE;
    expect(po.someDouble).toBe(Number.MAX_VALUE);
    po.someDeprecatedInt = -7;
    expect(po.someDeprecatedInt).toBe(-7);
});

test("64-bit properties accept plain safe-integer numbers", () => {
    const po = new GIMarshallingTests.PropertiesObject({ someInt64: 41 });
    expect(po.someInt64).toBe(41n);
    po.someInt64 = 42;
    const exact: bigint = po.someInt64;
    expect(exact).toBe(42n);
    po.someUint64 = 43;
    expect(po.someUint64).toBe(43n);
    po.someLong = -44;
    expect(po.someLong).toBe(-44n);
    po.someUlong = 45;
    expect(po.someUlong).toBe(45n);
});

test("string strv boxed and byte array properties round trip", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    po.someString = "hello";
    expect(po.someString).toBe("hello");
    po.someStrv = ["a", "b", "c"];
    expect(po.someStrv).toEqual(["a", "b", "c"]);
    po.someStrv = null;
    expect(po.someStrv).toBeNull();
    expect(GObject.getProperty(po, "someStrv")).toBeNull();
    po.someStrv = [];
    expect(po.someStrv).toEqual([]);
    expect(GObject.getProperty(po, "someStrv")).toEqual([]);
    const boxed = GIMarshallingTests.BoxedStruct.returnv();
    boxed.long = 9n;
    po.someBoxedStruct = boxed;
    const boxedBack = po.someBoxedStruct;
    expect(boxedBack.long).toBe(9n);
    expect(boxedBack.string).toBe("hello");
    expect(boxedBack).not.toBe(boxed);
    po.someByteArray = new Uint8Array([0, 128, 255]);
    expect(po.someByteArray).toEqual(new Uint8Array([0, 128, 255]));
    po.someByteArray = null;
    expect(po.someByteArray).toBeNull();
    expect(GObject.getProperty(po, "someByteArray")).toBeNull();
    po.someByteArray = new Uint8Array();
    expect(po.someByteArray).toEqual(new Uint8Array());
    expect(GObject.getProperty(po, "someByteArray")).toEqual(new Uint8Array());
});

test("variant object gvalue enum and flags properties round trip, and the values they held are released", async () => {
    await expectReleased(() => {
        const po = new GIMarshallingTests.PropertiesObject({});
        const variant = GLib.Variant.newInt32(31);
        po.someVariant = variant;
        const readVariant = po.someVariant;
        expect(readVariant.getInt32()).toBe(31);
        const owned = new GObject.Object({});
        po.someObject = owned;
        expect(po.someObject).toBe(owned);
        const held = new GObject.Value();
        held.init(GObject.typeFromName("gchararray"));
        held.setString("held");
        po.someGvalue = held;
        expect(po.someGvalue.getString()).toBe("held");
        po.someEnum = GIMarshallingTests.GEnum.VALUE2;
        expect(po.someEnum).toBe(GIMarshallingTests.GEnum.VALUE2);
        po.someFlags = GIMarshallingTests.Flags.VALUE2 | GIMarshallingTests.Flags.VALUE3;
        expect(po.someFlags).toBe(6);

        return [po, variant, readVariant, owned, held];
    });
});

test("nullable properties accept null and clear their value", () => {
    const po = new GIMarshallingTests.PropertiesObject({
        someString: "s",
        someStrv: ["a"],
        someBoxedStruct: new GIMarshallingTests.BoxedStruct({ long: 1n }),
        someVariant: GLib.Variant.newString("v"),
        someObject: new GObject.Object({}),
    });

    po.someString = null;
    expect(po.someString).toBeNull();
    po.someStrv = null;
    expect(po.someStrv).toBeNull();
    po.someBoxedStruct = null;
    expect(po.someBoxedStruct).toBeNull();
    po.someVariant = null;
    expect(po.someVariant).toBeNull();
    po.someObject = null;
    expect(po.someObject).toBeNull();
    const held = intGvalue(1);
    po.someGvalue = held;
    expect(po.someGvalue.getInt()).toBe(1);
    po.someGvalue = null;
    expect(po.someGvalue).toBeNull();
});

const Holder = registerClass(
    class NativePropertyHolder extends GObject.Object {
        declare menu: Gio.MenuModel | null;
        declare model: Gio.ListModel | null;
        declare spec: GObject.ParamSpec | null;
    },
    {
        typeName: `GtkxNativePropertyHolder${String(process.pid)}`,
        properties: {
            menu: GObject.paramSpecObject("menu", null, null, Gio.MenuModel, GObject.ParamFlags.READWRITE),
            model: GObject.paramSpecObject("model", null, null, Gio.ListModel, GObject.ParamFlags.READWRITE),
            spec: GObject.paramSpecParam("spec", null, null, GObject.TYPE_PARAM, GObject.ParamFlags.READWRITE),
        },
    },
);

test("setProperty clears every property kind that holds null", () => {
    const po = new GIMarshallingTests.PropertiesObject({
        someString: "s",
        someStrv: ["a"],
        someBoxedStruct: new GIMarshallingTests.BoxedStruct({ long: 1n }),
        someVariant: GLib.Variant.newString("v"),
        someObject: new GObject.Object({}),
        someByteArray: new Uint8Array([1]),
        someGvalue: intGvalue(1),
    });

    const holder = new Holder({
        menu: new Gio.Menu(),
        model: Gio.ListStore.new(GObject.Object),
        spec: GObject.paramSpecBoolean("flag", null, null, false, GObject.ParamFlags.READWRITE),
    });

    for (const name of [
        "some-string",
        "some-strv",
        "some-boxed-struct",
        "some-variant",
        "some-object",
        "some-byte-array",
        "some-gvalue",
    ]) {
        po.setProperty(name, null);
    }

    for (const name of ["menu", "model", "spec"]) {
        holder.setProperty(name, null);
    }

    for (const value of [
        po.someString,
        po.someStrv,
        po.someBoxedStruct,
        po.someVariant,
        po.someObject,
        po.someByteArray,
        po.someGvalue,
        holder.menu,
        holder.model,
        holder.spec,
    ]) {
        expect(value).toBeNull();
    }
});

test("setProperty builds a value of the property's own type", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    const holder = new Holder({});
    const model = Gio.ListStore.new(GObject.Object);
    po.setProperty("some-double", 2);
    po.setProperty("some-enum", GIMarshallingTests.GEnum.VALUE3);
    po.setProperty("some-strv", ["a", "b"]);
    holder.setProperty("model", model);

    expect([po.someDouble, po.someEnum, po.someStrv, holder.model]).toEqual([
        2,
        GIMarshallingTests.GEnum.VALUE3,
        ["a", "b"],
        model,
    ]);
});

test("setProperty refuses a value the property's type cannot hold", () => {
    const po = new GIMarshallingTests.PropertiesObject({ someBoolean: true, someString: "s" });
    const menu = new Gio.Menu();
    const holder = new Holder({ menu });

    const writes: [GObject.Object, string, JsValue][] = [
        [po, "some-object", 42],
        [po, "some-int", new GObject.Object({})],
        [po, "some-boolean", "yes"],
        [po, "some-string", 5],
        [po, "some-variant", 3],
        [po, "some-boxed-struct", "x"],
        [po, "some-int", null],
        [holder, "menu", new Gio.SimpleAction({ name: "a" })],
        [holder, "model", new GObject.Object({})],
        [holder, "spec", new GObject.Object({})],
    ];

    for (const [object, name, value] of writes) {
        expect(() => {
            object.setProperty(name, value);
        }).toThrow(TypeError);
    }

    expect([po.someObject, po.someInt, po.someBoolean, po.someString, holder.menu]).toEqual([null, 0, true, "s", menu]);
});

test("setProperty converts a GObject.Value to the property's type or refuses it", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    const text = new GObject.Value();
    text.init(GObject.typeFromName("gchararray"));
    text.setString("x");
    po.setProperty("some-double", intGvalue(4));
    expect(po.someDouble).toBe(4);

    expect(() => {
        po.setProperty("some-int", text);
    }).toThrow(TypeError);

    expect(po.someInt).toBe(0);
});

test("object property writes refuse an instance of another type", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    const boxed = new GIMarshallingTests.BoxedStruct({ long: 1n });

    expect(() => {
        Reflect.set(po, "someObject", boxed);
    }).toThrow(TypeError);

    expect(() => {
        Reflect.construct(GIMarshallingTests.PropertiesObject, [{ someObject: boxed }]);
    }).toThrow(TypeError);

    expect(po.someObject).toBeNull();
});

test("notify fires for the changed property and disconnect stops it, and the param specs it transfers are released", async () => {
    await expectReleased(() => {
        const po = new GIMarshallingTests.PropertiesObject({});
        const seen: string[] = [];
        const specs: GObject.ParamSpec[] = [];

        const id = po.connect("notify::some-int", (pspec) => {
            specs.push(pspec);
            seen.push(pspec.getName());
        });

        expect(typeof id).toBe("bigint");
        po.someInt = 7;
        expect(seen).toEqual(["some-int"]);
        po.someString = "unrelated";
        expect(seen).toEqual(["some-int"]);
        po.someInt = 8;
        expect(seen).toEqual(["some-int", "some-int"]);
        GObject.signalHandlerDisconnect(po, id);
        po.someInt = 9;
        expect(seen).toEqual(["some-int", "some-int"]);
        expect(po.someInt).toBe(9);

        return [po, ...specs];
    });
});

test("readonly property reads its value and writes throw", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    expect(po.someReadonly).toBe(42);
    expect(GObject.getProperty(po, "someReadonly")).toBe(42);

    expect(() => {
        // @ts-expect-error someReadonly is read-only
        po.someReadonly = 5;
    }).toThrow();

    expect(() => {
        Reflect.apply(GObject.setProperty, undefined, [po, "someReadonly", 5]);
    }).toThrow();

    expect(po.someReadonly).toBe(42);
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();
    expect(ao.someReadonly).toBe(42);

    expect(() => {
        // @ts-expect-error someReadonly is read-only
        ao.someReadonly = 5;
    }).toThrow();
});

test("property writes reject wrong types", () => {
    const po = new GIMarshallingTests.PropertiesObject({});

    expect(() => {
        Reflect.apply(GObject.setProperty, undefined, [po, "someInt", "42"]);
    }).toThrow();

    expect(() => {
        Reflect.apply(GObject.getProperty, undefined, [po, "missing"]);
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not an int property value
        po.someInt = "42";
    }).toThrow();

    expect(() => {
        // @ts-expect-error a symbol is not an int property value
        po.someInt = Symbol("nope");
    }).toThrow();

    expect(() => {
        // @ts-expect-error a boolean is not an int property value
        po.someInt = true;
    }).toThrow();

    expect(() => {
        // @ts-expect-error a plain object is not a BoxedStruct
        po.someBoxedStruct = {};
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not an object property value
        po.someObject = "str";
    }).toThrow();

    expect(() => {
        // @ts-expect-error a function is not an object property value
        po.someObject = () => null;
    }).toThrow(TypeError);

    expect(() => {
        // @ts-expect-error a plain object is not a Variant
        po.someVariant = {};
    }).toThrow();

    expect(() => {
        // @ts-expect-error a number is not a strv element
        po.someStrv = ["a", 1];
    }).toThrow();

    expect(po.someInt).toBe(0);
});

test("property writes reject out-of-range integers", () => {
    const po = new GIMarshallingTests.PropertiesObject({});

    expect(() => {
        po.someInt = 2 ** 31;
    }).toThrow();

    expect(() => {
        po.someUint = -1;
    }).toThrow();

    expect(() => {
        po.someInt64 = 2n ** 63n;
    }).toThrow();

    expect(() => {
        po.someUint64 = -1n;
    }).toThrow();

    expect(() => {
        po.someUlong = -1n;
    }).toThrow();

    expect(po.someInt).toBe(0);
});

test.each([
    { name: "an enum value its type does not declare", key: "someEnum", value: 99 },
    { name: "flags outside its type's mask", key: "someFlags", value: 8 },
    { name: "NaN", key: "someDouble", value: Number.NaN },
    { name: "a number above its ParamSpec's maximum", key: "someDouble", value: Number.POSITIVE_INFINITY },
])("every write path rejects $name, which the property's ParamSpec rejects: $key", ({ key, value }) => {
    const po = new GIMarshallingTests.PropertiesObject({});
    const before: unknown = Reflect.get(po, key);

    const writes = [
        () => {
            Reflect.set(po, key, value);
        },
        () => {
            Reflect.apply(GObject.setProperty, undefined, [po, key, value]);
        },
        () => {
            po.setProperty(key, value);
        },
        () => {
            Reflect.construct(GIMarshallingTests.PropertiesObject, [{ [key]: value }]);
        },
    ];

    const criticals: string[] = [];

    const handler = GLib.logSetHandler(
        "GLib-GObject",
        GLib.LogLevelFlags.LEVEL_CRITICAL,
        (_domain, _level, message) => {
            criticals.push(message);
        },
    );

    try {
        for (const write of writes) {
            expect(write).toThrow(RangeError);
        }
    } finally {
        GLib.logRemoveHandler("GLib-GObject", handler);
    }

    expect(criticals).toEqual([]);
    expect(Reflect.get(po, key)).toEqual(before);
});

test("integer property writes reject fractional numbers", () => {
    const po = new GIMarshallingTests.PropertiesObject({});
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();

    expect(() => {
        po.someInt = 1.5;
    }).toThrow();

    expect(() => {
        po.someUchar = 0.5;
    }).toThrow();

    expect(() => {
        po.someInt64 = 2.5;
    }).toThrow();

    expect(() => {
        ao.someInt = 1.5;
    }).toThrow();

    expect(() => {
        ao.someUint = 2.5;
    }).toThrow();

    expect(po.someInt).toBe(0);
    expect(ao.someInt).toBe(0);
});

test.each([
    { name: "a fraction", props: { someInt: 1.5 } },
    { name: "a fraction", props: { someUint: 2.5 } },
    { name: "a fraction", props: { someUchar: 0.5 } },
    { name: "a fraction", props: { someLong: -1.5 } },
    { name: "a fraction", props: { someInt64: 2.5 } },
    { name: "a fraction", props: { someEnum: GIMarshallingTests.GEnum.VALUE2 + 0.5 } },
    { name: "a fraction", props: { someFlags: GIMarshallingTests.Flags.VALUE2 + 0.5 } },
    { name: "a number above its type's range", props: { someInt: 2 ** 31 } },
    { name: "a number above its type's range", props: { someChar: 128 } },
    { name: "a number above its type's range", props: { someUchar: 300 } },
    { name: "a number above its type's range", props: { someInt64: 2 ** 60 } },
    { name: "a number below its type's range", props: { someUint: -1 } },
    { name: "a number below its type's range", props: { someUlong: -1 } },
    { name: "a number below its type's range", props: { someUint64: -1 } },
    { name: "NaN", props: { someInt: Number.NaN } },
    { name: "Infinity", props: { someUint: Number.POSITIVE_INFINITY } },
])("construction rejects $name for an integer property, as a write does: $props", ({ props }) => {
    expect(() => Object.assign(new GIMarshallingTests.PropertiesObject({}), props)).toThrow(RangeError);
    expect(() => new GIMarshallingTests.PropertiesObject(props)).toThrow(RangeError);
});

test("constructFitted fits numbers a constructor given the same props object refuses", () => {
    const props = { someInt: -2.5, someUchar: 300, someUint64: -1 };
    const fitted = constructFitted(GIMarshallingTests.PropertiesObject, props);
    expect(fitted.someInt).toBe(-2);
    expect(fitted.someUchar).toBe(255);
    expect(fitted.someUint64).toBe(0n);
    expect(() => new GIMarshallingTests.PropertiesObject(props)).toThrow(RangeError);
});

test("construct-time property values reject wrong types", () => {
    // @ts-expect-error a string is not an int property value
    expect(() => new GIMarshallingTests.PropertiesObject({ someInt: "x" })).toThrow();
    // @ts-expect-error a plain object is not a BoxedStruct
    expect(() => new GIMarshallingTests.PropertiesObject({ someBoxedStruct: {} })).toThrow();
    // @ts-expect-error a string is not an object property value
    expect(() => new GIMarshallingTests.PropertiesObject({ someObject: "o" })).toThrow();
    // @ts-expect-error a function is not an object property value
    expect(() => new GIMarshallingTests.PropertiesObject({ someObject: () => null })).toThrow(TypeError);
    // @ts-expect-error a string is not an int property value
    expect(() => new Regress.TestObj({ int: "x" })).toThrow();
});

test("construction rejects keys that name no property", () => {
    const untitled = () => new Gio.Notification({ title: "Done" });
    expect(untitled).toThrow(TypeError);
    // @ts-expect-error someInteger is not a PropertiesObject property
    expect(() => new GIMarshallingTests.PropertiesObject({ someInteger: 1 })).toThrow(TypeError);
    expect(new GIMarshallingTests.PropertiesObject({ someInt: 3, someBoolean: true }).someInt).toBe(3);
});

test("construction refuses a missing property the library cannot construct without", () => {
    const Subclass = registerClass(class extends Gio.DBusObjectManagerServer {}, {
        typeName: `GtkxObjectManagerSubclass${String(process.pid)}`,
    });

    // @ts-expect-error the object path is required
    expect(() => new Gio.DBusObjectManagerServer()).toThrow(TypeError);
    // @ts-expect-error the object path is required
    expect(() => new Gio.DBusObjectManagerServer({ objectPath: undefined })).toThrow(TypeError);
    // @ts-expect-error the object path is required
    expect(() => new Subclass()).toThrow(TypeError);

    expect(new Gio.DBusObjectManagerServer({ objectPath: "/org/gtkx/Manager" }).getObjectPath()).toBe(
        "/org/gtkx/Manager",
    );

    expect(new Subclass({ objectPath: "/org/gtkx/Subclass" }).getObjectPath()).toBe("/org/gtkx/Subclass");
});

test("construction refuses a class whose instances only its library's functions create", () => {
    // @ts-expect-error InetAddress is abstract
    const InetAddress: new () => object = Gio.InetAddress;
    expect(() => new InetAddress()).toThrow(Error);
    expect(Gio.InetAddress.newLoopback(Gio.SocketFamily.IPV4).toString()).toBe("127.0.0.1");
});

test("construction refuses props that lack every alternative the library needs one of", () => {
    const Subclass = registerClass(class extends Gio.ThemedIcon {}, {
        typeName: `GtkxThemedIconSubclass${String(process.pid)}`,
    });

    // @ts-expect-error a name or names are required
    expect(() => new Gio.ThemedIcon()).toThrow(TypeError);
    // @ts-expect-error a name or names are required
    expect(() => new Gio.ThemedIcon({ name: null, names: null })).toThrow(TypeError);
    // @ts-expect-error a name or names are required
    expect(() => new Subclass({ useDefaultFallbacks: true })).toThrow(TypeError);
    expect(new Gio.ThemedIcon({ name: "edit-copy" }).getNames()?.[0]).toBe("edit-copy");
    expect(new Subclass({ name: null, names: ["edit-paste"] }).getNames()?.[0]).toBe("edit-paste");
});

test("construction refuses a class that crashes when released unless its library's functions create it", () => {
    // @ts-expect-error DBusMenuModel is abstract
    const DBusMenuModel: new () => object = Gio.DBusMenuModel;
    expect(() => new DBusMenuModel()).toThrow(Error);
});

test("construction refuses a class that only a subclass implementing its virtual functions can construct", async () => {
    const info = new Gio.FileInfo();
    info.setName("entry");
    const entries = [info];

    class Listing extends Gio.FileEnumerator {
        protected override vfuncNextFile(): Gio.FileInfo | null {
            return entries.shift() ?? null;
        }

        protected override vfuncCloseFn(): boolean {
            return true;
        }
    }

    const Subclass = registerClass(Listing, { typeName: `GtkxFileEnumeratorSubclass${String(process.pid)}` });
    // @ts-expect-error FileEnumerator is abstract
    const FileEnumerator: new () => object = Gio.FileEnumerator;
    // @ts-expect-error FileIOStream is abstract
    const FileIOStream: new () => object = Gio.FileIOStream;
    expect(() => new FileEnumerator()).toThrow(Error);
    expect(() => new FileIOStream()).toThrow(Error);

    await expectReleased(() => {
        const enumerator = new Subclass();
        expect(enumerator.nextFile(null)?.getName()).toBe("entry");
        expect(enumerator.nextFile(null)).toBeNull();

        return [enumerator];
    });
});

test("construction refuses a class its library's functions initialize, but not a registered subclass", async () => {
    const typeName = `GtkxSocketSubclass${String(process.pid)}`;
    const Subclass = registerClass(class extends Gio.Socket {}, { typeName });
    // @ts-expect-error Socket is abstract
    const Socket: new () => object = Gio.Socket;
    expect(() => new Socket()).toThrow(Error);

    await expectReleased(() => {
        const socket = new Subclass({
            family: Gio.SocketFamily.IPV4,
            type: Gio.SocketType.DATAGRAM,
            protocol: Gio.SocketProtocol.DEFAULT,
        });

        expect(socket.init(null)).toBe(true);
        expect([socket.getFamily(), socket.getSocketType()]).toEqual([Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM]);

        return [socket];
    });
});

test("construction of a registered subclass refuses a missing property an initialized class needs", () => {
    const typeName = `GtkxObjectManagerClientSubclass${String(process.pid)}`;
    const Subclass = registerClass(class extends Gio.DBusObjectManagerClient {}, { typeName });
    // @ts-expect-error the object path is required
    expect(() => new Subclass()).toThrow(TypeError);
    expect(new Subclass({ objectPath: "/org/gtkx/Client" }).objectPath).toBe("/org/gtkx/Client");
});

test("PropertiesAccessorsObject accessor methods round trip scalar properties", () => {
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();
    ao.setBoolean(true);
    expect(ao.getBoolean()).toBe(true);
    ao.setChar(-12);
    expect(ao.getChar()).toBe(-12);
    ao.setUchar(200);
    expect(ao.getUchar()).toBe(200);
    ao.setInt(-42);
    expect(ao.getInt()).toBe(-42);
    ao.setUint(4_000_000_000);
    expect(ao.getUint()).toBe(4_000_000_000);
    ao.setLong(-5n);
    expect(ao.getLong()).toBe(-5n);
    ao.setUlong(12n);
    expect(ao.getUlong()).toBe(12n);
    ao.setInt64(-(2n ** 62n));
    expect(ao.getInt64()).toBe(-(2n ** 62n));
    ao.setUint64(2n ** 63n);
    expect(ao.getUint64()).toBe(2n ** 63n);
    ao.setFloat(0.5);
    expect(ao.getFloat()).toBe(0.5);
    ao.setDouble(1.25);
    expect(ao.getDouble()).toBe(1.25);
    ao.setString("via method");
    expect(ao.getString()).toBe("via method");
    ao.setStrv(["m", "n"]);
    expect(ao.getStrv()).toEqual(["m", "n"]);
    ao.setEnum(GIMarshallingTests.GEnum.VALUE3);
    expect(ao.getEnum()).toBe(GIMarshallingTests.GEnum.VALUE3);
    ao.setFlags(GIMarshallingTests.Flags.VALUE3);
    expect(ao.getFlags()).toBe(GIMarshallingTests.Flags.VALUE3);
    ao.setDeprecatedInt(4);
    expect(ao.getDeprecatedInt()).toBe(4);
    expect(ao.getReadonly()).toBe(42);
});

test("PropertiesAccessorsObject accessor methods round trip boxed container and object properties", () => {
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();
    ao.setBoxedGlist([-1, 0, 1, 2]);
    expect(ao.getBoxedGlist()).toEqual([-1, 0, 1, 2]);
    ao.setByteArray(new Uint8Array([9, 8]));
    expect(ao.getByteArray()).toEqual(new Uint8Array([9, 8]));

    ao.setHashTable(
        new Map([
            [3, "three"],
            [-4, "minus four"],
        ]),
    );

    expect(ao.getHashTable()).toEqual(
        new Map([
            [3, "three"],
            [-4, "minus four"],
        ]),
    );

    ao.setBoxedStruct(new GIMarshallingTests.BoxedStruct({ long: 77n }));
    expect(ao.getBoxedStruct().long).toBe(77n);
    ao.setVariant(GLib.Variant.newInt32(31));
    expect(ao.getVariant().getInt32()).toBe(31);
    const owned = new GObject.Object({});
    ao.setObject(owned);
    expect(ao.getObject()).toBe(owned);
    const held = new GObject.Value();
    held.init(GObject.typeFromName("gchararray"));
    held.setString("boxed value");
    ao.setGvalue(held);
    expect(ao.getGvalue()).toBe("boxed value");
    expect(ao.someGvalue?.getString()).toBe("boxed value");
    ao.someHashTable = null;
    expect(ao.someHashTable).toBeNull();
});

test("PropertiesAccessorsObject property accessors set values and notify", () => {
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();
    const seen: string[] = [];

    const id = ao.connect("notify::some-int", (pspec) => {
        seen.push(pspec.getName());
    });

    ao.someInt = 3;
    expect(ao.someInt).toBe(3);
    expect(ao.getInt()).toBe(3);
    ao.setInt(4);
    expect(ao.someInt).toBe(4);
    expect(seen).toEqual(["some-int", "some-int"]);
    GObject.signalHandlerDisconnect(ao, id);
});

test("PropertiesAccessorsObject nullable properties accept null where their setters do not", () => {
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();
    ao.someString = "set";
    ao.someString = null;
    expect(ao.someString).toBeNull();
});

test("a property write runs the declaring class's setter rather than a subclass method of the same name", () => {
    class Inverting extends Regress.TestWi8021x {
        override setTestbool(v: boolean): void {
            super.setTestbool(!v);
        }
    }

    const Registered = registerClass(Inverting, { typeName: `GtkxInvertingAccessors${String(process.pid)}` });
    const object = new Registered();
    object.testbool = true;
    expect(object.testbool).toBe(true);
    object.setTestbool(true);
    expect(object.testbool).toBe(false);
});

test("PropertiesAccessorsObject accessor methods reject invalid values", () => {
    const ao = GIMarshallingTests.PropertiesAccessorsObject.new();

    expect(() => {
        ao.setInt(1.5);
    }).toThrow();

    expect(() => {
        ao.setInt(2 ** 31);
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not an int
        ao.setInt("5");
    }).toThrow();

    expect(() => {
        // @ts-expect-error a symbol is not an int
        ao.setInt(Symbol("nope"));
    }).toThrow();

    expect(() => {
        ao.setUint(-1);
    }).toThrow();

    expect(() => {
        ao.setChar(128);
    }).toThrow();

    expect(() => {
        ao.setUchar(256);
    }).toThrow();

    expect(() => {
        // @ts-expect-error a number is not a string
        ao.setString(5);
    }).toThrow();

    expect(() => {
        // @ts-expect-error 999 is not a GEnum member
        ao.setEnum(999);
    }).toThrow();

    expect(() => {
        // @ts-expect-error -1 is not a Flags member
        ao.setFlags(-1);
    }).toThrow();

    expect(ao.getInt()).toBe(0);
});

test("TestObj properties are set at construct time", () => {
    const bare = new GObject.Object({});

    const obj = new Regress.TestObj({
        string: "hello",
        int: 42,
        float: 3.5,
        double: 2.5,
        unichar: 0x10_ff_ff,
        bare,
    });

    expect(obj.string).toBe("hello");
    expect(obj.getString()).toBe("hello");
    expect(obj.int).toBe(42);
    expect(obj.float).toBe(3.5);
    expect(obj.double).toBe(2.5);
    expect(obj.unichar).toBe(0x10_ff_ff);
    expect(obj.bare).toBe(bare);
});

test("TestObj object boxed and byte array properties round trip", () => {
    const obj = new Regress.TestObj({});
    const bare = new GObject.Object({});
    obj.bare = bare;
    expect(obj.bare).toBe(bare);
    obj.bare = null;
    expect(obj.bare).toBeNull();
    const boxed = Regress.TestBoxed.new();
    boxed.someInt8 = 42;
    obj.boxed = boxed;
    const boxedBack = obj.boxed;
    expect(boxedBack.someInt8).toBe(42);
    expect(boxedBack).not.toBe(boxed);
    obj.byteArray = new Uint8Array([1, 2, 3]);
    expect(obj.byteArray).toEqual(new Uint8Array([1, 2, 3]));
});

test("TestObj gtype and unichar properties round trip", () => {
    const obj = new Regress.TestObj({});
    expect(obj.gtype).toBe(0n);
    obj.gtype = GObject.typeFromName("GObject");
    expect(GObject.typeName(obj.gtype)).toBe("GObject");
    expect(obj.unichar).toBe(0);
    obj.unichar = 0x26_65;
    expect(obj.unichar).toBe(0x26_65);
    obj.unichar = 0x10_ff_ff;
    expect(obj.unichar).toBe(0x10_ff_ff);
});

test("TestObj write-only property resets int and reads as undefined", () => {
    const obj = new Regress.TestObj({ int: 47 });
    expect(obj.int).toBe(47);
    expect(obj.writeOnly).toBeUndefined();
    GObject.setProperty(obj, "writeOnly", true);
    expect(obj.int).toBe(0);

    expect(() => {
        Reflect.apply(GObject.getProperty, undefined, [obj, "writeOnly"]);
    }).toThrow();
});

test("TestObj name-conflict property remains available through the property helpers", () => {
    const obj = new Regress.TestObj({ nameConflict: 7 });
    obj.nameConflict();
    expect(GObject.getProperty(obj, "nameConflict")).toBe(7);
    GObject.setProperty(obj, "nameConflict", 9);
    expect(GObject.getProperty(obj, "nameConflict")).toBe(9);
    const defaulted = new Regress.TestObj({});
    expect(GObject.getProperty(defaulted, "nameConflict")).toBe(42);
});

test("TestObj string property notifies and matches its accessor methods", () => {
    const obj = new Regress.TestObj({});
    const seen: string[] = [];

    const id = obj.connect("notify::string", (pspec) => {
        seen.push(pspec.getName());
    });

    obj.string = "abc";
    expect(obj.string).toBe("abc");
    expect(obj.getString()).toBe("abc");
    expect(seen).toEqual(["string"]);
    obj.setString("def");
    expect(obj.string).toBe("def");
    expect(seen).toEqual(["string", "def" === obj.string ? "string" : "missing"]);
    GObject.signalHandlerDisconnect(obj, id);
});

test("TestObj property writes reject wrong types", () => {
    const obj = new Regress.TestObj({});

    expect(() => {
        // @ts-expect-error a string is not an int property value
        obj.int = "x";
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not an object property value
        obj.bare = "x";
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not a float property value
        obj.float = "x";
    }).toThrow();

    expect(obj.int).toBe(0);
});

test("bindPropertyFull passes values through GJS-style transforms in both directions", () => {
    const source = new GIMarshallingTests.PropertiesObject({ someInt: 3 });
    const target = new GIMarshallingTests.PropertiesObject({});

    const binding = source.bindPropertyFull(
        "some-int",
        target,
        "some-string",
        GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.BIDIRECTIONAL,
        (_binding, value) => {
            expectTypeOf(value).toEqualTypeOf<number>();

            return [true, `#${value}`];
        },
        (_binding, text) => {
            expectTypeOf(text).toEqualTypeOf<string | null>();

            return text?.startsWith("#") === true ? [true, Number(text.slice(1))] : [false, null];
        },
    );

    expect(target.someString).toBe("#3");
    source.someInt = 5;
    expect(target.someString).toBe("#5");
    target.someString = "#9";
    expect(source.someInt).toBe(9);
    target.someString = "nine";
    expect(source.someInt).toBe(9);
    binding.unbind();
});

test("bindPropertyFull and BindingGroup.bindFull convert by default when a transform is null", () => {
    const source = new GIMarshallingTests.PropertiesObject({ someBoolean: true, someInt: 4 });
    const target = new GIMarshallingTests.PropertiesObject({});

    const binding = source.bindPropertyFull(
        "some-boolean",
        target,
        "some-boolean",
        GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.INVERT_BOOLEAN,
        null,
        null,
    );

    expect(target.someBoolean).toBe(false);
    const group = new GObject.BindingGroup();
    group.bindFull("some-int", target, "some-double", GObject.BindingFlags.DEFAULT, null, null);

    group.bindFull("some-int", target, "some-string", GObject.BindingFlags.DEFAULT, (_binding, value: number) => [
        true,
        `${value * 2}`,
    ]);

    group.setSource(source);
    expect(target.someDouble).toBe(4);
    expect(target.someString).toBe("8");
    source.someInt = 6;
    expect(target.someString).toBe("12");
    group.setSource(null);
    binding.unbind();
});

test("bindPropertyFull still runs a GObject.Closure with the native transform arguments", () => {
    const source = new GIMarshallingTests.PropertiesObject({ someInt: 7 });
    const target = new GIMarshallingTests.PropertiesObject({});

    const closure = wrapHandle(
        toClosure((_binding: GObject.Binding, from: GObject.Value, to: GObject.Value) => {
            to.setString(`closure ${from.getInt()}`);

            return true;
        }),
        GObject.Closure,
    );

    const binding = source.bindPropertyFull(
        "some-int",
        target,
        "some-string",
        GObject.BindingFlags.SYNC_CREATE,
        closure,
        null,
    );

    expect(target.someString).toBe("closure 7");
    binding.unbind();
});

test("the GObject.Value arguments a GObject.Closure receives are valid only while it runs", () => {
    const source = new GIMarshallingTests.PropertiesObject({ someInt: 7 });
    const target = new GIMarshallingTests.PropertiesObject({});
    const kept: GObject.Value[] = [];

    const closure = wrapHandle(
        toClosure((_binding: GObject.Binding, from: GObject.Value, to: GObject.Value) => {
            kept.push(from, to);
            to.setString(`closure ${from.getInt()}`);

            return true;
        }),
        GObject.Closure,
    );

    const binding = source.bindPropertyFull(
        "some-int",
        target,
        "some-string",
        GObject.BindingFlags.SYNC_CREATE,
        closure,
        null,
    );

    binding.unbind();
    expect(target.someString).toBe("closure 7");
    expect(kept).toHaveLength(2);

    for (const value of kept) {
        expect(() => value.getInt()).toThrow();
    }
});
