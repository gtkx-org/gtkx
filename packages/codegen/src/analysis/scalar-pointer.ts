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
    isScalarRef,
    primitiveCategoryThroughAliases,
} from "./type-shape.js";

const isOpaquePointer = (library: Library, type: TypeId | undefined): boolean =>
    primitiveCategoryThroughAliases(library, type) === "pointer";

/**
 * Whether a pointer type is one a library names with an alias of its own, such as `Gst.ClockID`.
 * Only such a pointer is bound, as an opaque handle that the library hands out and takes back.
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
 * named handle may also change hands in full: JavaScript then holds it until it passes it back to the library.
 */
const hasUnsupportedFunctionPointer = (
    library: Library,
    type: TypeId | undefined,
    transfer: ParameterTransfer,
): boolean =>
    isOpaquePointerAlias(library, type)
        ? transfer !== "none" && transfer !== "full"
        : hasPrimitivePointer(library, type);

const isPointerValueParameter = (library: Library, parameter: GirParameter): boolean =>
    parameter.direction === "in" &&
    !isOpaquePointer(library, parameter.type) &&
    isScalarRef(library, parameter.type) &&
    /^(?:gpointer|gconstpointer)$/u.test(parameter.cType ?? "");

const isIndirectScalarParameter = (library: Library, parameter: GirParameter): boolean => {
    if (
        isOpaquePointer(library, parameter.type) ||
        !isScalarRef(library, parameter.type) ||
        isPointerValueParameter(library, parameter)
    )
        return false;
    const depth = cTypePointerDepth(parameter.cType);
    return parameter.direction === "in" ? depth === 1 : parameter.direction === "out" && depth === 2;
};

const isIndirectScalarReturn = (library: Library, type: TypeId | undefined, cType: string | undefined): boolean =>
    !isOpaquePointer(library, type) && isScalarRef(library, type) && cTypePointerDepth(cType) === 1;

const hasUnsupportedScalarParameter = (library: Library, parameter: GirParameter): boolean => {
    if (isOpaquePointer(library, parameter.type)) {
        return parameter.direction !== "in";
    }
    if (isIndirectScalarParameter(library, parameter) || isPointerValueParameter(library, parameter)) return false;
    const hasOutIndirection =
        isOutParameter(parameter) || (isInoutParameter(parameter) && carrayFor(library, parameter.type) !== undefined);

    if (hasScalarPointer(library, parameter.type, undefined, hasOutIndirection)) return true;
    if (!isScalarRef(library, parameter.type) || parameter.cType === undefined) return false;
    const pointers = cTypePointerDepth(parameter.cType);
    const expected = isOutParameter(parameter) || isInoutParameter(parameter) ? 1 : 0;
    return pointers !== expected;
};

export {
    declaresPointerType,
    hasUnsupportedScalarParameter,
    isIndirectScalarParameter,
    isPointerValueParameter,
    isOpaquePointer,
    isOpaquePointerAlias,
    hasUnsupportedOpaquePointer,
    hasUnsupportedFunctionPointer,
    isIndirectScalarReturn,
};
