import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { onSignal, registerClass } from "@gtkx/runtime";
import { collectWrappers, getHandle, t } from "@gtkx/runtime/internal";
import { afterEach, expect, test } from "vitest";
import {
    CALLBACK_WRITES,
    CallbackObject,
    expectCallbackKept,
    hold,
    invokeHeld,
    release as releaseCallbackObject,
    type StoredCallback,
    wasFinalized,
} from "./helpers/callback-object.js";
import {
    bump,
    callProbe,
    disposals,
    getCount,
    emitDisposing,
    emitHeldDisposing,
    getId,
    heldAt,
    holdNatively,
    isFinalized,
    LifetimeProbe,
    newProbe,
    ProbeImpl,
    release,
} from "./helpers/lifetime-probe.js";
import { didSettle, drainGC } from "./helpers/memory.js";

const propertyCall = (symbol: string) =>
    t.fn("libgobject-2.0.so.0", symbol, {
        args: [
            { type: t.object("borrowed") },
            { type: t.string("borrowed") },
            {
                type: t.boxed("GValue", {
                    sharedLibrary: "libgobject-2.0.so.0",
                    getTypeFnName: "g_value_get_type",
                    size: 24,
                }),
            },
        ],
        returns: t.void,
    });

const handOver = <T extends GObject.Object>(object: T): WeakRef<T> => {
    holdNatively(object);

    return new WeakRef(object);
};

const isCollected = (wrapper: WeakRef<object>): Promise<boolean> => didSettle(() => wrapper.deref() === undefined);

collectWrappers();

afterEach(() => {
    release();
});

const seriesSpec = GObject.paramSpecJsobject("series", null, null, GObject.ParamFlags.READWRITE);

const Chart = registerClass(
    class Chart extends GObject.Object {
        declare series: Map<string, number> | null;
    },
    { typeName: "GtkxE2eCollectedChart", properties: { series: seriesSpec } },
);

const readProperty = propertyCall("g_object_get_property");
const writeProperty = propertyCall("g_object_set_property");

test("a wrapper without state is collected while native code holds its object, which gets a new one", async () => {
    const { wrapper, id } = (() => {
        const probe = newProbe();

        return { wrapper: handOver(probe), id: getId(probe) };
    })();

    expect(await isCollected(wrapper)).toBe(true);
    expect(getId(heldAt(0))).toBe(id);
    release();
    expect(await isFinalized(id)).toBe(true);
});

test("a property assigned to a wrapper keeps it while native code holds its object", async () => {
    const wrapper = (() => {
        const probe: LifetimeProbe & { label?: string } = newProbe();
        probe.label = "kept";

        return handOver(probe);
    })();

    await drainGC(6);
    expect(wrapper.deref()).toBe(heldAt(0));
    expect((heldAt(0) as LifetimeProbe & { label?: string }).label).toBe("kept");
});

test("a JavaScript value stays while only native code holds it", async () => {
    const value = new GObject.Value();
    value.init(seriesSpec.valueType);

    (() => {
        readProperty(new Chart({ series: new Map([["monday", 3]]) }), "series", value);
    })();

    await drainGC(6);
    const chart = new Chart();
    writeProperty(chart, "series", value);
    expect(chart.series).toEqual(new Map([["monday", 3]]));
});

test("an instance of a registered class keeps its fields and overrides while native code holds it", async () => {
    handOver(new ProbeImpl());
    await drainGC(6);
    expect((heldAt(0) as ProbeImpl).value).toBe(7);
    expect(callProbe(heldAt(0))).toBe(7);
});

test("a signal handler keeps running while native code holds the object it was connected through", async () => {
    let calls = 0;

    (() => {
        const probe = newProbe();

        onSignal(probe, "disposing", () => {
            calls += 1;
        });

        handOver(probe);
    })();

    await drainGC(6);
    emitDisposing(heldAt(0));
    expect(calls).toBe(1);
});

test("a function connected with signalConnectClosure runs until native code lets go of the object", async () => {
    let calls = 0;

    const id = (() => {
        const probe = newProbe();

        GObject.signalConnectClosure(
            probe,
            "disposing",
            () => {
                calls += 1;
            },
            false,
        );

        handOver(probe);

        return getId(probe);
    })();

    await drainGC(6);
    emitDisposing(heldAt(0));
    expect(calls).toBe(1);
    release();
    expect(await isFinalized(id)).toBe(true);
    expect(calls).toBe(1);
    expect(disposals(id)).toBe(1);
});

test("an emission hook runs for an object native code holds while its wrapper is being collected", async () => {
    const emitters: number[] = [];
    const signalId = GObject.signalLookup("disposing", LifetimeProbe);

    const hookId = GObject.signalAddEmissionHook(signalId, 0, (_hint, values) => {
        emitters.push(getId(values[0]?.getObject() as LifetimeProbe));

        return true;
    });

    try {
        const id = (() => {
            const probe = newProbe();
            handOver(probe);

            return getId(probe);
        })();

        await new Promise((resolve) => setImmediate(resolve));
        globalThis.gc?.();
        emitHeldDisposing(0);
        expect(emitters).toEqual([id]);
    } finally {
        GObject.signalRemoveEmissionHook(signalId, hookId);
    }
});

test("a notify handler keeps running while native code holds its object", async () => {
    const counts: number[] = [];

    (() => {
        const probe = newProbe();

        probe.on("notify::count", () => {
            counts.push(getCount(probe));
        });

        handOver(probe);
    })();

    await drainGC(6);
    bump(heldAt(0));
    expect(counts).toEqual([1]);
});

test.each(CALLBACK_WRITES)(
    "a function written to a callback property %s runs until its object ends",
    async (_name, write) => {
        await expectCallbackKept(write);
    },
);

test("replacing and clearing a callback property releases its functions while native code holds the object", async () => {
    const { wrapper, replaced, current, id } = (() => {
        const first: StoredCallback = (value) => value + 1;
        const second: StoredCallback = (value) => value + 2;
        const object = new CallbackObject({ callback: first });
        object.callback = second;
        hold(getHandle(object));

        return {
            wrapper: new WeakRef(object),
            replaced: new WeakRef(first),
            current: new WeakRef(second),
            id: object.id,
        };
    })();

    try {
        expect(await didSettle(() => replaced.deref() === undefined)).toBe(true);
        expect(invokeHeld(40)).toBe(42);

        (() => {
            const object = wrapper.deref();

            if (object === undefined) {
                throw new Error("The held object lost its wrapper");
            }

            object.callback = null;
        })();

        expect(await didSettle(() => current.deref() === undefined)).toBe(true);
        expect(invokeHeld(40)).toBe(-1);
    } finally {
        releaseCallbackObject();
    }

    expect(await didSettle(() => wrapper.deref() === undefined && wasFinalized(id) === true)).toBe(true);
});

test("a property binding keeps its transform once the wrappers of both ends are collected", async () => {
    const sourceWrapper = (() => {
        const source = newProbe();
        const target = newProbe();

        source.bindPropertyFull("count", target, "count", GObject.BindingFlags.DEFAULT, (_binding, value) => [
            true,
            Number(value) * 10,
        ]);

        handOver(target);

        return handOver(source);
    })();

    expect(await isCollected(sourceWrapper)).toBe(true);
    bump(heldAt(1));
    expect(getCount(heldAt(0))).toBe(10);
});

test("an action keeps its activate handler while a native action group holds it", async () => {
    let activations = 0;

    (() => {
        const group = new Gio.SimpleActionGroup();
        const action = new Gio.SimpleAction({ name: "open" });

        action.on("activate", () => {
            activations += 1;
        });

        group.addAction(action);
        handOver(group);
    })();

    await drainGC(6);
    (heldAt(0) as Gio.SimpleActionGroup).activateAction("open", null);
    expect(activations).toBe(1);
});
