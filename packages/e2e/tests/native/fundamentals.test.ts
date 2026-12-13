import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";

import * as GObject from "@gtkx/gi/gobject";

import * as Regress from "@gtkx/gi/regress";

import { getFundamentalIdentity } from "@gtkx/native";

import { getClassType, typeFromName, typeIsA, typeName, typeParent } from "@gtkx/runtime";
import { fromValue, getHandle } from "@gtkx/runtime/internal";

import { assert, expect, test } from "vitest";

import { didSettle, drainGC } from "./helpers/memory.js";

test("fundamental sub objects construct through their static constructor", () => {
    const sub = Regress.TestFundamentalSubObject.new("foo");
    expect(sub instanceof Regress.TestFundamentalSubObject).toBeTruthy();
    expect(sub instanceof Regress.TestFundamentalObject).toBeTruthy();
    expect(Regress.testFundamentalArgumentIn(sub)).toBe(true);
    expect(Regress.testFundamentalArgumentOut(sub)).toBe(sub);

    const other = Regress.TestFundamentalSubObject.new("bar");
    expect(other).not.toBe(sub);
    expect(Regress.testFundamentalArgumentIn(other)).toBe(true);
});

test("a fundamental instance exposes the public fields of its struct read-only", () => {
    const sub = Regress.TestFundamentalSubObject.new("payload");
    const plain = Regress.TestFundamentalObjectNoGetSetFunc.new("hello");
    expect([sub.data, sub.flags, plain.data]).toEqual(["payload", 0, "hello"]);
    expect(sub.refcount).toBeGreaterThanOrEqual(1);
});

test("named fundamental copy slots return independently owned native instances", async () => {
    class CopyAccess extends Regress.TestFundamentalSubObject {
        static copy(value: Regress.TestFundamentalSubObject) {
            return CopyAccess.prototype.vfuncCopy.call(value);
        }
    }
    const createCopy = () => {
        const source = Regress.TestFundamentalSubObject.new("copy payload");
        const copied = CopyAccess.copy(source);
        expect(copied).toBeInstanceOf(Regress.TestFundamentalSubObject);
        expect(copied).not.toBe(source);
        expect(Regress.testFundamentalArgumentOut(source)).toBe(source);
        return { copied, source: new WeakRef(source) };
    };
    const { copied, source } = createCopy();
    await drainGC();
    expect(source.deref()).toBeUndefined();
    expect(Regress.testFundamentalArgumentIn(copied)).toBe(true);
    expect(Regress.testFundamentalArgumentOut(copied)).toBe(copied);
});

test("fundamentals without value functions keep the data they were built with", () => {
    const base = Regress.TestFundamentalObjectNoGetSetFunc.new("hello");
    expect(base instanceof Regress.TestFundamentalObjectNoGetSetFunc).toBeTruthy();
    expect(base.getData()).toBe("hello");

    const sub = Regress.TestFundamentalSubObjectNoGetSetFunc.new("bye");
    expect(sub instanceof Regress.TestFundamentalSubObjectNoGetSetFunc).toBeTruthy();
    expect(sub instanceof Regress.TestFundamentalObjectNoGetSetFunc).toBeTruthy();
    expect(sub.getData()).toBe("bye");
    expect(Regress.TestFundamentalObjectNoGetSetFunc.new("").getData()).toBe("");
});

test("the same fundamental instance reaches JS as one wrapper", () => {
    const sub = Regress.TestFundamentalSubObject.new("foo");
    expect(Regress.testFundamentalArgumentOut(sub)).toBe(sub);
    expect(Regress.testFundamentalArgumentOut(sub)).toBe(Regress.testFundamentalArgumentOut(sub));

    const value = new GObject.Value();
    value.initFromInstance(sub);
    expect(fromValue(getHandle(value))).toBe(sub);
    expect(fromValue(getHandle(value))).toBe(fromValue(getHandle(value)));

    const noGetSet = Regress.TestFundamentalObjectNoGetSetFunc.new("hello");
    const noGetSetValue = new GObject.Value();
    noGetSetValue.initFromInstance(noGetSet);
    expect(fromValue(getHandle(noGetSetValue))).toBe(noGetSet);
    expect(fromValue(getHandle(noGetSetValue))).not.toBe(sub);
});

test("a fundamental instance's identity is a sequence number rather than its address", () => {
    const [first, second] = ["first", "second"].map((name) =>
        getFundamentalIdentity(getHandle(Regress.TestFundamentalSubObject.new(name))),
    );

    assert(first && second);
    expect(typeof first.key).toBe("number");
    expect(second.key - first.key).toBe(1);
});

test("a transfer full fundamental argument leaves the wrapper usable", () => {
    const sub = Regress.TestFundamentalSubObject.new("foo");
    expect(Regress.testFundamentalArgumentIn(sub)).toBe(true);
    expect(Regress.testFundamentalArgumentIn(sub)).toBe(true);
    expect(Regress.testFundamentalArgumentOut(sub)).toBe(sub);
    expect(Regress.testArrayOfFundamentalObjectsIn([sub])).toBe(true);
});

test("arrays of fundamentals marshal in both directions", () => {
    const first = Regress.TestFundamentalSubObject.new("a");
    const second = Regress.TestFundamentalSubObject.new("b");
    expect(Regress.testArrayOfFundamentalObjectsIn([first, second])).toBe(true);
    expect(Regress.testArrayOfFundamentalObjectsIn([first, first])).toBe(true);
    expect(Regress.testArrayOfFundamentalObjectsIn([])).toBe(true);

    const out = Regress.testArrayOfFundamentalObjectsOut();
    expect(out).toHaveLength(2);
    expect(out[0] instanceof Regress.TestFundamentalSubObject).toBeTruthy();
    expect(out[1] instanceof Regress.TestFundamentalSubObject).toBeTruthy();
    expect(out[0]).not.toBe(out[1]);
    expect(Regress.testFundamentalArgumentOut(out[0] as Regress.TestFundamentalObject)).toBe(out[0]);
    expect(Regress.testArrayOfFundamentalObjectsIn(out)).toBe(true);
    expect(Regress.testArrayOfFundamentalObjectsOut()[0]).not.toBe(out[0]);
});

test("an instance of an unregistered subclass wraps as its nearest registered ancestor", () => {
    const hidden = Regress.testCreateFundamentalHiddenClassInstance();
    expect(hidden instanceof Regress.TestFundamentalObject).toBeTruthy();
    expect(hidden).not.toBeInstanceOf(Regress.TestFundamentalSubObject);
    expect(Regress.testFundamentalArgumentOut(hidden)).toBe(hidden);
    expect(Regress.testFundamentalArgumentIn(hidden)).toBe(true);
    expect(Regress.testCreateFundamentalHiddenClassInstance()).not.toBe(hidden);
});

test("a fundamental root does not match an unrelated fundamental root", () => {
    const foreign = Regress.TestFundamentalObjectNoGetSetFunc.new("hello");
    expect(Reflect.apply(Regress.testFundamentalArgumentIn, undefined, [foreign])).toBe(false);
    expect(foreign.getData()).toBe("hello");
});

test("a GValue round trips a fundamental it was initialized from", () => {
    const sub = Regress.TestFundamentalSubObject.new("foo");
    const value = new GObject.Value();
    value.initFromInstance(sub);
    const read = fromValue(getHandle(value));
    expect(read).toBe(sub);
    expect(read instanceof Regress.TestFundamentalSubObject).toBeTruthy();

    const copy = new GObject.Value();
    copy.init(getClassType(Regress.TestFundamentalSubObject));
    value.copy(copy);
    expect(fromValue(getHandle(copy))).toBe(sub);

    const noGetSet = Regress.TestFundamentalObjectNoGetSetFunc.new("hello");
    const noGetSetValue = new GObject.Value();
    noGetSetValue.initFromInstance(noGetSet);
    const readNoGetSet = fromValue(getHandle(noGetSetValue)) as Regress.TestFundamentalObjectNoGetSetFunc;
    expect(readNoGetSet).toBe(noGetSet);
    expect(readNoGetSet.getData()).toBe("hello");
});

test("a registered transform turns one fundamental value into another", () => {
    const existing = Regress.TestFundamentalSubObject.new("existing");
    const source = getClassType(Regress.TestFundamentalObjectNoGetSetFunc);
    const target = getClassType(Regress.TestFundamentalSubObject);
    expect(GObject.Value.typeTransformable(source, target)).toBe(false);

    Regress.TestFundamentalObjectNoGetSetFunc.makeCompatibleWithFundamentalSubObject();
    expect(GObject.Value.typeTransformable(source, target)).toBe(true);

    const held = Regress.TestFundamentalObjectNoGetSetFunc.new("moved");
    const value = new GObject.Value();
    value.initFromInstance(held);
    const converted = new GObject.Value();
    converted.init(target);
    expect(value.transform(converted)).toBe(true);

    const result = fromValue(getHandle(converted)) as Regress.TestFundamentalSubObject;
    expect(result instanceof Regress.TestFundamentalSubObject).toBeTruthy();
    expect(result).not.toBe(existing);
    expect(result).not.toBe(held);
    expect(Regress.testFundamentalArgumentOut(result)).toBe(result);

    const unrelated = new GObject.Value();
    unrelated.init(typeFromName("gint"));
    expect(value.transform(unrelated)).toBe(false);
});

test("a fundamental outlives its collected wrapper and revives through a fresh read", async () => {
    const stash = () => {
        const held = Regress.TestFundamentalObjectNoGetSetFunc.new("kept");
        const value = new GObject.Value();
        value.initFromInstance(held);

        return { value, weak: new WeakRef(held) };
    };

    const { value, weak } = stash();
    expect(await didSettle(() => weak.deref() === undefined)).toBeTruthy();
    await drainGC();
    expect(weak.deref()).toBeUndefined();

    const revived = fromValue(getHandle(value)) as Regress.TestFundamentalObjectNoGetSetFunc;
    expect(revived instanceof Regress.TestFundamentalObjectNoGetSetFunc).toBeTruthy();
    expect(revived.getData()).toBe("kept");
    expect(fromValue(getHandle(value))).toBe(revived);
    expect(revived.getData()).toBe("kept");
});

test("class type inspection reports the registered fundamental types", () => {
    const base = getClassType(Regress.TestFundamentalObject);
    const sub = getClassType(Regress.TestFundamentalSubObject);
    const noGetSet = getClassType(Regress.TestFundamentalObjectNoGetSetFunc);
    const subNoGetSet = getClassType(Regress.TestFundamentalSubObjectNoGetSetFunc);

    expect(typeName(base)).toBe("RegressTestFundamentalObject");
    expect(typeName(sub)).toBe("RegressTestFundamentalSubObject");
    expect(typeName(noGetSet)).toBe("RegressTestFundamentalObjectNoGetSetFunc");
    expect(typeName(subNoGetSet)).toBe("RegressTestFundamentalSubObjectNoGetSetFunc");

    expect(typeParent(sub)).toBe(base);
    expect(typeParent(subNoGetSet)).toBe(noGetSet);
    expect(typeIsA(sub, base)).toBe(true);
    expect(typeIsA(subNoGetSet, noGetSet)).toBe(true);
    expect(typeIsA(sub, noGetSet)).toBe(false);
    expect(typeIsA(base, noGetSet)).toBe(false);
});

test("a fundamental argument rejects a handle from another family", () => {
    expect(Regress.testFundamentalArgumentIn(Regress.TestFundamentalSubObject.new("payload"))).toBe(true);

    expect(() => {
        Reflect.apply(Regress.testFundamentalArgumentIn, undefined, [new Regress.TestObj({})]);
    }).toThrow(TypeError);
    // @ts-expect-error a BoxedStruct is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentIn(new GIMarshallingTests.BoxedStruct({ long: 1n }))).toThrow(
        TypeError,
    );
    expect(() => {
        Reflect.apply(Regress.testFundamentalArgumentIn, undefined, [
            GObject.paramSpecInt("count", null, null, 0, 10, 5, GObject.ParamFlags.READABLE),
        ]);
    }).toThrow(TypeError);
});

test("fundamental arguments reject values that carry no native handle", () => {
    // @ts-expect-error a plain object is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentIn({})).toThrow();
    // @ts-expect-error a number is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentIn(42)).toThrow();
    // @ts-expect-error a string is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentIn("nope")).toThrow();
    // @ts-expect-error a symbol is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentIn(Symbol("nope"))).toThrow();
    // @ts-expect-error a plain object is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentOut({})).toThrow();
    // @ts-expect-error a number is not a TestFundamentalObject
    expect(() => Regress.testFundamentalArgumentOut(0)).toThrow();
});

test("fundamental arrays reject elements that carry no native handle", () => {
    // @ts-expect-error a plain object is not a TestFundamentalObject element
    expect(() => Regress.testArrayOfFundamentalObjectsIn([{}])).toThrow();
    // @ts-expect-error a number is not a TestFundamentalObject element
    expect(() => Regress.testArrayOfFundamentalObjectsIn([1, 2])).toThrow();
    // @ts-expect-error a string is not a TestFundamentalObject element
    expect(() => Regress.testArrayOfFundamentalObjectsIn(["a"])).toThrow();
    // @ts-expect-error a plain object is not a TestFundamentalObject element
    expect(() => Regress.testArrayOfFundamentalObjectsIn([Regress.TestFundamentalSubObject.new("a"), {}])).toThrow();
});

test("fundamental arrays reject other native families and recover", () => {
    expect(() => {
        Reflect.apply(Regress.testArrayOfFundamentalObjectsIn, Regress, [[new Regress.TestObj({})]]);
    }).toThrow(TypeError);
    expect(() => {
        Reflect.apply(Regress.testArrayOfFundamentalObjectsIn, Regress, [
            [new GIMarshallingTests.BoxedStruct({ long: 1n })],
        ]);
    }).toThrow(TypeError);

    const valid = Regress.TestFundamentalSubObject.new("valid-after-rejection");
    expect(Regress.testArrayOfFundamentalObjectsIn([valid])).toBe(true);
});

test("fundamental constructors reject data that is not a string", () => {
    // @ts-expect-error a number is not fundamental data
    expect(() => Regress.TestFundamentalSubObject.new(42)).toThrow();
    // @ts-expect-error a plain object is not fundamental data
    expect(() => Regress.TestFundamentalObjectNoGetSetFunc.new({})).toThrow();
    // @ts-expect-error a symbol is not fundamental data
    expect(() => Regress.TestFundamentalSubObjectNoGetSetFunc.new(Symbol("nope"))).toThrow();
});

test("fundamental types are not constructible with new", () => {
    const fundamentalClasses: (new (props: object) => object)[] = [
        // @ts-expect-error TestFundamentalObject is abstract
        Regress.TestFundamentalObject,
        // @ts-expect-error TestFundamentalSubObject is abstract
        Regress.TestFundamentalSubObject,
        // @ts-expect-error TestFundamentalObjectNoGetSetFunc is abstract
        Regress.TestFundamentalObjectNoGetSetFunc,
        // @ts-expect-error TestFundamentalSubObjectNoGetSetFunc is abstract
        Regress.TestFundamentalSubObjectNoGetSetFunc,
        // @ts-expect-error ParamSpecInt is abstract
        GObject.ParamSpecInt,
    ];

    for (const FundamentalClass of fundamentalClasses) {
        expect(() => new FundamentalClass({})).toThrow();
    }
});

test("fundamental instances still come from their own constructors", () => {
    const sub = Regress.TestFundamentalSubObject.new("payload");
    expect(sub instanceof Regress.TestFundamentalObject).toBeTruthy();

    const plain = Regress.TestFundamentalObjectNoGetSetFunc.new("payload");
    expect(plain.getData()).toBe("payload");

    const spec = GObject.paramSpecInt("count", null, null, 0, 10, 5, GObject.ParamFlags.READABLE);
    expect(spec instanceof GObject.ParamSpecInt).toBeTruthy();
    expect(spec.getName()).toBe("count");
});

test("a fundamental type without instances keeps its GType but cannot be constructed", () => {
    // @ts-expect-error Bitmask is abstract
    const Bitmask: new () => object = Regress.Bitmask;
    expect(typeName(getClassType(Regress.Bitmask))).toBe("RegressBitmask");
    expect(() => new Bitmask()).toThrow();
});
