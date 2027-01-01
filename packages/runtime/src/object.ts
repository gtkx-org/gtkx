import { type AnyClass, getParentClass, toCamelIdentifier } from "@gtkx/utils";
import type { Descriptor } from "./descriptor-types.js";
import type { ReadableProperties, WritableProperties } from "./property-types.js";
import type { UndeclaredName } from "./undeclared.js";
import { preserveArrayNull } from "./descriptors.js";
import { assertInitializedForRead, expectInitialization, registerConstructedWrapper } from "./initialization.js";
import { fromNative } from "./native-value.js";
import { type ExternalObject, getObjectProperty as readObjectProperty, type Handle, newObject } from "./native.js";
import {
    assertReadableWithoutDescriptor,
    type ConstructProperty,
    constructPropertyFor,
    type ConstructTarget,
    constructValueForDescriptor,
    convertPropertyValue,
    declaredPropertyCheckFor,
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
import {
    fromObjectPropertyValue,
    fromValue,
    fromValueForDescriptor,
    isValueInstance,
    newValueForType,
} from "./value.js";

type ConstructBinding = [
    name: string,
    descriptor: Descriptor,
    writeRefusesNull?: boolean,
    constructorRefusesNull?: boolean,
    required?: string[],
];

type ConstructBindings = Record<string, ConstructBinding>;
type ResolvedBindings = { bindings: ConstructBindings; required: string[][] };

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

const constructFactories: WeakMap<object, () => object> = new WeakMap();
const fittedProps: WeakSet<object> = new WeakSet();
const declaredBindings: WeakMap<AnyClass, ConstructBindings> = new WeakMap();
const readableBindings: WeakMap<AnyClass, ConstructBindings> = new WeakMap();
const resolvedBindings: WeakMap<AnyClass, ResolvedBindings & { generation: number }> = new WeakMap();
const declarations = { generation: 0 };
const NO_BINDINGS: ResolvedBindings = { bindings: Object.create(null) as ConstructBindings, required: [] };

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

function registerConstructProperties(cls: AnyClass, bindings: ConstructBindings): void {
    declaredBindings.set(cls, bindings);
    declarations.generation += 1;
}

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
    source: ConstructTarget & { bindings: ConstructBindings },
    name: string,
    value: unknown,
): ConstructProperty | undefined {
    const binding = source.bindings[name];

    if (binding === undefined) {
        return constructPropertyFor(source, name, value);
    }

    if (value === undefined) {
        return undefined;
    }

    if (value === null && binding[3] === true) {
        throw nullRefusal(source.wrapper, binding[0]);
    }

    return {
        name: binding[0],
        value: constructValueForDescriptor(source, binding[0], binding[1], value),
    };
}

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

function constructFitted<P extends object, T>(cls: new (props: P) => T, props: P): T {
    fittedProps.add(props);

    try {
        return new cls(props);
    } finally {
        fittedProps.delete(props);
    }
}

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

function fromPropertyValue(obj: object | null, propertyName: string, value: ExternalObject<Handle>): unknown {
    const descriptor =
        obj === null ? undefined : readDescriptorFor(obj.constructor as AnyClass, toCamelIdentifier(propertyName));

    return descriptor === undefined ? fromObjectPropertyValue(value) : fromValueForDescriptor(descriptor, value);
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
            : fromPropertyValue(obj, property.name, property.value);

    (obj as { [propertyReadComplete]?: (name: string, value: unknown) => void })[propertyReadComplete]?.(
        property.name,
        result,
    );

    return typeof result === "function" && descriptor !== undefined ? result.bind(obj) : result;
}

/** Reads a GObject property by name, converting it as the object's generated types or its `GObject.ParamSpec` say. */
const getPropertyByName: PropertyReader = getObjectProperty;

function setObjectProperty(obj: object, propertyName: string, jsValue: unknown): void {
    const binding = constructBindingsFor(obj.constructor as AnyClass)[toCamelIdentifier(propertyName)];
    const property = writableObjectPropertyFor(obj, propertyName, jsValue, binding?.[1]);

    if (
        binding?.[2] === true &&
        (jsValue == null || (isValueInstance(jsValue) && fromValue(property.value) === null))
    ) {
        throw nullRefusal(obj, property.name);
    }

    const { [propertyWriteStart]: startWrite } = obj as {
        [propertyWriteStart]?: (name: string, value: unknown) => unknown;
    };

    if (startWrite?.call(obj, property.name, jsValue) === false) {
        return;
    }

    writePropertyValue(obj, property.name, jsValue, property.value);
    (obj as { [propertyWriteComplete]?: (name: string) => void })[propertyWriteComplete]?.(property.name);
}

const refusesNullWrite = (obj: object, propertyName: string): boolean =>
    constructBindingsFor(obj.constructor as AnyClass)[toCamelIdentifier(propertyName)]?.[2] === true;

function setProperty(obj: object, propertyName: string, descriptor: Descriptor, jsValue: unknown): void {
    if (jsValue == null && refusesNullWrite(obj, propertyName)) {
        throw nullRefusal(obj, propertyName);
    }

    const check = declaredPropertyCheckFor(getInstanceType(obj), propertyName);
    const value = convertPropertyValue(obj, check, descriptor, jsValue);
    writePropertyValue(obj, propertyName, jsValue, value);
    (obj as { [propertyWriteComplete]?: (name: string) => void })[propertyWriteComplete]?.(propertyName);
}

export {
    constructFitted,
    fromPropertyValue,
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
