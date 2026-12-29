import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import {
    alloc,
    bindFunction,
    bindCall,
    compileDescriptor,
    getType,
    getTypeClass,
    newObject,
    openLibrary,
    registerClass as registerNativeClass,
    resolveSymbol,
} from "@gtkx/native";
import { getClassType, getInstanceType, registerClass, typeFromName, withSignals } from "@gtkx/runtime";
import { fromValue, getHandle, resolveType } from "@gtkx/runtime/internal";
import { assert, expect, test } from "vitest";

const unregisteredType = 0x1000_0000n;
const suffix = String(process.pid);

test("generated calls and GValues throw for a GType that is not a registered type", () => {
    const typeValue = new GObject.Value();
    typeValue.init(GObject.TYPE_GTYPE);
    const obj = new Regress.TestObj();
    expect(() => GObject.typeName(unregisteredType)).toThrow();
    expect(() => GIMarshallingTests.gtypeInout(unregisteredType)).toThrow();
    expect(() => Regress.testArrayGtypeIn([GObject.Object, unregisteredType])).toThrow();
    expect(() => new GObject.Value().init(unregisteredType)).toThrow();
    expect(() => typeValue.setGtype(unregisteredType)).toThrow();

    expect(() => {
        obj.gtype = unregisteredType;
    }).toThrow();

    expect(obj.gtype).toBe(0n);
});

test("native type entry points throw for a GType that is not a registered type", () => {
    const obj = new Regress.TestObj();

    const isFloating = bindFunction(
        [
            compileDescriptor({
                kind: "object",
                ownership: "borrowed",
                isCallScoped: false,
                typeResolver: () => unregisteredType,
            }),
        ],
        compileDescriptor({ kind: "int32" }),
        "g_object_is_floating",
        { argOrder: [0] },
    );

    const isFloatingSymbol = resolveSymbol(openLibrary("libgobject-2.0.so.0"), "g_object_is_floating", false);
    assert(isFloatingSymbol);
    const options = { vfuncs: [], interfaces: [], flags: 0 };
    expect(() => getTypeClass(unregisteredType)).toThrow();
    expect(() => alloc(24, unregisteredType)).toThrow();
    expect(() => getType(getHandle(obj), unregisteredType)).toThrow();
    expect(() => newObject(unregisteredType, [], [], {}, () => undefined)).toThrow();
    expect(() => registerNativeClass(`GtkxUnregisteredParent${suffix}`, unregisteredType, options)).toThrow();

    expect(() =>
        registerNativeClass(`GtkxUnregisteredInterface${suffix}`, getClassType(GObject.Object), {
            ...options,
            interfaces: [{ type: unregisteredType, vfuncs: [] }],
        }),
    ).toThrow();

    expect(() => bindCall(isFloating, isFloatingSymbol)(undefined, undefined, getHandle(obj))).toThrow();
});

test("registered classes throw for a parent, an interface or a signal type that is not a registered type", () => {
    class Unregistered extends GObject.Object {}
    Object.defineProperty(Unregistered.prototype, "__type__", { value: unregisteredType });
    class Child extends Unregistered {}

    class UnregisteredInterface {
        declare static __impl__: (impl: object) => object;
    }

    Object.defineProperty(UnregisteredInterface.prototype, "__type__", { value: unregisteredType });
    expect(() => registerClass(Child, { typeName: `GtkxUnregisteredChild${suffix}` })).toThrow();

    expect(() =>
        registerClass(class extends GObject.Object {}, {
            typeName: `GtkxUnregisteredImplementer${suffix}`,
            implements: [UnregisteredInterface],
        }),
    ).toThrow();

    expect(() =>
        registerClass(class extends withSignals(GObject.Object, { carry: { paramTypes: [unregisteredType] } }) {}, {
            typeName: `GtkxUnregisteredSignal${suffix}`,
        }),
    ).toThrow();
});

test("a GType a JavaScript callback returns must name a registered type", () => {
    class UnregisteredItems extends GObject.Object implements Gio.ListModelImpl {
        vfuncGetItemType(): bigint {
            return unregisteredType;
        }

        vfuncGetNItems(): number {
            return 0;
        }

        vfuncGetItem(): GObject.Object | null {
            return null;
        }
    }

    const Items = registerClass(UnregisteredItems, {
        typeName: `GtkxUnregisteredItems${suffix}`,
        implements: [Gio.ListModel],
    });

    const model = new Items();
    expect(() => model.getItemType()).toThrow();
});

test("every GType GTKX returns is accepted back, including one registered after the last check", () => {
    const Registered = registerClass(class extends GObject.Object {}, { typeName: `GtkxHandedOutType${suffix}` });
    const typeValue = new GObject.Value();
    typeValue.init(GObject.TYPE_GTYPE);
    typeValue.setGtype(Regress.TestSubObj);
    const pspec = GObject.paramSpecObject("item", null, null, Regress.TestObj, GObject.ParamFlags.READWRITE);

    const handedOut = {
        classType: getClassType(Regress.TestObj),
        runtimeName: typeFromName("RegressTestObj"),
        generatedName: GObject.typeFromName("RegressTestObj"),
        getter: resolveType("libgobject-2.0.so.0", "g_binding_get_type"),
        registered: getClassType(Registered),
        instance: getInstanceType(new Regress.TestSubObj()),
        parent: GObject.typeParent(Regress.TestSubObj),
        output: GIMarshallingTests.gtypeStringOut(),
        valueField: pspec.valueType,
        gvalue: typeValue.getGtype(),
    };

    expect(Object.values(handedOut).map((type) => GObject.typeName(type))).toEqual([
        "RegressTestObj",
        "RegressTestObj",
        "RegressTestObj",
        "GBinding",
        `GtkxHandedOutType${suffix}`,
        "RegressTestSubObj",
        "RegressTestObj",
        "gchararray",
        "RegressTestObj",
        "RegressTestSubObj",
    ]);

    expect(GObject.typeChildren(Regress.TestObj).map((type) => GObject.typeName(type))).toContain("RegressTestSubObj");
    expect(GObject.typeInterfaces(Gio.ListStore).map((type) => GObject.typeName(type))).toContain("GListModel");
    expect(GObject.typeName(getClassType(Regress.TestObj) | 1n)).toBe("RegressTestObj");
    expect(GObject.typeName(GObject.TYPE_INVALID)).toBeNull();
});

test("GTypes read from a signal's parameters and from a GValue are accepted back", () => {
    const obj = new Regress.TestObj();
    const received: GObject.Object[] = [];

    const handlerId = obj.connect("sig-with-obj", (argument) => {
        received.push(argument);
    });

    const value = new GObject.Value();
    value.init(Regress.TestObj);
    value.setObject(obj);
    obj.emit("sig-with-obj", obj);
    obj.disconnect(handlerId);
    expect(received).toEqual([obj]);
    expect(fromValue(getHandle(value))).toBe(obj);
});

test("a signal query describes the signal its ID names", () => {
    const signal = GObject.signalLookup("notify", GObject.Object);
    const query = GObject.signalQuery(signal);

    expect([query.signalId, query.signalName, query.itype, query.nParams]).toEqual([
        signal,
        "notify",
        getClassType(GObject.Object),
        1,
    ]);
});

test("a type query describes the name and sizes of a type", () => {
    const query = GObject.typeQuery(Regress.TestObj);

    expect([query.type, query.typeName, query.classSize > 0, query.instanceSize > 0]).toEqual([
        getClassType(Regress.TestObj),
        "RegressTestObj",
        true,
        true,
    ]);
});
