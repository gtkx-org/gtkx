import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import {
    disconnectSignal,
    getInstanceType,
    offSignal,
    once,
    type OnceOptions,
    onceSignal,
    onSignal,
    registerClass,
    withSignals,
} from "@gtkx/runtime";
import { connectSignal, findNativeSignalHandler, getHandle, t } from "@gtkx/runtime/internal";
import { getEventListeners } from "node:events";
import { assert, expect, expectTypeOf, test } from "vitest";
import { collectLogMessages } from "./helpers/log.js";
import { didSettle, drainGC, expectReleased } from "./helpers/memory.js";

const suffix = String(process.pid);
const askCalls: [unknown, unknown][] = [];
const quietRuns = { count: 0 };

const spareHandler = () => 1;

const connectedHandler = (
    object: GObject.Object,
    signal: string,
    owner: Parameters<typeof GObject.signalLookup>[1],
): bigint =>
    findNativeSignalHandler(
        getHandle(object),
        GObject.SignalMatchType.ID,
        { id: GObject.signalLookup(signal, owner), detail: 0 },
        null,
    );

class Shouter extends Regress.TestObj {}
class Answerer extends Regress.TestObj {}
class Quiet extends Regress.TestObj {}
class Picky extends Regress.TestObj {}
class Mute extends Regress.TestObj {}

const Shouting = registerClass(Shouter, {
    typeName: `GtkxSignalsShouter${suffix}`,
    signals: {
        shout: { flags: GObject.SignalFlags.RUN_LAST, paramTypes: [GObject.TYPE_STRING], returnType: GObject.TYPE_INT },
    },
});

const Answering = registerClass(Answerer, {
    typeName: `GtkxSignalsAnswerer${suffix}`,
    signals: {
        ask: { flags: GObject.SignalFlags.RUN_LAST, paramTypes: [GObject.TYPE_STRING], returnType: GObject.TYPE_INT },
    },
});

const Quieting = registerClass(Quiet, { typeName: `GtkxSignalsQuiet${suffix}` });

const Picking = registerClass(Picky, {
    typeName: `GtkxSignalsPicky${suffix}`,
    signals: { pick: { paramTypes: [GObject.TYPE_STRING] } },
});

const Muting = registerClass(Mute, {
    typeName: `GtkxSignalsMute${suffix}`,
    signals: { hum: {}, "muted-tone": { flags: GObject.SignalFlags.DETAILED } },
});

GObject.signalOverrideClassClosure(GObject.signalLookup("ask", Answering), Answering, (emitter, question) => {
    askCalls.push([emitter, question]);

    return 42;
});

GObject.signalOverrideClassClosure(GObject.signalLookup("test", Quieting), Quieting, () => {
    quietRuns.count += 1;
});

test("the test signal runs its connected handler with no arguments", () => {
    const obj = new Regress.TestObj({});
    const calls: unknown[][] = [];
    const emit = (signal: "test"): unknown => obj.emit(signal);

    const handlerId = obj.connect("test", (...args) => {
        calls.push(args);
    });

    expect(typeof handlerId).toBe("bigint");
    expect(GObject.signalHandlerIsConnected(obj, handlerId)).toBe(true);
    GObject.signalHandlerBlock(obj, handlerId);
    expect(emit("test")).toBeUndefined();
    expect(calls).toEqual([]);
    GObject.signalHandlerUnblock(obj, handlerId);
    expect(emit("test")).toBeUndefined();
    expect(calls).toEqual([[]]);
    obj.emit("test");
    expect(calls).toHaveLength(2);
});

test("every connected handler runs, with after handlers last", () => {
    const obj = new Regress.TestObj({});
    const order: string[] = [];

    obj.connect("test", () => {
        order.push("first");
    });

    obj.connect(
        "test",
        () => {
            order.push("after");
        },
        true,
    );

    obj.connect("test", () => {
        order.push("second");
    });

    obj.emit("test");
    expect(order).toEqual(["first", "second", "after"]);
});

test("a disconnected handler no longer runs", () => {
    const obj = new Regress.TestObj({});
    const runs: boolean[] = [];
    const kept: boolean[] = [];

    const handlerId = obj.connect("test", () => {
        runs.push(true);
    });

    const keptId = obj.connect("test", () => {
        kept.push(true);
    });

    obj.emit("test");
    expect(runs).toHaveLength(1);
    expect(kept).toHaveLength(1);
    obj.disconnect(handlerId);
    expect(GObject.signalHandlerIsConnected(obj, handlerId)).toBe(false);
    obj.emit("test");
    expect(runs).toHaveLength(1);
    expect(kept).toHaveLength(2);
    GObject.signalHandlerDisconnect(obj, keptId);
    expect(GObject.signalHandlerIsConnected(obj, keptId)).toBe(false);
    obj.emit("test");
    expect(kept).toHaveLength(2);
});

test("on, once and off connect and remove handlers by function", () => {
    const obj = new Regress.TestObj({});
    const seen: string[] = [];

    const handler = () => {
        seen.push("on");
    };

    obj.on("test", handler);
    obj.emit("test");
    expect(seen).toEqual(["on"]);
    obj.off("test", handler);
    obj.emit("test");
    expect(seen).toEqual(["on"]);

    obj.once("test", () => {
        seen.push("once");
    });

    obj.emit("test");
    obj.emit("test");
    expect(seen).toEqual(["on", "once"]);
});

test("off removes the latest listener while preserving direct connections of the same function", () => {
    const obj = new Regress.TestObj({});
    const seen: string[] = [];
    const handler = () => seen.push("shared");
    obj.connect("test", handler);
    obj.on("test", handler);
    obj.on("test", () => seen.push("marker"));
    obj.on("test", handler, true);
    obj.off("test", handler);
    obj.emit("test");
    expect(seen).toEqual(["shared", "shared", "marker"]);
    seen.length = 0;
    obj.off("test", handler);
    obj.off("test", handler);
    obj.emit("test");
    expect(seen).toEqual(["shared", "marker"]);
});

test("once can be cancelled by its original function and disconnects before reentrant emissions", () => {
    const obj = new Muting({});
    let calls = 0;

    const handler = () => {
        calls += 1;

        if (calls === 1) {
            obj.emit("hum");
        }
    };

    obj.once("hum", handler);
    obj.off("hum", handler);
    obj.emit("hum");
    expect(calls).toBe(0);
    obj.once("hum", handler);
    obj.emit("hum");
    obj.emit("hum");
    expect(calls).toBe(1);
});

test("off canonicalizes the signal base without changing its detail", () => {
    const obj = new Muting({});
    let calls = 0;
    const handler = () => calls++;
    obj.on("muted-tone::my_detail", handler);
    obj.once("muted-tone::my-detail", handler);
    offSignal(obj, "muted_tone::my_detail", handler);
    obj.emit("muted-tone::my_detail");
    expect(calls).toBe(0);
    obj.emit("muted-tone::my-detail");
    obj.emit("muted-tone::my-detail");
    expect(calls).toBe(1);
});

test.each(["on", "once"] as const)("%s releases its callback after native disconnection", async (method) => {
    const obj = new Regress.TestObj({});
    let calls = 0;

    const callback = (() => {
        const handler = () => calls++;
        obj[method]("test", handler);

        return new WeakRef(handler);
    })();

    const handlerId = findNativeSignalHandler(
        getHandle(obj),
        GObject.SignalMatchType.ID,
        { id: GObject.signalLookup("test", Regress.TestObj), detail: 0 },
        null,
    );

    expect(handlerId).not.toBe(0n);
    GObject.signalHandlerDisconnect(obj, handlerId);
    expect(await didSettle(() => callback.deref() === undefined)).toBe(true);
    obj.emit("test");
    expect(calls).toBe(0);
});

test.each(["on", "once"] as const)("%s permits self-capturing listeners to be collected", async (method) => {
    await expectReleased(() => {
        const obj = new Regress.TestObj({});
        const handler = () => obj.int;
        obj[method]("test", handler);

        return [obj, handler];
    });
});

test("an object signal argument arrives as the very wrapper it was emitted with", () => {
    const obj = new Regress.TestObj({ int: 11 });
    const received: GObject.Object[] = [];

    const handlerId = obj.connect("sig-with-obj", (argument) => {
        received.push(argument);
    });

    obj.emit("sig-with-obj", obj);
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(obj);
    expect((received[0] as Regress.TestObj).int).toBe(11);
    obj.disconnect(handlerId);
    received.length = 0;
});

test("object signal arguments emitted from C decode by transfer", () => {
    const obj = new Regress.TestObj({});
    const none: GObject.Object[] = [];
    const full: GObject.Object[] = [];

    const noneId = obj.connect("sig-with-obj", (argument) => {
        none.push(argument);
    });

    const fullId = obj.connect("sig-with-obj-full", (argument) => {
        full.push(argument);
    });

    obj.emitSigWithObj();
    expect(none).toHaveLength(1);
    expect(none[0] instanceof Regress.TestObj).toBeTruthy();
    expect((none[0] as Regress.TestObj).int).toBe(3);
    expect(none[0]).not.toBe(obj);
    obj.emitSigWithObjFull();
    expect(full).toHaveLength(1);
    expect(full[0] instanceof Regress.TestObj).toBeTruthy();
    expect((full[0] as Regress.TestObj).int).toBe(5);
    obj.disconnect(noneId);
    obj.disconnect(fullId);
    none.length = 0;
    full.length = 0;
});

test("a signal argument of a fundamental type registered outside GLib reaches a typed handler, and is released", async () => {
    class Carrier extends Regress.TestObj {}

    const Carrying = registerClass(Carrier, {
        typeName: `GtkxSignalsCarrier${suffix}`,
        signals: { carry: { paramTypes: [Regress.TestFundamentalObject] } },
    });

    const callback = t.callback(
        [
            t.object("borrowed"),
            t.fundamental(
                "libregress.so",
                "regress_test_fundamental_object_ref",
                "regress_test_fundamental_object_unref",
                {
                    typeName: "RegressTestFundamentalObject",
                    fallbackClass: () => Regress.TestFundamentalObject,
                },
            ),
            t.void,
        ],
        t.void,
        { hasDestroy: true, destroyKind: "closureNotify", hasUserData: true, userDataIndex: 2 },
    );

    await expectReleased(() => {
        const instance = new Carrying({});
        const payload = Regress.TestFundamentalSubObject.new("payload");
        const received: unknown[] = [];

        const handlerId = connectSignal(instance, "carry", {
            callback,
            handler: (argument) => {
                received.push(argument);
            },
            isAfter: false,
        });

        instance.emit("carry", payload);
        expect(received).toHaveLength(1);
        expect(received[0]).toBe(payload);
        disconnectSignal(instance, handlerId);

        return [instance, payload];
    });
});

test("64-bit signal arguments reach the handler as bigints", () => {
    const obj = new Regress.TestObj({});
    const signed: bigint[] = [];
    const unsigned: bigint[] = [];

    obj.connect("sig-with-int64-prop", (i) => {
        signed.push(i);
    });

    obj.connect("sig-with-uint64-prop", (i) => {
        unsigned.push(i);
    });

    obj.emit("sig-with-int64-prop", 2n ** 63n - 1n);
    obj.emit("sig-with-int64-prop", -(2n ** 63n));
    expect(signed).toEqual([2n ** 63n - 1n, -(2n ** 63n)]);
    obj.emit("sig-with-uint64-prop", 2n ** 64n - 1n);
    obj.emit("sig-with-uint64-prop", 0n);
    expect(unsigned).toEqual([2n ** 64n - 1n, 0n]);
});

test("the inout signal argument the handler returns is written back to C", () => {
    const obj = new Regress.TestObj({});
    const positions: number[] = [];

    obj.connect("sig-with-inout-int", (position) => {
        positions.push(position);

        return position + 1;
    });

    expect(obj.emit("sig-with-inout-int", 10)).toBe(11);
    expect(positions).toEqual([10]);
    obj.emitSigWithInoutInt();
    expect(positions).toEqual([10, 42]);
});

test("array signal arguments decode to JS arrays", () => {
    const obj = new Regress.TestObj({});
    const lengths: [number[] | null, number][] = [];
    const strvs: string[][] = [];

    obj.connect("sig-with-array-len-prop", (arr, len) => {
        lengths.push([arr, len]);
    });

    obj.connect("sig-with-strv", (strs) => {
        strvs.push(strs);
    });

    obj.emitSigWithArrayLenProp();
    expect(lengths).toEqual([[[0, 1, 2, 3, 4], 5]]);
    obj.emit("sig-with-strv", ["one", "two", "three"]);
    expect(strvs).toEqual([["one", "two", "three"]]);
    obj.emit("sig-with-strv", []);
    expect(strvs[1]).toEqual([]);
});

test("a handler's return value reaches the emitter even for a void declared marshaller", () => {
    const obj = new Regress.TestObj({});
    obj.connect("sig-with-uint64-prop", () => 99n);
    obj.connect("sig-with-int64-prop", () => 77);
    expect(obj.emit("sig-with-uint64-prop", 7n)).toBe(99n);
    const emitted: bigint = obj.emit("sig-with-int64-prop", 42);
    expect(emitted).toBe(77n);
    expect(obj.emit("sig-with-uint64-prop", 0n)).toBe(99n);
});

test("the last connected handler's return value is the one the emitter sees", () => {
    const obj = new Regress.TestObj({});
    obj.connect("sig-with-int64-prop", () => 1n);
    obj.connect("sig-with-int64-prop", () => 2n);
    expect(obj.emit("sig-with-int64-prop", 0n)).toBe(2n);
});

test("a string returning signal gives the emitter the string the handler built", () => {
    const obj = new Regress.AnnotationObject({});
    const seen: [string, string][] = [];

    obj.connect("attribute-signal", (arg1, arg2) => {
        seen.push([arg1, arg2]);

        return `${arg1}-${arg2}`;
    });

    expect(obj.emit("attribute-signal", "one", "two")).toBe("one-two");
    expect(seen).toEqual([["one", "two"]]);
});

test("a handler returning nothing leaves the emitter with the default value", () => {
    const obj = new Regress.TestObj({});
    const calls: boolean[] = [];

    obj.connect("sig-with-uint64-prop", () => {
        calls.push(true);
    });

    expect(obj.emit("sig-with-uint64-prop", 7n)).toBe(0n);
    expect(calls).toHaveLength(1);
});

test("a transfer full object signal argument keeps its reference across emissions", () => {
    const obj = new Regress.TestObj({});
    const seen: number[] = [];

    obj.connect("sig-with-obj-full", (received) => {
        seen.push((received as Regress.TestObj).int);
    });

    obj.emitSigWithObjFull();
    obj.emitSigWithObjFull();
    expect(seen).toEqual([5, 5]);
});

test("the gerror signal argument decodes, accepts null and outlives the handler", async () => {
    const obj = new Regress.TestObj({});
    const errors: (GLib.Error | null)[] = [];

    obj.connect("sig-with-gerror", (error) => {
        errors.push(error);
    });

    obj.emitSigWithError();
    obj.emitSigWithNullError();
    obj.emit("sig-with-gerror", null);
    expect(errors.map((error) => error?.message ?? null)).toEqual(["Something failed", null, null]);
    errors.length = 0;
    await drainGC();
});

test("the static scope boxed signal argument decodes to its wrapper", () => {
    const obj = new Regress.TestObj({});
    const boxes: [boolean, number, number, number][] = [];

    obj.connect("test-with-static-scope-arg", (boxed) => {
        boxes.push([boxed instanceof Regress.TestSimpleBoxedA, boxed.someInt, boxed.someInt8, boxed.someDouble]);
    });

    obj.emit("test-with-static-scope-arg", new Regress.TestSimpleBoxedA({ someInt: 9, someInt8: 3, someDouble: 4 }));
    expect(boxes).toEqual([[true, 9, 3, 4]]);
});

test("a handler reads a static scope boxed argument in place and cannot write it", () => {
    const obj = new Regress.TestObj({});
    const seen: number[] = [];

    obj.connect("test-with-static-scope-arg", (boxed) => {
        seen.push(boxed.someInt);
        const writable: Regress.TestSimpleBoxedA = boxed;
        writable.someInt = 44;
    });

    const boxed = new Regress.TestSimpleBoxedA({ someInt: 42 });
    expect(() => obj.emit("test-with-static-scope-arg", boxed)).toThrow();
    expect(seen).toEqual([42]);
    expect(boxed.someInt).toBe(42);
});

test("a static scope boxed argument kept past its emission throws while the caller's value stays usable", () => {
    const obj = new Regress.TestObj({});
    const kept: Regress.TestSimpleBoxedA[] = [];

    obj.connect("test-with-static-scope-arg", (boxed) => {
        kept.push(boxed);
    });

    const boxed = new Regress.TestSimpleBoxedA({ someInt: 1 });
    obj.emit("test-with-static-scope-arg", boxed);
    const [lent] = kept;
    assert(lent !== undefined);
    expect(() => lent.someInt).toThrow();

    expect(() => {
        lent.someInt = 8;
    }).toThrow();

    expect(boxed.someInt).toBe(1);
});

test("a handler that reads a static scope boxed argument after awaiting is rejected", async () => {
    const obj = new Regress.TestObj({});
    const reads: Promise<number>[] = [];

    obj.connect("test-with-static-scope-arg", (boxed) => {
        reads.push(
            (async () => {
                await Promise.resolve();

                return boxed.someInt;
            })(),
        );
    });

    const boxed = new Regress.TestSimpleBoxedA({ someInt: 1 });
    obj.emit("test-with-static-scope-arg", boxed);
    await expect(Promise.all(reads)).rejects.toThrow();
    expect(boxed.someInt).toBe(1);
});

test("a handler reads the copy emit makes of a boxed argument and cannot write it", () => {
    const object = GIMarshallingTests.SignalsObject.new();
    const seen: bigint[] = [];

    object.connect("some-boxed-struct", (value) => {
        seen.push(value.long);
        const writable: GIMarshallingTests.BoxedStruct = value;
        writable.long = 7;
    });

    const struct = GIMarshallingTests.BoxedStruct.new();
    struct.long = 1;
    expect(() => object.emit("some-boxed-struct", struct)).toThrow();
    expect(seen).toEqual([1n]);
    expect(struct.long).toBe(1n);
});

test("a detailed signal only reaches the handlers of its own detail", () => {
    const obj = new Regress.TestObj({});
    const seen: string[] = [];

    obj.connect("all", () => {
        seen.push("plain");
    });

    obj.connect("all::mine", () => {
        seen.push("mine");
    });

    obj.emit("all::mine");
    expect(seen).toEqual(["plain", "mine"]);
    seen.length = 0;
    obj.emit("all::other");
    expect(seen).toEqual(["plain"]);
    seen.length = 0;
    obj.emit("all");
    expect(seen).toEqual(["plain"]);
});

test("run-first and run-cleanup signals reach their handlers", () => {
    const obj = new Regress.TestObj({});
    const seen: string[] = [];

    obj.connect("first", () => {
        seen.push("first");
    });

    obj.connect("cleanup", () => {
        seen.push("cleanup");
    });

    obj.emit("first");
    obj.emit("cleanup");
    expect(seen).toEqual(["first", "cleanup"]);
});

test("signal ids and names resolve through the GObject signal API", () => {
    const testId = GObject.signalLookup("test", Regress.TestObj);
    expect(testId > 0).toBeTruthy();
    expect(GObject.signalName(testId)).toBe("test");
    expect(GObject.signalLookup("first", Regress.TestObj)).not.toBe(testId);
    expect(GObject.signalListIds(Regress.TestObj).includes(testId)).toBeTruthy();
    const shoutId = GObject.signalLookup("shout", Shouting);
    expect(shoutId > 0).toBeTruthy();
    const shoutType = getInstanceType(new Shouting({}));
    expect(GObject.signalLookup("shout", shoutType)).toBe(shoutId);
    expect(GObject.signalLookup("shout", Regress.TestObj)).toBe(0);
});

test("a declared signal returns its handler's value to the emitter", () => {
    const instance = new Shouting({});
    const heard: string[] = [];

    instance.connect("shout", (text) => {
        if (typeof text === "string") {
            heard.push(text);
        }

        return 7;
    });

    expect(instance.emit("shout", "hey")).toBe(7);
    expect(heard).toEqual(["hey"]);
    expect(instance.emit("shout", "again")).toBe(7);
    expect(heard).toEqual(["hey", "again"]);
});

test("signals declared on a typed base register beside the options' signals", () => {
    class Ticker extends withSignals(Regress.TestObj, { ticked: { paramTypes: [GObject.TYPE_INT] } }) {
        tick(count: number): void {
            this.emit("ticked", count);
        }
    }

    const Ticking = registerClass(Ticker, {
        typeName: `GtkxSignalsTicker${suffix}`,
        signals: { reset: { paramTypes: [Regress.TestEnum] } },
    });

    const instance = new Ticking({});
    const seen: unknown[] = [];

    instance.connect("ticked", (count) => {
        seen.push(count);
    });

    instance.connect("reset", (mode) => {
        seen.push(mode);
    });

    instance.tick(3);
    instance.emit("reset", Regress.TestEnum.VALUE2);
    expect(seen).toEqual([3, Regress.TestEnum.VALUE2]);
    expect(GObject.signalLookup("ticked", Regress.TestObj)).toBe(0);
    class Clashing extends withSignals(Regress.TestObj, { ticked: {} }) {}

    expect(() =>
        registerClass(Clashing, { typeName: `GtkxSignalsClashing${suffix}`, signals: { ticked: {} } }),
    ).toThrow();
});

test("an emission refuses an enum argument its type does not declare", () => {
    const operation = new Gio.MountOperation();
    const replies: Gio.MountOperationResult[] = [];

    operation.connect("reply", (result) => {
        replies.push(result);
    });

    operation.emit("reply", Gio.MountOperationResult.ABORTED);

    expect(() => {
        // @ts-expect-error 99 is not a MountOperationResult member
        operation.emit("reply", 99);
    }).toThrow(RangeError);

    expect(() => {
        // @ts-expect-error a string is not a MountOperationResult member
        operation.emit("reply", "ABORTED");
    }).toThrow(TypeError);

    expect(replies).toEqual([Gio.MountOperationResult.ABORTED]);

    const Resetting = registerClass(class extends withSignals(Regress.TestObj, {}) {}, {
        typeName: `GtkxSignalsResetting${suffix}`,
        signals: { reset: { paramTypes: [Regress.TestEnum] } },
    });

    const instance = new Resetting({});
    const modes: unknown[] = [];

    instance.connect("reset", (mode) => {
        modes.push(mode);
    });

    instance.emit("reset", Regress.TestEnum.VALUE3);

    expect(() => {
        instance.emit("reset", 99);
    }).toThrow(RangeError);

    expect(modes).toEqual([Regress.TestEnum.VALUE3]);
});

test("a class closure override runs with the emitter and returns its value", () => {
    const instance = new Answering({});
    expect(instance.emit("ask", "why")).toBe(42);
    expect(askCalls).toHaveLength(1);
    expect(askCalls[0]?.[0]).toBe(instance);
    expect(askCalls[0]?.[1]).toBe("why");
    expect(getInstanceType(instance)).toBe(GObject.typeFromName(`GtkxSignalsAnswerer${suffix}`));
    askCalls.length = 0;
});

test("a class closure override only runs for the derived type", () => {
    const derived = new Quieting({});
    const plain = new Regress.TestObj({});
    const before = quietRuns.count;
    derived.emit("test");
    expect(quietRuns.count).toBe(before + 1);
    plain.emit("test");
    expect(quietRuns.count).toBe(before + 1);
    derived.emit("test");
    expect(quietRuns.count).toBe(before + 2);
});

test("connecting to or emitting a signal the type does not have throws", () => {
    const obj = new Regress.TestObj({});
    const unsupported = {} as Regress.TestObj;
    expect(() => GObject.signalConnect(unsupported, "test", spareHandler)).toThrow();

    expect(() => {
        GObject.signalEmit(unsupported, "test");
    }).toThrow();

    // @ts-expect-error no-such-signal is not a TestObj signal
    expect(() => obj.connect("no-such-signal", spareHandler)).toThrow();
    // @ts-expect-error no-such-signal is not a TestObj signal
    expect(() => obj.emit("no-such-signal")).toThrow();
    // @ts-expect-error interface-signal is not a TestObj signal
    expect(() => obj.emit("interface-signal", 1)).toThrow();
});

test.each(["activate.twice", "", "notify:enabled", "notify::", `activate::unseen-${suffix}`])(
    "connecting to or emitting %j, a name GLib does not accept, throws without a critical",
    async (name) => {
        const action = Gio.SimpleAction.new("save", null);
        const signal = GObject.undeclared(name);
        const waits: Promise<unknown>[] = [];

        const criticals = collectLogMessages("GLib-GObject", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
            expect(() => {
                onSignal(action, name, spareHandler);
            }).toThrow(TypeError);

            expect(() => {
                onceSignal(action, name, spareHandler);
            }).toThrow(TypeError);

            expect(() => action.connect(signal, spareHandler)).toThrow(TypeError);
            expect(() => action.on(signal, spareHandler)).toThrow(TypeError);
            expect(() => action.once(signal, spareHandler)).toThrow(TypeError);
            expect(() => GObject.signalConnect(action, signal, spareHandler)).toThrow(TypeError);
            expect(() => action.emit(signal)).toThrow(TypeError);
            expect(() => GObject.signalEmit(action, signal)).toThrow(TypeError);
            waits.push(once(action, signal), once(action, "activate", { rejectOn: signal }));
        });

        for (const waiting of waits) {
            await expect(waiting).rejects.toThrow(TypeError);
        }

        expect(criticals).toEqual([]);
    },
);

test("a detailed signal name connects to its detail alone", async () => {
    const group = new Gio.SimpleActionGroup();
    const action = Gio.SimpleAction.new(`fresh-detail-${suffix}`, null);
    const added: string[] = [];
    onSignal(group, `action-added::${action.getName()}`, (actionName) => added.push(`onSignal ${String(actionName)}`));
    group.connect(`action-added::${action.getName()}`, (actionName) => added.push(`connect ${actionName}`));
    GObject.signalConnect(group, "action-added::other", (actionName) => added.push(`other ${actionName}`));
    const disabled = once(action, "notify::enabled");
    group.addAction(action);
    action.enabled = false;
    expect(added).toEqual([`onSignal ${action.getName()}`, `connect ${action.getName()}`]);
    await expect(disabled).resolves.toHaveLength(1);
});

test("signal emission rejects arguments of the wrong type", () => {
    const obj = new Regress.TestObj({});

    expect(() => {
        // @ts-expect-error a plain object is not a GObject
        obj.emit("sig-with-obj", {});
    }).toThrow();

    expect(() => {
        // @ts-expect-error a string is not a GObject
        obj.emit("sig-with-obj", "nope");
    }).toThrow();

    expect(() => {
        // @ts-expect-error a symbol is not a GObject
        obj.emit("sig-with-obj", Symbol("nope"));
    }).toThrow();

    // @ts-expect-error a string is not an int64
    expect(() => obj.emit("sig-with-int64-prop", "nope")).toThrow();
    // @ts-expect-error a symbol is not an int64
    expect(() => obj.emit("sig-with-int64-prop", Symbol("nope"))).toThrow();
    expect(() => obj.emit("sig-with-inout-int", 1.5)).toThrow();
    // @ts-expect-error a string is not an inout int
    expect(() => obj.emit("sig-with-inout-int", "nope")).toThrow();
});

test("an emission with an argument of the wrong type throws a TypeError", () => {
    const obj = new Regress.TestObj({});

    const emissions: [GObject.Object, string, unknown[]][] = [
        [new Regress.AnnotationObject({}), "attribute-signal", [42, "b"]],
        [obj, "sig-with-intarray-ret", ["nope"]],
        [new Gio.MountOperation(), "reply", ["nope"]],
        [new Gio.SimpleActionGroup(), "action-enabled-changed", ["name", "yes"]],
        [obj, "sig-with-obj", [{}]],
        [obj, "test-with-static-scope-arg", [new Regress.TestStructA({})]],
    ];

    for (const [instance, signal, args] of emissions) {
        const emit = (): void => {
            Reflect.apply(instance.emit.bind(instance), undefined, [signal, ...args]);
        };

        expect(emit).toThrow(TypeError);
    }
});

test("a declared signal's emission with an argument of the wrong type throws a TypeError", () => {
    const instance = new Picking({});

    const emit = (): void => {
        Reflect.apply(instance.emit.bind(instance), undefined, ["pick", 42]);
    };

    expect(emit).toThrow(TypeError);
});

test("a handler result of the wrong type throws a TypeError", () => {
    const obj = new Regress.TestObj({});
    const shouting = new Shouting({});
    Reflect.apply(obj.connect.bind(obj), undefined, ["sig-with-int64-prop", () => "nope"]);
    Reflect.apply(shouting.connect.bind(shouting), undefined, ["shout", () => "nope"]);
    expect(() => obj.emit("sig-with-int64-prop", 1n)).toThrow(TypeError);
    expect(() => shouting.emit("shout", "hey")).toThrow(TypeError);
});

test("signal emission refuses a record of another type for a boxed argument", () => {
    const obj = new Regress.TestObj({});
    const received: unknown[] = [];

    obj.connect("test-with-static-scope-arg", (boxed) => {
        received.push(boxed);
    });

    const emitWith = (record: object): unknown =>
        Reflect.apply(obj.emit.bind(obj), undefined, ["test-with-static-scope-arg", record]);

    expect(() => emitWith(new Regress.TestStructA({}))).toThrow(TypeError);
    expect(() => emitWith(new Regress.TestBoxedB({}))).toThrow(TypeError);
    expect(received).toHaveLength(0);
});

test("an emission that leaves out an argument the signal requires throws before its handlers run", () => {
    const obj = new Regress.TestObj({});
    const received: unknown[] = [];

    obj.connect("sig-with-obj", (value) => {
        received.push(value);
    });

    obj.connect("sig-with-strv", (values) => {
        received.push(values);
    });

    obj.connect("notify::int", (pspec) => {
        received.push(pspec);
    });

    expect(() => obj.emit(GObject.undeclared("sig-with-obj"))).toThrow(TypeError);
    expect(() => obj.emit(GObject.undeclared("sig-with-obj"), undefined)).toThrow(TypeError);
    expect(() => obj.emit(GObject.undeclared("sig-with-obj"), null)).toThrow(TypeError);
    expect(() => obj.emit(GObject.undeclared("sig-with-strv"), null)).toThrow(TypeError);
    expect(() => obj.emit(GObject.undeclared("notify::int"))).toThrow(TypeError);
    expect(received).toEqual([]);
});

test("an emission may leave out or pass undefined for an argument the signal lets be null", () => {
    const obj = new Regress.TestObj({});
    const received: unknown[] = [];

    obj.connect("sig-with-gerror", (error) => {
        received.push(error);
    });

    obj.emit(GObject.undeclared("sig-with-gerror"));
    obj.emit(GObject.undeclared("sig-with-gerror"), undefined);
    obj.emit("sig-with-gerror", null);
    expect(received).toEqual([null, null, null]);
});

test("a declared signal rejects the wrong argument count and types", () => {
    const instance = new Picking({});
    expect(() => instance.emit("pick")).toThrow();
    expect(() => instance.emit("pick", "a", "b")).toThrow();
    expect(() => instance.emit("pick", 42)).toThrow();
    expect(() => instance.emit("pick", {})).toThrow();
});

test.each([0, 1, 3])("transfer-full native string-vector signals support %i listeners", (listeners) => {
    const object = new Regress.TestObj({});
    const received: string[][] = [];

    for (let index = 0; index < listeners; index += 1) {
        object.on("sig-with-strv-full", (values) => {
            received.push(values);
        });
    }

    object.emitSigWithGstrvFull();
    expect(received).toEqual(Array.from({ length: listeners }, () => ["foo", "bar", "baz"]));
});

test("once resolves with the next emission's arguments and disconnects first", async () => {
    const obj = new Regress.AnnotationObject({});
    const emitted = once(obj, "attribute-signal");
    expectTypeOf(emitted).resolves.toEqualTypeOf<[string, string]>();
    expect(obj.emit("attribute-signal", "one", "two")).toBeNull();
    obj.emit("attribute-signal", "three", "four");
    await expect(emitted).resolves.toEqual(["one", "two"]);
    expect(connectedHandler(obj, "attribute-signal", Regress.AnnotationObject)).toBe(0n);
});

test("once on a detailed signal waits for its own detail", async () => {
    const obj = new Regress.TestObj({});
    const changed = once(obj, "notify::string");
    obj.int = 3;
    obj.string = "abc";
    const [pspec] = await changed;
    expect(pspec.getName()).toBe("string");
});

test("once rejects with the reason without connecting when its signal has already aborted", async () => {
    const obj = new Regress.TestObj({});
    const reason = new Error("stopped");
    await expect(once(obj, "test", { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
});

test("once disconnects and rejects with the reason when its signal aborts", async () => {
    const obj = new Regress.TestObj({});
    const controller = new AbortController();
    const waiting = once(obj, "test", { signal: controller.signal });
    expect(connectedHandler(obj, "test", Regress.TestObj)).not.toBe(0n);
    controller.abort();
    await expect(waiting).rejects.toBe(controller.signal.reason);
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
});

test("once stops listening to its signal when the emission settles it", async () => {
    const obj = new Regress.TestObj({});
    const controller = new AbortController();
    const emitted = once(obj, "test", { signal: controller.signal });
    obj.emit("test");
    await expect(emitted).resolves.toEqual([]);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
});

test("once rejects for a signal the object does not have", async () => {
    await expect(once(new Regress.TestObj({}), GObject.undeclared("no-such-signal"))).rejects.toThrow(TypeError);
});

test("a pending once keeps neither its object nor itself alive", async () => {
    const controller = new AbortController();

    const references = (() => {
        const obj = new Regress.TestObj({});

        return {
            object: new WeakRef(obj),
            unsignalled: new WeakRef(once(obj, "test")),
            signalled: once(obj, "test", { signal: controller.signal }),
        };
    })();

    expect(
        await didSettle(() => references.object.deref() === undefined && references.unsignalled.deref() === undefined),
    ).toBe(true);

    controller.abort();
    await expect(references.signalled).rejects.toBe(controller.signal.reason);
});

test("once with a filter resolves with the first emission it accepts, even one in the same turn", async () => {
    const menu = new Gio.Menu();
    const appended = once(menu, "items-changed", { filter: (position) => position === 1 });

    expectTypeOf<Parameters<NonNullable<OnceOptions<Gio.Menu, "items-changed">["filter"]>>>().toEqualTypeOf<
        [number, number, number]
    >();

    menu.append("a", null);
    menu.append("b", null);
    await expect(appended).resolves.toEqual([1, 0, 1]);
    expect(connectedHandler(menu, "items-changed", Gio.MenuModel)).toBe(0n);
});

test("once rejects with what its filter throws and disconnects", async () => {
    const obj = new Regress.TestObj({});
    const failure = new Error("filter");

    const waiting = once(obj, "test", {
        filter: () => {
            throw failure;
        },
    });

    obj.emit("test");
    await expect(waiting).rejects.toBe(failure);
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
});

test("once rejects with the GLib.Error its rejectOn signal has and disconnects both handlers", async () => {
    const obj = new Regress.TestObj({});
    const waiting = once(obj, "test", { rejectOn: "sig-with-gerror" });
    expect(connectedHandler(obj, "sig-with-gerror", Regress.TestObj)).not.toBe(0n);
    obj.emitSigWithError();
    await expect(waiting).rejects.toBeInstanceOf(GLib.Error);
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
    expect(connectedHandler(obj, "sig-with-gerror", Regress.TestObj)).toBe(0n);
});

test("once rejects with an Error holding the arguments when its rejectOn signal has no GLib.Error", async () => {
    const obj = new Regress.TestObj({});
    const waiting = once(obj, "test", { rejectOn: "sig-with-gerror" });
    obj.emitSigWithNullError();
    const error: unknown = await waiting.catch((reason: unknown) => reason);
    assert(error instanceof Error);
    expect(error).not.toBeInstanceOf(GLib.Error);
    expect(error.cause).toEqual([null]);
});

test("once disconnects its rejectOn handler when the awaited signal comes first", async () => {
    const obj = new Regress.TestObj({});
    const waiting = once(obj, "test", { rejectOn: "first" });
    expect(connectedHandler(obj, "first", Regress.TestObj)).not.toBe(0n);
    obj.emit("test");
    obj.emit("first");
    await expect(waiting).resolves.toEqual([]);
    expect(connectedHandler(obj, "first", Regress.TestObj)).toBe(0n);
});

test("once takes a detailed rejectOn name and only the signal names the object declares", async () => {
    const obj = new Regress.TestObj({});
    const waiting = once(obj, "test", { rejectOn: "notify::int" });
    expectTypeOf<"notify::int">().toExtend<NonNullable<OnceOptions<Regress.TestObj, "test">["rejectOn"]>>();
    expectTypeOf<"no-such-signal">().not.toExtend<NonNullable<OnceOptions<Regress.TestObj, "test">["rejectOn"]>>();
    obj.string = "abc";
    obj.int = 3;
    const error: unknown = await waiting.catch((reason: unknown) => reason);
    assert(error instanceof Error);
    expect(error.cause).toEqual([expect.any(GObject.ParamSpec)]);
});

test("aborting a once disconnects both its handlers", async () => {
    const obj = new Regress.TestObj({});
    const controller = new AbortController();
    const waiting = once(obj, "test", { signal: controller.signal, rejectOn: "first" });
    expect(connectedHandler(obj, "first", Regress.TestObj)).not.toBe(0n);
    controller.abort();
    await expect(waiting).rejects.toBe(controller.signal.reason);
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
    expect(connectedHandler(obj, "first", Regress.TestObj)).toBe(0n);
});

test("once rejects for a rejectOn signal the object does not have without staying connected", async () => {
    const obj = new Regress.TestObj({});
    const waiting = once(obj, "test", { rejectOn: GObject.undeclared("no-such-signal") });
    expect(connectedHandler(obj, "test", Regress.TestObj)).toBe(0n);
    await expect(waiting).rejects.toThrow(TypeError);
});

test("a pending once with a filter and rejectOn keeps neither its object nor itself alive", async () => {
    const controller = new AbortController();

    const references = (() => {
        const obj = new Regress.TestObj({});

        return {
            object: new WeakRef(obj),
            waiting: once(obj, "test", {
                signal: controller.signal,
                filter: () => obj.int === 3,
                rejectOn: "sig-with-gerror",
            }),
        };
    })();

    expect(await didSettle(() => references.object.deref() === undefined)).toBe(true);
    controller.abort();
    await expect(references.waiting).rejects.toBe(controller.signal.reason);
});
