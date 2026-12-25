import { type ExternalObject, getObjectProperty as readObjectProperty, type Handle, newObject } from "./native.js";
import { type AnyClass, getParentClass, toCamelIdentifier } from "@gtkx/utils";
import type { Descriptor } from "./descriptor-types.js";
import type { ReadableProperties, WritableProperties } from "./property-types.js";
import { preserveArrayNull } from "./descriptors.js";
import { assertInitializedForRead, expectInitialization, registerConstructedWrapper } from "./initialization.js";
import { fromNative } from "./native-value.js";
import {
    assertReadableWithoutDescriptor,
    type ConstructProperty,
    constructPropertyFor,
    constructValueForDescriptor,
    convertPropertyValue,
    missingRefusal,
    nullRefusal,
    readableObjectPropertyFor,
    propertyValueType,
    writableObjectPropertyFor,
    writePropertyValue,
} from "./properties.js";
import {
    emulatedProperties,
    propertyReadComplete,
    propertyWriteComplete,
    propertyWriteStart,
} from "./property-brand.js";
import { getHandle, getInstanceType, unregisteredLabel } from "./registry.js";
import { TYPE_INVALID } from "./type.js";
import type { UndeclaredName } from "./undeclared.js";
import {
    fromObjectPropertyValue,
    fromValue,
    fromValueForDescriptor,
    isValueInstance,
    newValueForType,
    toValueForType,
} from "./value.js";

/**
 * One construct property a wrapper class accepts: the canonical `GObject` name it is set under, the descriptor its
 * value is marshalled through, whether a write of the property refuses `null`, whether its constructor prop does, and,
 * when the constructor requires it or an alternative to it, the canonical names of the properties it requires one of.
 */
type ConstructBinding = [
    name: string,
    descriptor: Descriptor,
    writeRefusesNull?: boolean,
    constructorRefusesNull?: boolean,
    required?: string[],
];
/** The construct properties a wrapper class accepts, keyed by the camelCased name callers give them. */
type ConstructBindings = Record<string, ConstructBinding>;
type ResolvedBindings = { bindings: ConstructBindings; required: string[][] };

const constructFactories: WeakMap<object, () => object> = new WeakMap();
const fittedProps: WeakSet<object> = new WeakSet();
const declaredBindings: WeakMap<AnyClass, ConstructBindings> = new WeakMap();
const readableBindings: WeakMap<AnyClass, ConstructBindings> = new WeakMap();
const resolvedBindings: WeakMap<AnyClass, ResolvedBindings & { generation: number }> = new WeakMap();
const declarations = { generation: 0 };
const NO_BINDINGS: ResolvedBindings = { bindings: Object.create(null) as ConstructBindings, required: [] };

function collectDeclaredBindings(cls: AnyClass): ConstructBindings[] {
    const declared: ConstructBindings[] = [];
    let current: AnyClass | null = cls;

    while (current !== null) {
        const own = declaredBindings.get(current);

        if (own !== undefined) {
            declared.push(own);
        }

        current = getParentClass(current);
    }

    return declared;
}

function mergeDeclaredBindings(cls: AnyClass): ConstructBindings {
    const declared = collectDeclaredBindings(cls);
    const merged: ConstructBindings = Object.create(null) as ConstructBindings;

    for (let index = declared.length - 1; index >= 0; index--) {
        Object.assign(merged, declared[index]);
    }

    return merged;
}

function resolvedBindingsFor(cls: AnyClass | undefined): ResolvedBindings {
    if (cls === undefined) {
        return NO_BINDINGS;
    }

    const cached = resolvedBindings.get(cls);

    if (cached?.generation === declarations.generation) {
        return cached;
    }

    const bindings = mergeDeclaredBindings(cls);
    const required = Object.values(bindings).flatMap(([, , , , names]) => (names === undefined ? [] : [names]));
    const resolved = { generation: declarations.generation, bindings, required };
    resolvedBindings.set(cls, resolved);

    return resolved;
}

function constructBindingsFor(cls: AnyClass | undefined): ConstructBindings {
    return resolvedBindingsFor(cls).bindings;
}

/**
 * Declares the construct properties a wrapper class accepts, so `newObjectWithProperties`
 * marshals each one through its descriptor rather than resolving it from the
 * `GObject.ParamSpec` the type installs, refuses `null` where a binding says the constructor
 * prop does, and throws when every property a binding says the constructor requires one of is missing or `null`.
 * Writes through `setProperty` and `GObject.setProperty` refuse `null` where a binding
 * says a write does. A class inherits the declarations of its ancestors.
 * Registering takes effect immediately, including for classes already constructed from and for
 * subclasses that already inherited an earlier declaration.
 *
 * @param cls The wrapper class the properties are declared on.
 * @param bindings CamelCased property names mapped to their canonical name and descriptor.
 */
function registerConstructProperties(cls: AnyClass, bindings: ConstructBindings): void {
    declaredBindings.set(cls, bindings);
    declarations.generation += 1;
}

/**
 * Declares the readable properties of a wrapper class whose values only a descriptor can read, such as a `GPtrArray`,
 * so `GObject.getProperty` reads them without one. A class inherits the declarations of its ancestors.
 *
 * @param cls The wrapper class the properties are declared on.
 * @param bindings CamelCased property names mapped to their canonical name and descriptor.
 */
function registerReadableProperties(cls: AnyClass, bindings: ConstructBindings): void {
    readableBindings.set(cls, bindings);
}

function readableBindingFor(cls: AnyClass, name: string): ConstructBinding | undefined {
    for (let current: AnyClass | null = cls; current !== null; current = getParentClass(current)) {
        const binding = readableBindings.get(current)?.[name];

        if (binding !== undefined) {
            return binding;
        }
    }

    return undefined;
}

function readDescriptorFor(cls: AnyClass, name: string): Descriptor | undefined {
    const readable = readableBindingFor(cls, name);

    if (readable !== undefined) {
        return readable[1];
    }

    const constructed = constructBindingsFor(cls)[name]?.[1];

    return constructed?.kind === "array" ? preserveArrayNull(constructed) : constructed;
}

function registerConstructFactory<T extends object>(cls: AnyClass<T>, factory: () => T): void {
    constructFactories.set(cls, factory);
}

function constructPropertyForEntry(
    source: { gtype: bigint; bindings: ConstructBindings; wrapper: object; isFitting: boolean },
    name: string,
    value: unknown,
): ConstructProperty | undefined {
    const binding = source.bindings[name];

    if (binding === undefined) {
        return constructPropertyFor(source.gtype, name, value, source.wrapper, source.isFitting);
    }

    if (value === undefined) {
        return undefined;
    }

    if (value === null && binding[3] === true) {
        throw nullRefusal(source.wrapper, binding[0]);
    }

    return {
        name: binding[0],
        value: constructValueForDescriptor(
            source.wrapper,
            source.gtype,
            binding[0],
            binding[1],
            value,
            source.isFitting,
        ),
    };
}

/**
 * Constructs a GObject with the supplied properties and binds its JavaScript wrapper.
 *
 * @remarks
 * Properties declared through `registerConstructProperties` use their descriptors. Other properties
 * use the type's `GObject.ParamSpec`, accepting dashed or camelCased names. `undefined` values are
 * skipped. A number is never fitted to its property, so one a property write refuses, such as a
 * fraction for an integer property, throws here too, unless `constructFitted` constructs the object.
 *
 * For types created with `registerClass`, the wrapper is bound before `constructed` runs. If
 * construction has already exposed the object to JavaScript, its existing wrapper is reused
 * instead, preserving identity.
 *
 * @param gtype GType to construct.
 * @param props Construct property names and values.
 * @param wrapper Wrapper to bind unless the object already has one.
 * @returns The supplied wrapper or the object's existing wrapper.
 * @throws {TypeError} When the wrapper's class is not registered, when a name is neither a declared construct
 * property nor a property the type installs, when a ParamSpec-backed property is read-only or cannot hold the
 * value's type, when a declared construct property whose binding refuses `null` is given `null`, or when every
 * property a binding requires one of is missing, `undefined` or `null`.
 * @throws {RangeError} When an integer property is given a fractional number, a non-finite one or one
 * outside its type's range, or a ParamSpec rejects the value.
 */
function newObjectWithProperties<T extends object>(gtype: bigint, props: object, wrapper: T): T {
    if (gtype === TYPE_INVALID) {
        throw new TypeError(`Cannot construct ${unregisteredLabel(wrapper.constructor as AnyClass)}`);
    }

    const names: string[] = [];
    const given: string[] = [];
    const values: ExternalObject<Handle>[] = [];
    const { bindings, required } = resolvedBindingsFor(wrapper.constructor as AnyClass | undefined);
    const source = { gtype, bindings, wrapper, isFitting: fittedProps.has(props) };

    for (const name of Object.keys(props)) {
        const value: unknown = Reflect.get(props, name);
        const property = constructPropertyForEntry(source, name, value);

        if (property !== undefined) {
            names.push(property.name);
            values.push(property.value);
        }

        if (property !== undefined && value !== null) {
            given.push(property.name);
        }
    }

    const missing = required.find((group) => group.every((name) => !given.includes(name)));

    if (missing !== undefined) {
        throw missingRefusal(wrapper, missing);
    }

    expectInitialization(wrapper, given);
    const existing =
        constructFactories.get(wrapper.constructor)?.() ??
        newObject(gtype, names, values, wrapper, registerConstructedWrapper);

    const result = existing === null ? wrapper : (existing as T);
    return result;
}

/**
 * Constructs `cls` from `props` as the renderer constructs a JSX element: a finite number given to a property is
 * fitted to it as `coerceProperty` fits it, truncated toward zero for an integer, enum or flags property and
 * clamped to the range its ParamSpec allows, instead of refused. Each number is fitted in the one value the object is
 * constructed with, and other values are converted and validated as `newObjectWithProperties` does.
 *
 * Only this call trusts `props`, and only while it runs: constructing from the same object any other way, before or
 * after, refuses such a number as a constructor does.
 *
 * @param cls The wrapper class to construct.
 * @param props Construct property names and values, passed to the class's constructor unchanged.
 * @returns The constructed wrapper.
 */
function constructFitted<P extends object, T>(cls: new (props: P) => T, props: P): T {
    fittedProps.add(props);

    try {
        return new cls(props);
    } finally {
        fittedProps.delete(props);
    }
}

type PropertyReader = {
    /**
     * Reads a GObject property no generated type declares, named with `GObject.undeclared`, such as the `paintable` of
     * GStreamer's `gtk4paintablesink`. The value is converted as the property's `GObject.ParamSpec` says, as
     * `GObject.Value` reads it: an object arrives wrapped in its class, so narrow it with `instanceof`.
     *
     * @param obj The object to read from.
     * @param propertyName The GLib or camelCase property name, marked with `GObject.undeclared`.
     * @throws {TypeError} When the object has no such property, the property is write-only, or it holds a `GPtrArray`,
     * `GArray`, `GHashTable` or `gpointer`, whose elements GObject does not record the type of.
     */
    (obj: object, propertyName: UndeclaredName): unknown;
    /**
     * Reads a GObject property using the object's generated property types. On a registered class, the names are the
     * declared `properties` whose class field is declared and whose ParamSpec comes from a typed factory; the value
     * type is the field's declared type, unchecked against the ParamSpec, so declare `color: Gdk.RGBA` for a
     * `Gdk.RGBA` boxed spec.
     *
     * @param obj The object to read from.
     * @param propertyName The camelCase property name.
     */
    <
        TObject extends { __properties__: object },
        TPropertyMap extends object = Extract<ReadableProperties<TObject>, object>,
        TName extends Extract<keyof NoInfer<TPropertyMap>, string> = Extract<keyof NoInfer<TPropertyMap>, string>,
    >(
        obj: TObject,
        propertyName: TName,
    ): NoInfer<TPropertyMap>[TName];
};

/**
 * Reads a GObject property and converts it to its JavaScript value using the descriptor, as a generated property
 * accessor does.
 *
 * @param obj The object to read from.
 * @param propertyName The GLib or camelCase property name.
 * @param descriptor Describes the property's type.
 */
function getProperty(obj: object, propertyName: string, descriptor: Descriptor): unknown {
    const value = newValueForType(propertyValueType(getInstanceType(obj), propertyName));
    const retained = readObjectProperty(getHandle(obj), propertyName, value);

    const result =
        retained !== undefined && descriptor.kind === "callback"
            ? fromNative(descriptor, retained)
            : fromValueForDescriptor(descriptor, value);
    (obj as { [propertyReadComplete]?: (name: string, value: unknown) => void })[propertyReadComplete]?.(
        propertyName,
        result,
    );
    return typeof result === "function" ? result.bind(obj) : result;
}

function getObjectProperty<
    TObject extends { __properties__: object },
    TPropertyMap extends object = Extract<ReadableProperties<TObject>, object>,
    TName extends Extract<keyof NoInfer<TPropertyMap>, string> = Extract<keyof NoInfer<TPropertyMap>, string>,
>(obj: TObject, propertyName: TName): NoInfer<TPropertyMap>[TName];
function getObjectProperty(obj: object, propertyName: string): unknown;
function getObjectProperty(obj: object, propertyName: string): unknown {
    const property = readableObjectPropertyFor(obj, propertyName);
    const emulated = (obj as { [emulatedProperties]?: ReadonlyMap<string, unknown> })[emulatedProperties];

    if (emulated?.has(property.name)) {
        return emulated.get(property.name);
    }

    assertInitializedForRead(obj, property.name);
    const descriptor = readDescriptorFor(obj.constructor as AnyClass, toCamelIdentifier(property.name));

    if (descriptor === undefined) {
        assertReadableWithoutDescriptor(obj, propertyName);
    }

    const retained = readObjectProperty(getHandle(obj), property.name, property.value);
    const result =
        retained !== undefined && descriptor?.kind === "callback"
            ? fromNative(descriptor, retained)
            : descriptor === undefined
              ? fromObjectPropertyValue(property.value)
              : fromValueForDescriptor(descriptor, property.value);
    (obj as { [propertyReadComplete]?: (name: string, value: unknown) => void })[propertyReadComplete]?.(
        property.name,
        result,
    );
    return typeof result === "function" && descriptor !== undefined ? result.bind(obj) : result;
}

/** Reads a GObject property by name, converting it as the object's generated types or its `GObject.ParamSpec` say. */
const getPropertyByName: PropertyReader = getObjectProperty;

/**
 * Writes a GObject property by name, building the value the property's type holds from `jsValue`, as
 * `GObject.setProperty` does without its compile-time name and value checks. A `GObject.Value` is copied or converted
 * into a value of the property's type, through the transform GLib registers between the two types, unless the property
 * holds `GObject.Value`s itself.
 *
 * @param obj The object to write to.
 * @param propertyName The GLib or camelCase property name.
 * @param jsValue The value to set, or a `GObject.Value` holding it.
 * @throws {RangeError} When an integer property is given a fractional number or one outside its type's range,
 * or its ParamSpec rejects the value.
 * @throws {TypeError} When the object has no such property, the property is read-only or construct-only, cannot hold
 * the value's type, or does not take `null` and `jsValue` is `null`, `undefined` or a `GObject.Value` holding `null`.
 */
function setObjectProperty(obj: object, propertyName: string, jsValue: unknown): void {
    const binding = constructBindingsFor(obj.constructor as AnyClass)[toCamelIdentifier(propertyName)];
    const property = writableObjectPropertyFor(obj, propertyName, jsValue, binding?.[1]);

    if (
        binding?.[2] === true &&
        (jsValue == null || (isValueInstance(jsValue) && fromValue(property.value) === null))
    ) {
        throw nullRefusal(obj, property.name);
    }

    (obj as { [propertyWriteStart]?: (name: string, value: unknown) => void })[propertyWriteStart]?.(
        property.name,
        jsValue,
    );
    writePropertyValue(obj, property.name, jsValue, property.value);
    (obj as { [propertyWriteComplete]?: (name: string) => void })[propertyWriteComplete]?.(property.name);
}

/**
 * Writes a GObject property using the object's generated writable property types. On a registered class, the names are
 * the declared `properties` whose class field is declared and whose ParamSpec comes from a typed factory; the value
 * type is the field's declared type, unchecked against the ParamSpec, so declare `color: Gdk.RGBA` for a `Gdk.RGBA`
 * boxed spec.
 *
 * @param obj The object to write to.
 * @param propertyName The camelCase property name.
 * @param jsValue The value to set.
 * @throws {RangeError} When an integer property is given a fractional number or one outside its type's range,
 * or its ParamSpec rejects the value.
 * @throws {TypeError} When the property is read-only or construct-only, cannot hold the value's type, or does not take
 * `null` and `jsValue` is `null`.
 */
const setPropertyByName: <
    TObject extends { __writableProperties__: object },
    TPropertyMap extends object = Extract<WritableProperties<TObject>, object>,
    TName extends Extract<keyof NoInfer<TPropertyMap>, string> = Extract<keyof NoInfer<TPropertyMap>, string>,
>(
    obj: TObject,
    propertyName: TName,
    jsValue: NoInfer<TPropertyMap>[TName],
) => void = setObjectProperty;

/**
 * Whether a write of a property of `obj` refuses `null`, as the construct binding of its class records, so
 * `setProperty` and `GObject.setProperty` throw for it.
 *
 * @param obj The object whose property is written.
 * @param propertyName The GLib or camelCase property name.
 */
const refusesNullWrite = (obj: object, propertyName: string): boolean =>
    constructBindingsFor(obj.constructor as AnyClass)[toCamelIdentifier(propertyName)]?.[2] === true;

/**
 * Writes a JavaScript value to a GObject property, converting it to native form using the descriptor, as a generated
 * property accessor does.
 *
 * @param obj The object to write to.
 * @param propertyName The GLib or camelCase property name.
 * @param descriptor Describes the property's type.
 * @param jsValue The value to set.
 * @throws {RangeError} When an integer property is given a fractional number or one outside its type's range, or the
 * property's `GObject.ParamSpec` rejects the value, such as an enum value its type does not declare.
 * @throws {TypeError} When the property cannot hold the value's type, or `jsValue` is `null` and the property's
 * construct binding records that a write refuses it.
 */
function setProperty(obj: object, propertyName: string, descriptor: Descriptor, jsValue: unknown): void {
    if (jsValue == null && refusesNullWrite(obj, propertyName)) {
        throw nullRefusal(obj, propertyName);
    }

    const gtype = getInstanceType(obj);
    const value = convertPropertyValue(obj, gtype, propertyName, jsValue, () =>
        toValueForType(descriptor, jsValue, propertyValueType(gtype, propertyName)),
    );
    writePropertyValue(obj, propertyName, jsValue, value);
    (obj as { [propertyWriteComplete]?: (name: string) => void })[propertyWriteComplete]?.(propertyName);
}

export {
    constructFitted,
    newObjectWithProperties,
    getObjectProperty,
    getProperty,
    getPropertyByName,
    refusesNullWrite,
    registerConstructProperties,
    registerConstructFactory,
    registerReadableProperties,
    setObjectProperty,
    setProperty,
    setPropertyByName,
    type ConstructBinding,
    type ConstructBindings,
};
