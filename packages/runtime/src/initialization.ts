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

const BINDING_SYNC_CREATE = 2;

const UNREADABLE_GIVEN_PROPERTIES: Set<string> = new Set(["VtePty.fd"]);

const requiresInitialization: unique symbol = Symbol("gtkx.requiresInitialization");

type Initializable = { readonly [requiresInitialization]: bigint };

const uninitialized: WeakMap<object, ReadonlySet<string>> = new WeakMap();
const initializing: WeakSet<object> = new WeakSet();
const kept: WeakSet<object> = new WeakSet();

function uninitializedRefusal(instance: object, use: string): Error {
    return new Error(
        `Cannot ${use} on an instance of ${classLabel(instance.constructor as AnyClass)} before it is initialized. ` +
            "Call its init method, or await its initAsync method, first",
    );
}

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

function assertInitializedForRead(instance: object, name: string): void {
    if (uninitialized.has(instance) && getDeclaredPropertyName(instance, toCamelIdentifier(name)) === undefined) {
        assertLibraryPropertyReadable(instance, name);
    }
}

const PROPERTY_READERS: Record<string, (args: unknown[]) => unknown[]> = {
    getProperty: ([name]) => [name],
    getv: ([names]) => (Array.isArray(names) ? (names as unknown[]) : []),
    bindProperty: boundSourceProperties,
    bindPropertyFull: boundSourceProperties,
};

function boundSourceProperties([name, , , flags]: unknown[]): unknown[] {
    return (Number(flags) & BINDING_SYNC_CREATE) === 0 ? [] : [name];
}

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

function guardLibraryMembers(klass: AnyClass, libraryType: bigint): void {
    if (!INITIALIZATION_INTERFACES.some((name) => typeIsA(libraryType, typeFromName(name)))) {
        return;
    }

    const parent = getParentClass(klass) as AnyClass;
    const guards = guardedMembers(parent, getExactWrapperClass(libraryType));

    insertLayer(klass, createLayer(parent, { ...guards, [requiresInitialization]: { value: libraryType } }));
}

function expectInitialization(instance: object, given: string[]): void {
    if (requiresInitialization in instance) {
        uninitialized.set(instance, new Set(given));
    }
}

function registerConstructedWrapper(handle: ExternalObject<Handle>, instance: object): void {
    registerWrapper(handle, instance);

    if (uninitialized.has(instance)) {
        kept.add(instance);
        gObjectRef(handle);
    }
}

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
