import { type AnyClass, getParentClass, toCamelIdentifier } from "@gtkx/utils";
import { bind } from "./bind.js";
import { objectT, voidT } from "./descriptors.js";
import { createLayer, insertLayer } from "./mixin.js";
import type { ExternalObject, Handle } from "./native.js";
import { getParamOwnerType, isParamConstructed, isParamConstructOnly } from "./param-spec.js";
import { getDeclaredPropertyName, propertyCheckFor } from "./properties.js";
import { classLabel, getClassType, getExactWrapperClass, getHandle, registerWrapper } from "./registry.js";
import { TYPE_OBJECT, typeFromName, typeIsA, typeName } from "./type.js";
import { VFUNC_METHOD_PATTERN } from "./vfunc.js";

const GOBJECT = "libgobject-2.0.so.0";
const gObjectRef = bind(GOBJECT, "g_object_ref", [objectT("borrowed")], voidT);
const gObjectUnref = bind(GOBJECT, "g_object_unref", [objectT("borrowed")], voidT);
const INITIALIZATION_INTERFACES = ["GAsyncInitable", "GInitable"];
const UNGUARDED_METHODS: Set<string> = new Set(["constructor", "init", "initAsync", "initFinish", "newFinish"]);

/** `GObject.BindingFlags.SYNC_CREATE`, with which a new binding reads its source property at once. */
const BINDING_SYNC_CREATE = 2;

/**
 * Construct-only properties that their library cannot read before `init` even when the constructor was given them, by
 * the GType that declares them.
 */
const UNREADABLE_GIVEN_PROPERTIES: Set<string> = new Set(["VtePty.fd"]);

/** Holds, on the instances of a class whose library has to initialize them after construction, that library's GType. */
const requiresInitialization: unique symbol = Symbol("gtkx.requiresInitialization");

type Initializable = { readonly [requiresInitialization]: bigint };

/** The objects whose initialization has not succeeded, with the properties their constructor was given. */
const uninitialized: WeakMap<object, ReadonlySet<string>> = new WeakMap();
const initializing: WeakSet<object> = new WeakSet();
const kept: WeakSet<object> = new WeakSet();

function uninitializedRefusal(instance: object, use: string): Error {
    return new Error(
        `Cannot ${use} on an instance of ${classLabel(instance.constructor as AnyClass)} before it is initialized. ` +
            "Call its init method, or await its initAsync method, first",
    );
}

/**
 * Throws when an object that is not initialized cannot answer a read of a property its library declares. A construct
 * property can be read, and a construct-only one if the constructor was given it.
 */
function assertLibraryPropertyReadable(instance: object, name: string): void {
    const given = uninitialized.get(instance);

    if (given === undefined || initializing.has(instance)) {
        return;
    }

    const check = propertyCheckFor((instance as Initializable)[requiresInitialization], name);

    if (check === null) {
        return;
    }

    const canAnswer = isParamConstructOnly(check.flags)
        ? given.has(check.propertyName) &&
          !UNREADABLE_GIVEN_PROPERTIES.has(`${typeName(getParamOwnerType(check.handle)) ?? ""}.${check.propertyName}`)
        : isParamConstructed(check.flags);

    if (!canAnswer) {
        throw uninitializedRefusal(instance, `read property '${check.propertyName}'`);
    }
}

/**
 * Throws when an object that is not initialized cannot answer a read by name, as `assertLibraryPropertyReadable` does,
 * unless a registered class redeclares the property.
 */
function assertInitializedForRead(instance: object, name: string): void {
    if (uninitialized.has(instance) && getDeclaredPropertyName(instance, toCamelIdentifier(name)) === undefined) {
        assertLibraryPropertyReadable(instance, name);
    }
}

/** The methods of `GObject.Object` that read properties of the object, and the names each call reads. */
const PROPERTY_READERS: Record<string, (args: unknown[]) => unknown[]> = {
    getProperty: ([name]) => [name],
    getv: ([names]) => (Array.isArray(names) ? (names as unknown[]) : []),
    bindProperty: boundSourceProperties,
    bindPropertyFull: boundSourceProperties,
};

function boundSourceProperties([name, , , flags]: unknown[]): unknown[] {
    return (Number(flags) & BINDING_SYNC_CREATE) === 0 ? [] : [name];
}

/** The members of a library's class and of its ancestors below `GObject.Object`, the nearest declaration of each. */
function libraryMembers(libraryClass: AnyClass): Map<string, PropertyDescriptor> {
    const members: Map<string, PropertyDescriptor> = new Map();
    let current: AnyClass | null = libraryClass;

    while (current !== null && getClassType(current) !== TYPE_OBJECT) {
        for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(current.prototype))) {
            members.getOrInsert(name, descriptor);
        }

        current = getParentClass(current);
    }

    return members;
}

function callInherited(parent: AnyClass, name: string, instance: object, args: unknown[]): unknown {
    return Reflect.apply(Reflect.get(parent.prototype, name) as (...args: unknown[]) => unknown, instance, args);
}

function guardedMethod(parent: AnyClass, name: string): PropertyDescriptor {
    return {
        value(this: object, ...args: unknown[]): unknown {
            if (uninitialized.has(this) && !initializing.has(this)) {
                throw uninitializedRefusal(this, `call '${name}'`);
            }

            return callInherited(parent, name, this, args);
        },
        writable: true,
        configurable: true,
    };
}

function guardedReader(parent: AnyClass, name: string, readNames: (args: unknown[]) => unknown[]): PropertyDescriptor {
    return {
        value(this: object, ...args: unknown[]): unknown {
            for (const property of readNames(args)) {
                assertInitializedForRead(this, String(property));
            }

            return callInherited(parent, name, this, args);
        },
        writable: true,
        configurable: true,
    };
}

function guardedAccessor(parent: AnyClass, name: string, accessor: PropertyDescriptor): PropertyDescriptor {
    return {
        ...accessor,
        get(this: object): unknown {
            assertLibraryPropertyReadable(this, name);

            return Reflect.get(parent.prototype, name, this);
        },
    };
}

function guardedMembers(parent: AnyClass, libraryClass: AnyClass): PropertyDescriptorMap {
    const guards: PropertyDescriptorMap = {};

    for (const [name, readNames] of Object.entries(PROPERTY_READERS)) {
        guards[name] = guardedReader(parent, name, readNames);
    }

    for (const [name, descriptor] of libraryMembers(libraryClass)) {
        if (descriptor.get !== undefined) {
            guards[name] = guardedAccessor(parent, name, descriptor);
        } else if (
            typeof descriptor.value === "function" &&
            !UNGUARDED_METHODS.has(name) &&
            !VFUNC_METHOD_PATTERN.test(name)
        ) {
            guards[name] = guardedMethod(parent, name);
        }
    }

    return guards;
}

/**
 * Makes the methods and the property reads that `klass` inherits from a library's class throw until the object is
 * initialized, when that class implements `Gio.Initable` or `Gio.AsyncInitable`. Signals, property writes, the reads
 * `assertLibraryPropertyReadable` allows and the methods that initialize the object work before.
 *
 * @param klass The class `registerClass` registers.
 * @param libraryType The GType of the library's class it extends.
 */
function guardLibraryMembers(klass: AnyClass, libraryType: bigint): void {
    if (!INITIALIZATION_INTERFACES.some((name) => typeIsA(libraryType, typeFromName(name)))) {
        return;
    }

    const parent = getParentClass(klass) as AnyClass;
    const guards = guardedMembers(parent, getExactWrapperClass(libraryType));

    insertLayer(klass, createLayer(parent, { ...guards, [requiresInitialization]: { value: libraryType } }));
}

/**
 * Records that the library has to initialize the object that is about to be constructed, if its class requires that.
 *
 * @param instance The wrapper the object will be bound to.
 * @param given The canonical names of the properties its constructor is given a value for.
 */
function expectInitialization(instance: object, given: string[]): void {
    if (requiresInitialization in instance) {
        uninitialized.set(instance, new Set(given));
    }
}

/**
 * Binds the wrapper of an object that JavaScript constructs, as `registerWrapper` does. An object its library has to
 * initialize is kept alive until that is first tried, because a finalizer may read what only `init` sets, as the one of
 * `UPowerGlib.Client` does.
 */
function registerConstructedWrapper(handle: ExternalObject<Handle>, instance: object): void {
    registerWrapper(handle, instance);

    if (uninitialized.has(instance)) {
        kept.add(instance);
        gObjectRef(handle);
    }
}

/**
 * Runs the `init` or finish function of an object. Its other methods and its properties work while it runs, also
 * after a nested call for the parent's virtual function fails, and once it succeeds.
 *
 * @param instance The object to initialize.
 * @param initialize Initializes the object, and throws or returns `false` when that fails.
 */
function runInitialization(instance: object, initialize: () => unknown): unknown {
    const isOutermost = !initializing.has(instance);
    initializing.add(instance);

    try {
        const result = initialize();

        if (result !== false) {
            uninitialized.delete(instance);
        }

        return result;
    } finally {
        if (isOutermost) {
            initializing.delete(instance);
        }

        if (kept.delete(instance)) {
            gObjectUnref(getHandle(instance));
        }
    }
}

/**
 * Runs the `initAsync` of an object. Its other methods and its properties work until the promise settles, because the
 * signal handlers and virtual functions that the library calls meanwhile may use them.
 *
 * @param instance The object to initialize.
 * @param initialize Starts the initialization, which ends in a finish function that `runInitialization` runs.
 */
async function awaitInitialization(instance: object, initialize: () => unknown): Promise<unknown> {
    const isOutermost = !initializing.has(instance);
    initializing.add(instance);

    try {
        return await initialize();
    } finally {
        if (isOutermost) {
            initializing.delete(instance);
        }
    }
}

export {
    assertInitializedForRead,
    awaitInitialization,
    expectInitialization,
    guardLibraryMembers,
    registerConstructedWrapper,
    runInitialization,
};
