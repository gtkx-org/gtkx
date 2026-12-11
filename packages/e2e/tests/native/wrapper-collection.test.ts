import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { onSignal } from "@gtkx/runtime";
import { collectWrappers } from "@gtkx/runtime/internal";
import { afterEach, expect, test } from "vitest";
import {
    bump,
    callProbe,
    getCount,
    emitDisposing,
    getId,
    heldAt,
    holdNatively,
    isFinalized,
    type LifetimeProbe,
    newProbe,
    ProbeImpl,
    release,
} from "./helpers/lifetime-probe.js";
import { didSettle, drainGC } from "./helpers/memory.js";

collectWrappers();

afterEach(() => {
    release();
});

const handOver = <T extends GObject.Object>(object: T): WeakRef<T> => {
    holdNatively(object);

    return new WeakRef(object);
};

const isCollected = (wrapper: WeakRef<object>): Promise<boolean> => didSettle(() => wrapper.deref() === undefined);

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
