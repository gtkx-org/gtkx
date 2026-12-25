import { type AnyClass, getParentClass } from "@gtkx/utils";
import type { SignalHandlerId } from "./signal.js";

/**
 * The signal plumbing every base class passed to a {@link Mixin} provides, so mixed-in interface
 * members can connect and emit without knowing the concrete class.
 */
type MixinReceiver = {
    /** Connects a handler to a signal and returns its handler id. */
    connect(signal: string, handler: (...args: unknown[]) => unknown, isAfter?: boolean): SignalHandlerId;
    /** Emits a signal with the given arguments and returns whatever the emission produced. */
    emit(signal: string, ...args: unknown[]): unknown;
};

/**
 * A factory that, given a base class, returns a subclass whose own prototype members are copied onto
 * target prototypes. Only those members are copied: `super` in them refers to the base the factory was
 * given, and fields, private members and static members do not reach the target.
 */
type Mixin = (base: AnyClass<MixinReceiver>) => AnyClass;

const syntheticSignalMembers: WeakMap<object, ReadonlySet<string>> = new WeakMap();

function markSyntheticSignalMembers(klass: AnyClass, names: readonly string[]): void {
    syntheticSignalMembers.set(klass.prototype, new Set(names));
}

function isDefinedInClassChain(prototype: object, key: string | symbol): boolean {
    let current: object | null = prototype;

    while (current !== null && current !== Object.prototype) {
        if (Object.hasOwn(current, key)) {
            return true;
        }

        current = Reflect.getPrototypeOf(current);
    }

    return false;
}

function isNaturalInClassChain(prototype: object, key: string): boolean {
    let current: object | null = prototype;

    while (current !== null && current !== Object.prototype) {
        if (Object.hasOwn(current, key)) {
            return syntheticSignalMembers.get(current)?.has(key) !== true;
        }

        current = Reflect.getPrototypeOf(current);
    }

    return false;
}

function copyLayerMember(
    target: AnyClass,
    layer: object,
    key: string | symbol,
    inheritedOverrides: ReadonlySet<string | symbol>,
): void {
    if (key === "constructor") {
        return;
    }

    const isProtectedInherited = !inheritedOverrides.has(key) && isDefinedInClassChain(target.prototype, key);

    if (isProtectedInherited || Object.hasOwn(target.prototype, key)) {
        return;
    }

    const descriptor = Object.getOwnPropertyDescriptor(layer, key);

    if (descriptor !== undefined) {
        Object.defineProperty(target.prototype, key, descriptor);
    }
}

function copyLayerMembers(
    target: AnyClass,
    layer: object,
    inheritedOverrides: ReadonlySet<string | symbol> = new Set(),
): void {
    for (const key of Reflect.ownKeys(layer)) {
        copyLayerMember(target, layer, key, inheritedOverrides);
    }
}

const emptyReceiver: AnyClass<MixinReceiver> = class {
    connect(): SignalHandlerId {
        return 0n;
    }

    emit(): unknown {
        return undefined;
    }
};

function createMixinMembers(mixin: Mixin): object {
    return mixin(emptyReceiver).prototype;
}

/**
 * Copies each mixin's prototype members onto the target class prototype, skipping
 * any member already defined anywhere in the target's class chain.
 *
 * @param target The class whose prototype receives the mixin members.
 * @param mixins The mixins to apply, in order.
 */
function installMixins(target: AnyClass, mixins: Mixin[], inheritedOverrideNames: Iterable<string> = []): void {
    const inheritedOverrides = new Set(inheritedOverrideNames);

    for (const mixin of mixins) {
        copyLayerMembers(target, createMixinMembers(mixin), inheritedOverrides);
    }
}

function isProtectedLayerMember(parent: AnyClass, key: string | symbol, inheritedNames: ReadonlySet<string>): boolean {
    return (
        typeof key === "string" &&
        (key === "constructor" || inheritedNames.has(key) || isNaturalInClassChain(parent.prototype, key))
    );
}

/** Creates a subclass of `parent` with its name, whose prototype has the described members. */
function createLayer(parent: AnyClass, members: PropertyDescriptorMap): AnyClass {
    const layer: AnyClass = class extends parent {};
    Object.defineProperty(layer, "name", { value: parent.name });
    Object.defineProperties(layer.prototype, members);

    return layer;
}

function createMixinLayer(parent: AnyClass, members: object, inheritedNames: ReadonlySet<string>): AnyClass {
    const layer = createLayer(parent, {});

    for (const key of Reflect.ownKeys(members)) {
        const descriptor = Object.getOwnPropertyDescriptor(members, key);

        if (descriptor !== undefined && !isProtectedLayerMember(parent, key, inheritedNames)) {
            Object.defineProperty(layer.prototype, key, descriptor);
        }
    }

    return layer;
}

/** Puts `layer`, a subclass of `target`'s parent, between the two. */
function insertLayer(target: AnyClass, layer: AnyClass): void {
    Object.setPrototypeOf(target.prototype, layer.prototype);
    Object.setPrototypeOf(target, layer);
}

function insertMixinLayer(target: AnyClass, members: object, inheritedNames: ReadonlySet<string>): void {
    insertLayer(target, createMixinLayer(getParentClass(target) as AnyClass, members, inheritedNames));
}

export {
    copyLayerMembers,
    createLayer,
    createMixinLayer,
    createMixinMembers,
    insertLayer,
    insertMixinLayer,
    installMixins,
    markSyntheticSignalMembers,
    type Mixin,
};
