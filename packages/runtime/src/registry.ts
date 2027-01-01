import { type AnyClass, walkClassChain } from "@gtkx/utils";
import { markAsUncloneable } from "node:worker_threads";
import type { InterfaceImplSlot } from "./class-brand.js";
import type { Descriptor } from "./descriptor-types.js";
import { reportDroppedClass } from "./dropped-classes.js";
import { copyLayerMembers, createMixinLayer, createMixinMembers, type Mixin } from "./mixin.js";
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
import { createWrapperCache } from "./wrapper-cache.js";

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

/**
 * The type of a generated interface value, such as `Gio.ListModel`: the statics `C`, an `instanceof` that narrows to the
 * instance type `I`, and the type `TImpl` of the members that a class fills to implement the interface.
 */
type InterfaceClass<C, I, TImpl = never> = C &
    InterfaceImplSlot<TImpl, I> & { [Symbol.hasInstance](value: unknown): value is I };

type VfuncDescriptor = {
    className: string;
    vfuncName: string;
    byteOffset: number;
    vtableSize?: number;
    hasInstanceArg?: boolean;
    argDescriptors: Descriptor[];
    requiredArgs?: number[];
    hiddenArgs?: number[];
    returnDescriptor: Descriptor;
    isReturnSkipped?: boolean;
    canThrow?: boolean;
    errorReturn?: number;
    failureReturn?: number;
    isReturnRequired?: boolean;
    canCall?: boolean;
    async?: AsyncVfuncDescriptor;
};

type AsyncVfuncDescriptor = {
    finish: VfuncDescriptor;
    callbackIndex: number;
    cancellableIndex?: number;
    bufferIndex?: number;
};

type VfuncRegistry = Record<string, VfuncDescriptor>;
type RecordDescriptor = Extract<Descriptor, { kind: "boxed" }>;
type WrapperBinding = (handle: ExternalObject<Handle>, instance: object) => void;
type WrapperClassResolver = (handle: ExternalObject<Handle>) => AnyClass;

type InterfaceProperty = {
    getter?: string;
    setter?: string;
};

type InterfaceLayout = {
    vfuncs?: VfuncRegistry;
    properties?: Record<string, InterfaceProperty>;
};

const classRegistry: Map<bigint, AnyClass> = new Map();
const requestedTypes: Set<bigint> = new Set();
const fundamentalWrappers = createWrapperCache<number>();
const sharedWrappers: Map<AnyClass, (handle: ExternalObject<Handle>) => object> = new Map();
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

const retainOnAssignment: ProxyHandler<object> = {
    set(target, key, value, receiver: object): boolean {
        const handle = WrapperHandle.find(receiver);

        if (wrapperCollection.isEnabled && handle !== undefined && !callScopedWrappers.has(receiver)) {
            retainWrapper(handle);
        }

        return Reflect.set(target, key, value, receiver);
    },
};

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
 * Returns the GType a class was registered under, or the invalid type when it has none. The tag is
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
 * Returns the GType the given instance's handle has, or the invalid type when it has no handle.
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
const unregisteredLabel = (cls: AnyClass): string => `${classLabel(cls)}, which registerClass has not registered`;

const isUnregisteredClass = (value: unknown): value is AnyClass =>
    typeof value === "function" && getClassType(value as AnyClass) === TYPE_INVALID && isTypedClass(value.prototype);

function coerceGType(value: unknown): unknown {
    const type = resolveGType(value);

    if (typeof type === "bigint") {
        requestedTypes.add(type);
    }

    return type;
}

function findRequestedClass(type: bigint): (() => AnyClass) | undefined {
    const cls = type === TYPE_OBJECT || !requestedTypes.has(type) ? undefined : classRegistry.get(type);

    return cls && ((): AnyClass => cls);
}

function resolveGType(value: unknown): unknown {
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

function registerWrapperClass(cls: AnyClass, type: bigint, layout?: VfuncRegistry | RecordDescriptor): void {
    registerClassType(cls, type);

    if (type === TYPE_OBJECT) {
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

const getRecordDescriptor = (type: bigint): RecordDescriptor | undefined => recordDescriptors.get(type);

function registerSharedWrapper(cls: AnyClass, readAddress: (handle: ExternalObject<Handle>) => bigint): void {
    const wrappers = createWrapperCache<bigint>();

    sharedWrappers.set(cls, (handle) => {
        const address = readAddress(handle);
        const existing = wrappers.get(address);

        if (existing !== undefined) {
            return existing;
        }

        const wrapper = createHandleWrapper(handle, cls);
        wrappers.set(address, wrapper);

        return wrapper;
    });
}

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

    return sharedWrappers.get(cls)?.(handle) ?? createHandleWrapper(handle, cls);
}

function createHandleWrapper(handle: ExternalObject<Handle>, cls: AnyClass): object {
    const resolver = wrapperClassResolvers.get(cls);
    const wrapperClass = resolver === undefined ? cls : resolver(handle);

    if (wrapperClass.prototype instanceof Error) {
        return createErrorWrapper(handle, wrapperClass);
    }

    const instance = Object.create(wrapperClass.prototype) as object;
    setHandle(instance, handle);
    initialize(instance);

    return instance;
}

function createErrorWrapper(handle: ExternalObject<Handle>, cls: AnyClass): Error {
    const error = Reflect.construct(Error, [], cls) as Error;
    setHandle(error, handle);
    updateErrorMessage(error);

    return error;
}

function updateErrorMessage(error: Error): void {
    Reflect.deleteProperty(error, "message");
    Object.defineProperty(error, "message", { value: error.message, configurable: true });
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

function findFundamentalWrapper(key: number): object | undefined {
    const wrapper = fundamentalWrappers.get(key);

    if (wrapper === undefined) {
        return undefined;
    }

    const handle = WrapperHandle.find(wrapper);

    if (handle !== undefined && ownedFundamentalKey(handle) === key) {
        return wrapper;
    }

    fundamentalWrappers.forget(key);

    return undefined;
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
    const existing = key === null ? undefined : findFundamentalWrapper(key);

    if (existing !== undefined) {
        return existing;
    }

    const instance: object = Object.create(resolveClass().prototype) as object;
    setHandle(instance, handle);

    if (ownedKey !== null) {
        fundamentalWrappers.set(ownedKey, instance);
    }

    return instance;
}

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

function hasHandle(value: unknown): boolean {
    return WrapperHandle.find(value) !== undefined;
}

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

function setHandle(instance: object, handle: ExternalObject<Handle>): void {
    WrapperHandle.set(instance, handle);
}

function bindCallScopedWrapper(handle: ExternalObject<Handle>, instance: object): void {
    setHandle(instance, handle);
    callScopedWrappers.add(instance);
}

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

function keepWrapper(instance: object): void {
    retainWrapper(getHandle(instance));
}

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

class ExistingObject {
    constructor(instance: object) {
        return instance;
    }
}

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

        if (!(instance instanceof Error)) {
            markAsUncloneable(instance);
        }

        new WrapperHandle(instance, handle);
    }
}

export {
    classLabel,
    coerceGType,
    collectWrappers,
    findRequestedClass,
    getClassStructClass,
    getClassType,
    getInstanceType,
    getRecordDescriptor,
    markDerivedClass,
    peekTypeClass,
    registerClassStruct,
    registerClassType,
    registerWrapperClass,
    registerSharedWrapper,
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
    updateErrorMessage,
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
