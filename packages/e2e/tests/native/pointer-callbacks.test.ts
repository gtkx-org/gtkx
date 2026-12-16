import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import { setObjectProperty } from "@gtkx/native";
import { type ClosureCallback, disconnectSignal, offSignal, onSignal, registerClass } from "@gtkx/runtime";
import {
    alloc,
    connectSignal,
    emitSignal,
    fromNative,
    getHandle,
    getProperty,
    getVfuncRegistry,
    installSignalDispatch,
    registerConstructProperties,
    registerWrapperClass,
    setProperty,
    t,
    toValue,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { collectLogMessages } from "./helpers/log.js";
import { didSettle, drainGC, expectReleased } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-pointer-callbacks-"));
const library = join(directory, "libgtkx-pointer-callbacks.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/pointer-callbacks.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type StoredCallback = (value: number) => number;
const callbackDescriptor = t.callback([t.int32], t.int32, { scope: "call" });
const callbackObjectType = t.bind(library, "gtkx_callback_object_get_type", [], t.biguint64)() as bigint;
const getId = t.bind(library, "gtkx_callback_object_id", [t.object()], t.uint32);
const wasFinalized = t.bind(library, "gtkx_callback_object_was_finalized", [t.uint32], t.boolean);
const invoke = t.bind(library, "gtkx_callback_object_invoke", [t.object(), t.int32], t.int32);
const invokeWriteOnly = t.bind(library, "gtkx_callback_object_invoke_write_only", [t.object(), t.int32], t.int32);
const invokeDuringNextGet = t.bind(library, "gtkx_callback_object_invoke_during_next_get", [t.object()], t.void);
const invokeOnEveryGet = t.bind(library, "gtkx_callback_object_invoke_on_every_get", [t.object()], t.void);
const invokeBeforeNextSet = t.bind(library, "gtkx_callback_object_invoke_before_next_set", [t.object()], t.void);
const failNextSet = t.bind(library, "gtkx_callback_object_fail_next_set", [t.object(), t.boolean], t.void);
const hold = t.bind(library, "gtkx_callback_object_hold", [t.object()], t.void);
const release = t.bind(library, "gtkx_callback_object_release", [], t.void);
const invokeHeld = t.bind(library, "gtkx_callback_object_invoke_held", [t.int32], t.int32);
const createCallbackObject = t.fn(library, "gtkx_callback_object_new", {
    args: [{ type: callbackDescriptor }],
    returns: t.object("full"),
    returnsCallbackOwner: true,
});

class CallbackObject extends GObject.Object {
    constructor(props: { callback?: StoredCallback | null } = {}) {
        super(props);
    }

    get id(): number {
        return getId(getHandle(this)) as number;
    }

    get callback(): StoredCallback | null {
        return getProperty(this, "callback", callbackDescriptor) as StoredCallback | null;
    }

    set callback(callback: StoredCallback | null) {
        setProperty(this, "callback", callbackDescriptor, callback);
    }

    set writeOnlyCallback(callback: StoredCallback | null) {
        setProperty(this, "write-only-callback", callbackDescriptor, callback);
    }

    invoke(value: number): number {
        return invoke(getHandle(this), value) as number;
    }
}

registerWrapperClass(CallbackObject, callbackObjectType, getVfuncRegistry(GObject.Object));
registerConstructProperties(CallbackObject, { callback: ["callback", callbackDescriptor] });
for (const ownership of ["borrowed", "full"] as const) {
    const signal = `return-object-${ownership}`;
    installSignalDispatch(CallbackObject, [signal], {
        callback: () =>
            t.callback([t.object(), t.void], t.object(ownership), {
                scope: "notified",
                hasUserData: true,
                userDataIndex: 1,
                hasDestroy: true,
                destroyKind: "closureNotify",
            }),
        emit: (instance) => emitSignal(instance, signal, [], t.object(ownership)),
    });
}

const closureDescriptor = (ownership: "borrowed" | "full") =>
    t.boxed("GClosure", {
        ownership,
        sharedLibrary: "libgobject-2.0.so.0",
        getTypeFnName: "g_closure_get_type",
        isRefCounted: true,
        size: 32,
    });
const closureHookType = t.bind(library, "gtkx_closure_hook_get_type", [], t.biguint64)() as bigint;
const runClosureHook = t.bind(library, "gtkx_closure_hook_run", [t.object(), t.int32], t.int32);
const keepClosure = t.fn(library, "gtkx_closure_keep", {
    args: [{ type: closureDescriptor("full"), isRequired: true, isClosureInvoked: true }],
    returns: t.void,
});
const runKeptClosure = t.bind(library, "gtkx_closure_run_kept", [t.object(), t.int32], t.int32);
const releaseKeptClosure = t.bind(library, "gtkx_closure_release_kept", [], t.void);

class ClosureHook extends GObject.Object {
    constructor(props: { closure?: ClosureCallback | null } = {}) {
        super(props);
    }

    set closure(closure: ClosureCallback | null) {
        setProperty(this, "closure", closureDescriptor("borrowed"), closure);
    }

    run(value: number): number {
        return runClosureHook(getHandle(this), value) as number;
    }
}

registerWrapperClass(ClosureHook, closureHookType, getVfuncRegistry(GObject.Object));
registerConstructProperties(ClosureHook, { closure: ["closure", closureDescriptor("borrowed")] });

test("factory callbacks survive native ownership and release when the returned object is finalized", async () => {
    const references = (() => {
        const callback = (value: number): number => value + 17;
        const object = createCallbackObject(callback) as CallbackObject;
        hold(getHandle(object));
        return { object: new WeakRef(object), callback: new WeakRef(callback), id: object.id };
    })();

    try {
        await drainGC();
        expect(invokeHeld(25)).toBe(42);
        expect(references.object.deref()).toBeDefined();
        expect(references.callback.deref()).toBeDefined();
        expect(wasFinalized(references.id)).toBe(false);
    } finally {
        release();
    }

    expect(
        await didSettle(
            () =>
                references.object.deref() === undefined &&
                references.callback.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});

test("factory callbacks can capture their returned object without retaining an unreachable cycle", async () => {
    const references = (() => {
        const callback = (value: number): number => value + object.id;
        const object = createCallbackObject(callback) as CallbackObject;
        expect(object.invoke(7)).toBe(object.id + 7);
        return { object: new WeakRef(object), callback: new WeakRef(callback), id: object.id };
    })();

    expect(
        await didSettle(
            () =>
                references.object.deref() === undefined &&
                references.callback.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});

test.each(["borrowed", "full"] as const)(
    "%s object signal returns survive native and synthetic emissions and release afterward",
    async (ownership) => {
        const source = new CallbackObject();
        const signal = `return-object-${ownership}`;
        const emitNative = t.fn(library, "gtkx_callback_object_emit_return_object", {
            args: [{ type: t.object() }, { type: t.boolean }],
            returns: t.object(ownership),
        });
        const ids: number[] = [];
        await expectReleased(async () => {
            const target = new CallbackObject();
            const id = target.id;
            ids.push(id);
            const handlerId = connectSignal(source, signal, {
                callback: t.callback([t.object(), t.void], t.object(ownership), {
                    scope: "notified",
                    hasUserData: true,
                    userDataIndex: 1,
                    hasDestroy: true,
                    destroyKind: "closureNotify",
                }),
                handler: () => target,
                isAfter: false,
            });
            for (let index = 0; index < 3; index++) {
                expect(emitNative(source, ownership === "full")).toBe(target);
                expect(emitSignal(source, signal, [], t.object(ownership))).toBe(target);
                await drainGC();
                expect(target.id).toBe(id);
                expect(wasFinalized(id)).toBe(false);
            }
            disconnectSignal(source, handlerId);
            return [target];
        });

        expect(await didSettle(() => ids.every((id) => wasFinalized(id) === true))).toBe(true);
    },
);

test.each(["borrowed", "full"] as const)(
    "%s object returns from generic closures survive synthetic emissions and release afterward",
    async (ownership) => {
        const source = new CallbackObject();
        const signal = `return-object-${ownership}`;
        const references = await (async () => {
            const target = new CallbackObject();
            const handler = GObject.signalConnectClosure(source, signal, () => target, false);
            try {
                for (let index = 0; index < 3; index++) {
                    expect(emitSignal(source, signal, [], t.object(ownership))).toBe(target);
                    await drainGC();
                    expect(wasFinalized(target.id)).toBe(false);
                }
            } finally {
                GObject.signalHandlerDisconnect(source, handler);
            }
            return { object: new WeakRef(target), id: target.id };
        })();
        expect(
            await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true),
        ).toBe(true);
    },
);

test("an inherited generic class closure preserves a borrowed object return", async () => {
    class Inherited extends CallbackObject {}
    const Registered = registerClass(Inherited, { typeName: "GtkxInheritedObjectReturn" });
    const signal = GObject.signalLookup("return-object-borrowed", Registered);
    const references = await (async () => {
        const target = new CallbackObject();
        const reference = new WeakRef(target);
        GObject.signalOverrideClassClosure(signal, Registered, () => reference.deref() ?? null);
        const source = new Registered();
        expect(emitSignal(source, "return-object-borrowed", [], t.object())).toBe(target);
        await drainGC();
        expect(wasFinalized(target.id)).toBe(false);
        return { object: reference, id: target.id };
    })();
    expect(await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true)).toBe(
        true,
    );
});

test("an inherited typed class closure preserves object and null returns", async () => {
    class Inherited extends CallbackObject {
        returned: WeakRef<CallbackObject> | null = null;

        onReturnObjectBorrowed(): CallbackObject | null {
            return this.returned?.deref() ?? null;
        }
    }
    const Registered = registerClass(Inherited, { typeName: "GtkxInheritedTypedObjectReturn" });
    const source = new Registered();
    const emitNative = t.fn(library, "gtkx_callback_object_emit_return_object", {
        args: [{ type: t.object() }, { type: t.boolean }],
        returns: t.object(),
    });
    expect(emitSignal(source, "return-object-borrowed", [], t.object())).toBeNull();
    const references = await (async () => {
        const target = new CallbackObject();
        source.returned = new WeakRef(target);
        expect(emitNative(source, false)).toBe(target);
        expect(emitSignal(source, "return-object-borrowed", [], t.object())).toBe(target);
        await drainGC();
        expect(wasFinalized(target.id)).toBe(false);
        source.returned = null;
        return { object: new WeakRef(target), id: target.id };
    })();
    expect(await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true)).toBe(
        true,
    );
});

test("generic closures return objects from signals without generated metadata", async () => {
    const source = new CallbackObject();
    const references = (() => {
        const target = new CallbackObject();
        const handler = GObject.signalConnectClosure(source, "return-object-unregistered", () => target, false);
        try {
            expect(emitSignal(source, "return-object-unregistered", [], t.object())).toBe(target);
        } finally {
            GObject.signalHandlerDisconnect(source, handler);
        }
        return { object: new WeakRef(target), id: target.id };
    })();
    expect(await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true)).toBe(
        true,
    );
});

test.each([false, true])(
    "non-signal closures ignore opaque invocation hints with boxed=%s arguments",
    async (boxed) => {
        const source = new CallbackObject();
        const invokeClosure = t.fn(library, "gtkx_callback_object_invoke_closure", {
            args: [
                {
                    type: t.boxed("GClosure", {
                        sharedLibrary: "libgobject-2.0.so.0",
                        getTypeFnName: "g_closure_get_type",
                    }),
                    isClosureInvoked: true,
                },
                { type: t.object() },
                { type: t.boolean },
            ],
            returns: t.object("full"),
        });
        const references = (() => {
            const target = new CallbackObject();
            expect(invokeClosure(() => target, source, boxed)).toBe(target);
            return { object: new WeakRef(target), id: target.id };
        })();
        expect(
            await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true),
        ).toBe(true);
    },
);

test("a closure property takes functions that its object invokes with values and a result until it drops them", async () => {
    const references = (() => {
        const doubled = (hook: ClosureHook, value: number): number => (hook instanceof ClosureHook ? value * 2 : -1);
        const incremented = (_hook: ClosureHook, value: number): number => value + 1;
        const hook = new ClosureHook({ closure: doubled });
        expect(hook.run(21)).toBe(42);
        hook.closure = incremented;
        expect(hook.run(41)).toBe(42);
        return { hook: new WeakRef(hook), doubled: new WeakRef(doubled), incremented: new WeakRef(incremented) };
    })();

    expect(await didSettle(() => references.doubled.deref() === undefined)).toBe(true);
    expect(
        await didSettle(() => references.hook.deref() === undefined && references.incremented.deref() === undefined),
    ).toBe(true);
});

test("a function given for a closure the callee owns lives until the callee releases it", async () => {
    const source = new CallbackObject();
    const reference = (() => {
        const tripled = (_source: CallbackObject, value: number): number => value * 3;
        keepClosure(tripled);
        return new WeakRef(tripled);
    })();

    try {
        await drainGC();
        expect(runKeptClosure(getHandle(source), 14)).toBe(42);
        expect(reference.deref()).toBeDefined();
    } finally {
        releaseKeptClosure();
    }

    expect(await didSettle(() => reference.deref() === undefined)).toBe(true);
});

const makeClosures = t.fn(library, "gtkx_closure_make", {
    args: [
        { type: t.callback([t.ref(closureDescriptor("full"))], closureDescriptor("full"), { scope: "call" }) },
        { type: t.boolean },
    ],
    returns: t.void,
});
const runMadeClosure = t.bind(library, "gtkx_closure_run_made", [t.uint32, t.object(), t.int32], t.int32);
const releaseMadeClosures = t.bind(library, "gtkx_closure_release_made", [], t.void);

test.each([false, true])(
    "functions a callback gives for closures C owns live until C releases them, which C sinks: %s",
    async (sinks) => {
        const source = new CallbackObject();
        const references = (() => {
            const tripled = (_source: CallbackObject, value: number): number => value * 3;
            const halved = (_source: CallbackObject, value: number): number => value / 2;
            makeClosures(() => [tripled, halved], sinks);
            return [new WeakRef(tripled), new WeakRef(halved)];
        })();

        try {
            await drainGC();
            expect([runMadeClosure(0, getHandle(source), 14), runMadeClosure(1, getHandle(source), 84)]).toEqual([
                42, 42,
            ]);
            expect(references.every((reference) => reference.deref() !== undefined)).toBe(true);
        } finally {
            releaseMadeClosures();
        }

        expect(await didSettle(() => references.every((reference) => reference.deref() === undefined))).toBe(true);
    },
);

const newFloatingClosure = {
    borrowed: t.fn(library, "gtkx_closure_new_floating", { args: [], returns: closureDescriptor("borrowed") }),
    full: t.fn(library, "gtkx_closure_new_floating", { args: [], returns: closureDescriptor("full") }),
};
const newFloatingClosureValue = t.fn(library, "gtkx_closure_value_new_floating", {
    args: [],
    returns: t.boxed("GValue", {
        ownership: "full",
        sharedLibrary: "libgobject-2.0.so.0",
        getTypeFnName: "g_value_get_type",
        size: 24,
    }),
    isReturnUnpacked: true,
});
const newFloatingClosureList = t.fn(library, "gtkx_closure_list_new_floating", {
    args: [],
    returns: t.list(closureDescriptor("full"), "full"),
});
const floatingClosureCalls = t.bind(library, "gtkx_closure_floating_calls", [], t.uint32);
const floatingClosureWasFinalized = t.bind(library, "gtkx_closure_floating_was_finalized", [], t.boolean);
const floatingClosureSources: [string, () => GObject.Closure][] = [
    ["returned with borrowed ownership", () => newFloatingClosure.borrowed() as GObject.Closure],
    ["returned with full ownership", () => newFloatingClosure.full() as GObject.Closure],
    ["read from a value", () => newFloatingClosureValue() as GObject.Closure],
    ["read from a list returned with full ownership", () => (newFloatingClosureList() as [GObject.Closure])[0]],
];

test.each(floatingClosureSources)("a floating closure %s is released with its handle", async (_, read) => {
    read();

    expect(await didSettle(() => floatingClosureWasFinalized() === true)).toBe(true);
});

test.each(floatingClosureSources)(
    "a floating closure %s runs while connected and is released once disconnected",
    async (_, read) => {
        const source = new CallbackObject();
        const handlerId = GObject.signalConnectClosure(source, "notify::callback", read(), false);

        try {
            await drainGC();
            expect(floatingClosureWasFinalized()).toBe(false);
            source.notify("callback");
            expect(floatingClosureCalls()).toBe(1);
        } finally {
            disconnectSignal(source, handlerId);
        }

        expect(await didSettle(() => floatingClosureWasFinalized() === true)).toBe(true);
    },
);

test.each([
    ["generic", "generic"],
    ["typed", "generic"],
    ["generic", "typed"],
    ["typed", "typed"],
] as const)("synthetic emissions retain discarded and final results from %s then %s handlers", async (first, last) => {
    for (const signal of ["return-object-last", "return-object-discard"]) {
        const source = new CallbackObject();
        const references = await (async () => {
            const targets = [new CallbackObject(), new CallbackObject()];
            const handlers = targets.map((target, index) => {
                const handler = (): CallbackObject => target;
                return (index === 0 ? first : last) === "generic"
                    ? GObject.signalConnectClosure(source, signal, handler, false)
                    : connectSignal(source, signal, {
                          callback: t.callback([t.object(), t.void], t.object(), {
                              scope: "notified",
                              hasUserData: true,
                              userDataIndex: 1,
                              hasDestroy: true,
                              destroyKind: "closureNotify",
                          }),
                          handler,
                          isAfter: false,
                      });
            });
            try {
                for (let index = 0; index < 3; index++) {
                    expect(emitSignal(source, signal, [], t.object())).toBe(
                        signal === "return-object-last" ? targets[1] : null,
                    );
                    await drainGC();
                    for (const target of targets) {
                        expect(wasFinalized(target.id)).toBe(false);
                    }
                }
            } finally {
                for (const handler of handlers) disconnectSignal(source, handler);
            }
            return targets.map((target) => ({ object: new WeakRef(target), id: target.id }));
        })();
        expect(
            await didSettle(() =>
                references.every(({ object, id }) => object.deref() === undefined && wasFinalized(id) === true),
            ),
        ).toBe(true);
    }
});

test("native re-emission of the same signal stays separate from its synthetic parent", async () => {
    const connectReentrant = t.fn(library, "gtkx_callback_object_connect_reentrant", {
        args: [{ type: t.object() }],
        returns: t.biguint64,
    });
    const nestedReturnId = t.fn(library, "gtkx_callback_object_nested_return_id", {
        args: [{ type: t.object() }],
        returns: t.uint32,
    });
    const source = new CallbackObject();
    const nativeHandler = connectReentrant(source) as bigint;
    const references = await (async () => {
        const target = new CallbackObject();
        let calls = 0;
        const handler = connectSignal(source, "return-object-reentrant", {
            callback: t.callback([t.object(), t.void], t.object(), {
                scope: "notified",
                hasUserData: true,
                userDataIndex: 1,
                hasDestroy: true,
                destroyKind: "closureNotify",
            }),
            handler: () => {
                calls++;
                return target;
            },
            isAfter: false,
        });
        try {
            expect(emitSignal(source, "return-object-reentrant", [], t.object())).toBe(target);
            expect(calls).toBe(2);
            expect(nestedReturnId(source)).toBe(target.id);
            await drainGC();
            expect(wasFinalized(target.id)).toBe(false);
        } finally {
            disconnectSignal(source, handler);
            disconnectSignal(source, nativeHandler);
        }
        return { object: new WeakRef(target), id: target.id };
    })();
    expect(await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true)).toBe(
        true,
    );
});

test("nested synthetic emissions and failed callbacks restore the enclosing emission", async () => {
    const source = new CallbackObject();
    const references = await (async () => {
        const target = new CallbackObject();
        let nested = false;
        let fail = true;
        const nestedResults: unknown[] = [];
        const handler = connectSignal(source, "return-object-borrowed", {
            callback: t.callback([t.object(), t.void], t.object(), {
                scope: "notified",
                hasUserData: true,
                userDataIndex: 1,
                hasDestroy: true,
                destroyKind: "closureNotify",
            }),
            handler: () => {
                if (nested) {
                    if (fail) throw new Error("nested callback failed");
                    return target;
                }
                nested = true;
                try {
                    nestedResults.push(emitSignal(source, "return-object-borrowed", [], t.object()));
                } finally {
                    nested = false;
                }
                return target;
            },
            isAfter: false,
        });
        try {
            expect(() => emitSignal(source, "return-object-borrowed", [], t.object())).toThrow(
                "nested callback failed",
            );
            fail = false;
            expect(emitSignal(source, "return-object-borrowed", [], t.object())).toBe(target);
            expect(nestedResults).toEqual([target]);
            await drainGC();
            expect(wasFinalized(target.id)).toBe(false);
        } finally {
            disconnectSignal(source, handler);
        }
        expect(emitSignal(source, "return-object-borrowed", [], t.object())).toBeNull();
        return { object: new WeakRef(target), id: target.id };
    })();
    expect(await didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true)).toBe(
        true,
    );
});

test("functions taking or returning a native address are not generated", () => {
    expect("pointerInReturn" in GIMarshallingTests).toBe(false);
    expect("withVoidp" in Regress.AnnotationObject.prototype).toBe(false);
    expect("various" in Regress.FooObject.prototype).toBe(false);
});

test("callables, slots and properties with a number behind a pointer of undeclared extent are not generated", () => {
    expect("in" in Regress.AnnotationObject.prototype).toBe(false);
    expect("useBuffer" in Regress.AnnotationObject.prototype).toBe(false);
    expect("functionProperty" in Regress.AnnotationObject.prototype).toBe(false);
    expect("annotationCustomDestroy" in Regress).toBe(false);
    expect("enumOutUninitialized" in GIMarshallingTests).toBe(false);
    expect("noTypeFlagsOutUninitialized" in GIMarshallingTests).toBe(false);
    expect("methodInt8ArgAndOutCallee" in GIMarshallingTests.Object.prototype).toBe(false);
    expect("vfuncMethodInt8ArgAndOutCallee" in GIMarshallingTests.Object.prototype).toBe(false);
});

test("callables passing an array of undeclared extent, or one value behind two pointers, are not generated", () => {
    expect("arrayInNonzeroNonlen" in GIMarshallingTests).toBe(false);
    expect("computeSum" in Regress.AnnotationObject.prototype).toBe(false);
    expect("methodVariantArrayIn" in GIMarshallingTests.Object.prototype).toBe(false);
});

test("opaque C buffers honor their annotated fixed scalar array shape", () => {
    const attributes = Array.from({ length: 32 }, (_, index) => index);
    expect(Regress.hasParameterNamedAttrs(42, attributes)).toBeUndefined();
    expect(() => Regress.hasParameterNamedAttrs(42, attributes.slice(1))).toThrow();
    expect(() => Regress.hasParameterNamedAttrs(42, attributes.with(0, -1))).toThrow();
});

test("callback data can precede its callback", () => {
    const values: number[][] = [];
    GIMarshallingTests.callbackUserDataBeforeCallback(17, -23, (a, b) => values.push([a, b]));
    expect(values).toEqual([[17, -23]]);
});

test("type-erased interface callbacks reach their registered implementation", () => {
    const calls: string[] = [];
    class Implementation extends Regress.FooObject implements Regress.FooSubInterfaceImpl {
        declare doBaz: Regress.FooSubInterface["doBaz"];
        vfuncDoBaz(callback: GObject.Callback): void {
            calls.push("method");
            callback();
        }
    }
    const Registered = registerClass(Implementation, {
        typeName: "GtkxTypeErasedCallbackCoverage",
        implements: [Regress.FooSubInterface],
    });
    new Registered({}).doBaz(() => calls.push("callback"));
    expect(calls).toEqual(["method", "callback"]);
});

test("constructed callback properties remain callable through native storage after collection", async () => {
    const { object, reference } = (() => {
        const callback = (value: number): number => value + 17;
        return { object: new CallbackObject({ callback }), reference: new WeakRef(callback) };
    })();

    await drainGC();
    expect(object.invoke(25)).toBe(42);
    expect(object.callback?.(25)).toBe(42);
    expect(reference.deref()).toBeDefined();
});

test("replacing and clearing callback properties releases their previous JavaScript callbacks", async () => {
    const object = new CallbackObject();
    const first = (() => {
        const callback = (value: number): number => value + 1;
        object.callback = callback;
        return new WeakRef(callback);
    })();
    await drainGC();
    expect(object.invoke(40)).toBe(41);
    const second = (() => {
        const callback = (value: number): number => value + 2;
        object.callback = callback;
        return new WeakRef(callback);
    })();

    expect(await didSettle(() => first.deref() === undefined)).toBe(true);
    expect(object.invoke(40)).toBe(42);
    expect(second.deref()).toBeDefined();
    object.callback = null;
    expect(await didSettle(() => second.deref() === undefined)).toBe(true);
    expect(object.callback).toBeNull();
    expect(object.invoke(40)).toBe(-1);
});

test("rejecting a mismatched native property value preserves its previous callback", async () => {
    const { object, reference } = (() => {
        const callback = (value: number): number => value + 30;
        return { object: new CallbackObject({ callback }), reference: new WeakRef(callback) };
    })();

    await drainGC();
    expect(() => setObjectProperty(getHandle(object), "callback", toValue(t.int32, 42))).toThrow();
    await drainGC();
    expect(object.invoke(12)).toBe(42);
    expect(object.callback?.(12)).toBe(42);
    expect(reference.deref()).toBeDefined();
});

test("saved callback getters retain their callback through replacement, clearing, and collection", async () => {
    const object = new CallbackObject();
    const saved = (() => {
        const callback = (value: number): number => value + 17;
        object.callback = callback;
        const callable = object.callback;
        if (callable === null) throw new Error("The native callback property was empty");
        return { callable, reference: new WeakRef(callback) };
    })();
    object.callback = (value) => value + 1;
    await drainGC();
    expect(saved.callable(25)).toBe(42);
    expect(object.invoke(25)).toBe(26);
    object.callback = null;
    await drainGC();
    expect(saved.callable(25)).toBe(42);
    expect(saved.reference.deref()).toBeDefined();
    expect(object.invoke(25)).toBe(-1);
});

test("collecting a saved callback getter releases its superseded callback and captured object", async () => {
    const references = (() => {
        const object = new CallbackObject();
        const callback = (value: number): number => value + object.id;
        object.callback = callback;
        const saved = object.callback;
        if (saved === null) throw new Error("The native callback property was empty");
        object.callback = null;
        expect(saved(7)).toBe(object.id + 7);
        return {
            object: new WeakRef(object),
            callback: new WeakRef(callback),
            callable: new WeakRef(saved),
            id: object.id,
        };
    })();

    expect(
        await didSettle(
            () =>
                references.callable.deref() === undefined &&
                references.callback.deref() === undefined &&
                references.object.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});

test("callback replacement during constructed retains the replacement after construction returns", async () => {
    const state: { replacement?: WeakRef<StoredCallback> } = {};
    class ReplaceDuringConstruction extends CallbackObject {
        override vfuncConstructed(): void {
            const callback = (value: number): number => value + 30;
            state.replacement = new WeakRef(callback);
            this.callback = callback;
        }
    }
    const Registered = registerClass(ReplaceDuringConstruction, {
        typeName: "GtkxCallbackReplacementDuringConstruction",
    });
    const { object, original } = (() => {
        const callback = (value: number): number => value + 20;
        return { object: new Registered({ callback }), original: new WeakRef(callback) };
    })();

    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
    expect(object.invoke(12)).toBe(42);
    expect(state.replacement?.deref()).toBeDefined();
});

test("clearing a callback during constructed releases the original after construction returns", async () => {
    class ClearDuringConstruction extends CallbackObject {
        override vfuncConstructed(): void {
            this.callback = null;
        }
    }
    const Registered = registerClass(ClearDuringConstruction, { typeName: "GtkxCallbackClearDuringConstruction" });
    const { object, original } = (() => {
        const callback = (value: number): number => value + 20;
        return { object: new Registered({ callback }), original: new WeakRef(callback) };
    })();

    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
    expect(object.callback).toBeNull();
    expect(object.invoke(12)).toBe(-1);
});

test("a callback getter saved during constructed survives clearing its original property", async () => {
    const state: { saved?: StoredCallback } = {};
    class SaveDuringConstruction extends CallbackObject {
        override vfuncConstructed(): void {
            const callback = this.callback;
            if (callback === null) throw new Error("The construction callback was empty");
            state.saved = callback;
            this.callback = null;
        }
    }
    const Registered = registerClass(SaveDuringConstruction, { typeName: "GtkxSavedCallbackDuringConstruction" });
    const { object, original } = (() => {
        const callback = (value: number): number => value + 30;
        return { object: new Registered({ callback }), original: new WeakRef(callback) };
    })();

    await drainGC();
    expect(state.saved?.(12)).toBe(42);
    expect(original.deref()).toBeDefined();
    expect(object.callback).toBeNull();
    delete state.saved;
    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
});

test("a callback getter saved by native setter reentry survives replacing the original property", async () => {
    const object = new CallbackObject();
    const state: { saved?: StoredCallback } = {};
    const original = (() => {
        const callback = (value: number): number => {
            if (value === 0) {
                const saved = object.callback;
                if (saved === null) throw new Error("The previous callback was empty");
                state.saved = saved;
            }
            return value + 30;
        };
        object.callback = callback;
        return new WeakRef(callback);
    })();

    await drainGC();
    invokeBeforeNextSet(getHandle(object));
    object.callback = (value) => value + 50;
    await drainGC();
    expect(state.saved?.(12)).toBe(42);
    expect(object.invoke(12)).toBe(62);
    object.callback = null;
    await drainGC();
    expect(state.saved?.(12)).toBe(42);
    delete state.saved;
    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
});

test("reentrant callback property notification retains the innermost replacement", async () => {
    const object = new CallbackObject();
    const state: { replaced: boolean; replacement?: WeakRef<StoredCallback> } = { replaced: false };
    const replace = (): void => {
        if (state.replaced) return;
        state.replaced = true;
        expect(object.invoke(12)).toBe(32);
        const callback = (value: number): number => value + 30;
        state.replacement = new WeakRef(callback);
        object.callback = callback;
    };
    onSignal(object, "notify::callback", replace);
    const replaced = (() => {
        const callback = (value: number): number => value + 20;
        object.callback = callback;
        return new WeakRef(callback);
    })();
    offSignal(object, "notify::callback", replace);

    expect(state.replaced).toBe(true);
    expect(await didSettle(() => replaced.deref() === undefined)).toBe(true);
    expect(object.invoke(12)).toBe(42);
    expect(state.replacement?.deref()).toBeDefined();
});

test.each(["clear", "replace"] as const)(
    "a native setter retains its final callback after a nested %s before storing",
    async (change) => {
        const object = new CallbackObject();
        const state: { nested?: WeakRef<StoredCallback> } = {};
        const original = (() => {
            const callback = (): number => {
                if (change === "clear") {
                    object.callback = null;
                } else {
                    const replacement = (value: number): number => value + 50;
                    state.nested = new WeakRef(replacement);
                    object.callback = replacement;
                }
                return 0;
            };
            object.callback = callback;
            return new WeakRef(callback);
        })();
        invokeBeforeNextSet(getHandle(object));
        const incoming = (() => {
            const callback = (value: number): number => value + 30;
            object.callback = callback;
            return new WeakRef(callback);
        })();

        await drainGC();
        expect(incoming.deref()).toBeDefined();
        expect(object.invoke(12)).toBe(42);
        expect(object.callback?.(12)).toBe(42);
        expect(await didSettle(() => original.deref() === undefined && state.nested?.deref() === undefined)).toBe(true);
        object.callback = null;
        expect(await didSettle(() => incoming.deref() === undefined)).toBe(true);
    },
);

test.each([false, true])(
    "a native setter failure preserves the callback actually stored, afterStore=%s",
    async (afterStore) => {
        const { object, original } = (() => {
            const callback = (value: number): number => value + 30;
            return { object: new CallbackObject({ callback }), original: new WeakRef(callback) };
        })();
        failNextSet(getHandle(object), afterStore);
        const { incoming, criticals } = (() => {
            const callback = (value: number): number => value + 50;
            const logged = collectLogMessages("", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
                object.callback = callback;
            });
            return { incoming: new WeakRef(callback), criticals: logged };
        })();
        expect(criticals).toHaveLength(1);

        await drainGC();
        const retained = afterStore ? incoming : original;
        const released = afterStore ? original : incoming;
        expect(retained.deref()).toBeDefined();
        expect(object.invoke(12)).toBe(afterStore ? 62 : 42);
        expect(object.callback?.(12)).toBe(afterStore ? 62 : 42);
        expect(await didSettle(() => released.deref() === undefined)).toBe(true);
        object.callback = null;
        expect(await didSettle(() => retained.deref() === undefined)).toBe(true);
    },
);

test("reconciling a callback property preserves a replacement made by its getter", async () => {
    const object = new CallbackObject();
    const state: { replacement?: WeakRef<StoredCallback> } = {};
    invokeDuringNextGet(getHandle(object));
    const incoming = (() => {
        const callback = (value: number): number => {
            const replacement = (next: number): number => next + 50;
            state.replacement = new WeakRef(replacement);
            object.callback = replacement;
            return value + 30;
        };
        object.callback = callback;
        return new WeakRef(callback);
    })();

    await drainGC();
    expect(state.replacement?.deref()).toBeDefined();
    expect(object.invoke(12)).toBe(62);
    expect(object.callback?.(12)).toBe(62);
    object.callback = null;
    expect(await didSettle(() => incoming.deref() === undefined && state.replacement?.deref() === undefined)).toBe(
        true,
    );
});

test("a getter snapshot retains its callback when reading also replaces the property", async () => {
    const object = new CallbackObject();
    const original = (() => {
        const callback = (value: number): number => {
            if (value === 0) object.callback = (next) => next + 50;
            return value + 30;
        };
        object.callback = callback;
        return new WeakRef(callback);
    })();
    invokeDuringNextGet(getHandle(object));
    const state: { saved: StoredCallback | null } = { saved: object.callback };

    await drainGC();
    expect(original.deref()).toBeDefined();
    expect(state.saved?.(12)).toBe(42);
    expect(object.invoke(12)).toBe(62);
    expect(object.callback?.(12)).toBe(62);
    state.saved = null;
    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
});

test("a property getter that writes on every read does not recurse through reconciliation", async () => {
    const object = new CallbackObject();
    invokeOnEveryGet(getHandle(object));
    const retained = (() => {
        const callback = (value: number): number => {
            if (value === 0) object.callback = callback;
            return value + 30;
        };
        object.callback = callback;
        return new WeakRef(callback);
    })();

    await drainGC();
    expect(retained.deref()).toBeDefined();
    expect(object.invoke(12)).toBe(42);
    expect(object.callback?.(12)).toBe(42);
    object.callback = null;
    expect(await didSettle(() => retained.deref() === undefined)).toBe(true);
});

test("write-only callback properties survive reentry and rejected writes without retaining unreachable objects", async () => {
    const references = await (async () => {
        const object = new CallbackObject();
        const original = (() => {
            const callback = (): number => {
                object.writeOnlyCallback = null;
                return 0;
            };
            object.writeOnlyCallback = callback;
            return new WeakRef(callback);
        })();
        invokeBeforeNextSet(getHandle(object));
        const incoming = (() => {
            const callback = (value: number): number => value + 30;
            object.writeOnlyCallback = callback;
            return new WeakRef(callback);
        })();

        await drainGC();
        expect(incoming.deref()).toBeDefined();
        expect(invokeWriteOnly(getHandle(object), 12)).toBe(42);
        failNextSet(getHandle(object), false);
        const criticals = collectLogMessages("", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
            object.writeOnlyCallback = null;
        });
        expect(criticals).toHaveLength(1);
        await drainGC();
        expect(incoming.deref()).toBeDefined();
        expect(invokeWriteOnly(getHandle(object), 12)).toBe(42);
        return { object: new WeakRef(object), original, incoming, id: object.id };
    })();

    expect(
        await didSettle(
            () =>
                references.object.deref() === undefined &&
                references.original.deref() === undefined &&
                references.incoming.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});

test.each(["clear", "replace"] as const)(
    "a stored callback can %s its own property before returning to native code",
    async (change) => {
        const object = new CallbackObject();
        const original = (() => {
            const callback = (value: number): number => {
                object.callback = change === "clear" ? null : (next) => next + 50;
                return value + 30;
            };
            object.callback = callback;
            return new WeakRef(callback);
        })();

        await drainGC();
        expect(object.invoke(12)).toBe(42);
        expect(await didSettle(() => original.deref() === undefined)).toBe(true);
        expect(object.invoke(12)).toBe(change === "clear" ? -1 : 62);
    },
);

test("a self-clearing callback remains alive until its outermost native invocation returns", async () => {
    const object = new CallbackObject();
    const original = (() => {
        const callback = (value: number): number => {
            if (value === 1) return object.invoke(0) + 1;
            object.callback = null;
            return 41;
        };
        object.callback = callback;
        return new WeakRef(callback);
    })();

    await drainGC();
    expect(object.invoke(1)).toBe(42);
    expect(await didSettle(() => original.deref() === undefined)).toBe(true);
    expect(object.invoke(1)).toBe(-1);
});

test("a reference-counted boxed lent to a callback stays shared with its lender after the callback returns", async () => {
    const box = t.boxed("GtkxSharedBox", {
        sharedLibrary: library,
        getTypeFnName: "gtkx_shared_box_get_type",
        isRefCounted: true,
    });
    const lend = t.bind(
        library,
        "gtkx_shared_box_lend",
        [t.callback([box], t.void, { scope: "call" }), t.int32],
        t.int32,
    );
    const readValue = t.bind(library, "gtkx_shared_box_value", [box], t.int32);
    const alive = t.bind(library, "gtkx_shared_boxes_alive", [], t.uint32);
    const holder: { box: unknown } = { box: null };

    expect(
        lend((lent: unknown) => {
            holder.box = lent;
        }, 7),
    ).toBe(1);
    expect(readValue(holder.box)).toBe(-7);

    holder.box = null;
    expect(await didSettle(() => alive() === 0)).toBe(true);
});

describe("a reference-counted boxed value lent to a callback whose descriptor borrows it while unique", () => {
    const box = t.boxed("GtkxSharedBox", {
        sharedLibrary: library,
        getTypeFnName: "gtkx_shared_box_get_type",
        isRefCounted: true,
        isWritableWhenUnique: true,
    });
    const viewT = t.struct("borrowed", { size: 8, isCallerAllocated: true });
    const lend = t.bind(
        library,
        "gtkx_shared_box_lend",
        [t.callback([box], t.void, { scope: "call" }), t.int32],
        t.int32,
    ) as (callback: (lent: unknown) => void, value: number) => number;
    const readValue = t.bind(library, "gtkx_shared_box_value", [box], t.int32) as (lent: unknown) => number;
    const refCount = t.bind(library, "gtkx_shared_box_ref_count", [box], t.int32) as (lent: unknown) => number;
    const fillView = t.bind(library, "gtkx_shared_box_view", [box, viewT], t.void);
    const viewValue = t.bind(library, "gtkx_shared_box_view_value", [viewT], t.int32) as (view: unknown) => number;
    const alive = t.bind(library, "gtkx_shared_boxes_alive", [], t.uint32) as () => number;

    test("is the only reference to it while the callback runs and gains none", async () => {
        const counts: number[] = [];

        expect(
            lend((lent) => {
                counts.push(refCount(lent));
            }, 7),
        ).toBe(0);
        expect(counts).toEqual([1]);
        expect(await didSettle(() => alive() === 0)).toBe(true);
    });

    test("cannot be used once the callback returns", () => {
        const kept: unknown[] = [];

        expect(
            lend((lent) => {
                kept.push(lent);
            }, 7),
        ).toBe(0);
        expect(kept).toHaveLength(1);
        for (const lent of kept) {
            expect(() => readValue(lent)).toThrow();
        }
    });

    test("ends a record filled from it when the callback returns", () => {
        const views: unknown[] = [];
        const values: number[] = [];

        lend((lent) => {
            const view = alloc(8);
            fillView(lent, view);
            values.push(viewValue(view));
            views.push(view);
        }, 7);
        expect(values).toEqual([7]);
        expect(views).toHaveLength(1);
        for (const view of views) {
            expect(() => viewValue(view)).toThrow();
        }
    });
});

class SharedBox {}

const lentSharedBox = t.boxed("GtkxSharedBox", {
    sharedLibrary: library,
    getTypeFnName: "gtkx_shared_box_get_type",
    isRefCounted: true,
});
const ownedSharedBox = t.boxed("GtkxSharedBox", {
    ownership: "full",
    sharedLibrary: library,
    getTypeFnName: "gtkx_shared_box_get_type",
    isRefCounted: true,
    fallbackClass: () => SharedBox,
});
const newSharedBox = t.fn(library, "gtkx_shared_box_new", { args: [{ type: t.int32 }], returns: ownedSharedBox });
const sharedBoxValue = t.bind(library, "gtkx_shared_box_value", [lentSharedBox], t.int32);
const sharedBoxesAlive = t.bind(library, "gtkx_shared_boxes_alive", [], t.uint32);
const fillBoxList = t.bind(library, "gtkx_shared_box_list_fill", [], t.void);
const visitBoxList = t.fn(library, "gtkx_shared_box_list_visit", {
    args: [{ type: t.callback([t.ref(ownedSharedBox, true), t.uint32], t.boolean, { scope: "call" }) }],
    returns: t.void,
});
const boxListValue = t.bind(library, "gtkx_shared_box_list_value", [t.uint32], t.int32);
const boxListRefCount = t.bind(library, "gtkx_shared_box_list_ref_count", [t.uint32], t.int32);
const clearBoxList = t.bind(library, "gtkx_shared_box_list_clear", [], t.void);
const boxListIndices = [0, 1, 2];

test.each([
    { action: "keeps", writeBack: (box: SharedBox) => box, expected: [0, 1, 2] },
    {
        action: "replaces",
        writeBack: (box: SharedBox, index: number) => (index === 1 ? newSharedBox(10) : box),
        expected: [0, 10, 2],
    },
    {
        action: "removes",
        writeBack: (box: SharedBox, index: number) => (index === 1 ? null : box),
        expected: [0, -1, 2],
    },
])("an inout boxed callback $action the box it is handed", async ({ writeBack, expected }) => {
    const seen: unknown[] = [];
    const kept = expected.filter((value) => value !== -1).length;
    fillBoxList();

    try {
        visitBoxList((box: SharedBox | null, index: number) => {
            seen.push(box === null ? null : sharedBoxValue(getHandle(box)));
            return [true, box === null ? null : writeBack(box, index)];
        });
        expect(seen).toEqual([0, 1, 2]);
        expect([boxListValue(0), boxListValue(1), boxListValue(2)]).toEqual(expected);
        expect(
            await didSettle(
                () =>
                    sharedBoxesAlive() === kept &&
                    boxListIndices.every((index) => boxListRefCount(index) === (expected[index] === -1 ? 0 : 1)),
            ),
        ).toBe(true);
    } finally {
        clearBoxList();
    }

    expect(await didSettle(() => sharedBoxesAlive() === 0)).toBe(true);
});

test("an inout object callback keeps, replaces or removes the object it is handed, and the object it removes is released", async () => {
    const visitHeld = t.fn(library, "gtkx_callback_object_visit_held", {
        args: [{ type: t.callback([t.ref(t.object("full"), true)], t.void, { scope: "call" }) }],
        returns: t.void,
    });
    const heldId = t.bind(library, "gtkx_callback_object_held_id", [], t.uint32);
    const seen: unknown[] = [];
    const original = (() => {
        const object = new CallbackObject();
        hold(getHandle(object));
        return object.id;
    })();

    try {
        visitHeld((object: CallbackObject | null) => {
            seen.push(object?.id ?? null);
            return object;
        });
        await drainGC();
        expect(heldId()).toBe(original);
        expect(wasFinalized(original)).toBe(false);

        const replacement = (() => {
            const object = new CallbackObject();
            visitHeld(() => object);
            return object.id;
        })();
        expect(heldId()).toBe(replacement);
        expect(await didSettle(() => wasFinalized(original) === true)).toBe(true);

        await expectReleased(() => {
            const handed: CallbackObject[] = [];
            visitHeld((object: CallbackObject | null) => {
                seen.push(object?.id ?? null);
                if (object !== null) handed.push(object);
                return null;
            });
            expect(heldId()).toBe(0);
            return handed;
        });
        expect(await didSettle(() => wasFinalized(replacement) === true)).toBe(true);
        expect(seen).toEqual([original, replacement]);
    } finally {
        release();
    }
});

describe("a callback lent the box it walks and each struct the box keeps", () => {
    class ListMeta {}

    const lentOwner = t.boxed("GtkxSharedBox", {
        sharedLibrary: library,
        getTypeFnName: "gtkx_shared_box_get_type",
        isRefCounted: true,
        isWritableWhenUnique: true,
        fallbackClass: () => SharedBox,
    });
    const listMeta = t.struct("borrowed", { size: 16, wrapperClass: ListMeta });
    const fillMetaList = t.bind(library, "gtkx_meta_list_fill", [], t.void);
    const visitMetaList = t.fn(library, "gtkx_meta_list_visit", {
        args: [
            { type: lentSharedBox },
            { type: t.callback([lentOwner, t.ref(listMeta, true), t.uint32], t.boolean, { scope: "call" }) },
        ],
        returns: t.boolean,
    }) as (
        owner: unknown,
        visit: (owner: SharedBox, meta: ListMeta | null, index: number) => [boolean, unknown],
    ) => boolean;
    const metaListGet = t.fn(library, "gtkx_meta_list_get", { args: [{ type: t.uint32 }], returns: listMeta }) as (
        index: number,
    ) => ListMeta;
    const metaValue = t.bind(library, "gtkx_meta_value", [listMeta], t.int32);
    const metaListValue = t.bind(library, "gtkx_meta_list_value", [t.uint32], t.int32) as (index: number) => number;
    const clearMetaList = t.bind(library, "gtkx_meta_list_clear", [], t.void);
    const boxRefCount = t.bind(library, "gtkx_shared_box_ref_count", [lentSharedBox], t.int32) as (
        box: unknown,
    ) => number;
    const metaListValues = (): number[] => [metaListValue(0), metaListValue(1), metaListValue(2)];
    const newOwner = newSharedBox as (value: number) => SharedBox;

    test.each([
        { action: "keeps", writeBack: (meta: ListMeta) => meta, expected: [0, 1, 2] },
        {
            action: "removes",
            writeBack: (meta: ListMeta, index: number) => (index === 1 ? null : meta),
            expected: [0, -1, 2],
        },
    ])("$action the struct it is handed while the box has no other reference", ({ writeBack, expected }) => {
        const box = newOwner(7);
        const counts: number[] = [];
        const seen: unknown[] = [];
        fillMetaList();

        try {
            expect(
                visitMetaList(box, (owner, meta, index) => {
                    counts.push(boxRefCount(getHandle(owner)));
                    seen.push(meta === null ? null : metaValue(getHandle(meta)));
                    return [true, meta === null ? null : writeBack(meta, index)];
                }),
            ).toBe(true);
            expect(counts).toEqual([1, 1, 1]);
            expect(seen).toEqual([0, 1, 2]);
            expect(metaListValues()).toEqual(expected);
        } finally {
            clearMetaList();
        }
    });

    test.each([
        { source: "another struct its list keeps", other: () => metaListGet(2) },
        { source: "a struct JavaScript owns", other: () => fromNative(listMeta, alloc(16)) },
    ])("refuses $source in place of the struct it is handed", ({ other }) => {
        const box = newOwner(7);
        fillMetaList();

        try {
            expect(() => visitMetaList(box, (_owner, meta, index) => [true, index === 1 ? other() : meta])).toThrow();
            expect(metaListValues()).toEqual([0, 1, 2]);
        } finally {
            clearMetaList();
        }
    });

    test("cannot use the box or the struct once the callback returns, and the caller's box still works", () => {
        const box = newOwner(7);
        const owners: SharedBox[] = [];
        const metas: ListMeta[] = [];
        fillMetaList();

        try {
            visitMetaList(box, (owner, meta) => {
                owners.push(owner);
                if (meta !== null) metas.push(meta);
                return [false, meta];
            });
            expect(owners).toHaveLength(1);
            expect(metas).toHaveLength(1);
            for (const owner of owners) {
                expect(() => boxRefCount(getHandle(owner))).toThrow();
            }
            for (const meta of metas) {
                expect(() => metaValue(getHandle(meta))).toThrow();
            }
            expect(sharedBoxValue(getHandle(box))).toBe(7);
            expect(boxRefCount(getHandle(box))).toBe(1);
        } finally {
            clearMetaList();
        }
    });
});

test("signals that pass a native address are not generated and refuse one", () => {
    const annotation = new Regress.AnnotationObject({});
    expect(() => {
        // @ts-expect-error the signal's argument is a native address
        annotation.emit("doc-empty-arg-parsing", 0x123456789abcn);
    }).toThrow();
});

test("interface signals preserve integers encoded in pointer words", () => {
    class Implementation extends GObject.Object {}
    const Registered = registerClass(Implementation, {
        typeName: "GtkxPointerWordSignalCoverage",
        implements: [Regress.TestInterface],
    });
    const object = new Registered({});
    const values: number[] = [];
    object.connect("interface-signal", (value) => values.push(value));
    object.emitSignal();
    object.emit("interface-signal", -37);
    object.emit("interface-signal", 2147483647);
    expect(values).toEqual([0, -37, 2147483647]);
});

test("self-capturing callback properties allow their object and callback to be collected", async () => {
    const references = (() => {
        const object = new CallbackObject();
        const callback = (value: number): number => object.id + value;
        object.callback = callback;
        expect(object.invoke(7)).toBe(object.id + 7);
        return { object: new WeakRef(object), callback: new WeakRef(callback), id: object.id };
    })();

    expect(
        await didSettle(
            () =>
                references.object.deref() === undefined &&
                references.callback.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});

test("native object ownership retains a callback until the native reference is released", async () => {
    const references = (() => {
        const object = new CallbackObject();
        const callback = (value: number): number => object.id + value;
        object.callback = callback;
        hold(getHandle(object));
        return { object: new WeakRef(object), callback: new WeakRef(callback), id: object.id };
    })();

    try {
        await drainGC();
        expect(invokeHeld(7)).toBe(references.id + 7);
        expect(wasFinalized(references.id)).toBe(false);
    } finally {
        release();
    }

    expect(
        await didSettle(
            () =>
                references.object.deref() === undefined &&
                references.callback.deref() === undefined &&
                wasFinalized(references.id) === true,
        ),
    ).toBe(true);
});
