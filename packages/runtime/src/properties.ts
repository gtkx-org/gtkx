import { type ExternalObject, getObjectProperty, getTypeClass, type Handle, setObjectProperty } from "./native.js";
import { type AnyClass, camelCase, errorMessage, kebabCase, toCamelIdentifier } from "@gtkx/utils";
import type { Descriptor } from "./descriptor-types.js";
import type { ElementPropertyEntry } from "./element-metadata.js";
import { bind } from "./bind.js";
import { fundamentalT, gtypeT, refT, sizedArrayT, stringT, structT, uint32T, voidT } from "./descriptors.js";
import { LIB, PARAM_T, VALUE_T } from "./library.js";
import {
    getParamFlags,
    getParamOwnerType,
    getParamValueType,
    isParamConstructed,
    isParamConstructOnly,
    isParamLaxlyValidated,
    isParamReadable,
    isParamWritable,
    type ValueGuard,
    valueGuardFor,
    wasParamValueModified,
    WHOLE_NUMBER_RANGES,
} from "./param-spec.js";
import {
    getClassType,
    getHandle,
    getInstanceType,
    getInterfaceProperties,
    getOrCreateWrapper,
    instanceClassName,
    type InterfaceProperty,
    isUnregisteredClass,
    unregisteredLabel,
} from "./registry.js";
import {
    TYPE_GTYPE,
    TYPE_INTERFACE,
    TYPE_INVALID,
    TYPE_OBJECT,
    TYPE_POINTER,
    resolveBoxedType,
    typeFundamental,
    typeIsA,
    typeName,
} from "./type.js";
import {
    fromValue,
    isValueInstance,
    newValueForType,
    toValueForType,
    transformValue,
    valueGuardOverrideFor,
    type ValueNarrower,
    valueNarrowerFor,
    type ValueWriter,
    valueWriterFor,
} from "./value.js";

type PropertyCheck = {
    name: string;
    propertyName: string;
    handle: ExternalObject<Handle>;
    flags: number;
    valueType: bigint;
    canHoldValue: ValueGuard;
    narrowValue: ValueNarrower;
    write?: ValueWriter;
};

type AccessorBase = PropertyCheck & {
    storage: symbol;
    delegate?: InterfaceProperty;
    target?: PropertyTargetResolver;
};

type DeclaredAccessor = AccessorBase & {
    isInterfaceProperty?: false;
    memberName: string;
    hasMemberAccessor: boolean;
};

type InterfaceAccessor = AccessorBase & { isInterfaceProperty: true; memberName?: string };
type PropertyAccessor = DeclaredAccessor | InterfaceAccessor;
/** A `GObject.ParamSpec` wrapper describing one property's name, type, flags and default. */
type PropertySpec = object;

/**
 * Returns the object whose same-named properties back an interface's properties on `instance`, or
 * `null` when it has none.
 */
type PropertyTargetResolver = (instance: object) => object | null;

type InterfacePropertyTarget = {
    method: string;
    resolve: PropertyTargetResolver;
};

type PropertyDispatch = {
    accessors: PropertyAccessor[];
    delegates: Map<string, InterfaceProperty>;
    targets: Map<string, PropertyTargetResolver>;
    memberAccessors: Set<string>;
    elementProperties: Record<string, ElementPropertyEntry>;
};

/** A registered class's `get_property` or `set_property`, given the arguments GObject passes it. */
type PropertyVfunc = (
    instance: ExternalObject<Handle>,
    propertyId: number,
    value: ExternalObject<Handle>,
    pspec: ExternalObject<Handle>,
) => void;

type PropertyDispatchSource = {
    klass: AnyClass;
    properties: Record<string, PropertySpec>;
    adoptedTypes: bigint[];
    methods: ReadonlyMap<string, unknown>;
};

type ConstructProperty = {
    name: string;
    value: ExternalObject<Handle>;
};

type NotifyingObject = { notify?: (propertyName: string) => void };

const FIRST_PROPERTY_ID = 1;
const GET_PROPERTY_VFUNC = "vfuncGetProperty";
const SET_PROPERTY_VFUNC = "vfuncSetProperty";
const READ_ONLY_REASON = "the property is read-only";
const CONSTRUCT_ONLY_REASON = "the property can only be set when the object is constructed";
const NULL_REASON = "the property's type excludes null";
const UNDESCRIBED_CONTAINERS: ReadonlySet<string> = new Set(["GPtrArray", "GArray", "GHashTable"]);
const CLASS_T = structT("borrowed");
const CANONICAL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const DECLARED_NAMES = Symbol("gtkx:declaredPropertyNames");

const OVERRIDE_PARAM_T = fundamentalT(LIB, "g_param_spec_ref_sink", "g_param_spec_unref", {
    ownership: "full",
    typeName: "GParam",
});

const interfaceStorages: Map<string, symbol> = new Map();
const interfacePropertyTargets: Map<bigint, InterfacePropertyTarget> = new Map();
const paramSpecDefaultValue = bind(LIB, "g_param_spec_get_default_value", [PARAM_T], VALUE_T);
const paramSpecName = bind(LIB, "g_param_spec_get_name", [PARAM_T], stringT("borrowed"));
const propertyChecks: Map<bigint, Map<string, PropertyCheck | null>> = new Map();
const classFindProperty = bind(LIB, "g_object_class_find_property", [CLASS_T, stringT("borrowed")], PARAM_T);

const classListProperties = bind(
    LIB,
    "g_object_class_list_properties",
    [CLASS_T, refT(uint32T)],
    sizedArrayT(PARAM_T, 1, "full"),
);

const interfaceListProperties = bind(
    LIB,
    "g_object_interface_list_properties",
    [CLASS_T, refT(uint32T)],
    sizedArrayT(PARAM_T, 1, "full"),
);
const classInstallProperty = bind(LIB, "g_object_class_install_property", [CLASS_T, uint32T, PARAM_T], voidT);
const classOverrideProperty = bind(
    LIB,
    "g_object_class_override_property",
    [CLASS_T, uint32T, stringT("borrowed")],
    voidT,
);

const defaultInterfaceRef = bind(
    LIB,
    "g_type_default_interface_ref",
    [gtypeT],
    structT("full", { sharedLibrary: LIB, freeFnName: "g_type_default_interface_unref" }),
);
const interfaceFindProperty = bind(LIB, "g_object_interface_find_property", [CLASS_T, stringT("borrowed")], PARAM_T);
const paramSpecOverrideNew = bind(LIB, "g_param_spec_override", [stringT("borrowed"), PARAM_T], OVERRIDE_PARAM_T);

const getPropertyName = (pspec: PropertySpec): string => paramSpecName(getHandle(pspec)) as string;
const underscoreCase = (name: string): string => name.replaceAll("-", "_");
const canonicalCase = (name: string): string => kebabCase(name).replaceAll("_", "-");
const accessorNames = (name: string): string[] => [...new Set([name, underscoreCase(name), camelCase(name)])];
const typeLabel = (type: bigint): string => typeName(type) ?? String(type);

const defaultValueFor = (handle: ExternalObject<Handle>): ExternalObject<Handle> =>
    paramSpecDefaultValue(handle) as ExternalObject<Handle>;

const heldValue = (value: unknown): unknown => value ?? null;

const holdsReason = (check: PropertyCheck): string =>
    `the property holds values of type '${typeLabel(check.valueType)}'`;

function checkFor(handle: ExternalObject<Handle>, name: string): PropertyCheck {
    const valueType = getParamValueType(handle);

    return {
        name,
        propertyName: paramSpecName(handle) as string,
        handle,
        flags: getParamFlags(handle),
        valueType,
        canHoldValue: valueGuardOverrideFor(valueType) ?? valueGuardFor(valueType),
        narrowValue: valueNarrowerFor(valueType),
    };
}

function accessorSpecs(klass: ExternalObject<Handle>): Map<string, ExternalObject<Handle>> {
    const specs: Map<string, ExternalObject<Handle>> = new Map();
    const countRef = { value: 0 };

    for (const pspec of classListProperties(klass, countRef) as ExternalObject<Handle>[]) {
        specs.set(toCamelIdentifier(paramSpecName(pspec) as string), pspec);
    }

    return specs;
}

function findPropertySpec(klass: ExternalObject<Handle>, name: string): ExternalObject<Handle> | null {
    const found = (classFindProperty(klass, name) ??
        classFindProperty(klass, canonicalCase(name))) as ExternalObject<Handle> | null;

    return found ?? accessorSpecs(klass).get(toCamelIdentifier(name)) ?? null;
}

const sourceLabel = (source: bigint | AnyClass, gtype: bigint): string =>
    typeName(gtype) ?? (typeof source === "function" ? source.name : String(source));

const findInterfaceSpec = (gtype: bigint, name: string): ExternalObject<Handle> | null => {
    const vtable = defaultInterfaceRef(gtype) as ExternalObject<Handle>;

    return interfaceFindProperty(vtable, name) as ExternalObject<Handle> | null;
};

const findClassSpec = (gtype: bigint, name: string): ExternalObject<Handle> | null => {
    const klass = getTypeClass(gtype);

    return classFindProperty(klass, name) as ExternalObject<Handle> | null;
};

const findSourceSpec = (source: bigint | AnyClass, name: string): ExternalObject<Handle> => {
    const gtype = typeof source === "bigint" ? source : getClassType(source);
    const isInterface = typeIsA(gtype, TYPE_INTERFACE);

    if (!isInterface && !typeIsA(gtype, TYPE_OBJECT)) {
        throw new TypeError(
            `ParamSpec.override: '${sourceLabel(source, gtype)}' is neither a registered object class nor an interface`,
        );
    }

    const pspec = isInterface ? findInterfaceSpec(gtype, name) : findClassSpec(gtype, name);

    if (pspec === null) {
        throw new TypeError(`ParamSpec.override: type '${sourceLabel(source, gtype)}' has no property named '${name}'`);
    }

    return pspec;
};

/**
 * Creates the handle of a `GParamSpec` that redirects to the property `source` declares under
 * `name` — the equivalent of `g_param_spec_override`, which introspection does not expose.
 *
 * Throws when `source` is neither a GType nor a registered class or interface, and when it
 * declares no property under `name`.
 *
 * @param name Canonical name of the property to override.
 * @param source The GType, wrapper class or interface declaring the property.
 * @returns Handle of the override spec.
 */
const newParamSpecOverride = (name: string, source: bigint | AnyClass): ExternalObject<Handle> => {
    const canonicalName = canonicalCase(name);

    return paramSpecOverrideNew(canonicalName, findSourceSpec(source, canonicalName)) as ExternalObject<Handle>;
};

function describeValue(value: unknown): string {
    if (typeof value === "string") {
        return JSON.stringify(value);
    }

    if (typeof value === "function") {
        return isUnregisteredClass(value) ? unregisteredLabel(value) : "a function";
    }

    if (typeof value === "object" && value !== null) {
        return instanceClassName(value);
    }

    return String(value);
}

/** The name of an object's GType, or of its JavaScript class while no native instance is bound, as during construction. */
const ownerLabel = (instance: object): string => typeName(getInstanceType(instance)) ?? instanceClassName(instance);

/** Names the object and the property or prop that an error about them starts with. */
const propertyLabel = (instance: object, name: string): string => `${ownerLabel(instance)}.${name}`;

function propertyMessage(instance: object, check: PropertyCheck, tail: string): string {
    return `${propertyLabel(instance, check.name)}: ${tail}`;
}

function refusalTail(check: PropertyCheck, value: unknown, reason: string): string {
    return `cannot set property '${check.propertyName}' to ${describeValue(value)}; ${reason}`;
}

/** The error for `null` given to the property named `name` of `instance`, which a write of the property refuses. */
function nullRefusal(instance: object, name: string): TypeError {
    return new TypeError(`${propertyLabel(instance, name)}: cannot set property '${name}' to null; ${NULL_REASON}`);
}

/** The frames of `error`, which show where it was thrown, or an empty string for a value without any. */
function stackFrames(error: unknown): string {
    const stack = error instanceof Error ? (error.stack ?? "") : "";
    const start = stack.indexOf("\n    at ");

    return start === -1 ? "" : stack.slice(start);
}

/**
 * The error that reports `error`, raised setting the property or prop named `name` of `instance` to `value`. It names
 * both, keeps the frames of `error` and has it as its cause, unless `error` is a refusal of the property, which names
 * them itself. It is a `TypeError` or a `RangeError` when `error` is one.
 */
function propertyWriteError(instance: object, name: string, value: unknown, error: unknown): Error {
    const label = `${propertyLabel(instance, name)}: `;

    if (error instanceof Error && error.message.startsWith(label)) {
        return error;
    }

    const message = `${label}cannot set property '${name}' to ${describeValue(value)}; ${errorMessage(error)}`;
    const ErrorClass = [TypeError, RangeError].find((errorClass) => error instanceof errorClass) ?? Error;
    const report = new ErrorClass(message, { cause: error });
    report.stack = `${report.name}: ${message}${stackFrames(error)}`;

    return report;
}

/** The error for constructing `instance` without any of the properties named `names`, which its library needs one of. */
function missingRefusal(instance: object, names: string[]): TypeError {
    const list = names.map((name) => `'${name}'`).join(" or ");

    return new TypeError(`${ownerLabel(instance)}: cannot construct without property ${list}`);
}

function serveTail(check: PropertyCheck, value: unknown, reason: string): string {
    return `cannot serve property '${check.propertyName}' from ${describeValue(value)}; ${reason}`;
}

function holdingRefusal(instance: object, check: PropertyCheck, value: unknown, options?: ErrorOptions): Error {
    const message = propertyMessage(instance, check, refusalTail(check, value, holdsReason(check)));
    const isUnfitNumber = typeof value === "number" && WHOLE_NUMBER_RANGES.has(typeFundamental(check.valueType));

    return isUnfitNumber ? new RangeError(message, options) : new TypeError(message, options);
}

/**
 * Whether the property can hold `value`, which `tail` describes in the error for a value that can no longer be used,
 * such as a record kept past the signal handler that received it.
 */
function canHoldValue(instance: object, check: PropertyCheck, value: unknown, tail = refusalTail): boolean {
    try {
        return check.canHoldValue(value);
    } catch (error) {
        throw new Error(propertyMessage(instance, check, tail(check, value, errorMessage(error))), { cause: error });
    }
}

function assertValueFits(instance: object, check: PropertyCheck, value: unknown): void {
    if (canHoldValue(instance, check, value)) {
        return;
    }

    throw holdingRefusal(instance, check, value);
}

function assertValueServes(instance: object, check: PropertyCheck, value: unknown): void {
    if (canHoldValue(instance, check, value, serveTail)) {
        return;
    }

    throw new TypeError(propertyMessage(instance, check, serveTail(check, value, holdsReason(check))));
}

/** The error for `value`, which the property's ParamSpec replaced in `gValue` with the value it accepts. */
function paramSpecRefusal(
    instance: object,
    check: PropertyCheck,
    value: unknown,
    gValue: ExternalObject<Handle>,
): RangeError {
    const reason =
        `the value is invalid or out of range for type '${typeLabel(check.valueType)}', ` +
        `and the property's ParamSpec would replace it with ${describeValue(fromValue(gValue))}`;

    return new RangeError(propertyMessage(instance, check, refusalTail(check, value, reason)));
}

function assertValueValidates(
    instance: object,
    check: PropertyCheck,
    value: unknown,
    gValue: ExternalObject<Handle>,
): void {
    if (!wasParamValueModified(check.handle, gValue) || isParamLaxlyValidated(check.flags)) {
        return;
    }

    throw paramSpecRefusal(instance, check, value, gValue);
}

function assertWritable(instance: object, check: PropertyCheck, value: unknown): void {
    if (isParamWritable(check.flags)) {
        return;
    }

    throw new TypeError(propertyMessage(instance, check, refusalTail(check, value, READ_ONLY_REASON)));
}

function assertReadable(instance: object, check: PropertyCheck): void {
    if (isParamReadable(check.flags)) {
        return;
    }

    throw new TypeError(
        propertyMessage(instance, check, `cannot read property '${check.propertyName}'; the property is write-only`),
    );
}

function assertMutable(instance: object, check: PropertyCheck, value: unknown): void {
    assertWritable(instance, check, value);

    if (isParamConstructOnly(check.flags)) {
        throw new TypeError(propertyMessage(instance, check, refusalTail(check, value, CONSTRUCT_ONLY_REASON)));
    }
}

function writeHeld(check: PropertyCheck, gValue: ExternalObject<Handle>, value: unknown): void {
    check.write ??= valueWriterFor(check.valueType);
    check.write(gValue, check.narrowValue(value));
}

function heldValueFor(instance: object, check: PropertyCheck, value: unknown): ExternalObject<Handle> {
    assertValueFits(instance, check, value);
    const gValue = newValueForType(check.valueType);
    writeHeld(check, gValue, value);

    return gValue;
}

function checkedValueFor(instance: object, check: PropertyCheck, value: unknown): ExternalObject<Handle> {
    const gValue = heldValueFor(instance, check, value);
    assertValueValidates(instance, check, value, gValue);

    return gValue;
}

function transformedValueFor(instance: object, check: PropertyCheck, value: object): ExternalObject<Handle> {
    const gValue = newValueForType(check.valueType);

    if (!transformValue(getHandle(value), gValue)) {
        throw holdingRefusal(instance, check, value);
    }

    return gValue;
}

function assertValueAccepted(instance: object, check: PropertyCheck, value: unknown): void {
    checkedValueFor(instance, check, value);
}

function constructValueFor(
    wrapper: object,
    check: PropertyCheck,
    value: unknown,
    isFitting: boolean,
): ConstructProperty {
    assertWritable(wrapper, check, value);
    const fitted = isFitting ? fittedNumberValue(check, value) : undefined;

    return { name: check.propertyName, value: fitted ?? checkedValueFor(wrapper, check, value) };
}

/**
 * Whether the type declares a readable GObject property under `propertyName`, asking GObject itself
 * rather than looking for a generated accessor, which codegen omits when a method shares the name.
 */
function isReadableProperty(gtype: bigint, propertyName: string): boolean {
    const klass = getTypeClass(gtype);
    const pspec = findPropertySpec(klass, propertyName);

    return pspec !== null && isParamReadable(getParamFlags(pspec));
}

function lookupPropertyCheck(gtype: bigint, name: string): PropertyCheck | null {
    const klass = getTypeClass(gtype);
    const pspec = findPropertySpec(klass, name);

    return pspec === null ? null : checkFor(pspec, name);
}

function propertyCheckFor(gtype: bigint, name: string): PropertyCheck | null {
    const checks = propertyChecks.getOrInsertComputed(gtype, () => new Map<string, PropertyCheck | null>());

    return checks.getOrInsertComputed(name, () => lookupPropertyCheck(gtype, name));
}

/**
 * Runs a descriptor conversion of a property value, reporting a value the property cannot hold by
 * the object and property it was meant for rather than by the conversion that rejected it.
 */
function convertPropertyValue<T>(instance: object, gtype: bigint, name: string, value: unknown, convert: () => T): T {
    try {
        return convert();
    } catch (error) {
        const check = propertyCheckFor(gtype, name);

        if (check === null || canHoldValue(instance, check, value)) {
            throw error;
        }

        throw holdingRefusal(instance, check, value, { cause: error });
    }
}

function fitToParamSpec(check: PropertyCheck, gValue: ExternalObject<Handle>): void {
    wasParamValueModified(check.handle, gValue);
}

function fittedNumberValue(check: PropertyCheck, value: unknown): ExternalObject<Handle> | undefined {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return undefined;
    }

    const number = truncateToWhole(check, value);

    if (!check.canHoldValue(number)) {
        return undefined;
    }

    const gValue = newValueForType(check.valueType);
    writeHeld(check, gValue, number);
    fitToParamSpec(check, gValue);

    return gValue;
}

/**
 * Builds the value of a construct property declared with a descriptor. When fitting, a finite number the property can
 * hold is fitted to it in the value passed to the constructor; any other value is converted through the descriptor and
 * rejected when the property's ParamSpec would replace it, so construction never runs without a property the type
 * relies on.
 */
function constructValueForDescriptor(
    wrapper: object,
    gtype: bigint,
    name: string,
    descriptor: Descriptor,
    value: unknown,
    isFitting: boolean,
): ExternalObject<Handle> {
    const check = propertyCheckFor(gtype, name);

    if (check === null) {
        throw new TypeError(`${typeLabel(gtype)} has no GObject property named '${name}'`);
    }

    const fitted = isFitting ? fittedNumberValue(check, value) : undefined;

    if (fitted !== undefined) {
        return fitted;
    }

    const gValue = convertPropertyValue(wrapper, gtype, name, value, () =>
        toValueForType(descriptor, value, check.valueType),
    );
    assertValueValidates(wrapper, check, value, gValue);

    return gValue;
}

function propertyValueType(gtype: bigint, name: string): bigint {
    const check = propertyCheckFor(gtype, name);
    if (check === null) throw new TypeError(`${typeLabel(gtype)} has no GObject property named '${name}'`);
    return check.valueType;
}

function objectPropertyCheckFor(instance: object, name: string): PropertyCheck {
    const gtype = getInstanceType(instance);
    const check = typeIsA(gtype, TYPE_OBJECT) ? propertyCheckFor(gtype, name) : null;

    if (check === null) {
        throw new TypeError(`${ownerLabel(instance)} has no GObject property named '${name}'`);
    }

    return check;
}

const holdsUndescribedElements = (valueType: bigint): boolean =>
    UNDESCRIBED_CONTAINERS.has(typeLabel(valueType)) ||
    (typeFundamental(valueType) === TYPE_POINTER && valueType !== TYPE_GTYPE);

/**
 * Throws when a property holds a `GPtrArray`, `GArray`, `GHashTable` or `gpointer`, whose elements GObject does not
 * record the type of, so only a descriptor that names them can read it.
 */
function assertReadableWithoutDescriptor(instance: object, name: string): void {
    const check = objectPropertyCheckFor(instance, name);

    if (holdsUndescribedElements(check.valueType)) {
        throw new TypeError(
            propertyMessage(
                instance,
                check,
                `cannot read property '${check.propertyName}' without a descriptor; GObject does not record what ` +
                    `a '${typeLabel(check.valueType)}' holds`,
            ),
        );
    }
}

function readableObjectPropertyFor(instance: object, name: string): ConstructProperty {
    const check = objectPropertyCheckFor(instance, name);
    assertReadable(instance, check);

    return { name: check.propertyName, value: newValueForType(check.valueType) };
}

function writableObjectPropertyFor(
    instance: object,
    name: string,
    value: unknown,
    descriptor?: Descriptor,
): ConstructProperty {
    const check = objectPropertyCheckFor(instance, name);
    assertMutable(instance, check, value);
    if (isValueInstance(value) && check.valueType !== resolveBoxedType(VALUE_T)) {
        return { name: check.propertyName, value: transformedValueFor(instance, check, value) };
    }
    const requiresDescriptor =
        descriptor !== undefined &&
        (descriptor.kind === "array" ||
            descriptor.kind === "hashtable" ||
            (typeFundamental(check.valueType) === TYPE_POINTER && check.valueType !== TYPE_GTYPE));
    if (!requiresDescriptor) {
        return { name: check.propertyName, value: heldValueFor(instance, check, value) };
    }
    return { name: check.propertyName, value: toValueForType(descriptor, check.narrowValue(value), check.valueType) };
}

/**
 * Writes a property value built from `value`, refusing it when the property's ParamSpec would replace it, where
 * GObject would log a critical and leave the property unchanged.
 *
 * @throws {RangeError} When the property's ParamSpec rejects the value.
 */
function writePropertyValue(instance: object, name: string, value: unknown, gValue: ExternalObject<Handle>): void {
    if (!setObjectProperty(getHandle(instance), name, gValue)) {
        throw paramSpecRefusal(instance, objectPropertyCheckFor(instance, name), value, gValue);
    }
}

function truncateToWhole(check: PropertyCheck, value: number): number {
    const range = WHOLE_NUMBER_RANGES.get(typeFundamental(check.valueType));

    if (range === undefined) {
        return value;
    }

    return Math.min(range[1], Math.max(range[0], Math.trunc(value)));
}

function validatedNumber(check: PropertyCheck, number: number): number {
    const gValue = newValueForType(check.valueType);

    try {
        writeHeld(check, gValue, number);
    } catch {
        return number;
    }

    return wasParamValueModified(check.handle, gValue) ? (fromValue(gValue) as number) : number;
}

function coerceNumber(check: PropertyCheck, value: number): number {
    const number = truncateToWhole(check, value);

    return check.canHoldValue(number) ? validatedNumber(check, number) : value;
}

function coercePropertyValue(gtype: bigint, propertyName: string, value: unknown): unknown {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return value;
    }

    const check = propertyCheckFor(gtype, propertyName);

    return check === null ? value : coerceNumber(check, value);
}

/**
 * Coerces a finite number to a native property's accepted range. Integer, enum, and flag values
 * are truncated toward zero, then clamped to the `GObject.ParamSpec` range.
 *
 * Non-finite and nonnumeric values, values the property cannot hold, and values for unknown
 * properties are returned unchanged.
 *
 * @param obj Object whose property will be written.
 * @param propertyName Dashed or camelCased property name.
 * @param value Value to coerce.
 * @returns The coerced value, or the original value when coercion does not apply.
 */
function coerceProperty(obj: object, propertyName: string, value: unknown): unknown {
    if (typeof value !== "number") {
        return value;
    }

    const gtype = getInstanceType(obj);

    return gtype === TYPE_INVALID ? value : coercePropertyValue(gtype, propertyName, value);
}

/**
 * Reads the default value a native property's `GObject.ParamSpec` declares.
 *
 * @param obj Object whose class declares the property.
 * @param propertyName Dashed or camelCased property name.
 * @returns The default value converted to JavaScript.
 * @throws {TypeError} When the object has no GObject property of that name.
 */
function getObjectPropertyDefault(obj: object, propertyName: string): unknown {
    return fromValue(defaultValueFor(objectPropertyCheckFor(obj, propertyName).handle));
}

function constructPropertyFor(
    gtype: bigint,
    name: string,
    value: unknown,
    wrapper: object,
    isFitting: boolean,
): ConstructProperty | undefined {
    const klass = getTypeClass(gtype);
    const pspec = findPropertySpec(klass, name);

    if (pspec === null) {
        throw new TypeError(`No property ${name} on ${typeLabel(gtype)}`);
    }

    return value === undefined ? undefined : constructValueFor(wrapper, checkFor(pspec, name), value, isFitting);
}

function readStored(instance: Record<symbol, unknown>, accessor: PropertyAccessor): unknown {
    if (!Object.hasOwn(instance, accessor.storage)) {
        instance[accessor.storage] = fromValue(defaultValueFor(accessor.handle));
    }

    return instance[accessor.storage];
}

function writeStored(instance: Record<symbol, unknown>, accessor: PropertyAccessor, value: unknown): void {
    if (readStored(instance, accessor) === heldValue(value)) {
        return;
    }

    instance[accessor.storage] = heldValue(value);
    (instance as NotifyingObject).notify?.(accessor.propertyName);
}

function writeProperty(instance: object, accessor: PropertyAccessor, value: unknown): void {
    const stored = instance as Record<symbol, unknown>;

    if (readStored(stored, accessor) === heldValue(value)) {
        return;
    }

    assertValueAccepted(instance, accessor, value);
    writeStored(stored, accessor, accessor.narrowValue(value));
}

function storedGetter(accessor: PropertyAccessor): (this: object) => unknown {
    return function get(this: object) {
        return readStored(this as Record<symbol, unknown>, accessor);
    };
}

function memberGetter(accessor: DeclaredAccessor): (this: object) => unknown {
    return function get(this: object) {
        return (this as Record<string, unknown>)[accessor.memberName];
    };
}

function memberSetter(accessor: DeclaredAccessor): (this: object, value: unknown) => void {
    return function set(this: object, value: unknown) {
        (this as Record<string, unknown>)[accessor.memberName] = value;
    };
}

function refusalFor(accessor: PropertyAccessor, reason: string): (this: object, value: unknown) => void {
    return function set(this: object, value: unknown) {
        throw new TypeError(propertyMessage(this, accessor, refusalTail(accessor, value, reason)));
    };
}

function checkedSetter(accessor: DeclaredAccessor): (this: object, value: unknown) => void {
    if (!isParamWritable(accessor.flags)) {
        return refusalFor(accessor, READ_ONLY_REASON);
    }

    if (isParamConstructOnly(accessor.flags)) {
        return refusalFor(accessor, CONSTRUCT_ONLY_REASON);
    }

    return function set(this: object, value: unknown) {
        writeProperty(this, accessor, value);
    };
}

function memberDescriptorFor(prototype: object, name: string): PropertyDescriptor | undefined {
    let current: object | null = prototype;

    while (current !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(current, name);

        if (descriptor !== undefined) {
            return descriptor;
        }

        current = Reflect.getPrototypeOf(current);
    }

    return undefined;
}

function isMemberAccessor(descriptor: PropertyDescriptor | undefined): boolean {
    return descriptor !== undefined && ("get" in descriptor || "set" in descriptor);
}

function defineAccessor(prototype: object, descriptor: PropertyDescriptor, alias: string): void {
    if (Object.getOwnPropertyDescriptor(prototype, alias) !== undefined) {
        return;
    }

    const parent = Reflect.getPrototypeOf(prototype);
    const inherited = parent === null ? undefined : memberDescriptorFor(parent, alias);

    if (inherited !== undefined && !isMemberAccessor(inherited)) {
        return;
    }

    Object.defineProperty(prototype, alias, descriptor);
}

function installAccessors(klass: AnyClass, accessor: DeclaredAccessor): void {
    const prototype = (klass as { prototype: object }).prototype;
    accessor.hasMemberAccessor = isMemberAccessor(Object.getOwnPropertyDescriptor(prototype, accessor.memberName));

    const descriptor: PropertyDescriptor = {
        configurable: true,
        enumerable: true,
        get: accessor.hasMemberAccessor ? memberGetter(accessor) : storedGetter(accessor),
        set: accessor.hasMemberAccessor ? memberSetter(accessor) : checkedSetter(accessor),
    };

    for (const alias of accessorNames(accessor.name)) {
        defineAccessor(prototype, descriptor, alias);
    }
}

function storageFor(propertyName: string): symbol {
    const existing = interfaceStorages.get(propertyName);

    if (existing !== undefined) {
        return existing;
    }

    const created = Symbol(`gtkx:property:${propertyName}`);
    interfaceStorages.set(propertyName, created);

    return created;
}

function interfaceAccessorFor(dispatch: PropertyDispatch, handle: ExternalObject<Handle>): InterfaceAccessor {
    const propertyName = paramSpecName(handle) as string;
    const delegate = dispatch.delegates.get(propertyName);

    const accessor: InterfaceAccessor = {
        ...checkFor(handle, propertyName),
        storage: storageFor(propertyName),
        isInterfaceProperty: true,
    };

    const target = dispatch.targets.get(propertyName);

    if (target !== undefined) {
        accessor.target = target;
    }

    const memberName = camelCase(propertyName);

    if (dispatch.memberAccessors.has(memberName)) {
        accessor.memberName = memberName;
    } else if (delegate !== undefined) {
        accessor.delegate = delegate;
    }

    return accessor;
}

function resolveAccessor(
    dispatch: PropertyDispatch,
    propertyId: number,
    pspec: ExternalObject<Handle>,
): PropertyAccessor {
    const accessor = dispatch.accessors[propertyId - FIRST_PROPERTY_ID];

    if (accessor !== undefined) {
        return accessor;
    }

    const created = interfaceAccessorFor(dispatch, pspec);
    dispatch.accessors[propertyId - FIRST_PROPERTY_ID] = created;

    return created;
}

function callMember(instance: object, member: string, args: unknown[]): unknown {
    const fn: unknown = (instance as Record<string, unknown>)[member];

    if (typeof fn !== "function") {
        throw new TypeError(`registerClass: ${instanceClassName(instance)} has no '${member}' member`);
    }

    return (fn as (...values: unknown[]) => unknown).apply(instance, args);
}

function backingMemberFor(instance: object, accessor: DeclaredAccessor): string | undefined {
    if (accessor.hasMemberAccessor) {
        return accessor.memberName;
    }

    const descriptor = Object.getOwnPropertyDescriptor(instance, accessor.memberName);

    if (descriptor === undefined || ("value" in descriptor && typeof descriptor.value === "function")) {
        return undefined;
    }

    return accessor.memberName;
}

function requireTarget(instance: object, accessor: PropertyAccessor, target: PropertyTargetResolver): object {
    const resolved = target(instance);

    if (resolved === null) {
        throw new TypeError(
            `registerClass: ${instanceClassName(instance)} has no object to forward its ` +
                `'${accessor.propertyName}' property to yet`,
        );
    }

    return resolved;
}

function readTarget(instance: object, accessor: PropertyAccessor, target: PropertyTargetResolver): unknown {
    const object = requireTarget(instance, accessor, target);
    const property = readableObjectPropertyFor(object, accessor.propertyName);
    getObjectProperty(getHandle(object), property.name, property.value);

    return fromValue(property.value);
}

function writeTarget(
    instance: object,
    accessor: PropertyAccessor,
    target: PropertyTargetResolver,
    value: unknown,
): void {
    const object = requireTarget(instance, accessor, target);
    const property = writableObjectPropertyFor(object, accessor.propertyName, value);
    writePropertyValue(object, property.name, value, property.value);
}

function readCurrent(instance: object, accessor: PropertyAccessor): unknown {
    if (accessor.target !== undefined) {
        return readTarget(instance, accessor, accessor.target);
    }

    const getter = accessor.delegate?.getter;

    if (getter !== undefined) {
        return callMember(instance, getter, []);
    }

    if (accessor.isInterfaceProperty === true) {
        return accessor.memberName === undefined
            ? readStored(instance as Record<symbol, unknown>, accessor)
            : (instance as Record<string, unknown>)[accessor.memberName];
    }

    const member = backingMemberFor(instance, accessor);

    return member === undefined
        ? readStored(instance as Record<symbol, unknown>, accessor)
        : (instance as Record<string, unknown>)[member];
}

function assertWriteIsRead(instance: object, accessor: InterfaceAccessor): void {
    const getter = accessor.delegate?.getter;

    if (getter === undefined || isParamConstructed(accessor.flags)) {
        return;
    }

    throw new TypeError(
        `registerClass: ${instanceClassName(instance)} reads the '${accessor.propertyName}' property through ` +
            `'${getter}', which no write reaches; define a '${camelCase(accessor.propertyName)}' getter and setter ` +
            "on the class to handle both",
    );
}

function writeCurrent(instance: object, accessor: PropertyAccessor, value: unknown): void {
    if (accessor.target !== undefined) {
        writeTarget(instance, accessor, accessor.target, value);

        return;
    }

    const setter = accessor.delegate?.setter;

    if (setter !== undefined) {
        callMember(instance, setter, [value]);

        return;
    }

    if (accessor.isInterfaceProperty === true) {
        if (accessor.memberName === undefined) {
            assertWriteIsRead(instance, accessor);
            writeStored(instance as Record<symbol, unknown>, accessor, value);
        } else {
            (instance as Record<string, unknown>)[accessor.memberName] = value;
        }

        return;
    }

    const member = backingMemberFor(instance, accessor);

    if (member === undefined) {
        writeStored(instance as Record<symbol, unknown>, accessor, value);

        return;
    }

    (instance as Record<string, unknown>)[member] = value;
}

function makeGetProperty(dispatch: PropertyDispatch): PropertyVfunc {
    return (instance, propertyId, value, pspec) => {
        const wrapper = getOrCreateWrapper(instance);
        const accessor = resolveAccessor(dispatch, propertyId, pspec);
        const current = readCurrent(wrapper, accessor);
        assertValueServes(wrapper, accessor, current);
        writeHeld(accessor, value, current);
    };
}

function makeSetProperty(dispatch: PropertyDispatch): PropertyVfunc {
    return (instance, propertyId, value, pspec) => {
        writeCurrent(getOrCreateWrapper(instance), resolveAccessor(dispatch, propertyId, pspec), fromValue(value));
    };
}

const isCanonicalName = (name: string, propertyName: string): boolean =>
    CANONICAL_NAME_PATTERN.test(propertyName) && toCamelIdentifier(propertyName) === toCamelIdentifier(name);

function assertCanonicalName(klass: AnyClass, name: string, propertyName: string): void {
    if (isCanonicalName(name, propertyName)) {
        return;
    }

    throw new TypeError(
        `registerClass: ${klass.name} keys the property '${name}' to a GObject.ParamSpec named ` +
            `'${propertyName}', which is the name GObject notifies under; name the ParamSpec '${canonicalCase(name)}'`,
    );
}

function assertNotInstalled(klass: AnyClass, propertyName: string, pspec: PropertySpec): void {
    const owner = getParamOwnerType(getHandle(pspec));

    if (owner === TYPE_INVALID) {
        return;
    }

    throw new TypeError(
        `registerClass: ${klass.name} declares the property '${propertyName}' with a GObject.ParamSpec that ` +
            `${typeLabel(owner)} already installed; create a ParamSpec for each class`,
    );
}

function assertInstallable(klass: AnyClass, properties: Record<string, PropertySpec>): void {
    const declared: Set<string> = new Set();

    for (const [name, pspec] of Object.entries(properties)) {
        const propertyName = getPropertyName(pspec);
        assertCanonicalName(klass, name, propertyName);
        assertNotInstalled(klass, propertyName, pspec);

        if (declared.has(propertyName)) {
            throw new TypeError(`registerClass: ${klass.name} declares the property '${propertyName}' more than once`);
        }

        declared.add(propertyName);
    }
}

function buildAccessor(name: string, pspec: PropertySpec): DeclaredAccessor {
    return {
        ...checkFor(getHandle(pspec), name),
        memberName: camelCase(name),
        storage: Symbol(`gtkx:property:${name}`),
        hasMemberAccessor: false,
    };
}

function buildAccessors(source: PropertyDispatchSource): DeclaredAccessor[] {
    const { klass, properties } = source;
    assertInstallable(klass, properties);

    return Object.entries(properties).map(([name, pspec]) => buildAccessor(name, pspec));
}

function addInterfaceDelegates(delegates: Map<string, InterfaceProperty>, gtype: bigint): void {
    const properties = getInterfaceProperties(gtype) ?? {};

    for (const [name, delegate] of Object.entries(properties)) {
        if (!delegates.has(name)) {
            delegates.set(name, delegate);
        }
    }
}

function interfaceMemberAccessorsFor(klass: AnyClass, adoptedTypes: bigint[]): Set<string> {
    const prototype = (klass as { prototype: object }).prototype;
    const members: Set<string> = new Set();

    for (const gtype of adoptedTypes) {
        const pspecs = interfaceListProperties(defaultInterfaceRef(gtype), { value: 0 }) as ExternalObject<Handle>[];

        for (const pspec of pspecs) {
            const memberName = camelCase(paramSpecName(pspec) as string);

            if (isMemberAccessor(memberDescriptorFor(prototype, memberName))) {
                members.add(memberName);
            }
        }
    }

    return members;
}

function interfacePropertyNames(gtype: bigint): string[] {
    const pspecs = interfaceListProperties(defaultInterfaceRef(gtype), { value: 0 }) as ExternalObject<Handle>[];

    return pspecs.map((pspec) => paramSpecName(pspec) as string);
}

function interfaceTargetsFor(source: PropertyDispatchSource): Map<string, PropertyTargetResolver> {
    const targets: Map<string, PropertyTargetResolver> = new Map();

    for (const gtype of source.adoptedTypes) {
        const target = interfacePropertyTargets.get(gtype);

        if (target === undefined || !source.methods.has(target.method)) {
            continue;
        }

        for (const name of interfacePropertyNames(gtype)) {
            if (!targets.has(name)) {
                targets.set(name, target.resolve);
            }
        }
    }

    return targets;
}

/**
 * Forwards the properties an interface declares to another object, for each class that adopts the
 * interface through `registerClass` and defines `method`: reads and writes of those properties go to
 * the same-named properties of the object `resolve` returns for the instance, as GTK's
 * `gtk_editable_delegate_get_property` and `gtk_editable_delegate_set_property` do for a
 * `Gtk.Editable` that returns a delegate from `get_delegate`.
 *
 * @param iface The interface's generated class.
 * @param method The instance method that opts a class in, such as `vfuncGetDelegate`.
 * @param resolve Returns the object backing the properties, or `null` while there is none.
 */
function registerInterfacePropertyTarget<T extends object>(
    iface: AnyClass & { [Symbol.hasInstance](value: unknown): value is T },
    method: string,
    resolve: (instance: T) => object | null,
): void {
    interfacePropertyTargets.set(getClassType(iface), { method, resolve: resolve as PropertyTargetResolver });
}

function interfaceDelegatesFor(adoptedTypes: bigint[]): Map<string, InterfaceProperty> {
    const delegates: Map<string, InterfaceProperty> = new Map();

    for (const gtype of adoptedTypes) {
        addInterfaceDelegates(delegates, gtype);
    }

    return delegates;
}

function recordDeclaredNames(klass: AnyClass, accessors: DeclaredAccessor[]): void {
    const proto = klass.prototype as Record<PropertyKey, unknown>;
    const inherited = proto[DECLARED_NAMES] as Record<string, string> | undefined;
    const own: Record<string, string> = {};

    for (const accessor of accessors) {
        own[accessor.memberName] = accessor.propertyName;
    }

    Object.defineProperty(proto, DECLARED_NAMES, { value: { ...inherited, ...own }, enumerable: false });
}

function buildPropertyDispatch(source: PropertyDispatchSource): PropertyDispatch {
    const declared = buildAccessors(source);

    const elementProperties = Object.fromEntries(
        declared.map((accessor): [string, ElementPropertyEntry] => [
            accessor.memberName,
            [accessor.propertyName, accessor.flags],
        ]),
    );

    return {
        accessors: [...declared],
        delegates: interfaceDelegatesFor(source.adoptedTypes),
        targets: interfaceTargetsFor(source),
        memberAccessors: interfaceMemberAccessorsFor(source.klass, source.adoptedTypes),
        elementProperties,
    };
}

function installPropertyDispatch(klass: AnyClass, dispatch: PropertyDispatch): void {
    const declared = dispatch.accessors.filter((accessor) => accessor.isInterfaceProperty !== true);

    for (const accessor of declared) {
        installAccessors(klass, accessor);
    }

    recordDeclaredNames(klass, declared);
}

/**
 * The GObject name a class registered with `registerClass` installed an accessor under, or
 * `undefined` when the accessor names no property the class declared itself.
 */
function getDeclaredPropertyName(object: object, accessor: string): string | undefined {
    const declared = (object as Record<PropertyKey, unknown>)[DECLARED_NAMES] as Record<string, string> | undefined;

    return declared?.[accessor];
}

function installClassProperties(
    klass: ExternalObject<Handle>,
    properties: Record<string, PropertySpec>,
    interfaces: bigint[],
): void {
    let nextId = FIRST_PROPERTY_ID;
    for (const pspec of Object.values(properties)) {
        classInstallProperty(klass, nextId++, getHandle(pspec));
    }
    for (const type of interfaces) {
        nextId = installInterfaceProperties(klass, type, nextId);
    }
}

function installInterfaceProperties(klass: ExternalObject<Handle>, type: bigint, nextId: number): number {
    const vtable = defaultInterfaceRef(type);
    const pspecs = interfaceListProperties(vtable, { value: 0 }) as ExternalObject<Handle>[];
    for (const pspec of pspecs) {
        const name = paramSpecName(pspec) as string;
        if (classFindProperty(klass, name) === null) {
            classOverrideProperty(klass, nextId++, name);
        }
    }

    return nextId;
}

export {
    assertReadableWithoutDescriptor,
    buildPropertyDispatch,
    coerceProperty,
    getDeclaredPropertyName,
    getObjectPropertyDefault,
    isReadableProperty,
    constructPropertyFor,
    constructValueForDescriptor,
    convertPropertyValue,
    GET_PROPERTY_VFUNC,
    makeGetProperty,
    makeSetProperty,
    missingRefusal,
    newParamSpecOverride,
    nullRefusal,
    readableObjectPropertyFor,
    propertyValueType,
    propertyWriteError,
    registerInterfacePropertyTarget,
    SET_PROPERTY_VFUNC,
    installClassProperties,
    installPropertyDispatch,
    writableObjectPropertyFor,
    writePropertyValue,
    type ConstructProperty,
    type PropertyDispatch,
    type PropertySpec,
    type PropertyVfunc,
};
