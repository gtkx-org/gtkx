import { sanitizeTypeIdentifier } from "@gtkx/utils";
import type { Library } from "../gir/library.js";
import type { PrimitiveCategory } from "../gir/primitives.js";
import type { EntityType, GirType } from "../gir/type.js";
import type { ModuleContext } from "../writer/context.js";
import { isEmittableEntity } from "../gir/emittable.js";
import { hasSignedValues } from "../gir/enum.js";
import { type GirAlias, globalTypeRef } from "../gir/namespace.js";
import { PRIMITIVE_TS_TYPE } from "../gir/primitives.js";
import {
    type CArrayType,
    type HashTableType,
    hasUnknownArrayLength,
    type ListType,
    type TypeId,
} from "../gir/type-id.js";
import { gtypeParamTsType, gtypeTsType } from "../store/gi/gtype-binding.js";
import { isBytesTypeName, isClosureTypeName, isValueTypeName } from "../store/gi/param-marshal.js";
import { isAdmittedRecord } from "./record-admission.js";
import { declaresPointerType } from "./scalar-pointer.js";
import { hasUnpackedValues, isByteSequence, primitiveCategoryThroughAliases, underlyingType } from "./type-shape.js";

type ReferenceName = {
    namespaceName: string;
    typeName: string;
};

type TsTypeTarget = {
    mapTypeFor: (key: TypeId) => string;
    callbackType: string;
    isInput: boolean;
    canAcceptReadonlyArrays: boolean;
    canAcceptTypedArrayViews: boolean;
    renderNamed: (resolved: GirType | undefined, name: ReferenceName) => string;
    renderGtype: () => string;
};

type ModuleTypeOptions = {
    isValueWidened: boolean;
    isBytesWidened: boolean;
    isClosureWidened: boolean;
    isGtypeWidened: boolean;
    isInput: boolean;
    canAcceptReadonlyArrays: boolean;
    canAcceptTypedArrayViews: boolean;
};

type ParameterTsTypeOptions = {
    isNullable?: boolean;
    isValueWidened?: boolean;
    isBytesWidened?: boolean;
    isClosureWidened?: boolean;
    isTextWidened?: boolean;
    canAcceptReadonlyArrays?: boolean;
    canAcceptTypedArrayViews?: boolean;
};

type RecordTypeTargetOptions = {
    isInput?: boolean;
    canAcceptReadonlyArrays?: boolean;
    canAcceptTypedArrayViews?: boolean;
};

const BYTE_ARRAY_TYPE = "Uint8Array<ArrayBuffer>";
const BYTE_VIEW_INPUT_TYPE = "Uint8Array | Uint8ClampedArray";

const TYPED_ARRAY_INPUT_TYPES: Partial<Record<PrimitiveCategory, string>> = {
    int8: "Int8Array",
    uint8: BYTE_VIEW_INPUT_TYPE,
    int16: "Int16Array",
    uint16: "Uint16Array",
    int32: "Int32Array",
    uint32: "Uint32Array",
    int64: "BigInt64Array",
    uint64: "BigUint64Array",
    bigint64: "BigInt64Array",
    biguint64: "BigUint64Array",
    gtype: "BigUint64Array",
    float32: "Float32Array",
    float64: "Float64Array",
    unichar: "Uint32Array",
};

const NUMBER_INPUT_CATEGORIES: Set<PrimitiveCategory> = new Set(["bigint64", "biguint64", "unichar"]);

const willEmitEntity = (library: Library, type: EntityType): boolean =>
    isEmittableEntity(type.value) && (type.kind !== "record" || isAdmittedRecord(library, type.value));

const referenceName = (library: Library, ref: TypeId): ReferenceName | undefined => {
    const name = library.nameFor(ref);

    return name === undefined
        ? undefined
        : { namespaceName: name.namespaceName, typeName: sanitizeTypeIdentifier(name.typeName) };
};

const renderPrimitiveType = (target: TsTypeTarget, type: Extract<GirType, { kind: "primitive" }>): string => {
    if (type.category === "gtype") {
        return target.renderGtype();
    }

    const rendered = PRIMITIVE_TS_TYPE[type.category];

    if (!target.isInput) {
        return rendered;
    }

    if (type.category === "bigint64" || type.category === "biguint64") {
        return `${rendered} | number`;
    }

    return type.category === "unichar" ? `${rendered} | number` : rendered;
};

const renderEntityType = (
    library: Library,
    target: TsTypeTarget,
    type: EntityType,
    name: ReferenceName | undefined,
): string => renderNamedType(target, type, willEmitEntity(library, type) ? name : undefined);

const renderBaseType = (library: Library, target: TsTypeTarget, ref: TypeId | undefined): string => {
    if (ref === undefined) {
        return "void";
    }

    const type = library.typeFor(ref);

    if (type === undefined) {
        return renderNamedType(target, undefined, undefined);
    }

    const name = referenceName(library, ref);

    switch (type.kind) {
        case "primitive": {
            return renderPrimitiveType(target, type);
        }
        case "varargs": {
            return "unknown[]";
        }
        case "callback":
        case "class":
        case "interface":
        case "record":
        case "enum":
        case "alias": {
            return renderEntityType(library, target, type, name);
        }
        case "carray":
        case "list":
        case "hashtable": {
            return renderContainerType(library, target, type);
        }
    }
};

const renderContainerType = (
    library: Library,
    target: TsTypeTarget,
    type: CArrayType | ListType | HashTableType,
): string => {
    if (type.kind === "hashtable") {
        const key = renderBaseType(library, target, type.key);
        const value = renderBaseType(library, target, type.value);

        return `${target.mapTypeFor(type.key)}<${key}, ${value}>`;
    }

    return renderSequenceType(library, target, type);
};

const renderArrayType = (target: TsTypeTarget, element: string): string => {
    const item = element.includes(" | ") || element.startsWith("readonly ") ? `(${element})` : element;

    return target.canAcceptReadonlyArrays ? `readonly ${item}[]` : `${item}[]`;
};

const renderByteSequenceType = (target: TsTypeTarget, type: CArrayType | ListType): string => {
    if (!target.isInput) {
        return BYTE_ARRAY_TYPE;
    }

    const arrayType = renderArrayType(target, "number");

    return type.kind === "carray" && !target.canAcceptTypedArrayViews
        ? arrayType
        : `${BYTE_VIEW_INPUT_TYPE} | ${arrayType}`;
};

const directTypedArrayInputType = (type: GirType): string | undefined => {
    if (type.kind === "enum") {
        return hasSignedValues(type.value) ? "Int32Array" : "Uint32Array";
    }

    return type.kind === "primitive" ? TYPED_ARRAY_INPUT_TYPES[type.category] : undefined;
};

const typedArrayInputType = (library: Library, ref: TypeId): string | undefined => {
    const type = library.typeFor(ref);

    if (type === undefined) {
        return undefined;
    }

    if (type.kind !== "alias") {
        return directTypedArrayInputType(type);
    }

    return type.value.target === undefined ? undefined : typedArrayInputType(library, type.value.target);
};

const renderTypedSequenceType = (library: Library, target: TsTypeTarget, type: CArrayType | ListType): string => {
    const arrayType = renderArrayType(target, renderBaseType(library, target, type.element));

    if (type.kind !== "carray" || !target.canAcceptTypedArrayViews) {
        return arrayType;
    }

    const viewType = typedArrayInputType(library, type.element);

    return viewType === undefined ? arrayType : `${arrayType} | ${viewType}`;
};

const renderSequenceType = (library: Library, target: TsTypeTarget, type: CArrayType | ListType): string => {
    if (type.kind === "carray" && hasUnknownArrayLength(type) && !target.isInput) {
        return "number";
    }

    if (isByteSequence(library, type)) {
        return renderByteSequenceType(target, type);
    }

    return renderTypedSequenceType(library, target, type);
};

const renderNamedType = (
    target: TsTypeTarget,
    resolved: GirType | undefined,
    name: ReferenceName | undefined,
): string => {
    if (name === undefined || name.typeName.length === 0) {
        return resolved?.kind === "callback" ? target.callbackType : "unknown";
    }

    return target.renderNamed(resolved, name);
};

const isNativeInstanceType = (library: Library, resolved: GirType | undefined): boolean => {
    const type = resolved?.kind === "alias" ? underlyingType(library, resolved.value.target) : resolved;

    return type?.kind === "class" || type?.kind === "interface";
};

const renderNamedNumericInput = (
    library: Library,
    resolved: GirType | undefined,
    qualified: string,
    isInput: boolean,
): string => {
    const category =
        resolved?.kind === "alias" ? primitiveCategoryThroughAliases(library, resolved.value.target) : undefined;

    return category !== undefined && isInput && NUMBER_INPUT_CATEGORIES.has(category)
        ? `${qualified} | number`
        : qualified;
};

const renderNamedModuleType = (
    context: ModuleContext,
    resolved: GirType | undefined,
    name: ReferenceName,
    options: ModuleTypeOptions,
): string => {
    const qualified = context.qualifyType(name.namespaceName, name.typeName);

    if (options.isValueWidened && isValueTypeName(name)) {
        return `${qualified} | ${context.addRuntimeTypeImport("JsValue")}`;
    }

    if (options.isBytesWidened && isBytesTypeName(name)) {
        return `${qualified} | Uint8Array`;
    }

    if (options.isClosureWidened && isClosureTypeName(name)) {
        return `${qualified} | ${context.addRuntimeTypeImport("ClosureCallback")}`;
    }

    if (options.isInput && isNativeInstanceType(context.library, resolved)) {
        return `${context.addRuntimeTypeImport("NativeInstance")}<${qualified}>`;
    }

    return renderNamedNumericInput(context.library, resolved, qualified, options.isInput);
};

const moduleTarget = (context: ModuleContext, options: ModuleTypeOptions): TsTypeTarget => ({
    mapTypeFor: () => globalTypeRef(context.namespace, "Map"),
    callbackType: "((...args: any[]) => any)",
    isInput: options.isInput,
    canAcceptReadonlyArrays: options.canAcceptReadonlyArrays,
    canAcceptTypedArrayViews: options.canAcceptTypedArrayViews,
    renderNamed: (resolved, name) => renderNamedModuleType(context, resolved, name, options),
    renderGtype: () => (options.isGtypeWidened ? gtypeParamTsType(context) : gtypeTsType(context)),
});

const renderModuleType = (
    context: ModuleContext,
    ref: TypeId | undefined,
    isNullable: boolean,
    options: ModuleTypeOptions,
): string => {
    const base = renderBaseType(context.library, moduleTarget(context, options), ref);

    return isNullable ? `${base} | null` : base;
};

const OUTPUT_TYPE_OPTIONS: ModuleTypeOptions = {
    isValueWidened: false,
    isBytesWidened: false,
    isClosureWidened: false,
    isGtypeWidened: false,
    isInput: false,
    canAcceptReadonlyArrays: false,
    canAcceptTypedArrayViews: false,
};

const renderTsType = (context: ModuleContext, ref: TypeId | undefined, isNullable = false): string =>
    renderModuleType(context, ref, isNullable, OUTPUT_TYPE_OPTIONS);

const renderUnpackedTsType = (
    library: Library,
    target: TsTypeTarget,
    ref: TypeId | undefined,
    isNullable: boolean,
): string | undefined => {
    if (!hasUnpackedValues(library, ref)) {
        return undefined;
    }

    const unpackedTarget: TsTypeTarget = {
        ...target,
        renderNamed: (resolved, name) => (isValueTypeName(name) ? "unknown" : target.renderNamed(resolved, name)),
    };

    const type = renderBaseType(library, unpackedTarget, ref);

    return isNullable && type !== "unknown" ? `${type} | null` : type;
};

const renderReadonlyView = (
    library: Library,
    ref: TypeId | undefined,
    view: string,
    renderType: (ref: TypeId | undefined) => string,
): string => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    return type?.kind === "carray" || type?.kind === "list"
        ? `${view}<${renderType(type.element)}>[]`
        : `${view}<${renderType(ref)}>`;
};

const renderReceivedTsType = (
    context: ModuleContext,
    ref: TypeId | undefined,
    options: { isNullable: boolean; isReadonly: boolean },
): string => {
    const received = options.isReadonly
        ? renderReadonlyView(context.library, ref, context.addRuntimeTypeImport("ReadonlyView"), (type) =>
              renderTsType(context, type),
          )
        : renderTsType(context, ref);

    return options.isNullable ? `${received} | null` : received;
};

const renderResultTsType = (
    context: ModuleContext,
    ref: TypeId | undefined,
    options: { isNullable: boolean; isReadonly: boolean },
): string =>
    renderUnpackedTsType(context.library, moduleTarget(context, OUTPUT_TYPE_OPTIONS), ref, options.isNullable) ??
    renderReceivedTsType(context, ref, options);

const renderAliasTargetTsType = (context: ModuleContext, alias: GirAlias): string => {
    if (declaresPointerType(context.library, alias)) {
        return `${context.addRuntimeTypeImport("OpaquePointer")}<"${context.namespace.name}.${alias.name}">`;
    }

    return primitiveCategoryThroughAliases(context.library, alias.target) === "gtype"
        ? PRIMITIVE_TS_TYPE.gtype
        : renderTsType(context, alias.target);
};

const isByteSequenceRef = (library: Library, ref: TypeId | undefined): boolean => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    return (type?.kind === "carray" || type?.kind === "list") && isByteSequence(library, type);
};

const renderParameterTsType = (
    context: ModuleContext,
    ref: TypeId | undefined,
    options: ParameterTsTypeOptions = {},
): string => {
    const {
        isNullable = false,
        isValueWidened = true,
        isBytesWidened = false,
        isClosureWidened = false,
        isTextWidened = false,
        canAcceptReadonlyArrays = true,
        canAcceptTypedArrayViews = true,
    } = options;

    const type = renderModuleType(context, ref, isNullable, {
        isValueWidened,
        isBytesWidened,
        isClosureWidened,
        isGtypeWidened: true,
        isInput: true,
        canAcceptReadonlyArrays,
        canAcceptTypedArrayViews,
    });

    return isTextWidened && isByteSequenceRef(context.library, ref) ? `string | ${type}` : type;
};

const canKeyRecord = (library: Library, ref: TypeId): boolean => {
    const type = underlyingType(library, ref);

    return (
        type?.kind === "enum" ||
        (type?.kind === "primitive" && ["number", "string"].includes(PRIMITIVE_TS_TYPE[type.category]))
    );
};

const recordTypeTarget = (
    library: Library,
    renderNamedRef: (name: ReferenceName) => string,
    renderGtype: () => string,
    options: RecordTypeTargetOptions = {},
): TsTypeTarget => {
    const { isInput = false, canAcceptReadonlyArrays = false, canAcceptTypedArrayViews = true } = options;

    const target: TsTypeTarget = {
        mapTypeFor: (key) => (library.future.v3ExactPropTypes || !canKeyRecord(library, key) ? "Map" : "Record"),
        callbackType: "((...args: unknown[]) => unknown)",
        isInput,
        canAcceptReadonlyArrays,
        canAcceptTypedArrayViews,
        renderNamed: (resolved, name) => {
            if (resolved?.kind === "alias") {
                return resolved.value.target === undefined
                    ? "number"
                    : renderBaseType(library, target, resolved.value.target);
            }

            return renderNamedRef(name);
        },
        renderGtype,
    };

    return target;
};

export {
    isNativeInstanceType,
    renderAliasTargetTsType,
    renderBaseType,
    renderParameterTsType,
    renderReadonlyView,
    renderReceivedTsType,
    renderResultTsType,
    renderTsType,
    renderUnpackedTsType,
    recordTypeTarget,
    type TsTypeTarget,
};
