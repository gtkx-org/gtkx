import type { ExternalObject, Handle } from "./native.js";

const readonlyHandles: WeakSet<ExternalObject<Handle>> = new WeakSet();

const readonlyPrototypes: WeakMap<object, object> = new WeakMap();

/** Marks a handle as a view of memory its library declares `const`, which no wrapper of it writes. */
const markReadonly = (handle: ExternalObject<Handle>): void => {
    readonlyHandles.add(handle);
};

/** Whether a handle is a view of memory its library declares `const`, or of a record embedded in such memory. */
const isReadonly = (handle: ExternalObject<Handle>): boolean => readonlyHandles.has(handle);

const createReadonlyPrototype = (prototype: object): object => {
    const view = Object.create(prototype) as object;
    const seen: Set<PropertyKey> = new Set();

    for (
        let layer: object | null = prototype;
        layer !== null && layer !== Object.prototype;
        layer = Object.getPrototypeOf(layer) as object | null
    ) {
        for (const key of Reflect.ownKeys(layer)) {
            const accessor = Object.getOwnPropertyDescriptor(layer, key);

            if (!seen.has(key) && accessor?.set !== undefined) {
                const getter: PropertyDescriptor = { ...accessor };
                delete getter.set;
                Object.defineProperty(view, key, getter);
            }

            seen.add(key);
        }
    }

    return view;
};

/**
 * The prototype of read-only wrappers of `prototype`'s instances. It inherits from `prototype` and redeclares every
 * accessor along its chain with the getter alone, so assigning a field of such a wrapper throws in strict code and
 * changes nothing otherwise.
 */
const readonlyPrototypeFor = (prototype: object): object =>
    readonlyPrototypes.getOrInsertComputed(prototype, createReadonlyPrototype);

export { isReadonly, markReadonly, readonlyPrototypeFor };
