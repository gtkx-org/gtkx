import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { callParent, getClassType, onSignal, registerClass } from "@gtkx/runtime";
import {
    clearBeforeDispose,
    getHandle,
    keepInstances,
    keepWhileFollowed,
    resolveFunction,
} from "@gtkx/runtime/internal";
import { expect, test } from "vitest";
import { runFixture } from "./helpers/fixture-process.js";
import {
    callProbe,
    countEmptied,
    contentsSize,
    createAndDropNatively,
    defaults,
    disposals,
    disposedCompanion,
    disposedContentsSize,
    disposedMeasure,
    disposedProbe,
    emitDisposing,
    getCompanion,
    getId,
    isFinalized,
    CLEARED_PROBE,
    clearProbes,
    KEPT_PROBE,
    keepProbes,
    LifetimeProbe,
    measure,
    newClearedProbe,
    newKeptProbe,
    newProbe,
    ProbeImpl,
    setEmitsOnThread,
} from "./helpers/lifetime-probe.js";
import { didSettle } from "./helpers/memory.js";

const PARENT_PROBE = -1;
const PARENT_MEASURE = -1;
const overrideRuns: number[] = [];
const endingInstances: LifetimeProbe[] = [];
const finalizedTypes: (string | null)[] = [];

const countOverrideRuns = (id: number): number => overrideRuns.filter((run) => run === id).length;

const disposeAndDrop = (probe: LifetimeProbe): number => {
    probe.runDispose();

    return getId(probe);
};

const dropModelOwner = (model: Gio.ListStore): number => {
    const owner = newProbe();
    keepWhileFollowed(getHandle(owner), getHandle(model));

    return getId(owner);
};

const followOwnedModel = async (): Promise<number> => {
    const model = Gio.ListStore.new(GObject.Object);
    onSignal(model, "items-changed", () => undefined);
    const id = dropModelOwner(model);
    expect(await isFinalized(id)).toBe(false);
    expect(disposals(id)).toBe(0);
    expect(model.getNItems()).toBe(0);

    return id;
};

class HandlingProbe extends LifetimeProbe {
    value = 7;

    onDisposing(): void {
        overrideRuns.push(getId(this));
    }

    onMeasuring(): number {
        return this.value;
    }
}

class InheritingProbe extends HandlingProbe {
    override onDisposing(): void {
        super.onDisposing();
    }

    override onMeasuring(): number {
        return super.onMeasuring();
    }
}

registerClass(HandlingProbe, { typeName: `GtkxHandlingProbe${String(process.pid)}` });
registerClass(InheritingProbe, { typeName: `GtkxInheritingProbe${String(process.pid)}` });

class ClosureProbe extends LifetimeProbe {}

registerClass(ClosureProbe, { typeName: `GtkxClosureProbe${String(process.pid)}` });

GObject.signalOverrideClassClosure(GObject.signalLookup("disposing", ClosureProbe), ClosureProbe, (emitter) => {
    overrideRuns.push(getId(emitter as LifetimeProbe));
});

GObject.signalOverrideClassClosure(GObject.signalLookup("measuring", ClosureProbe), ClosureProbe, () => 7);

class EndingProbe extends LifetimeProbe {
    onEnding(): void {
        endingInstances.push(this);
        overrideRuns.push(getId(this));
    }
}

class EndingClosureProbe extends LifetimeProbe {}

registerClass(EndingProbe, { typeName: `GtkxEndingProbe${String(process.pid)}` });
registerClass(EndingClosureProbe, { typeName: `GtkxEndingClosureProbe${String(process.pid)}` });

GObject.signalOverrideClassClosure(
    GObject.signalLookup("ending", EndingClosureProbe),
    EndingClosureProbe,
    (emitter) => {
        endingInstances.push(emitter as LifetimeProbe);
        overrideRuns.push(getId(emitter as LifetimeProbe));
    },
);

class FinalizingProbe extends LifetimeProbe {
    vfuncFinalize(): void {
        finalizedTypes.push(GObject.typeNameFromInstance(this));
        callParent(FinalizingProbe, "vfuncFinalize", this);
    }
}

class CompanionProbe extends LifetimeProbe {
    companion: GObject.Object | null = null;

    vfuncCompanion(): GObject.Object | null {
        return this.companion;
    }
}

class DerivedCompanionProbe extends CompanionProbe {
    override vfuncCompanion(): GObject.Object | null {
        return this.companion;
    }
}

class ContentsProbe extends LifetimeProbe {
    contents: string | undefined = "contents";

    vfuncContents(start: number): GLib.Bytes {
        if (this.contents === undefined) {
            throw new Error("no contents");
        }

        return new GLib.Bytes(new TextEncoder().encode(this.contents.slice(start)));
    }
}

registerClass(ContentsProbe, { typeName: `GtkxContentsProbe${String(process.pid)}` });
registerClass(CompanionProbe, { typeName: `GtkxCompanionProbe${String(process.pid)}` });
registerClass(DerivedCompanionProbe, { typeName: `GtkxDerivedCompanionProbe${String(process.pid)}` });
registerClass(FinalizingProbe, { typeName: `GtkxFinalizingProbe${String(process.pid)}` });

test("a handler connected through a wrapper is disconnected once the wrapper is collected", async () => {
    let calls = 0;

    const id = (() => {
        const probe = newProbe();

        onSignal(probe, "disposing", () => {
            calls += 1;
        });

        emitDisposing(probe);

        return getId(probe);
    })();

    expect(calls).toBe(1);
    expect(await isFinalized(id)).toBe(true);
    expect(calls).toBe(1);
    expect(disposals(id)).toBe(1);
});

test("an override does not run for an instance whose wrapper was collected", async () => {
    const id = (() => {
        const probe = new ProbeImpl();
        expect(callProbe(probe)).toBe(7);

        return getId(probe);
    })();

    expect(await isFinalized(id)).toBe(true);
    expect(disposedProbe(id)).toBe(PARENT_PROBE);
    expect(disposals(id)).toBe(1);
});

test.each([
    ["a registered class", CompanionProbe],
    ["a subclass of a registered class", DerivedCompanionProbe],
])("a getter of %s returns the object it returned last once the wrapper is collected", async (_name, Probe) => {
    const companion = new GObject.Object();

    const [kept, cleared] = (() => {
        const keeping = new Probe();
        const clearing = new Probe();
        keeping.companion = companion;
        clearing.companion = companion;
        expect(getCompanion(keeping)).toBe(companion);
        expect(getCompanion(clearing)).toBe(companion);
        clearing.companion = null;
        expect(getCompanion(clearing)).toBeNull();

        return [getId(keeping), getId(clearing)] as const;
    })();

    expect(await isFinalized(kept)).toBe(true);
    expect(await isFinalized(cleared)).toBe(true);
    expect(disposedCompanion(kept)).toBe(companion);
    expect(disposedCompanion(cleared)).toBeNull();
});

test("a virtual function that has to return bytes returns empty ones once the wrapper is collected", async () => {
    const id = (() => {
        const probe = new ContentsProbe();
        expect(contentsSize(probe)).toBe(7);

        return getId(probe);
    })();

    expect(await isFinalized(id)).toBe(true);
    expect(disposedContentsSize(id)).toBe(0);
});

test("a virtual function that throws gives a caller that needs its result empty bytes", () => {
    const probe = new ContentsProbe();
    const id = getId(probe);
    probe.contents = undefined;

    expect(() => {
        probe.runDispose();
    }).toThrow();

    expect(disposedContentsSize(id)).toBe(0);
});

test.each([
    ["a registered class", HandlingProbe],
    ["a subclass of a registered class", InheritingProbe],
    ["a class given closures", ClosureProbe],
])("the handlers that the signal overrides of %s override run once the wrapper is collected", async (_name, Probe) => {
    const id = (() => {
        const probe = new Probe();
        emitDisposing(probe);
        expect(measure(probe)).toBe(7);

        return getId(probe);
    })();

    expect(countOverrideRuns(id)).toBe(1);
    expect(defaults(id)).toBe(0);
    expect(await isFinalized(id)).toBe(true);
    expect(countOverrideRuns(id)).toBe(1);
    expect(defaults(id)).toBe(1);
    expect(disposedMeasure(id)).toBe(PARENT_MEASURE);
    expect(disposals(id)).toBe(1);
});

test("the handler that a signal override overrides runs for a thread's emission once the wrapper is collected", async () => {
    const id = (() => {
        const probe = new HandlingProbe();
        setEmitsOnThread(probe);

        return getId(probe);
    })();

    expect(await isFinalized(id)).toBe(true);
    expect(countOverrideRuns(id)).toBe(0);
    expect(defaults(id)).toBe(1);
    expect(disposals(id)).toBe(1);
});

test("a signal override runs for an instance disposed while JavaScript references it", () => {
    const probe = new HandlingProbe();
    const id = getId(probe);
    probe.runDispose();
    expect(countOverrideRuns(id)).toBe(1);
    expect(defaults(id)).toBe(0);
    expect(disposedMeasure(id)).toBe(7);
});

test.each([
    [
        "signalConnectClosure",
        (probe: LifetimeProbe, handler: () => void) => GObject.signalConnectClosure(probe, "disposing", handler, false),
    ],
    [
        "signalConnectClosureById",
        (probe: LifetimeProbe, handler: () => void) =>
            GObject.signalConnectClosureById(
                probe,
                GObject.signalLookup("disposing", LifetimeProbe),
                0,
                handler,
                false,
            ),
    ],
])("a function connected with %s does not run once the wrapper is collected", async (_name, connect) => {
    let calls = 0;

    const id = (() => {
        const probe = newProbe();

        connect(probe, () => {
            calls += 1;
        });

        emitDisposing(probe);

        return getId(probe);
    })();

    expect(calls).toBe(1);
    expect(await isFinalized(id)).toBe(true);
    expect(calls).toBe(1);
    expect(disposals(id)).toBe(1);
});

test.each([
    ["a registered class", EndingProbe],
    ["a class given a closure", EndingClosureProbe],
])(
    "a default handler of %s borrows an instance that JavaScript never held and that is being disposed",
    async (_name, Probe) => {
        endingInstances.length = 0;
        const id = createAndDropNatively(getClassType(Probe));
        expect(countOverrideRuns(id)).toBe(1);
        expect(await isFinalized(id)).toBe(true);
        expect(disposals(id)).toBe(1);
        expect(countOverrideRuns(id)).toBe(1);
        expect(endingInstances).toHaveLength(1);
        expect(() => endingInstances.map(getId)).toThrow();
    },
);

test.each([
    ["a registered class", EndingProbe],
    ["a class given a closure", EndingClosureProbe],
])("a default handler of %s that borrows its emitter receives the object JavaScript references", (_name, Probe) => {
    endingInstances.length = 0;
    const probe = new Probe();
    probe.runDispose();
    expect(endingInstances).toHaveLength(1);
    expect(endingInstances[0]).toBe(probe);
    expect(countOverrideRuns(getId(probe))).toBe(1);
});

test("an emission hook does not run for an instance whose wrapper was collected and stays installed", async () => {
    const emitters: number[] = [];
    const signalId = GObject.signalLookup("disposing", LifetimeProbe);

    const hookId = GObject.signalAddEmissionHook(signalId, 0, (_hint, values) => {
        emitters.push(getId(values[0]?.getObject() as LifetimeProbe));

        return true;
    });

    try {
        const id = getId(newProbe());
        expect(await isFinalized(id)).toBe(true);
        expect(disposals(id)).toBe(1);
        expect(emitters).not.toContain(id);
        const probe = newProbe();
        emitDisposing(probe);
        expect(emitters).toContain(getId(probe));
    } finally {
        GObject.signalRemoveEmissionHook(signalId, hookId);
    }
});

test("a finalize override runs with an instance that JavaScript never held", async () => {
    finalizedTypes.length = 0;
    const id = createAndDropNatively(getClassType(FinalizingProbe));
    expect(await isFinalized(id)).toBe(true);
    expect(finalizedTypes).toEqual([`GtkxFinalizingProbe${String(process.pid)}`]);
});

test("a finalize override does not run for an instance whose wrapper was collected", async () => {
    finalizedTypes.length = 0;
    const id = getId(new FinalizingProbe());
    expect(await isFinalized(id)).toBe(true);
    expect(finalizedTypes).toEqual([]);
});

test("an instance whose dispose override defers its finalization is finalized while the application quits", async () => {
    const run = await runFixture("deferred-finalization.ts", []);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(["dispose", "finalize GtkxDeferring"]);
});

test("an object whose model is followed is kept until the model is finalized", async () => {
    expect(await isFinalized(await followOwnedModel())).toBe(true);
});

test("an object whose model nothing follows is not kept", async () => {
    const model = Gio.ListStore.new(GObject.Object);
    const id = dropModelOwner(model);
    expect(await isFinalized(id)).toBe(true);
    expect(disposals(id)).toBe(1);
    expect(model.getNItems()).toBe(0);
});

test("a type that keeps its instances empties one that lost its last reference and does not finalize it", async () => {
    keepProbes();
    const id = createAndDropNatively(KEPT_PROBE);
    expect(countEmptied(id)).toBe(1);
    expect(disposals(id)).toBe(0);
    expect(await isFinalized(id)).toBe(false);
});

test("a type that keeps its instances empties one whose wrapper was collected", async () => {
    keepProbes();
    const id = getId(newKeptProbe());
    expect(await didSettle(() => countEmptied(id) === 1)).toBe(true);
    expect(await isFinalized(id)).toBe(false);
});

test("an instance of a type that clears its instances is cleared before its class disposes it", async () => {
    clearProbes();
    const id = createAndDropNatively(CLEARED_PROBE);
    expect(disposedProbe(id)).toBe(1);
    expect(disposals(id)).toBe(1);
    expect(await isFinalized(id)).toBe(true);
});

test("an instance of a type that clears its instances is cleared once when it is disposed again", async () => {
    clearProbes();
    const id = disposeAndDrop(newClearedProbe());
    expect(await isFinalized(id)).toBe(true);
    expect(disposals(id)).toBe(2);
    expect(disposedProbe(id)).toBe(1);
});

test("clearing the instances of a type that other types can derive from throws", () => {
    expect(() => {
        clearBeforeDispose(KEPT_PROBE, resolveFunction("libgobject-2.0.so.0", "g_object_unref"));
    }).toThrow();
});

test("keeping the instances of a type that is not an object type throws", () => {
    expect(() => {
        keepInstances(GObject.TYPE_STRING, resolveFunction("libgobject-2.0.so.0", "g_object_unref"));
    }).toThrow();
});
