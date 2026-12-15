import { sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { CArrayType, TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { inoutHandleIndirection } from "../../analysis/inout-handle.js";
import { underlyingType } from "../../analysis/type-shape.js";
import { type GirParameter, isCallerAllocatedOut, isInoutParameter } from "../../gir/parameter.js";
import { isBoxedRecord, plainRecordTypeName } from "../../gir/record.js";
import { EXTERNAL_CALLER_ALLOCATORS } from "../../gir/external-namespaces.js";
import { isAbstractClass } from "./constructor-props.js";
import { recordInlineSize } from "./record-layout.js";
import { isConstructibleRecord, isValueMarshalable } from "./value-marshalable.js";

type TypeName = { namespaceName: string; typeName: string };
type CallerOutAllocation = TypeName &
    (
        | { strategy: "construct" }
        | { strategy: "boxed"; size: number }
        | { strategy: "struct"; size: number; holdsPointers: boolean; recordType: string }
        | { strategy: "factory"; factory: string }
    );

const isHandlePassedInPlace = (context: ModuleContext, parameter: GirParameter): boolean => {
    if (parameter.direction !== "out" && parameter.direction !== "inout") {
        return false;
    }

    return (
        (parameter.callerAllocates || inoutHandleIndirection(context.library, parameter) === 1) &&
        parameter.type !== undefined &&
        isHandlePassing(context, parameter.type)
    );
};

const underlyingParamKind = (context: ModuleContext, parameter: GirParameter): GirType["kind"] | undefined =>
    parameter.type === undefined ? undefined : underlyingType(context.library, parameter.type)?.kind;

const resolvedTypeName = (context: ModuleContext, ref: TypeId | undefined): TypeName | undefined => {
    let current = ref;

    while (current !== undefined) {
        const resolved = context.library.typeFor(current);

        if (resolved?.kind === "alias" && resolved.value.target !== undefined) {
            current = resolved.value.target;
            continue;
        }

        return context.library.nameFor(current);
    }

    return undefined;
};

const recordCallerOutAllocation = (
    context: ModuleContext,
    name: TypeName,
    type: Extract<GirType, { kind: "record" }>,
): CallerOutAllocation | undefined => {
    const size = recordInlineSize(context, type.value);

    if (size === undefined) {
        return undefined;
    }

    if (isBoxedRecord(type.value) && type.namespace.sharedLibrary !== undefined) {
        return { ...name, strategy: "boxed", size };
    }

    return isConstructibleRecord(context, type.namespace.name, type.value)
        ? { ...name, strategy: "construct" }
        : {
              ...name,
              strategy: "struct",
              size,
              holdsPointers: !isValueMarshalable(context, type.namespace.name, type.value),
              recordType: plainRecordTypeName(type.namespace.name, type.value),
          };
};

const callerOutAllocation = (context: ModuleContext, parameter: GirParameter): CallerOutAllocation | undefined => {
    const name = resolvedTypeName(context, parameter.type);
    const type = parameter.type === undefined ? undefined : underlyingType(context.library, parameter.type);

    if (name === undefined || type === undefined) {
        return undefined;
    }

    const factory = EXTERNAL_CALLER_ALLOCATORS.get(`${name.namespaceName}.${name.typeName}`);

    if (factory !== undefined) {
        return { ...name, strategy: "factory", factory };
    }

    if (type.kind === "class") {
        return isAbstractClass(context, type.value, type.namespace.name)
            ? undefined
            : { ...name, strategy: "construct" };
    }

    return type.kind === "record" ? recordCallerOutAllocation(context, name, type) : undefined;
};

const renderCallerOutInstance = (context: ModuleContext, parameter: GirParameter): string => {
    const allocation = callerOutAllocation(context, parameter);

    if (allocation === undefined) {
        throw new Error("renderCallerOutInstance: expected a caller-allocated out-parameter with a known layout");
    }

    const classExpression = context.qualify(allocation.namespaceName, sanitizeTypeIdentifier(allocation.typeName));

    if (allocation.strategy === "factory") {
        return `${classExpression}.${allocation.factory}()`;
    }

    if (allocation.strategy === "construct") {
        return `new ${classExpression}()`;
    }

    context.addRuntimeInternalImport("alloc");
    context.addRuntimeInternalImport("wrapHandle");

    if (allocation.strategy === "struct") {
        const holdsPointers = allocation.holdsPointers ? "true" : "undefined";
        const recordType = sourceStringLiteral(allocation.recordType);

        return `wrapHandle(alloc(${String(allocation.size)}, undefined, ${holdsPointers}, ${recordType}), ${classExpression})`;
    }

    context.addRuntimeImport("getClassType");

    return `wrapHandle(alloc(${String(allocation.size)}, getClassType(${classExpression})), ${classExpression})`;
};

const isCollectibleCallerOut = (context: ModuleContext, parameter: GirParameter): boolean =>
    callerOutAllocation(context, parameter) !== undefined;

const hasInlineElementStride = (context: ModuleContext, array: CArrayType): boolean => {
    if (array.elementCType?.includes("*") === true) {
        return false;
    }

    const element = underlyingType(context.library, array.element);

    if (element === undefined) {
        return false;
    }

    switch (element.kind) {
        case "primitive": {
            return (
                element.category !== "void" &&
                element.category !== "string" &&
                element.category !== "pointer" &&
                element.category !== "unichar" &&
                element.category !== "gtype"
            );
        }
        case "enum": {
            return true;
        }
        case "record": {
            return recordInlineSize(context, element.value) !== undefined;
        }
        case "alias":
        case "callback":
        case "carray":
        case "class":
        case "hashtable":
        case "interface":
        case "list":
        case "varargs": {
            return false;
        }
    }
};

/**
 * Whether a parameter is a caller-allocated `GArray` or `GByteArray`, which the caller creates empty and the callee
 * grows in place.
 */
const isGrowableArrayCallerOut = (context: ModuleContext, parameter: GirParameter): boolean => {
    const type = underlyingType(context.library, parameter.type);
    return (
        isCallerAllocatedOut(parameter) &&
        type?.kind === "list" &&
        (type.flavor === "garray" || type.flavor === "gbytearray")
    );
};

const isSizedArrayCallerOut = (context: ModuleContext, parameter: GirParameter): boolean => {
    const type = underlyingType(context.library, parameter.type);
    return (
        isCallerAllocatedOut(parameter) &&
        type?.kind === "carray" &&
        type.lengthParameterIndex !== undefined &&
        hasInlineElementStride(context, type)
    );
};

const isFixedArrayCallerOut = (context: ModuleContext, parameter: GirParameter): boolean => {
    if (!isCallerAllocatedOut(parameter)) {
        return false;
    }

    const type = parameter.type === undefined ? undefined : underlyingType(context.library, parameter.type);

    return (
        type?.kind === "carray" &&
        type.fixedSize !== undefined &&
        type.fixedSize > 0 &&
        type.lengthParameterIndex === undefined &&
        hasInlineElementStride(context, type)
    );
};

const isAllocatableCallerOut = (context: ModuleContext, parameter: GirParameter): boolean =>
    underlyingParamKind(context, parameter) === "record" && isCollectibleCallerOut(context, parameter);

const isRecordInout = (context: ModuleContext, parameter: GirParameter): boolean =>
    isInoutParameter(parameter) &&
    underlyingParamKind(context, parameter) === "record" &&
    inoutHandleIndirection(context.library, parameter) === 1;

const isHandlePassing = (context: ModuleContext, ref: TypeId): boolean => {
    const type = context.library.typeFor(ref);

    if (type === undefined) {
        return true;
    }

    switch (type.kind) {
        case "class":
        case "interface":
        case "record": {
            return true;
        }
        case "alias": {
            return type.value.target !== undefined && isHandlePassing(context, type.value.target);
        }
        case "callback":
        case "carray":
        case "enum":
        case "hashtable":
        case "list":
        case "primitive":
        case "varargs": {
            return false;
        }
    }
};

const isGObjectTypeNamed = (context: ModuleContext, ref: TypeId, typeName: string): boolean => {
    const name = context.library.nameFor(ref);

    return name?.namespaceName === "GObject" && name.typeName === typeName;
};

const isClosureType = (context: ModuleContext, ref: TypeId): boolean => isGObjectTypeNamed(context, ref, "Closure");
const isValueType = (context: ModuleContext, ref: TypeId): boolean => isGObjectTypeNamed(context, ref, "Value");
const isValueTypeName = (name: TypeName): boolean => name.namespaceName === "GObject" && name.typeName === "Value";
const isClosureTypeName = (name: TypeName): boolean => name.namespaceName === "GObject" && name.typeName === "Closure";
const isBytesTypeName = (name: TypeName): boolean => name.namespaceName === "GLib" && name.typeName === "Bytes";

const isBytesType = (context: ModuleContext, ref: TypeId): boolean => {
    const name = context.library.nameFor(ref);

    return name !== undefined && isBytesTypeName(name);
};

export {
    isAllocatableCallerOut,
    isBytesType,
    isBytesTypeName,
    isClosureType,
    isClosureTypeName,
    isValueType,
    isValueTypeName,
    isHandlePassedInPlace,
    isCollectibleCallerOut,
    isFixedArrayCallerOut,
    isSizedArrayCallerOut,
    isGrowableArrayCallerOut,
    isRecordInout,
    isHandlePassing,
    renderCallerOutInstance,
};
