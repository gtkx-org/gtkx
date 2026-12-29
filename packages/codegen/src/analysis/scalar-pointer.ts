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

const isOpaquePointerAlias = (library: Library, type: TypeId | undefined): boolean =>
    type !== undefined && library.typeFor(type)?.kind === "alias" && isOpaquePointer(library, type);

const declaresPointerType = (library: Library, alias: GirAlias): boolean => {
    const target = alias.target === undefined ? undefined : library.typeFor(alias.target);

    return target?.kind === "primitive" && target.category === "pointer";
};

const hasUnsupportedOpaquePointer = (
    library: Library,
    type: TypeId | undefined,
    transfer: ParameterTransfer,
): boolean => (isOpaquePointerAlias(library, type) ? transfer !== "none" : hasPrimitivePointer(library, type));

const hasUnsupportedFunctionPointer = (
    library: Library,
    type: TypeId | undefined,
    transfer: ParameterTransfer,
): boolean =>
    isOpaquePointerAlias(library, type)
        ? transfer !== "none" && transfer !== "full"
        : hasPrimitivePointer(library, type);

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

const hasUnsupportedReturnPointer = (library: Library, type: TypeId | undefined, cType: string | undefined): boolean =>
    isOpaquePointer(library, type)
        ? isOpaquePointerBehindPointers(library, type, cType)
        : hasScalarPointer(library, type, cType);

const isPointerValueParameter = (library: Library, parameter: GirParameter): boolean =>
    parameter.direction === "in" &&
    !isOpaquePointer(library, parameter.type) &&
    isScalarRef(library, parameter.type) &&
    /^(?:gpointer|gconstpointer)$/u.test(parameter.cType ?? "");

const hasUnsupportedScalarParameter = (library: Library, parameter: GirParameter): boolean => {
    if (isOpaquePointer(library, parameter.type)) {
        return parameter.direction !== "in" || isOpaquePointerBehindPointers(library, parameter.type, parameter.cType);
    }

    if (isPointerValueParameter(library, parameter)) {
        return false;
    }

    const hasOutIndirection =
        isOutParameter(parameter) || (isInoutParameter(parameter) && carrayFor(library, parameter.type) !== undefined);

    if (hasScalarPointer(library, parameter.type, undefined, hasOutIndirection)) {
        return true;
    }

    if (!isScalarRef(library, parameter.type) || parameter.cType === undefined) {
        return false;
    }

    const pointers = cTypePointerDepth(parameter.cType);
    const expected = isOutParameter(parameter) || isInoutParameter(parameter) ? 1 : 0;

    return pointers !== expected;
};

const isHandleBehindPointers = (library: Library, type: TypeId | undefined, cType: string | undefined): boolean => {
    if (cTypePointerDepth(cType) < 2) {
        return false;
    }

    const resolved = underlyingType(library, type);

    return (
        (resolved?.kind === "primitive" && resolved.category === "string") ||
        ["class", "interface", "record", "list", "hashtable"].includes(resolved?.kind ?? "")
    );
};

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
