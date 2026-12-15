import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";

import * as Gio from "@gtkx/gi/gio";

import * as GObject from "@gtkx/gi/gobject";

import * as Regress from "@gtkx/gi/regress";

import { ClosureMarshalError, registerClass, ValueMarshalError } from "@gtkx/runtime";

import { expect, test } from "vitest";

test("marshalling objects construct with their int property", () => {
    const built = GIMarshallingTests.Object.new(42);
    expect(built.int).toBe(42);
    expect(built instanceof GIMarshallingTests.Object).toBeTruthy();
    built.method();

    const fromProps = new GIMarshallingTests.Object({ int: 42 });
    expect(fromProps.int).toBe(42);
    fromProps.method();

    const fresh = new GIMarshallingTests.Object({});
    expect(fresh.int).toBe(0);
    fresh.overriddenMethod();

    GIMarshallingTests.Object.staticMethod();
});

test("object methods marshal scalars and arrays through the instance", () => {
    const obj = GIMarshallingTests.Object.new(0);
    obj.methodWithDefaultImplementation(42);
    expect(obj.int).toBe(42);

    obj.methodArrayIn([-1, 0, 1, 2]);
    expect(obj.methodArrayOut()).toEqual([-1, 0, 1, 2]);
    expect(obj.methodArrayReturn()).toEqual([-1, 0, 1, 2]);

    obj.int = 7;
    expect(obj.int).toBe(7);
});

test("transfer none returns the same instance and transfer full returns fresh ones", () => {
    const noneFirst = GIMarshallingTests.Object.noneReturn();
    const noneSecond = GIMarshallingTests.Object.noneReturn();
    expect(noneFirst).toBe(noneSecond);
    expect(noneFirst.int).toBe(0);

    const outFirst = GIMarshallingTests.Object.noneOut();
    const outSecond = GIMarshallingTests.Object.noneOut();
    expect(outFirst).toBe(outSecond);
    expect(outFirst.int).toBe(0);
    expect(outFirst).not.toBe(noneFirst);

    const fullFirst = GIMarshallingTests.Object.fullReturn();
    const fullSecond = GIMarshallingTests.Object.fullReturn();
    expect(fullFirst).not.toBe(fullSecond);
    expect(fullFirst.int).toBe(0);
    expect(fullSecond.int).toBe(0);

    expect(GIMarshallingTests.Object.fullOut()).not.toBe(GIMarshallingTests.Object.fullOut());

    GIMarshallingTests.Object.new(42).noneIn();

    expect(GIMarshallingTests.Object.noneOutUninitialized()).toEqual([false, null]);
    expect(GIMarshallingTests.Object.fullOutUninitialized()).toEqual([false, null]);
});

test("subclass instances pass wherever the parent type is expected", () => {
    const sub = new GIMarshallingTests.SubObject({});
    expect(sub instanceof GIMarshallingTests.SubObject).toBeTruthy();
    expect(sub instanceof GIMarshallingTests.Object).toBeTruthy();
    sub.subMethod();
    sub.overwrittenMethod();
    sub.overriddenMethod();
    sub.int = 42;
    sub.method();
    sub.noneIn();

    const subSub = new GIMarshallingTests.SubSubObject({});
    expect(subSub instanceof GIMarshallingTests.SubObject).toBeTruthy();
    expect(subSub instanceof GIMarshallingTests.Object).toBeTruthy();
    subSub.subMethod();
    subSub.methodWithDefaultImplementation(42);
    expect(subSub.int).toBe(42);
    subSub.method();
});

test("objects construct through each constructor", () => {
    const fromProps = new Regress.TestObj({ int: 42, string: "hello" });
    expect(fromProps.int).toBe(42);
    expect(fromProps.string).toBe("hello");
    expect(fromProps instanceof Regress.TestObj).toBeTruthy();
    expect(fromProps instanceof GObject.Object).toBeTruthy();

    const fromNew = Regress.TestObj.new(fromProps);
    expect(fromNew instanceof Regress.TestObj).toBeTruthy();
    expect(fromNew).not.toBe(fromProps);
    expect(fromNew.int).toBe(0);

    const fromFile = Regress.TestObj.newFromFile("/anything");
    expect(fromFile instanceof Regress.TestObj).toBeTruthy();
    expect(fromFile).not.toBe(fromNew);
});

test("object instance and static methods return their documented values", () => {
    const obj = new Regress.TestObj({});
    expect(obj.instanceMethod()).toBe(-1);
    expect(Regress.TestObj.staticMethod(7)).toBe(7);

    obj.setString("data");
    expect(obj.getString()).toBe("data");
    expect(obj.string).toBe("data");

    obj.instanceMethodFull();
    expect(obj.instanceMethod()).toBe(-1);
});

test("torture signatures return every out value", () => {
    const obj = new Regress.TestObj({});
    expect(obj.tortureSignature0(42, "foo", 7)).toEqual([42, 84, 10]);
    expect(obj.tortureSignature1(42, "foo", 6)).toEqual([true, 42, 84, 9]);
});

test("floating references are sunk on construction and on return", () => {
    const floating = Regress.TestFloating.new();
    expect(floating instanceof Regress.TestFloating).toBeTruthy();
    expect(floating instanceof GObject.InitiallyUnowned).toBeTruthy();
    expect(floating.isFloating()).toBe(false);

    const fromProps = new Regress.TestFloating({});
    expect(fromProps instanceof Regress.TestFloating).toBeTruthy();
    expect(fromProps).not.toBe(floating);
    expect(fromProps.isFloating()).toBe(false);
});

test("a list store hands back the identical wrapper it was given", () => {
    const store = Gio.ListStore.new(Regress.TestObj);
    const item = new Regress.TestObj({ int: 5 });
    store.append(item);
    expect(store.getItem(0)).toBe(item);
    expect(store.getItem(0)).toBe(store.getItem(0));
    expect((store.getItem(0) as Regress.TestObj).int).toBe(5);
});

test("object arguments reject values of the wrong type", () => {
    expect(() => {
        // @ts-expect-error a plain object is not a TestObj
        Regress.funcObjNullIn({});
    }).toThrow();
    expect(() => {
        // @ts-expect-error a string is not a TestObj
        Regress.funcObjNullIn("nope");
    }).toThrow();
    expect(() => {
        // @ts-expect-error a symbol is not a TestObj
        Regress.funcObjNullIn(Symbol("nope"));
    }).toThrow();
    // @ts-expect-error the constructor argument is not nullable
    expect(() => Regress.TestObj.new(null)).toThrow();
    expect(() => GIMarshallingTests.Object.new(1.5)).toThrow();
    // @ts-expect-error the int property takes a number, not a string
    expect(() => new GIMarshallingTests.Object({ int: "nope" })).toThrow();
});

test("an object argument of another class throws a TypeError", () => {
    const other = GIMarshallingTests.Object.new(0);
    const boxed = new GIMarshallingTests.BoxedStruct({ long: 1n });
    const obj = new Regress.TestObj({});

    expect(() => {
        Reflect.apply(Regress.funcObjNullIn, undefined, [other]);
    }).toThrow(TypeError);
    expect(() => {
        Reflect.apply(Regress.TestObj.new, undefined, [other]);
    }).toThrow(TypeError);
    expect(() => Regress.TestObj.prototype.instanceMethod.call(other)).toThrow(TypeError);
    expect(() => {
        Reflect.apply(Regress.funcObjNullIn, undefined, [boxed]);
    }).toThrow(TypeError);
    expect(() => {
        Reflect.set(obj, "bare", boxed);
    }).toThrow(TypeError);
    expect(obj.bare).toBeNull();
});

test("an object of another class throws a TypeError naming the function and the parameter", () => {
    const other = GIMarshallingTests.Object.new(0);
    const boxed = new GIMarshallingTests.BoxedStruct({ long: 1n });
    const calls: [(...inputs: never[]) => unknown, unknown[], string][] = [
        [Regress.funcObjNullIn, [other], 'regress_func_obj_null_in: argument "obj"'],
        [Regress.TestObj.new, [other], 'regress_test_obj_new: argument "obj"'],
        [Regress.funcObjNullIn, [boxed], 'regress_func_obj_null_in: argument "obj"'],
        [Regress.TestObj.prototype.instanceMethod.bind(other), [], "regress_test_obj_instance_method: argument 1"],
    ];

    for (const [fn, args, label] of calls) {
        const call = (): void => {
            Reflect.apply(fn, undefined, args);
        };
        expect(call).toThrow(TypeError);
        expect(call).toThrow(label);
    }
});

test("an object argument of the wrong type throws a TypeError naming the function and the parameter", () => {
    const obj = new Regress.TestObj({});
    const value = new GObject.Value();
    value.init(GObject.Object);
    const store = Gio.ListStore.new(GObject.Object);
    const calls: [(...inputs: never[]) => unknown, unknown[], string][] = [
        [Regress.TestObj.new, [5], 'regress_test_obj_new: argument "obj"'],
        [Regress.FooObject.aGlobalMethod, [{}], 'regress_foo_object_a_global_method: argument "obj"'],
        [obj.setBare.bind(obj), [5], 'regress_test_obj_set_bare: argument "bare"'],
        [Regress.funcObjNullIn, [{}], 'regress_func_obj_null_in: argument "obj"'],
        [value.setObject.bind(value), [5], 'g_value_set_object: argument "vObject"'],
        [store.splice.bind(store), [0, 0, [5]], 'g_list_store_splice: argument "additions"'],
        [store.splice.bind(store), [0, 0, [null]], 'g_list_store_splice: argument "additions"'],
        [store.splice.bind(store), [0, 0, 5], 'g_list_store_splice: argument "additions"'],
    ];

    for (const [fn, args, label] of calls) {
        const call = (): void => {
            Reflect.apply(fn, undefined, args);
        };
        expect(call).toThrow(TypeError);
        expect(call).toThrow(label);
    }
    expect(obj.bare).toBeNull();
    expect(store.getNItems()).toBe(0);
});

test("a wrong value, closure or parent virtual function argument throws an error of its own class naming the function and the parameter", async () => {
    class Chained extends GIMarshallingTests.Object {
        chainUps(): [(...inputs: never[]) => unknown, unknown[], new () => Error, string][] {
            return [
                [
                    super.vfuncMethodWithDefaultImplementation.bind(this),
                    ["x"],
                    TypeError,
                    "ObjectClass.method_with_default_implementation: argument 2",
                ],
                [
                    super.vfuncVfuncInObjectTransferNone.bind(this),
                    [5],
                    TypeError,
                    "ObjectClass.vfunc_in_object_transfer_none: argument 2",
                ],
            ];
        }
    }
    const Registered = registerClass(Chained, { typeName: `GtkxChainedLabels${String(process.pid)}` });
    const instance = new GObject.Object({});
    const values = GObject.ValueArray.new(0);
    const boxed = new GObject.Value();
    boxed.init(GIMarshallingTests.BoxedStruct);
    const group = GObject.SignalGroup.new(GObject.Object);
    const calls: [(...inputs: never[]) => unknown, unknown[], new () => Error, string][] = [
        [Regress.testIntValueArg, [Symbol("v")], ValueMarshalError, 'regress_test_int_value_arg: argument "v"'],
        [
            GIMarshallingTests.gvalueFlatArray,
            [[1, Symbol("v")]],
            ValueMarshalError,
            'gi_marshalling_tests_gvalue_flat_array: argument "values"',
        ],
        [values.append.bind(values), [Symbol("v")], ValueMarshalError, 'g_value_array_append: argument "value"'],
        [boxed.setBoxed.bind(boxed), [5], ValueMarshalError, 'g_value_set_boxed: argument "vBoxed"'],
        [
            GObject.signalConnectClosure,
            [instance, "notify", 5, false],
            ClosureMarshalError,
            'g_signal_connect_closure: argument "closure"',
        ],
        [
            group.connectClosure.bind(group),
            ["notify", 5, false],
            ClosureMarshalError,
            'g_signal_group_connect_closure: argument "closure"',
        ],
        ...new Registered({}).chainUps(),
    ];

    for (const [fn, args, ErrorClass, label] of calls) {
        const call = async (): Promise<void> => {
            await Reflect.apply(fn, undefined, args);
        };
        await expect(call()).rejects.toThrow(ErrorClass);
        await expect(call()).rejects.toThrow(label);
    }
});

test("a method called without its instance throws a TypeError naming the function before reaching C", () => {
    const calls: [() => unknown, string][] = [
        [() => Regress.TestObj.prototype.setBare.call(undefined, null), "regress_test_obj_set_bare: argument 1"],
        [() => Regress.TestObj.prototype.setBare.call(null, null), "regress_test_obj_set_bare: argument 1"],
        [() => Regress.TestObj.prototype.setBare.call({}, null), "regress_test_obj_set_bare: argument 1"],
        [() => GObject.Value.prototype.setObject.call(undefined, null), "g_value_set_object: argument 1"],
    ];

    for (const [call, label] of calls) {
        expect(call).toThrow(TypeError);
        expect(call).toThrow(label);
    }
});

test("an object argument that is not optional rejects null itself rather than failing to read a property of it", () => {
    const missing: unknown = null;
    const failure = (action: () => unknown): string => {
        try {
            action();
        } catch (error) {
            return String(error);
        }
        throw new Error("Expected the call to throw");
    };
    const construct = () => Regress.TestObj.new(missing as Regress.TestObj);

    expect(construct).toThrow(TypeError);
    expect(failure(construct)).not.toBe(failure(() => (missing as { constructor: unknown }).constructor));
});

test("an object argument still accepts null, subclasses and interface implementers", () => {
    Regress.funcObjNullIn(null);
    Regress.funcObjNullIn(new Regress.TestObj({}));
    Regress.funcObjNullIn(new Regress.TestSubObj({}));

    const implementer = new GIMarshallingTests.InterfaceImpl({});
    const asInterface = implementer.getAsInterface();

    asInterface.testInt8In(42);

    const holder = new Regress.TestObj({});
    holder.setBare(new GObject.Object({}));
    expect(holder.bare instanceof GObject.Object).toBeTruthy();
});

test("object calls surface native errors as exceptions", () => {
    expect(() => GIMarshallingTests.Object.newFail(42)).toThrow();

    const obj = new Regress.TestObj({});
    expect(() => obj.tortureSignature1(42, "foo", 7)).toThrow();

    expect(() => {
        GIMarshallingTests.Object.new(42).fullIn();
    }).toThrow("gi_marshalling_tests_object_full_in");
});
