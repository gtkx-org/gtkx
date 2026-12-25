import { type AnyClass, getParentClass } from "@gtkx/utils";
import { bind } from "./bind.js";
import { objectT, voidT } from "./descriptors.js";
import { createLayer, insertLayer } from "./mixin.js";
import type { ExternalObject, Handle } from "./native.js";
import { classLabel, getClassType, getExactWrapperClass, getHandle, registerWrapper } from "./registry.js";
import { TYPE_OBJECT, typeFromName, typeIsA } from "./type.js";
import { VFUNC_METHOD_PATTERN } from "./vfunc.js";

const GOBJECT = "libgobject-2.0.so.0";
const gObjectRef = bind(GOBJECT, "g_object_ref", [objectT("borrowed")], voidT);
const gObjectUnref = bind(GOBJECT, "g_object_unref", [objectT("borrowed")], voidT);
const INITIALIZATION_INTERFACES = ["GAsyncInitable", "GInitable"];
const UNGUARDED_METHODS: Set<string> = new Set(["constructor", "init", "initAsync", "initFinish", "newFinish"]);

/** Marks the instances of a class whose library has to initialize them after construction. */
const requiresInitialization: unique symbol = Symbol("gtkx.requiresInitialization");
const uninitialized: WeakSet<object> = new WeakSet();
const initializing: WeakSet<object> = new WeakSet();
const kept: WeakSet<object> = new WeakSet();

/** Names the methods of a library's class and of its ancestors below `GObject.Object`, but not those that initialize. */
function guardedMethodNames(libraryClass: AnyClass): Set<string> {
    const names: Set<string> = new Set();
    let current: AnyClass | null = libraryClass;

    while (current !== null && getClassType(current) !== TYPE_OBJECT) {
        for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(current.prototype))) {
            if (typeof value === "function" && !UNGUARDED_METHODS.has(name) && !VFUNC_METHOD_PATTERN.test(name)) {
                names.add(name);
            }
        }

        current = getParentClass(current);
    }

    return names;
}

function guardedMethod(parent: AnyClass, name: string): PropertyDescriptor {
    return {
        value(this: object, ...args: unknown[]): unknown {
            if (uninitialized.has(this) && !initializing.has(this)) {
                throw new Error(
                    `Cannot call '${name}' on an instance of ${classLabel(this.constructor as AnyClass)} before it is ` +
                        "initialized. Call its init method, or await its initAsync method, first",
                );
            }

            return Reflect.apply(Reflect.get(parent.prototype, name) as (...args: unknown[]) => unknown, this, args);
        },
        writable: true,
        configurable: true,
    };
}

/**
 * Makes the methods that `klass` inherits from a library's class throw until the object is initialized, when that class
 * implements `Gio.Initable` or `Gio.AsyncInitable`. Properties, signals and the methods that initialize it work before.
 *
 * @param klass The class `registerClass` registers.
 * @param libraryType The GType of the library's class it extends.
 */
function guardLibraryMethods(klass: AnyClass, libraryType: bigint): void {
    if (!INITIALIZATION_INTERFACES.some((name) => typeIsA(libraryType, typeFromName(name)))) {
        return;
    }

    const parent = getParentClass(klass) as AnyClass;
    const names = guardedMethodNames(getExactWrapperClass(libraryType));
    const guards = Object.fromEntries(Array.from(names, (name) => [name, guardedMethod(parent, name)]));

    insertLayer(klass, createLayer(parent, { ...guards, [requiresInitialization]: { value: true } }));
}

/**
 * Binds the wrapper of an object that JavaScript constructs, as `registerWrapper` does. An object its library has to
 * initialize is kept alive until that is first tried, because a finalizer may read what only `init` sets, as the one of
 * `UPowerGlib.Client` does.
 */
function registerConstructedWrapper(handle: ExternalObject<Handle>, instance: object): void {
    registerWrapper(handle, instance);

    if (requiresInitialization in instance) {
        uninitialized.add(instance);
        kept.add(instance);
        gObjectRef(handle);
    }
}

/**
 * Runs the `init` or finish function of an object. Its other methods work while it runs and once it succeeds.
 *
 * @param instance The object to initialize.
 * @param initialize Initializes the object, and throws or returns `false` when that fails.
 */
function runInitialization(instance: object, initialize: () => unknown): unknown {
    initializing.add(instance);

    try {
        const result = initialize();

        if (result !== false) {
            uninitialized.delete(instance);
        }

        return result;
    } finally {
        initializing.delete(instance);

        if (kept.delete(instance)) {
            gObjectUnref(getHandle(instance));
        }
    }
}

/**
 * Runs the `initAsync` of an object. Its other methods work until the promise settles, because the signal handlers and
 * virtual functions that the library calls meanwhile may use them.
 *
 * @param instance The object to initialize.
 * @param initialize Starts the initialization, which ends in a finish function that `runInitialization` runs.
 */
async function awaitInitialization(instance: object, initialize: () => unknown): Promise<unknown> {
    initializing.add(instance);

    try {
        return await initialize();
    } finally {
        initializing.delete(instance);
    }
}

export { awaitInitialization, guardLibraryMethods, registerConstructedWrapper, runInitialization };
