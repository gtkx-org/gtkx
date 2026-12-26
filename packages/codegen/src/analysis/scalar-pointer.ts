import type { Library } from "../gir/library.js";
import type { GirAlias } from "../gir/namespace.js";
import type { GirParameter, ParameterTransfer } from "../gir/parameter.js";
import type { TypeId } from "../gir/type-id.js";
import { isInoutParameter, isOutParameter } from "../gir/parameter.js";
import {
    carrayFor,
    cTypePointerDepth,
    hasPrimitivePointer,
    hasScalarPointer,
    isOpaqueCType,
    isScalarRef,
    primitiveCategoryThroughAliases,
    underlyingType,
} from "./type-shape.js";

const isOpaquePointer = (library: Library, type: TypeId | undefined): boolean =>
    primitiveCategoryThroughAliases(library, type) === "pointer";

/**
 * Whether a pointer type is one a library names with an alias of its own, such as `Gst.ClockID`.
 * Only such a pointer is bound, as an opaque handle that the library returns and takes back.
 */
const isOpaquePointerAlias = (library: Library, type: TypeId | undefined): boolean =>
    type !== undefined && library.typeFor(type)?.kind === "alias" && isOpaquePointer(library, type);

/**
 * Whether an alias declares a pointer type of its own, such as `Gst.ClockID`, rather than renaming another alias. The
 * bindings brand such a pointer with the alias's name, and calls check that name.
 */
const declaresPointerType = (library: Library, alias: GirAlias): boolean => {
    const target = alias.target === undefined ? undefined : library.typeFor(alias.target);

    return target?.kind === "primitive" && target.category === "pointer";
};

const hasUnsupportedOpaquePointer = (
    library: Library,
    type: TypeId | undefined,
    transfer: ParameterTransfer,
): boolean => (isOpaquePointerAlias(library, type) ? transfer !== "none" : hasPrimitivePointer(library, type));

/**
 * Whether a function JavaScript calls cannot take or return a pointer. Unlike a callback's, a function's
 * named handle may also change ownership in full: JavaScript then holds it until it passes it back to the library.
 */
const hasUnsupportedFunctionPointer = (
    library: Library,
    type: TypeId | undefined,
    transfer: ParameterTransfer,
): boolean =>
    isOpaquePointerAlias(library, type)
        ? transfer !== "none" && transfer !== "full"
        : hasPrimitivePointer(library, type);

/**
 * Whether a position typed with a pointer alias, such as `CudaGst.context`, has a C type behind more pointers than the
 * alias, such as a `CUcontext *`. GIR gives that pointer no length, so C can read or write any number of handles
 * through it. A position whose C type is the untyped pointer itself, such as `gpointer`, is the handle.
 */
const isOpaquePointerBehindPointers = (
    library: Library,
    type: TypeId | undefined,
    cType: string | undefined,
): boolean => {
    const alias = type === undefined ? undefined : library.typeFor(type);

    return (
        alias?.kind === "alias" &&
        isOpaquePointer(library, type) &&
        !isOpaqueCType(cType) &&
        cTypePointerDepth(cType) > cTypePointerDepth(alias.value.cType ?? alias.value.targetCType)
    );
};

/** Whether a return value is a scalar behind a pointer, or a handle behind more pointers than its alias. */
const hasUnsupportedReturnPointer = (library: Library, type: TypeId | undefined, cType: string | undefined): boolean =>
    isOpaquePointer(library, type)
        ? isOpaquePointerBehindPointers(library, type, cType)
        : hasScalarPointer(library, type, cType);

const isPointerValueParameter = (library: Library, parameter: GirParameter): boolean =>
    parameter.direction === "in" &&
    !isOpaquePointer(library, parameter.type) &&
    isScalarRef(library, parameter.type) &&
    /^(?:gpointer|gconstpointer)$/u.test(parameter.cType ?? "");

/**
 * Whether a parameter is unbindable as a scalar. This includes a scalar behind more pointers than its direction
 * accounts for, such as a `const guchar *` input or a `gint **` output, and a handle behind more pointers than its
 * alias: GIR gives that pointer no length, so C can read or write any number of elements through it.
 */
const hasUnsupportedScalarParameter = (library: Library, parameter: GirParameter): boolean => {
    if (isOpaquePointer(library, parameter.type)) {
        return parameter.direction !== "in" || isOpaquePointerBehindPointers(library, parameter.type, parameter.cType);
    }
    if (isPointerValueParameter(library, parameter)) return false;
    const hasOutIndirection =
        isOutParameter(parameter) || (isInoutParameter(parameter) && carrayFor(library, parameter.type) !== undefined);

    if (hasScalarPointer(library, parameter.type, undefined, hasOutIndirection)) return true;
    if (!isScalarRef(library, parameter.type) || parameter.cType === undefined) return false;
    const pointers = cTypePointerDepth(parameter.cType);
    const expected = isOutParameter(parameter) || isInoutParameter(parameter) ? 1 : 0;
    return pointers !== expected;
};

/**
 * Whether a value that the bindings pass as one pointer, a string, record, object or list, has a C type behind more
 * pointers, such as a `const gchar **` or a `GstStructure **`, while GIR declares the value itself.
 */
const isHandleBehindPointers = (library: Library, type: TypeId | undefined, cType: string | undefined): boolean => {
    if (cTypePointerDepth(cType) < 2) return false;
    const resolved = underlyingType(library, type);

    return (
        (resolved?.kind === "primitive" && resolved.category === "string") ||
        ["class", "interface", "record", "list", "hashtable"].includes(resolved?.kind ?? "")
    );
};

/** Whether an input parameter is a value the bindings pass as one pointer behind more pointers in C. */
const hasUnsupportedInputIndirection = (library: Library, parameter: GirParameter): boolean =>
    parameter.direction === "in" && isHandleBehindPointers(library, parameter.type, parameter.cType);

export {
    declaresPointerType,
    hasUnsupportedInputIndirection,
    hasUnsupportedReturnPointer,
    hasUnsupportedScalarParameter,
    isHandleBehindPointers,
    isPointerValueParameter,
    isOpaquePointer,
    isOpaquePointerAlias,
    hasUnsupportedOpaquePointer,
    hasUnsupportedFunctionPointer,
};
