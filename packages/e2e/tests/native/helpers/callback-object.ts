import * as GObject from "@gtkx/gi/gobject";
import {
    getHandle,
    getProperty,
    getVfuncRegistry,
    registerConstructProperties,
    registerWrapperClass,
    setProperty,
    t,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect } from "vitest";
import { didSettle, drainGC } from "./memory.js";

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
    join(import.meta.dirname, "../fixtures/pointer-callbacks.c"),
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
const hold = t.bind(library, "gtkx_callback_object_hold", [t.object()], t.void);
const release = t.bind(library, "gtkx_callback_object_release", [], t.void);
const invokeHeld = t.bind(library, "gtkx_callback_object_invoke_held", [t.int32], t.int32);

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

const holdWithCallback = (write: (callback: StoredCallback) => CallbackObject) => {
    const callback = (value: number): number => value + 17;
    const object = write(callback);
    hold(getHandle(object));

    return { callback: new WeakRef(callback), id: object.id };
};

const CALLBACK_WRITES: [name: string, write: (callback: StoredCallback) => CallbackObject][] = [
    ["at construction", (callback) => new CallbackObject({ callback })],
    [
        "after construction",
        (callback) => {
            const object = new CallbackObject();
            object.callback = callback;

            return object;
        },
    ],
];

/**
 * Fails the test unless the function `write` gives to a callback property runs after JavaScript dropped the object and
 * a garbage collection, for as long as native code holds the object, and is released with it.
 */
const expectCallbackKept = async (write: (callback: StoredCallback) => CallbackObject): Promise<void> => {
    const { callback, id } = holdWithCallback(write);

    try {
        await drainGC(6);
        expect(invokeHeld(25)).toBe(42);
    } finally {
        release();
    }

    expect(await didSettle(() => callback.deref() === undefined && wasFinalized(id) === true)).toBe(true);
};

export {
    CALLBACK_WRITES,
    callbackDescriptor,
    CallbackObject,
    expectCallbackKept,
    hold,
    invokeHeld,
    library,
    release,
    type StoredCallback,
    wasFinalized,
};
