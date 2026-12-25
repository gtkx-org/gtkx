import {
    type ExternalObject,
    findBorrowedFundamentalKey,
    findOwnedFundamentalKey,
    getType,
    getTypeClass,
    getWrapper,
    type Handle,
    retainWrapper,
    setWrapper,
} from "./native.js";
import { type AnyClass, walkClassChain } from "@gtkx/utils";
import { markAsUncloneable } from "node:worker_threads";
import type { Descriptor } from "./descriptor-types.js";
import { reportDroppedClass } from "./dropped-classes.js";
import { forgetFundamentalWrapper, getFundamentalWrapper, setFundamentalWrapper } from "./fundamental-cache.js";
import { copyLayerMembers, createMixinLayer, createMixinMembers, type Mixin } from "./mixin.js";
import {
    TYPE_INVALID,
    TYPE_OBJECT,
    isTypedClass,
    isTypedEnum,
    type TypedClass,
    typeFundamental,
    typeInterfaces,
    typeIsA,
    typeName,
    typeParent,
    valueIsA,
} from "./type.js";
import { describeValueKind, instanceClassName } from "./value-description.js";
import { initializeWrapper } from "./wrapper-brand.js";

/**
 * Static side of `C` without members named `K`, preserving its abstract construct signature.
 * Generated subclasses redeclare their own statics, allowing narrower types than the parent.
 * Keeping the signature abstract also supports abstract base classes.
 */
type StaticBase<C, K extends PropertyKey> = Omit<C, K> &
    (C extends abstract new (...args: infer A) => infer R ? abstract new (...args: A) => R : never);

/**
 * Static side of `C` whose constructor produces `I`. Generated wrappers export a registered
 * constant and a separate instance interface for declaration merging and module augmentation;
 * this type makes constructing the constant return that interface.
 *
 * `S` is the construct signature. The default takes `C`'s parameters and returns `I`, without the
 * documentation of `C`'s constructor. Pass a signature that repeats that documentation to keep it in editors.
 */
type WrapperClass<
    C,
    I,
    S = C extends new (...args: infer A) => unknown
        ? new (...args: A) => I
        : C extends abstract new (...args: infer A) => unknown
          ? abstract new (...args: A) => I
          : never,
> = Omit<C, "prototype"> & {
    /** Prototype retyped to the exported instance interface, so `instanceof` narrows to it. */
    prototype: I;
} & S;

type NativeIdentity = { readonly type: unique symbol };

type NativeIdentityKeys<T> = {
    [K in Extract<keyof T, symbol>]: T[K] extends NativeIdentity ? K : never;
}[Extract<keyof T, symbol>];

type NativeInstance<T> = Pick<T, NativeIdentityKeys<T>>;

type InterfaceClass<C, I> = C & {
    [Symbol.hasInstance](value: unknown): value is I;
};

/** One overridable vtable slot: where it sits in the vtable struct and how it is marshalled. */
type VfuncDescriptor = {
    /** GIR name of the type struct holding the slot, without its namespace, such as `WidgetClass`. */
    className: string;
    /** Name of the slot's field in that struct. */
    vfuncName: string;
    /** Byte offset of the slot within the struct. */
    byteOffset: number;
    /**
     * Byte size of an interface's vtable struct, used to bounds-check `VfuncDescriptor.byteOffset`.
     * A class struct is bounds-checked against the size `g_type_query` reports for it, so a slot in
     * one carries no size of its own.
     */
    vtableSize?: number;
    /** Whether the slot receives an instance argument; omitted for ordinary instance vfuncs. */
    hasInstanceArg?: boolean;
    /** Descriptor for each argument the slot receives. */
    argDescriptors: Descriptor[];
    /**
     * Positions in `VfuncDescriptor.argDescriptors` of the arguments, besides the instance, that a
     * call through the slot refuses `null` and `undefined` for instead of passing `NULL` to C.
     */
    requiredArgs?: number[];
    /** Descriptor for the value the slot returns. */
    returnDescriptor: Descriptor;
    /**
     * GIR marks the slot's return value as one the bindings do not surface, so a call through the
     * slot drops it and an implementation of the slot reports success in its place, while
     * `VfuncDescriptor.returnDescriptor` keeps the C type the slot is called against either way.
     */
    isReturnSkipped?: boolean;
    /**
     * The slot takes a trailing `GError**` that `VfuncDescriptor.argDescriptors` leaves out, the
     * way GIR leaves it out of a callable's parameters. A call through the slot has to append it
     * or it passes one argument fewer than the implementation reads.
     */
    canThrow?: boolean;
    /** Integer an implementation of a slot that can throw returns when it throws; zero by default. */
    errorReturn?: number;
    canCall?: boolean;
    /** Set on a slot that starts an asynchronous operation, which one method that returns a promise overrides. */
    async?: AsyncVfuncDescriptor;
};

/**
 * How one method that returns a promise fills the slot that starts an asynchronous operation and the slot that
 * finishes it. Positions count the arguments of the starting slot that an override takes in its C shape, which leave
 * out the instance.
 */
type AsyncVfuncDescriptor = {
    /** The slot that reports the operation's result. */
    finish: VfuncDescriptor;
    /** Position of the `Gio.AsyncReadyCallback`, which the method does not take. */
    callbackIndex: number;
    /** Position of the `Gio.Cancellable`, in whose place the method takes an `AbortSignal`. */
    cancellableIndex?: number;
    /**
     * Position of the address of the buffer that the bytes the method resolves with fill, which the method does not
     * take. The buffer's size is the next argument, and the finishing slot returns the number of bytes.
     */
    bufferIndex?: number;
};

/**
 * The vtable slots a wrapper class or interface exposes, keyed by the JavaScript method name that
 * overrides each one.
 */
type VfuncRegistry = Record<string, VfuncDescriptor>;
type RecordDescriptor = Extract<Descriptor, { kind: "boxed" }>;
type WrapperBinding = (handle: ExternalObject<Handle>, instance: object) => void;
/**
 * Picks the wrapper class for one handle of a registered type, such as a subclass keyed on a tag the
 * handle carries.
 */
type WrapperClassResolver = (handle: ExternalObject<Handle>) => AnyClass;

/**
 * How one property an interface declares reaches the vtable, given as the interface's own accessor
 * members. A direction introspection does not route through a vtable slot is left out, and the
 * property owns that direction's state itself.
 */
type InterfaceProperty = {
    /** Member reading the slot the property's value comes from, such as `getEnabled`. */
    getter?: string;
    /** Member writing the slot the property's value goes to, such as `setActionName`. */
    setter?: string;
};

/**
 * What an interface's vtable struct looks like, for the classes that adopt the interface.
 * `g_type_query` reports no size for an interface, so each slot's generated metadata carries the
 * struct's byte size to bounds-check the slot's offset; an interface introspection describes no
 * vtable for simply contributes no slots.
 */
type InterfaceLayout = {
    /** The slots the struct declares, keyed by the JavaScript method name that fills each one. */
    vfuncs?: VfuncRegistry;
    /**
     * The properties a vtable slot backs, keyed by canonical property name, so a class adopting the
     * interface answers `g_object_get` and `g_object_set` with what the slot holds.
     */
    properties?: Record<string, InterfaceProperty>;
};

const classRegistry: Map<bigint, AnyClass> = new Map();
const walkedClasses: Map<bigint, AnyClass | null> = new Map();
const classStructRegistry: Map<bigint, AnyClass> = new Map();
const composedClassStructRegistry: Map<bigint, AnyClass> = new Map();
const interfaceMemberRegistry: Map<bigint, object> = new Map();
const installableMembers: WeakMap<AnyClass, object> = new WeakMap();
const composedClassRegistry: Map<bigint, AnyClass> = new Map();
const boundWrappers: WeakMap<ExternalObject<Handle>, WeakRef<object>> = new WeakMap();
const ownedFundamentalKeys: WeakMap<ExternalObject<Handle>, number> = new WeakMap();
const vfuncRegistry: WeakMap<object, VfuncRegistry> = new WeakMap();
const interfaceLayoutRegistry: Map<bigint, InterfaceLayout> = new Map();
const wrapperClasses: WeakSet<AnyClass> = new WeakSet();
const derivedClasses: WeakSet<AnyClass> = new WeakSet();
const callScopedWrappers: WeakSet<object> = new WeakSet();
const typeClassHandles: Map<bigint, ExternalObject<Handle>> = new Map();
const wrapperClassResolvers: WeakMap<AnyClass, WrapperClassResolver> = new WeakMap();
const recordDescriptors: Map<bigint, RecordDescriptor> = new Map();
const wrapperCollection = { isEnabled: false };

/** Returns the object it is given, so a subclass can add its private fields to an object it did not create. */
class ExistingObject {
    constructor(instance: object) {
        return instance;
    }
}

/**
 * The native handle a wrapper holds, kept in a private field added to the wrapper, which only this module reads and
 * which the wrapper keeps alive for as long as it lives.
 */
class WrapperHandle extends ExistingObject {
    #handle: ExternalObject<Handle>;

    private constructor(instance: object, handle: ExternalObject<Handle>) {
        super(instance);
        this.#handle = handle;
    }

    static find(value: unknown): ExternalObject<Handle> | undefined {
        return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static set(instance: object, handle: ExternalObject<Handle>): void {
        if (#handle in instance) {
            instance.#handle = handle;
            return;
        }

        markAsUncloneable(instance);
        new WrapperHandle(instance, handle);
    }
}

/**
 * Returns the handles of the GTKX objects the fields of an instance hold, directly or as items of an
 * array, set or map. Accessors are not called, and private `#` fields are not visible.
 */
function getFieldHandles(instance: object): ExternalObject<Handle>[] {
    return Reflect.ownKeys(instance)
        .flatMap((key): unknown[] => {
            const value: unknown = Reflect.getOwnPropertyDescriptor(instance, key)?.value;

            if (value instanceof Map) {
                return [...value.values()];
            }

            return Array.isArray(value) || value instanceof Set ? [...value] : [value];
        })
        .map((value) => WrapperHandle.find(value))
        .filter((handle) => handle !== undefined);
}

function isObject(value: unknown): value is object {
    return (typeof value === "object" && value !== null) || typeof value === "function";
}

function setClassType(cls: AnyClass, type: bigint): void {
    (cls.prototype as { [K in keyof TypedClass]: TypedClass[K] }).__type__ = type;
}

/**
 * Returns the GType a class was registered under, or the invalid type when it carries none. The tag is
 * read off the class's own prototype, so a subclass that never went through `registerClass` reports the
 * invalid type rather than inheriting the one its parent was registered with.
 */
function getClassType(cls: AnyClass | undefined): bigint {
    const proto: object | undefined = cls?.prototype;

    if (proto === undefined || !Object.hasOwn(proto, "__type__")) {
        return TYPE_INVALID;
    }

    return (proto as TypedClass).__type__;
}

/**
 * Returns the GType the given instance's handle carries, or the invalid type when it has no handle.
 * This is the object's own type rather than the type of the class it was wrapped as, and the two differ
 * for an object GTK created itself, such as the row widget inside a `Gtk.ListView`, which GTKX wraps as
 * the nearest registered ancestor.
 *
 * @throws {Error} When the instance can no longer be used, such as an object GTKX released as the application quit.
 */
function getInstanceType(instance: object): bigint {
    const handle = WrapperHandle.find(instance);

    return handle === undefined ? TYPE_INVALID : getType(handle);
}

const classLabel = (cls: AnyClass): string => (cls.name === "" ? "an anonymous class" : `class ${cls.name}`);

/** Names a class {@link isUnregisteredClass} accepts, and what it lacks, in an error. */
const unregisteredLabel = (cls: AnyClass): string => `${classLabel(cls)}, which registerClass has not registered`;

/** Whether `value` is a subclass of a generated or registered class that was never registered itself. */
const isUnregisteredClass = (value: unknown): value is AnyClass =>
    typeof value === "function" && getClassType(value as AnyClass) === TYPE_INVALID && isTypedClass(value.prototype);

function coerceGType(value: unknown): unknown {
    if (isTypedEnum(value)) {
        return value.__type__;
    }

    if (typeof value !== "function") {
        return value;
    }

    const type = getClassType(value as AnyClass);

    if (type !== TYPE_INVALID) {
        return type;
    }

    if (isUnregisteredClass(value)) {
        throw new TypeError(`Cannot take the GType of ${unregisteredLabel(value)}`);
    }

    return value;
}

function registerClassType(cls: AnyClass, type: bigint): void {
    if (type === TYPE_INVALID) {
        return;
    }

    classRegistry.set(type, cls);
    walkedClasses.clear();
    setClassType(cls, type);
}

const isRecordDescriptor = (layout: VfuncRegistry | RecordDescriptor): layout is RecordDescriptor =>
    layout.kind === "boxed";

/**
 * Registers a wrapper class as the JS representation of a GType, with the layout its kind needs.
 * @param cls Wrapper class to associate with the type.
 * @param type GType the class wraps.
 * @param layout For a class, the vtable slots it exposes, so `registerClass` can bind the ones a
 * subclass overrides. For a boxed record, its descriptor, which decodes a value of the type converted
 * from a `GValue` with the record's size.
 */
function registerWrapperClass(cls: AnyClass, type: bigint, layout?: VfuncRegistry | RecordDescriptor): void {
    registerClassType(cls, type);

    if (type === TYPE_OBJECT) {
        // JavaScriptCore stores every array in slow storage once a Proxy joins the prototype chain of an object that
        // already serves as a prototype, so the Proxy goes in before any class extends GObject.Object.
        const link = {};
        Reflect.setPrototypeOf(link, Reflect.getPrototypeOf(cls.prototype));
        Reflect.setPrototypeOf(cls.prototype, new Proxy(link, retainOnAssignment));
    }

    if (type !== TYPE_INVALID) {
        wrapperClasses.add(cls);
    }

    if (layout === undefined) {
        return;
    }

    if (isRecordDescriptor(layout)) {
        recordDescriptors.set(type, layout);
    } else {
        registerVfuncRegistry(cls, layout);
    }
}

/** The descriptor a boxed record's wrapper class was registered with for `type`, if any. */
const getRecordDescriptor = (type: bigint): RecordDescriptor | undefined => recordDescriptors.get(type);

/**
 * Registers a resolver for native subtypes sharing one GType, such as Cairo surface types.
 *
 * The resolver runs when wrapping a handle with `cls` explicitly. It does not run when the
 * wrapper is selected from the handle's runtime GType or when a subclass is passed directly to
 * `wrapHandle`.
 *
 * @param cls Registered wrapper class whose handles need classification.
 * @param resolver Selects the wrapper class for a handle, including `cls` itself.
 * @throws If `cls` is not registered.
 */
function registerWrapperClassResolver(cls: AnyClass, resolver: WrapperClassResolver): void {
    if (!wrapperClasses.has(cls)) {
        throw new Error(
            `Cannot register a wrapper class resolver for ${cls.name}: ` +
                "register the class with registerWrapperClass first",
        );
    }

    wrapperClassResolvers.set(cls, resolver);
}

function markDerivedClass(cls: AnyClass): void {
    derivedClasses.add(cls);
}

/**
 * Registers the wrapper class of a type's class struct, such as `Gtk.WidgetClass` for `Gtk.Widget`,
 * so `registerClass` can hand a `classInit` hook the new type's class struct wrapped in it.
 * @param cls Wrapper class of the type's instances, already registered through
 * `registerWrapperClass`.
 * @param structClass Wrapper class of the type's class struct.
 */
function registerClassStruct(cls: AnyClass, structClass: AnyClass): void {
    const type = getClassType(cls);

    if (type !== TYPE_INVALID) {
        classStructRegistry.set(type, structClass);
    }
}

function collectClassStructClasses(type: bigint): AnyClass[] {
    const structs: AnyClass[] = [];
    let current = type;

    while (current !== TYPE_INVALID) {
        const structClass = classStructRegistry.get(current);

        if (structClass !== undefined) {
            structs.push(structClass);
        }

        current = typeParent(current);
    }

    return structs;
}

function composeClassStructClass(structs: AnyClass[]): AnyClass | undefined {
    const [nearest, ...ancestors] = structs;

    if (nearest === undefined || ancestors.length === 0) {
        return nearest;
    }

    const composed: AnyClass = class extends nearest {};
    Object.defineProperty(composed, "name", { value: nearest.name });

    for (const structClass of ancestors) {
        copyLayerMembers(composed, structClass.prototype);
    }

    return composed;
}

function getClassStructClass(type: bigint): AnyClass | undefined {
    const cached = composedClassStructRegistry.get(type);

    if (cached !== undefined) {
        return cached;
    }

    const composed = composeClassStructClass(collectClassStructClasses(type));

    if (composed !== undefined) {
        composedClassStructRegistry.set(type, composed);
    }

    return composed;
}

function peekedTypeLabel(type: bigint | AnyClass, gtype: bigint): string {
    const name = typeName(gtype);

    if (name !== null) {
        return name;
    }

    return typeof type === "bigint" ? String(type) : type.name;
}

function getTypeClassHandle(gtype: bigint): ExternalObject<Handle> {
    return typeClassHandles.getOrInsertComputed(gtype, getTypeClass);
}

/**
 * Returns a GObject class struct, composing the wrappers registered for its ancestry.
 * Backs generated statics such as `GObject.ObjectClass.peek` and `Gtk.WidgetClass.peek`.
 *
 * @remarks
 * The class is referenced even before its first instance exists. That reference is never
 * released: class structs live for the rest of the process.
 *
 * @param type GType or registered wrapper class.
 * @param base Optional wrapper class the requested type must derive from.
 * @returns The wrapped class struct.
 * @throws If the type is not a GObject type or does not derive from `base`.
 */
function peekTypeClass(type: bigint | AnyClass, base?: AnyClass): object {
    const gtype = typeof type === "bigint" ? type : getClassType(type);

    if (!typeIsA(gtype, TYPE_OBJECT)) {
        throw new TypeError(`peekTypeClass: '${peekedTypeLabel(type, gtype)}' is not a GObject type`);
    }

    if (base !== undefined && !typeIsA(gtype, getClassType(base))) {
        throw new TypeError(`peekTypeClass: '${peekedTypeLabel(type, gtype)}' does not derive from '${base.name}'`);
    }

    const structClass = getClassStructClass(gtype);

    if (structClass === undefined) {
        throw new TypeError(
            `peekTypeClass: no ancestor of '${peekedTypeLabel(type, gtype)}' registers a class struct wrapper`,
        );
    }

    return wrapHandle(getTypeClassHandle(gtype), structClass);
}

function resolveAncestorType(ancestor: AnyClass): bigint | undefined {
    if (derivedClasses.has(ancestor) || !wrapperClasses.has(ancestor)) {
        return undefined;
    }

    return getClassType(ancestor);
}

function resolveWrapperType(instance: object): bigint {
    const cls = instance.constructor as AnyClass | undefined;

    if (cls === undefined) {
        return TYPE_INVALID;
    }

    return walkClassChain(cls, resolveAncestorType) ?? TYPE_INVALID;
}

function defineInterfaceMethods(cls: AnyClass, type: bigint, members: object): void {
    for (const key of Reflect.ownKeys(members)) {
        const method: unknown = Object.getOwnPropertyDescriptor(members, key)?.value;

        if (key === "constructor" || typeof method !== "function") {
            continue;
        }

        const guarded = function (this: unknown, ...args: unknown[]): unknown {
            if (!valueIsA(this, type)) {
                throw new TypeError(
                    `${cls.name}.prototype.${String(key)} was called on an object that does not implement ${cls.name}`,
                );
            }

            return Reflect.apply(method, this, args);
        };

        Object.defineProperty(cls.prototype, key, { value: guarded, writable: true, configurable: true });
    }
}

/**
 * Registers a GInterface: creates its members once from `mixin`, for the classes that adopt the
 * interface to share, and defines each of its methods on `cls.prototype`, so
 * `Interface.prototype.method.call(instance, …)` reaches the interface's method on any instance that
 * implements it, even one whose class has a method of the same name. Such a call throws a `TypeError`
 * on an object that does not implement the interface.
 *
 * An interface the installed library lacks gets no GType tag, so no object is an instance of it. Its methods
 * still reach the classes generated as implementing it, and calling one throws.
 * @param cls Class carrying the interface's GType tag.
 * @param type GType of the interface, or the invalid type when the installed library lacks it.
 * @param mixin Mixin that applies the interface to a wrapper class.
 * @param layout The interface's vtable struct, so `registerClass` can bind the slots an
 * implementing class overrides and take over the ones it leaves alone.
 */
function registerInterface(cls: AnyClass, type: bigint, mixin: Mixin, layout?: InterfaceLayout): void {
    Object.defineProperty(cls, Symbol.hasInstance, {
        value: (value: unknown) => valueIsA(value, type),
        configurable: true,
        writable: true,
    });

    const members = createMixinMembers(mixin);
    installableMembers.set(cls, members);
    defineInterfaceMethods(cls, type, members);

    if (type === TYPE_INVALID) {
        return;
    }

    setClassType(cls, type);
    interfaceMemberRegistry.set(type, members);

    if (layout) {
        interfaceLayoutRegistry.set(type, layout);
    }
}

/**
 * Copies the members of registered interfaces onto a wrapper class, in the supplied order.
 * Interfaces must already be registered through `registerInterface`; generated code declares
 * them before their implementing classes.
 *
 * @param cls Wrapper class adopting the interfaces.
 * @param interfaces Registered interface classes to adopt.
 * @throws If an entry is not a registered interface.
 */
function installInterfaces(cls: AnyClass, interfaces: AnyClass[], inheritedOverrides: string[] = []): void {
    const overrides = new Set(inheritedOverrides);

    for (const iface of interfaces) {
        const members = installableMembers.get(iface);

        if (members === undefined) {
            throw new Error(`installInterfaces: ${iface.name} is not a registered interface`);
        }

        copyLayerMembers(cls, members, overrides);
    }
}

/**
 * Wraps a native handle, returning null for a null or undefined handle.
 *
 * Without `cls`, resolves the runtime GType's wrapper, composes interface mixins, and reuses an
 * existing wrapper. An instance that already carries a handle is returned unchanged. With `cls`,
 * creates a bare instance, using its `registerWrapperClassResolver` to select a subclass if registered,
 * and runs its `initializeWrapper` method. The instance of a handle marked read-only has no setters.
 *
 * @param handle Native handle to wrap.
 * @param cls Wrapper class, or omitted to resolve it from the runtime GType.
 */
function wrapHandle(handle: null | undefined, cls?: AnyClass): null;
function wrapHandle<T extends object>(handle: ExternalObject<Handle>, cls: AnyClass<T>): T;

function wrapHandle<T extends object>(handle: ExternalObject<Handle> | null | undefined, cls: AnyClass<T>): T | null;

function wrapHandle(handle: ExternalObject<Handle>, cls?: AnyClass): TypedClass;
function wrapHandle(handle: ExternalObject<Handle> | null | undefined, cls?: AnyClass): TypedClass | null;

function wrapHandle(handle: ExternalObject<Handle> | null | undefined, cls?: AnyClass): object | null {
    if (handle === null || handle === undefined) {
        return null;
    }

    if (cls === undefined) {
        return getOrCreateWrapper(handle);
    }

    const resolver = wrapperClassResolvers.get(cls);
    const prototype = (resolver === undefined ? cls : resolver(handle)).prototype;
    const instance = Object.create(prototype) as object;
    setHandle(instance, handle);
    initialize(instance);

    return instance;
}

function ownedFundamentalKey(handle: ExternalObject<Handle>): number | undefined {
    const known = ownedFundamentalKeys.get(handle);

    if (known !== undefined) {
        return known;
    }

    const key = findOwnedFundamentalKey(handle) ?? undefined;

    if (key !== undefined) {
        ownedFundamentalKeys.set(handle, key);
    }

    return key;
}

function wrapFundamentalHandle(
    handle: ExternalObject<Handle> | null | undefined,
    resolveClass: () => AnyClass,
): object | null {
    if (handle === null || handle === undefined) {
        return null;
    }

    const ownedKey = findOwnedFundamentalKey(handle);
    const key = ownedKey ?? findBorrowedFundamentalKey(handle);

    if (key !== null) {
        const existing = getFundamentalWrapper(key);

        if (existing !== undefined) {
            const existingHandle = WrapperHandle.find(existing);

            if (existingHandle !== undefined && ownedFundamentalKey(existingHandle) === key) {
                return existing;
            }

            forgetFundamentalWrapper(key);
        }
    }

    const instance: object = Object.create(resolveClass().prototype) as object;
    setHandle(instance, handle);
    if (ownedKey !== null) {
        setFundamentalWrapper(ownedKey, instance);
    }

    return instance;
}

/**
 * Returns the wrapper class registered for a GType, walking up to ancestor types,
 * and throws if none is registered.
 */
function getWrapperClass(type: bigint): AnyClass {
    const cls = resolveWrapperClass(type);

    if (!cls) {
        throw new Error(`No registered wrapper class for type '${typeName(type) ?? String(type)}'`);
    }

    return cls;
}

function getExactWrapperClass(type: bigint, label?: string): AnyClass {
    if (type === TYPE_INVALID) {
        throw new Error(
            `No GType is registered under '${label ?? String(type)}'; ` +
                "registerClass registers a class under the typeName it is given",
        );
    }

    const cls = classRegistry.get(type);

    if (cls === undefined) {
        throw new Error(
            `No wrapper class is registered for '${label ?? typeName(type) ?? String(type)}': ` +
                "its module was dropped from the bundle or never imported",
        );
    }

    return cls;
}

function isRegisteredType(type: bigint): boolean {
    return classRegistry.has(type) || interfaceMemberRegistry.has(type);
}

/**
 * Whether `registerClass` registered a GType, rather than a library.
 * @param type GType to check.
 */
function isDerivedType(type: bigint): boolean {
    const cls = classRegistry.get(type);

    return cls !== undefined && derivedClasses.has(cls);
}

function resolveWrapperClass(type: bigint): AnyClass | null {
    const cached = walkedClasses.get(type);

    if (cached !== undefined) {
        return cached;
    }

    const walked = walkWrapperClass(type);
    walkedClasses.set(type, walked);

    return walked;
}

function walkWrapperClass(type: bigint): AnyClass | null {
    let currentType = type;

    while (currentType !== TYPE_INVALID) {
        const cls = classRegistry.get(currentType);

        if (cls) {
            return cls;
        }

        currentType = typeParent(currentType);
    }

    return null;
}

function interfaceMembersFor(type: bigint): object | undefined {
    return interfaceMemberRegistry.get(type);
}

function applyInterfaceMixin(cls: AnyClass, type: bigint, baseType: bigint, applied: Set<bigint>): AnyClass {
    if (applied.has(type) || typeIsA(baseType, type)) {
        return cls;
    }

    const members = interfaceMembersFor(type);

    if (members === undefined) {
        return cls;
    }

    applied.add(type);

    return createMixinLayer(cls, members, new Set());
}

function createComposedClass(base: AnyClass, runtimeType: bigint): AnyClass {
    const baseType = getClassType(base);
    const applied: Set<bigint> = new Set();
    let cls: AnyClass = base;

    for (const type of typeInterfaces(runtimeType)) {
        cls = applyInterfaceMixin(cls, type, baseType, applied);
    }

    return applied.size === 0 ? base : cls;
}

function isWrappableBase(fallbackType: bigint): boolean {
    return fallbackType === TYPE_INVALID || typeFundamental(fallbackType) === TYPE_OBJECT;
}

function isBetweenWalkAndRuntime(fallbackType: bigint, walkedType: bigint, runtimeType: bigint): boolean {
    return fallbackType !== walkedType && typeIsA(fallbackType, walkedType) && typeIsA(runtimeType, fallbackType);
}

function chooseWrapBase(walked: AnyClass | null, fallback: AnyClass | undefined, runtimeType: bigint): AnyClass | null {
    if (fallback === undefined || !isWrappableBase(getClassType(fallback))) {
        return walked;
    }

    if (walked === null || isBetweenWalkAndRuntime(getClassType(fallback), getClassType(walked), runtimeType)) {
        return fallback;
    }

    return walked;
}

function stampComposedClass(composed: AnyClass, runtimeType: bigint): AnyClass {
    Object.defineProperty(composed, "name", { value: typeName(runtimeType) });
    setClassType(composed, runtimeType);
    wrapperClasses.add(composed);
    composedClassRegistry.set(runtimeType, composed);

    return composed;
}

function resolveComposedClass(runtimeType: bigint, fallbackClass?: () => AnyClass): AnyClass | null {
    const exact = classRegistry.get(runtimeType);

    if (exact) {
        return exact;
    }

    const cached = composedClassRegistry.get(runtimeType);

    if (cached) {
        return cached;
    }

    const walked = resolveWrapperClass(runtimeType);
    const base = chooseWrapBase(walked, fallbackClass?.(), runtimeType);

    if (base === null) {
        return null;
    }

    const composed = createComposedClass(base, runtimeType);

    if (composed !== base) {
        return stampComposedClass(composed, runtimeType);
    }

    if (base === walked) {
        return base;
    }

    return stampComposedClass(class extends base {}, runtimeType);
}

function wrapObject(value: unknown, fallbackClass?: () => AnyClass): object | null {
    return value == null ? null : getOrCreateWrapper(value as ExternalObject<Handle>, fallbackClass);
}

function wrapCallScopedObject(value: unknown, fallbackClass?: () => AnyClass): object | null {
    return value == null ? null : wrapperFor(value as ExternalObject<Handle>, bindCallScopedWrapper, fallbackClass);
}

function existingWrapperFor(handle: ExternalObject<Handle>): object | null {
    if (hasHandle(handle)) {
        return handle;
    }

    const bound = boundWrappers.get(handle)?.deref();

    if (bound !== undefined) {
        return bound;
    }

    const wrapper = getWrapper(handle);

    if (wrapper !== null && WrapperHandle.find(wrapper) === handle) {
        boundWrappers.set(handle, new WeakRef(wrapper));
    }

    return wrapper;
}

function createWrapper(handle: ExternalObject<Handle>, fallbackClass?: () => AnyClass): object {
    const runtimeType: bigint = getType(handle);

    if (runtimeType === TYPE_INVALID) {
        throw new Error("Cannot resolve runtime GLib type from handle");
    }

    const cls = resolveComposedClass(runtimeType, fallbackClass);

    if (fallbackClass === undefined) {
        reportDroppedClass(runtimeType, isRegisteredType);
    }

    if (!cls) {
        throw new Error(`Expected registered GLib type, got type ${String(runtimeType)}`);
    }

    return Object.create(cls.prototype) as object;
}

/**
 * Warns once per class or interface, as for an object that reaches JavaScript through a closure, when the production
 * bundle dropped the generated class of a wrapper's object or an interface it implements, for a caller that hands the
 * wrapper on typed only by a type argument, as a list item factory hands its items.
 * @param instance Wrapper of the object being handed on.
 */
function reportDroppedInstanceClass(instance: object): void {
    reportDroppedClass(getInstanceType(instance), isRegisteredType);
}

function wrapperFor(handle: ExternalObject<Handle>, bind: WrapperBinding, fallbackClass?: () => AnyClass): object {
    const existing = existingWrapperFor(handle);

    if (existing) {
        return existing;
    }

    const instance = createWrapper(handle, fallbackClass);
    bind(handle, instance);

    return instance;
}

function getOrCreateWrapper(handle: ExternalObject<Handle>, fallbackClass?: () => AnyClass): object {
    return wrapperFor(handle, registerWrapper, fallbackClass);
}

/** Whether a value wraps a native object or record. */
function hasHandle(value: unknown): boolean {
    return WrapperHandle.find(value) !== undefined;
}

/**
 * Returns the native handle bound to a wrapper instance.
 *
 * @throws {TypeError} When no handle is bound to the value, such as a function passed where a widget is expected.
 */
function getHandle(instance: object): ExternalObject<Handle> {
    const handle = WrapperHandle.find(instance);

    if (handle === undefined) {
        throw new TypeError(
            typeof instance === "object" && instance !== null
                ? `No native handle associated with ${instanceClassName(instance)}`
                : `Expected a native instance, got ${describeValueKind(instance)}`,
        );
    }

    return handle;
}

/**
 * Associates a native handle with a wrapper instance. The instance can no longer be posted to a worker or
 * structured-cloned: `postMessage` throws a `DataCloneError` for it, as it does for other objects that wrap native
 * resources.
 */
function setHandle(instance: object, handle: ExternalObject<Handle>): void {
    WrapperHandle.set(instance, handle);
}

function bindCallScopedWrapper(handle: ExternalObject<Handle>, instance: object): void {
    setHandle(instance, handle);
    callScopedWrappers.add(instance);
}

/**
 * Whether a wrapper was created for a single call-scoped argument because its object had no live
 * wrapper, so it carries none of the instance's JavaScript state.
 */
function isCallScopedWrapper(instance: object): boolean {
    return callScopedWrappers.has(instance);
}

function initialize(instance: object): void {
    (instance as { [initializeWrapper]?: () => void })[initializeWrapper]?.();
}

const isRetainedWrapper = (instance: object): boolean =>
    !wrapperCollection.isEnabled || !wrapperClasses.has(instance.constructor as AnyClass);

function registerWrapper(handle: ExternalObject<Handle>, instance: object): void {
    setHandle(instance, handle);
    setWrapper(handle, instance, isRetainedWrapper(instance));
    initialize(instance);
}

/**
 * Keeps the instance's JavaScript object alive for as long as native code holds its GObject, as JavaScript state
 * stored on it requires. Every JavaScript object stays that long unless `collectWrappers` was called.
 */
function keepWrapper(instance: object): void {
    retainWrapper(getHandle(instance));
}

const retainOnAssignment: ProxyHandler<object> = {
    set(target, key, value, receiver: object): boolean {
        const handle = WrapperHandle.find(receiver);

        if (wrapperCollection.isEnabled && handle !== undefined && !callScopedWrappers.has(receiver)) {
            retainWrapper(handle);
        }

        return Reflect.set(target, key, value, receiver);
    },
};

/**
 * Lets the garbage collector free the JavaScript object of a GObject that native code still holds, once JavaScript no
 * longer references it and no JavaScript state is stored on it, as GJS does and as `future.v3CollectWrappers` asks.
 * Assigning a property the object's class does not define, writing a function to a callback property, connecting a
 * signal handler through it, and `keepWrapper` store state; the instance of a JavaScript class always carries some.
 * The GObject gets a new JavaScript object when it reaches JavaScript again.
 */
function collectWrappers(): void {
    wrapperCollection.isEnabled = true;
}

function registerVfuncRegistry(cls: object, registry: VfuncRegistry): void {
    vfuncRegistry.set(cls, registry);
}

function getVfuncRegistry(cls: object): VfuncRegistry | undefined {
    return vfuncRegistry.get(cls);
}

function getInterfaceVfuncRegistry(type: bigint): VfuncRegistry | undefined {
    return interfaceLayoutRegistry.get(type)?.vfuncs;
}

function getInterfaceProperties(type: bigint): Record<string, InterfaceProperty> | undefined {
    return interfaceLayoutRegistry.get(type)?.properties;
}

export {
    classLabel,
    coerceGType,
    collectWrappers,
    getClassStructClass,
    getClassType,
    getInstanceType,
    getRecordDescriptor,
    markDerivedClass,
    peekTypeClass,
    registerClassStruct,
    registerClassType,
    registerWrapperClass,
    registerWrapperClassResolver,
    registerInterface,
    installInterfaces,
    wrapFundamentalHandle,
    wrapHandle,
    getExactWrapperClass,
    getFieldHandles,
    getWrapperClass,
    resolveWrapperClass,
    getHandle,
    setHandle,
    getVfuncRegistry,
    hasHandle,
    interfaceMembersFor,
    getInterfaceProperties,
    getOrCreateWrapper,
    getInterfaceVfuncRegistry,
    isCallScopedWrapper,
    isDerivedType,
    isUnregisteredClass,
    keepWrapper,
    registerWrapper,
    reportDroppedInstanceClass,
    resolveWrapperType,
    unregisteredLabel,
    wrapCallScopedObject,
    wrapObject,
    type InterfaceClass,
    type InterfaceProperty,
    type StaticBase,
    type VfuncDescriptor,
    type AsyncVfuncDescriptor,
    type WrapperClass,
    type NativeIdentity,
    type NativeInstance,
    type WrapperClassResolver,
};
