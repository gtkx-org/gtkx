import type { Descriptor } from "./descriptor-types.js";
import type { FutureTypes } from "./future-types.js";
import { bind } from "./bind.js";
import {
    type ArrayDescriptor,
    booleanT,
    type BoxedDescriptor,
    type FundamentalDescriptor,
    gtypeT,
    type HashTableDescriptor,
    isGtypeDescriptor,
    refT,
    sizedArrayT,
    stringT,
    uint32T,
} from "./descriptors.js";
import { LIB } from "./library.js";
import { isScalarStorageDescriptor } from "./output-storage.js";
import { toAbi } from "./scalar-plan.js";
import { resolveType } from "./type-lookup.js";

/** Object tagged with its GLib type through a `__type__` GType field. */
type TypedClass = {
    /** GType the object's class is registered under. */
    __type__: bigint;
};

/**
 * Generated enumeration, flags or error domain object tagged with its GLib type through a `__type__`
 * GType field, like the generated classes.
 */
type TypedEnum = {
    /**
     * GType the enumeration or flags type is registered under. Reading it registers the type, so
     * `GObject.typeFromName` finds the type afterwards.
     */
    readonly __type__: bigint;
    /** Name of the enumeration or flags member that has a value. An error domain has no names by value. */
    readonly [value: number]: string | undefined;
};

/**
 * A GType whose values are `TValue` in JavaScript, as the `GObject.TYPE_*` constants are typed under
 * `future.v3ExactHandlerTypes`. Without the flag it is a `bigint`.
 */
type TypedGType<TValue> = "v3ExactHandlerTypes" extends keyof FutureTypes ? bigint & GTypeValue<TValue> : bigint;

type GTypeValue<TValue> = {
    readonly [gTypeValue]?: TValue;
    /** @deprecated Since 2.19. Use {@link TypedGType}. It will be removed in 3.0. */
    readonly __value__?: TValue;
};

type ResolvableKind = "enum" | "flags" | "boxed" | "matchInfo" | "fundamental" | "array";
type ResolvableDescriptor = Extract<Descriptor, { kind: ResolvableKind }>;

declare const gTypeValue: unique symbol;
const enumTypeTag: unique symbol = Symbol("gtkx.enumType");
const gTypeFromName = bind(LIB, "g_type_from_name", [stringT("borrowed")], gtypeT);
const gTypeIsA = bind(LIB, "g_type_is_a", [gtypeT, gtypeT], booleanT);
const gTypeParent = bind(LIB, "g_type_parent", [gtypeT], gtypeT);
const gTypeFundamental = bind(LIB, "g_type_fundamental", [gtypeT], gtypeT);
const gTypeName = bind(LIB, "g_type_name", [gtypeT], stringT("borrowed"));
const gTypeInterfaces = bind(LIB, "g_type_interfaces", [gtypeT, refT(uint32T)], sizedArrayT(gtypeT, 1, "full"));
const fundamentals: Map<bigint, bigint> = new Map();
const fundamentalTypes: Map<string, bigint> = new Map();

const gTypeInterfacePrerequisites = bind(
    LIB,
    "g_type_interface_prerequisites",
    [gtypeT, refT(uint32T)],
    sizedArrayT(gtypeT, 1, "full"),
);

/** GType tag for an invalid or uninitialized type. */
const TYPE_INVALID = 0n;
/** GType tag for the absence of a value (`void`). */
const TYPE_NONE: bigint = typeFromName("void");
/** GType tag for the base GInterface type. */
const TYPE_INTERFACE: bigint = typeFromName("GInterface");
/** GType tag for `gchar` (signed 8-bit integer). */
const TYPE_CHAR: TypedGType<number> = typeFromName("gchar");
/** GType tag for `guchar` (unsigned 8-bit integer). */
const TYPE_UCHAR: TypedGType<number> = typeFromName("guchar");
/** GType tag for `gboolean`. */
const TYPE_BOOLEAN: TypedGType<boolean> = typeFromName("gboolean");
/** GType tag for `gint`. */
const TYPE_INT: TypedGType<number> = typeFromName("gint");
/** GType tag for `guint`. */
const TYPE_UINT: TypedGType<number> = typeFromName("guint");
/** GType tag for `glong`. */
const TYPE_LONG: TypedGType<bigint> = typeFromName("glong");
/** GType tag for `gulong`. */
const TYPE_ULONG: TypedGType<bigint> = typeFromName("gulong");
/** GType tag for `gint64`. */
const TYPE_INT64: TypedGType<bigint> = typeFromName("gint64");
/** GType tag for `guint64`. */
const TYPE_UINT64: TypedGType<bigint> = typeFromName("guint64");
/** GType tag for the base GEnum type. */
const TYPE_ENUM: TypedGType<number> = typeFromName("GEnum");
/** GType tag for the base GFlags type. */
const TYPE_FLAGS: TypedGType<number> = typeFromName("GFlags");
/** GType tag for `gfloat`. */
const TYPE_FLOAT: TypedGType<number> = typeFromName("gfloat");
/** GType tag for `gdouble`. */
const TYPE_DOUBLE: TypedGType<number> = typeFromName("gdouble");
/** GType tag for `gchararray` (a nul-terminated C string). */
const TYPE_STRING: TypedGType<string> = typeFromName("gchararray");
/** GType tag for `gpointer` (an opaque pointer). */
const TYPE_POINTER: TypedGType<null> = typeFromName("gpointer");
/** GType tag for the base GBoxed type. */
const TYPE_BOXED: bigint = typeFromName("GBoxed");
/** GType tag for the base GParam type. */
const TYPE_PARAM: bigint = typeFromName("GParam");
/** GType tag for the base GObject type. */
const TYPE_OBJECT: bigint = typeFromName("GObject");
/** GType tag for a GType value itself. */
const TYPE_GTYPE: TypedGType<bigint> = typeFromName("GType");
/** GType tag for GVariant. */
const TYPE_VARIANT: bigint = typeFromName("GVariant");
/** GType tag for a Unicode character stored as `guint`. */
const TYPE_UNICHAR: TypedGType<number> = typeFromName("guint");
const getErrorType: () => bigint = lazyType("GError");
const getMatchInfoType = lazyType("GtkxMatchInfo");

const PLAIN_DESCRIPTOR_TYPES: Partial<Record<Descriptor["kind"], bigint>> = {
    buffer: TYPE_POINTER,
    indirect: TYPE_POINTER,
    pointerValue: TYPE_POINTER,
    callback: TYPE_POINTER,
    boolean: TYPE_BOOLEAN,
    string: TYPE_STRING,
    int8: TYPE_INT,
    int16: TYPE_INT,
    int32: TYPE_INT,
    uint8: TYPE_UINT,
    uint16: TYPE_UINT,
    uint32: TYPE_UINT,
    int64: TYPE_INT64,
    bigint64: TYPE_INT64,
    uint64: TYPE_UINT64,
    biguint64: TYPE_UINT64,
    float32: TYPE_FLOAT,
    float64: TYPE_DOUBLE,
    object: TYPE_OBJECT,
};

const RESOLVABLE_DESCRIPTOR_KINDS: Set<Descriptor["kind"]> = new Set<ResolvableKind>([
    "enum",
    "flags",
    "boxed",
    "matchInfo",
    "fundamental",
    "array",
]);

const getStrvType = (): bigint => resolveType(LIB, "g_strv_get_type");

function lazyType(name: string): () => bigint {
    let cached: bigint | undefined;

    return () => {
        cached ??= typeFromName(name);

        return cached;
    };
}

const isTypedClass = (value: unknown): value is TypedClass =>
    typeof value === "object" && value !== null && "__type__" in value && typeof value.__type__ === "bigint";

const isTypedEnum = (value: unknown): value is TypedEnum =>
    typeof value === "object" && value !== null && Object.hasOwn(value, enumTypeTag);

/**
 * Returns whether `type` is `ancestorType` or descends from it.
 * @throws When either type is not `TYPE_INVALID` or the id of a registered type.
 */
function typeIsA(type: bigint, ancestorType: bigint): boolean {
    return gTypeIsA(type, ancestorType) as boolean;
}

/**
 * Returns the immediate parent GType of the given type.
 * @throws When `type` is not `TYPE_INVALID` or the id of a registered type.
 */
function typeParent(type: bigint): bigint {
    return gTypeParent(type) as bigint;
}

/**
 * Returns the GTypes of the interfaces implemented by the given type.
 * @throws When `type` is not `TYPE_INVALID` or the id of a registered type.
 */
function typeInterfaces(type: bigint): bigint[] {
    const nInterfacesRef = { value: 0 };

    return gTypeInterfaces(type, nInterfacesRef) as bigint[];
}

function typeInterfacePrerequisites(type: bigint): bigint[] {
    const nPrerequisitesRef = { value: 0 };

    return gTypeInterfacePrerequisites(type, nPrerequisitesRef) as bigint[];
}

/** Returns the GType registered under the given name, or `TYPE_INVALID` if none exists. */
function typeFromName(name: string): bigint {
    return gTypeFromName(name) as bigint;
}

function typeFundamental(type: bigint): bigint {
    return fundamentals.getOrInsertComputed(type, () => gTypeFundamental(type) as bigint);
}

/**
 * Returns the registered name of a GType, or null for `TYPE_INVALID`.
 * @throws When `type` is not `TYPE_INVALID` or the id of a registered type.
 */
function typeName(type: bigint): string | null {
    return (gTypeName(type) ?? null) as string | null;
}

function valueIsA(value: unknown, gtype: bigint): boolean {
    return isTypedClass(value) && typeIsA(value.__type__, gtype);
}

const resolveBoxedType = (descriptor: BoxedDescriptor): bigint => {
    if (descriptor.getTypeFnName && descriptor.sharedLibrary) {
        return resolveType(descriptor.sharedLibrary, descriptor.getTypeFnName);
    }

    const gtype = typeFromName(descriptor.typeName);

    if (gtype === TYPE_INVALID) {
        throw new Error(`Cannot resolve gtype for boxed type '${descriptor.typeName}'`);
    }

    return gtype;
};

const resolveFundamentalType = (descriptor: FundamentalDescriptor): bigint => {
    if (descriptor.typeName) {
        const gtype = fundamentalTypes.get(descriptor.typeName) ?? typeFromName(descriptor.typeName);

        if (gtype !== TYPE_INVALID) {
            fundamentalTypes.set(descriptor.typeName, gtype);

            return gtype;
        }
    }

    throw new Error("Cannot resolve gtype for fundamental type without a typeName");
};

const getByteArrayType = (): bigint => resolveType(LIB, "g_byte_array_get_type");
const getBytesType = (): bigint => resolveType(LIB, "g_bytes_get_type");
const getClosureType = (): bigint => resolveType(LIB, "g_closure_get_type");

const isScalarGArray = (descriptor: ArrayDescriptor): boolean =>
    descriptor.arrayKind === "garray" && isScalarStorageDescriptor(toAbi(descriptor.itemDescriptor));

function resolveArrayType(descriptor: ArrayDescriptor): bigint {
    if (descriptor.arrayKind === "gptrarray") {
        return resolveType(LIB, "g_ptr_array_get_type");
    }

    if (isScalarGArray(descriptor)) {
        return resolveType(LIB, "g_array_get_type");
    }

    if (descriptor.itemDescriptor.kind === "string" && descriptor.arrayKind === "array") {
        return getStrvType();
    }

    if (descriptor.arrayKind === "gbytearray") {
        return getByteArrayType();
    }

    throw new Error(`Unsupported array type ${descriptor.arrayKind} of ${descriptor.itemDescriptor.kind}`);
}

function isResolvableDescriptor(descriptor: Descriptor): descriptor is ResolvableDescriptor {
    return RESOLVABLE_DESCRIPTOR_KINDS.has(descriptor.kind);
}

function resolveEnumOrFlagsType(descriptor: Extract<Descriptor, { kind: "enum" | "flags" }>): bigint {
    if (descriptor.getTypeFnName === "") {
        return descriptor.isSigned ? TYPE_INT : TYPE_UINT;
    }

    return resolveType(descriptor.sharedLibrary, descriptor.getTypeFnName);
}

const isStringHashTable = (descriptor: Descriptor): descriptor is HashTableDescriptor =>
    descriptor.kind === "hashtable" &&
    descriptor.keyDescriptor.kind === "string" &&
    descriptor.valueDescriptor.kind === "string";

function resolveDescriptorType(descriptor: Descriptor): bigint {
    if (isStringHashTable(descriptor)) {
        return resolveType(LIB, "g_hash_table_get_type");
    }

    if (isGtypeDescriptor(descriptor)) {
        return TYPE_GTYPE;
    }

    const plain = PLAIN_DESCRIPTOR_TYPES[descriptor.kind];

    if (plain !== undefined) {
        return plain;
    }

    if (!isResolvableDescriptor(descriptor)) {
        throw new Error(`Unsupported type descriptor '${descriptor.kind}'`);
    }

    switch (descriptor.kind) {
        case "enum":
        case "flags": {
            return resolveEnumOrFlagsType(descriptor);
        }
        case "boxed": {
            return resolveBoxedType(descriptor);
        }
        case "matchInfo": {
            return getMatchInfoType();
        }
        case "fundamental": {
            return resolveFundamentalType(descriptor);
        }
        case "array": {
            return resolveArrayType(descriptor);
        }
    }
}

export {
    TYPE_INVALID,
    TYPE_NONE,
    TYPE_INTERFACE,
    TYPE_CHAR,
    TYPE_UCHAR,
    TYPE_BOOLEAN,
    TYPE_INT,
    TYPE_UINT,
    TYPE_LONG,
    TYPE_ULONG,
    TYPE_INT64,
    TYPE_UINT64,
    TYPE_ENUM,
    TYPE_FLAGS,
    TYPE_FLOAT,
    TYPE_DOUBLE,
    TYPE_STRING,
    TYPE_POINTER,
    TYPE_BOXED,
    TYPE_PARAM,
    TYPE_OBJECT,
    TYPE_GTYPE,
    TYPE_VARIANT,
    TYPE_UNICHAR,
    getByteArrayType,
    getBytesType,
    getClosureType,
    isScalarGArray,
    isStringHashTable,
    getErrorType,
    getStrvType,
    enumTypeTag,
    isResolvableDescriptor,
    isTypedClass,
    isTypedEnum,
    typeIsA,
    typeParent,
    typeInterfacePrerequisites,
    typeInterfaces,
    typeFromName,
    typeFundamental,
    typeName,
    valueIsA,
    resolveType,
    resolveBoxedType,
    resolveFundamentalType,
    resolveDescriptorType,
    type GTypeValue,
    type TypedClass,
    type TypedEnum,
    type TypedGType,
};
