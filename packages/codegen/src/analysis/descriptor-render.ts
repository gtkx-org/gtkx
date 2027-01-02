import { sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { GirCallback } from "../gir/callback.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { PrimitiveCategory } from "../gir/primitives.js";
import type { CArrayType, HashTableType, ListFlavor, ListType, TypeId } from "../gir/type-id.js";
import type { EntityType, GirType } from "../gir/type.js";
import type { LibraryContext, ModuleContext } from "../writer/context.js";
import { hasSignedValues } from "../gir/enum.js";
import { EXTERNAL_RECORD_COPY_STRATEGIES, EXTERNAL_RECORD_SIZES } from "../gir/external-namespaces.js";
import { declaredRefPair } from "../gir/fundamental-instances.js";
import { OPAQUE_MINI_OBJECT_RECORDS } from "../gir/mini-object-records.js";
import {
    deriveElementTransfer,
    type GirParameter,
    type GirReturnValue,
    isCallerAllocatedIn,
    isCallerAllocatedOut,
    isInoutParameter,
    isOutParameter,
    type ParameterTransfer,
} from "../gir/parameter.js";
import { POINTER_TYPE_RECORDS } from "../gir/pointer-type-records.js";
import {
    isBoxedRecord,
    isGErrorRecord,
    isInternRecord,
    isRefCountedRecord,
    plainRecordTypeName,
} from "../gir/record.js";
import {
    emissionValuesFor,
    errorReturnValue,
    fallbackArgumentFor,
    fallbackFunctionFor,
    fallbackReturnValue,
} from "../gir/return-overrides.js";
import { isRecordInout } from "../store/gi/param-marshal.js";
import { computeRecordFieldSlots, recordInlineSize } from "../store/gi/record-layout.js";
import { isValueMarshalable } from "../store/gi/value-marshalable.js";
import { callbackUserDataIndex } from "./callback-shape.js";
import {
    type ArrayLayout,
    type ListDescriptorName,
    type Ownership,
    type ScalarDescriptorName,
    tArray,
    tBuffer,
    tOpaquePointer,
    tTransferredBuffer,
    tPointerValue,
    tBoxed,
    tByteArray,
    tCallback,
    tEnum,
    tFixedArray,
    tFlags,
    tFundamental,
    tGtype,
    tHeadRoom,
    tHashTable,
    tList,
    tMatchInfo,
    tObject,
    tRef,
    tScalar,
    tSizedArray,
    tString,
    tStruct,
    tVoid,
} from "./descriptor.js";
import { inoutHandleIndirection } from "./inout-handle.js";
import { byValueRecordAbi } from "./record-value-abi.js";
import { declaresPointerType, isPointerValueParameter } from "./scalar-pointer.js";
import { isByteSequence, isScalarRef, isValueRecord, primitiveCategoryFor, underlyingType } from "./type-shape.js";

type PrimaryReturnKind = "surfaced" | "void" | "skipped";

type ArgIndexOptions = {
    argIndexOffset: number;
    argIndexMap: Map<number, number> | undefined;
    hasOutIndirection: boolean;
    isReceived: boolean;
    isValueUnpacked: boolean;
};

type CArrayExpressionOptions = ArgIndexOptions & { isCallerAllocated: boolean; hasCallerAllocatedElements: boolean };

type RenderDescriptorOptions = Partial<ArgIndexOptions> & {
    isCallerAllocated?: boolean;
    hasCallerAllocatedElements?: boolean;
    isInline?: boolean;
    isConst?: boolean;
    isWritableWhenUnique?: boolean;
    argOverrides?: Map<number, string> | undefined;
};

type Borrower = "callback" | "vfunc";

type ParamDescriptorOptions = Partial<ArgIndexOptions> & {
    borrower?: Borrower;
};

type RecordPlacement = {
    isCallerAllocated?: boolean;
    isInline?: boolean;
    isReceived?: boolean;
    isConst?: boolean;
    isWritableWhenUnique?: boolean;
};

type RecordLayout = {
    isCallerAllocated: boolean;
    isInline: boolean;
    isReceived: boolean;
    isConst: boolean;
    isWritableWhenUnique: boolean;
};

type ReceivedValue = {
    type?: TypeId | undefined;
    cType: string | undefined;
    transferOwnership: ParameterTransfer;
};

type FundamentalDescriptor = {
    lib: string;
    refFunc: string;
    unrefFunc: string;
    typeName: string | undefined;
    ownership: Ownership;
    wrapperClass?: string | undefined;
    fallbackClass?: string | undefined;
    isCallerAllocated?: boolean | undefined;
    isInline?: boolean | undefined;
    isValueSafe?: boolean | undefined;
};

type AncestorFundamental = {
    lib: string;
    refFunc: string;
    unrefFunc: string;
    typeName: string | undefined;
};

type ResolvedRecord = Extract<EntityType, { kind: "record" }>["value"];

type FundamentalRecordOptions = {
    resolved: Extract<EntityType, { kind: "record" }>;
    lib: string;
    refFunc: string;
    unrefFunc: string;
    ownership: Ownership;
    wrapperClass: string | undefined;
    fallbackClass?: string | undefined;
    isCallerAllocated: boolean;
    isInline: boolean;
    isValueSafe: boolean;
};

const LIST_HELPERS: Record<Exclude<ListFlavor, "gbytearray">, ListDescriptorName> = {
    glist: "list",
    gslist: "slist",
    gptrarray: "ptrArray",
    garray: "gArray",
};

const NULL_DISTINCT_FLAVORS: ReadonlySet<ListFlavor> = new Set(["gptrarray", "garray", "gbytearray"]);
const NULL_EMPTY_FLAVORS: ReadonlySet<ListFlavor> = new Set(["glist", "gslist"]);
const SIGNED_INTEGER_CATEGORIES: Set<PrimitiveCategory> = new Set(["int8", "int16", "int32", "int64", "bigint64"]);

const callbackBorrower = (parameter: GirParameter): Borrower => (parameter.isBorrowed ? "vfunc" : "callback");

const mapArgIndex = (options: ArgIndexOptions, girIndex: number): number =>
    options.argIndexMap?.get(girIndex) ?? girIndex + options.argIndexOffset;

const transferOwnership = (transfer: ParameterTransfer): Ownership => {
    if (transfer === "full") {
        return "full";
    }

    if (transfer === "container") {
        return "full";
    }

    return "borrowed";
};

const isVoidRef = (library: Library, ref: TypeId | undefined): boolean =>
    ref === undefined || primitiveCategoryFor(library, ref) === "void";

const isInlineCallbackRef = (library: Library, ref: TypeId | undefined): boolean =>
    ref !== undefined && library.typeFor(ref)?.kind === "callback" && library.nameFor(ref) === undefined;

const primaryReturnKind = (library: Library, returnValue: GirReturnValue): PrimaryReturnKind => {
    if (isVoidRef(library, returnValue.type)) {
        return "void";
    }

    return returnValue.skip ? "skipped" : "surfaced";
};

const shouldOmitPrimaryReturn = (library: Library, returnValue: GirReturnValue): boolean =>
    primaryReturnKind(library, returnValue) !== "surfaced";

const isSkippedPrimaryReturn = (library: Library, returnValue: GirReturnValue): boolean =>
    primaryReturnKind(library, returnValue) === "skipped";

const isVoidPrimaryReturn = (library: Library, returnValue: GirReturnValue): boolean =>
    primaryReturnKind(library, returnValue) === "void";

const argIndexOptions = (options: RenderDescriptorOptions): ArgIndexOptions => ({
    argIndexOffset: options.argIndexOffset ?? 0,
    argIndexMap: options.argIndexMap,
    hasOutIndirection: options.hasOutIndirection === true,
    isReceived: options.isReceived === true,
    isValueUnpacked: options.isValueUnpacked === true,
});

const callScopedCallback = (
    context: ModuleContext,
    ref: TypeId,
    callback: GirCallback,
    argOverrides: Map<number, string> | undefined,
): string => {
    const userDataIndex = callbackUserDataIndex(context.library, callback.parameters);

    return callbackDescriptor(
        context,
        callback,
        [
            ...callbackNameOption(context, ref),
            ...skippedCallOptions(context, ref),
            'scope: "call"',
            ...(userDataIndex === undefined ? [] : [`userDataIndex: ${String(userDataIndex)}`]),
        ],
        argOverrides,
    );
};

const hashTableExpression = (
    context: ModuleContext,
    type: HashTableType,
    transfer: ParameterTransfer,
    indexOptions: ArgIndexOptions,
): string => {
    const elementTransfer = deriveElementTransfer(transfer);
    const key = renderDescriptor(context, type.key, elementTransfer, indexOptions);
    const value = renderDescriptor(context, type.value, elementTransfer, indexOptions);

    return tHashTable(key, value, transferOwnership(transfer));
};

const renderDescriptor = (
    context: ModuleContext,
    ref: TypeId | undefined,
    transfer: ParameterTransfer = "none",
    options: RenderDescriptorOptions = {},
): string => {
    if (ref === undefined) {
        return tVoid;
    }

    const indexOptions = argIndexOptions(options);
    const ownership = transferOwnership(transfer);
    const type = context.library.typeFor(ref);

    if (type === undefined) {
        return tObject(ownership);
    }

    switch (type.kind) {
        case "primitive": {
            return primitiveExpression(type.category, ownership);
        }
        case "varargs": {
            return tVoid;
        }
        case "callback": {
            return callScopedCallback(context, ref, type.value, options.argOverrides);
        }
        case "class":
        case "interface":
        case "record":
        case "enum":
        case "alias": {
            return expressionForResolved(context, type, transfer, options);
        }
        case "carray": {
            return arrayExpression(context, type, transfer, {
                ...indexOptions,
                isCallerAllocated: options.isCallerAllocated === true,
                hasCallerAllocatedElements: options.hasCallerAllocatedElements === true,
            });
        }
        case "list": {
            return listExpression(context, type, transfer, indexOptions);
        }
        case "hashtable": {
            return hashTableExpression(context, type, transfer, indexOptions);
        }
    }
};

const inlineListElementSize = (context: ModuleContext, type: ListType): number | undefined => {
    if (type.flavor !== "garray") {
        return undefined;
    }

    const element = context.library.typeFor(type.element);

    return element?.kind === "record" ? recordInlineSize(context, element.value) : undefined;
};

const listExpression = (
    context: ModuleContext,
    type: ListType,
    transfer: ParameterTransfer,
    indexOptions: ArgIndexOptions,
): string => {
    const ownership = transferOwnership(transfer);

    if (type.flavor === "gbytearray") {
        return tByteArray(ownership);
    }

    const element = renderDescriptor(context, type.element, deriveElementTransfer(transfer), indexOptions);

    return tList(LIST_HELPERS[type.flavor], element, ownership, {
        elementSize: inlineListElementSize(context, type),
        isBytes: false,
    });
};

const resolveCallbackType = (context: ModuleContext, ref: TypeId | undefined): GirCallback | undefined => {
    if (ref === undefined) {
        return undefined;
    }

    const type = underlyingType(context.library, ref);

    if (type?.kind !== "callback") {
        return undefined;
    }

    return type.value;
};

const isCellInout = (library: Library, parameter: GirParameter): boolean =>
    isInoutParameter(parameter) && inoutHandleIndirection(library, parameter) !== 1;

const withRecordPassing = (context: ModuleContext, parameter: GirParameter, descriptor: string): string => {
    if (parameter.isHandedOver) {
        return `{ ...${descriptor}, isHandedOver: true }`;
    }

    if (parameter.direction !== "in") {
        return descriptor;
    }

    const fields = byValueRecordAbi(context, parameter.type, parameter.cType);
    const type = underlyingType(context.library, parameter.type);

    if (fields === undefined || type?.kind !== "record") {
        return descriptor;
    }

    const size = recordInlineSize(context, type.value);

    if (size === undefined) {
        throw new Error("A by-value record requires a known native layout");
    }

    return `{ ...${descriptor}, size: ${String(size)}, abiFields: [${fields.join(", ")}] }`;
};

const isTerminatedArray = (type: GirType | undefined): boolean =>
    type?.kind === "carray" &&
    type.isZeroTerminated &&
    type.lengthParameterIndex === undefined &&
    type.fixedSize === undefined;

const isEmptyWhenNull = (type: GirType | undefined): boolean =>
    (type?.kind === "carray" && !isTerminatedArray(type)) ||
    (type?.kind === "list" && NULL_EMPTY_FLAVORS.has(type.flavor));

const isNullDistinctArray = (library: Library, type: GirType | undefined): boolean =>
    isTerminatedArray(type) ||
    (library.future.v3NullArrayReturns && type?.kind === "list" && NULL_DISTINCT_FLAVORS.has(type.flavor));

const preserveNullableArray = (
    context: ModuleContext,
    source: { type?: TypeId | undefined; nullable: boolean },
    descriptor: string,
): string => {
    if (!source.nullable || !isNullDistinctArray(context.library, underlyingType(context.library, source.type))) {
        return descriptor;
    }

    return `${context.addRuntimeInternalImport("preserveArrayNull")}(${descriptor})`;
};

const withStringLengths = (
    parameter: GirParameter,
    descriptor: string,
    argIndex: Partial<ArgIndexOptions> = {},
): string => {
    if (parameter.stringLengths.length === 0) {
        return descriptor;
    }

    const indexOptions = argIndexOptions(argIndex);

    const lengths = parameter.stringLengths.map(({ lengthIndex, offsetIndex, unit, wholeString }) =>
        [
            `index: ${String(mapArgIndex(indexOptions, lengthIndex))}`,
            ...(unit === "bytes" ? [] : [`unit: ${sourceStringLiteral(unit)}`]),
            ...(wholeString === undefined ? [] : [`wholeString: ${sourceStringLiteral(wholeString)}`]),
            ...(offsetIndex === undefined ? [] : [`offsetIndex: ${String(mapArgIndex(indexOptions, offsetIndex))}`]),
        ].join(", "),
    );

    return `{ ...${descriptor}, lengths: [${lengths.map((length) => `{ ${length} }`).join(", ")}] }`;
};

const renderParamDescriptor = (
    context: ModuleContext,
    parameter: GirParameter,
    ref: TypeId | undefined,
    options: ParamDescriptorOptions = {},
): string => {
    const { borrower, ...argIndex } = options;
    const isConst = isConstRecordPosition(context, { ...parameter, type: ref }, borrower);
    const isWritableWhenUnique = isBorrowedMiniObject(context, underlyingType(context.library, ref), borrower);

    const behindRef: RenderDescriptorOptions = {
        ...argIndex,
        hasOutIndirection: true,
        isReceived: true,
        isConst,
        isWritableWhenUnique,
    };

    if (isPointerValueParameter(context.library, parameter)) {
        return tPointerValue(renderDescriptor(context, ref, parameter.transferOwnership, argIndex));
    }

    if (isCellInout(context.library, parameter)) {
        return tRef(renderDescriptor(context, ref, parameter.transferOwnership, behindRef), true);
    }

    if (isOutParameter(parameter)) {
        return tRef(
            preserveNullableArray(
                context,
                parameter,
                renderDescriptor(context, ref, parameter.transferOwnership, behindRef),
            ),
        );
    }

    return withStringLengths(
        parameter,
        withRecordPassing(
            context,
            parameter,
            renderDescriptor(context, ref, parameter.transferOwnership, {
                ...argIndex,
                isCallerAllocated: isCallerAllocatedOut(parameter) || isRecordInout(context, parameter),
                hasCallerAllocatedElements: isCallerAllocatedIn(parameter),
                isReceived: true,
                isConst,
                isWritableWhenUnique,
            }),
        ),
        argIndex,
    );
};

const callbackOptionsArg = (
    owningParameter: GirParameter,
    userDataIndex: number | undefined,
    canThrow: boolean,
    argIndexOffset?: number,
): string[] => {
    const options: string[] = [];

    if (owningParameter.destroyIndex !== undefined) {
        options.push("hasDestroy: true");

        if (argIndexOffset !== undefined) {
            options.push(`destroyArgIndex: ${String(owningParameter.destroyIndex + argIndexOffset)}`);
        }
    }

    if (owningParameter.closureIndex !== undefined) {
        options.push("hasUserData: true");

        if (argIndexOffset !== undefined) {
            options.push(`userDataArgIndex: ${String(owningParameter.closureIndex + argIndexOffset)}`);
        }
    }

    if (userDataIndex !== undefined) {
        options.push(`userDataIndex: ${String(userDataIndex)}`);
    }

    if (canThrow) {
        options.push("canThrow: true");
    }

    if (owningParameter.scope !== undefined) {
        options.push(`scope: ${sourceStringLiteral(owningParameter.scope)}`);
    }

    return options;
};

const callbackNameOption = (context: ModuleContext, ref: TypeId | undefined): string[] => {
    const name = ref === undefined ? undefined : context.library.nameFor(ref);

    return name === undefined ? [] : [`name: ${sourceStringLiteral(`${name.namespaceName}.${name.typeName}`)}`];
};

const skippedCallOptions = (context: ModuleContext, ref: TypeId | undefined): string[] => {
    const type = underlyingType(context.library, ref);

    if (type?.kind !== "callback") {
        return [];
    }

    const callbackName = `${type.namespace.name}.${type.value.name}`;

    const indexOf = (parameter: string): string =>
        String(type.value.parameters.findIndex(({ name }) => name === parameter));

    const emissionValues = emissionValuesFor(callbackName);

    if (emissionValues !== undefined) {
        return [`emissionValuesIndex: ${indexOf(emissionValues)}`, "fallbackReturn: 1"];
    }

    const argument = fallbackArgumentFor(callbackName);

    if (argument !== undefined) {
        return [`fallbackArgIndex: ${indexOf(argument)}`];
    }

    const fallbackFnName = fallbackFunctionFor(callbackName);

    return fallbackFnName === undefined || type.namespace.sharedLibrary === undefined
        ? []
        : [
              `sharedLibrary: ${sourceStringLiteral(type.namespace.sharedLibrary)}`,
              `fallbackFnName: ${sourceStringLiteral(fallbackFnName)}`,
          ];
};

const fallbackReturnOption = (context: ModuleContext, ref: TypeId | undefined): string[] => {
    const type = ref === undefined ? undefined : context.library.typeFor(ref);
    const value = type?.kind === "enum" ? fallbackReturnValue(type.value) : undefined;

    return value === undefined ? [] : [`fallbackReturn: ${value}`];
};

const callbackErrorReturn = (context: ModuleContext, callback: GirCallback): string | undefined => {
    const type = callback.throws ? underlyingType(context.library, callback.returnValue.type) : undefined;

    if (type?.kind === "enum") {
        return errorReturnValue(type.value);
    }

    return type?.kind === "primitive" && SIGNED_INTEGER_CATEGORIES.has(type.category) ? "-1" : undefined;
};

const errorReturnOption = (context: ModuleContext, callback: GirCallback): string[] => {
    const value = callbackErrorReturn(context, callback);

    return value === undefined ? [] : [`errorReturn: ${value}`];
};

const hiddenArgsOption = (parameters: GirParameter[]): string[] => {
    const indices = parameters.flatMap((parameter, index) => (parameter.isHidden ? [index] : []));

    return indices.length === 0 ? [] : [`hiddenArgs: [${indices.join(", ")}]`];
};

const callbackDescriptor = (
    context: ModuleContext,
    callback: GirCallback,
    options: string[],
    argOverrides?: Map<number, string>,
): string => {
    const argTypes = callback.parameters.map(
        (parameter, index) =>
            argOverrides?.get(index) ??
            renderParamDescriptor(context, parameter, parameter.type, { borrower: callbackBorrower(parameter) }),
    );

    const { returnValue } = callback;
    const returns = renderDescriptor(context, returnValue.type, returnValue.transferOwnership, { isReceived: true });

    return tCallback({
        argTypes,
        returns,
        options: [
            ...options,
            ...hiddenArgsOption(callback.parameters),
            ...fallbackReturnOption(context, returnValue.type),
        ],
    });
};

const renderCallbackType = (
    context: ModuleContext,
    parameter: GirParameter,
    argOverrides?: Map<number, string>,
    argIndexOffset?: number,
): string | undefined => {
    const callback = resolveCallbackType(context, parameter.type);

    if (callback === undefined) {
        return undefined;
    }

    return callbackDescriptor(
        context,
        callback,
        [
            ...callbackNameOption(context, parameter.type),
            ...skippedCallOptions(context, parameter.type),
            ...callbackOptionsArg(
                parameter,
                callbackUserDataIndex(context.library, callback.parameters),
                callback.throws,
                argIndexOffset,
            ),
            ...errorReturnOption(context, callback),
        ],
        argOverrides,
    );
};

const primitiveExpression = (category: PrimitiveCategory, ownership: Ownership): string => {
    if (category === "void") {
        return tVoid;
    }

    if (category === "string") {
        return tString(ownership);
    }

    if (category === "pointer") {
        return ownership === "full" ? tTransferredBuffer : tBuffer;
    }

    if (category === "gtype") {
        return tGtype;
    }

    if (category === "headRoom") {
        return tHeadRoom;
    }

    return tScalar(category satisfies ScalarDescriptorName);
};

const renderFundamental = (descriptor: FundamentalDescriptor): string => {
    const { lib, refFunc, unrefFunc, typeName, ownership, wrapperClass, fallbackClass } = descriptor;

    return tFundamental(lib, refFunc, unrefFunc, {
        ownership,
        typeName,
        wrapperClass,
        fallbackClass,
        isCallerAllocated: descriptor.isCallerAllocated,
        isInline: descriptor.isInline,
    });
};

const fallbackClassThunk = (
    context: ModuleContext,
    namespaceName: string,
    name: string,
    isReceived: boolean,
): string | undefined =>
    isReceived ? `() => ${context.qualify(namespaceName, sanitizeTypeIdentifier(name))}` : undefined;

const classOrInterfaceExpression = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "class" | "interface" }>,
    ownership: Ownership,
    options: { isReceived: boolean },
): string => {
    const ancestor = fundamentalAncestor(context, resolved);
    const fallbackClass = fallbackClassThunk(context, resolved.namespace.name, resolved.value.name, options.isReceived);

    if (ancestor === undefined) {
        return tObject(ownership, fallbackClass, resolved.value.glibTypeName);
    }

    return renderFundamental({ ...ancestor, ownership, fallbackClass });
};

const isClassOrInterface = (type: GirType | undefined): type is Extract<EntityType, { kind: "class" | "interface" }> =>
    type !== undefined && (type.kind === "class" || type.kind === "interface");

const getFundamental = (
    node: Extract<EntityType, { kind: "class" | "interface" }>,
): AncestorFundamental | undefined => {
    const cls = node.value;
    const lib = node.namespace.sharedLibrary;

    if (lib === undefined || !cls.fundamental) {
        return undefined;
    }

    const pair = declaredRefPair(cls);

    return pair === undefined ? undefined : { lib, ...pair, typeName: cls.glibTypeName };
};

const walkFundamental = (
    context: ModuleContext,
    current: GirType | undefined,
    seen: Set<string>,
): AncestorFundamental | undefined => {
    if (!isClassOrInterface(current)) {
        return undefined;
    }

    const key = `${current.namespace.name}.${current.value.name}`;

    if (seen.has(key)) {
        return undefined;
    }

    seen.add(key);
    const fundamental = getFundamental(current);

    if (fundamental !== undefined) {
        return fundamental;
    }

    if (current.value.parent === undefined) {
        return undefined;
    }

    const parent = context.library.resolveType(current.namespace.name, current.value.parent);

    return walkFundamental(context, parent, seen);
};

const fundamentalAncestor = (
    context: ModuleContext,
    start: Extract<EntityType, { kind: "class" | "interface" }>,
): AncestorFundamental | undefined => walkFundamental(context, start, new Set<string>());

const classSelfDescriptor = (
    context: ModuleContext,
    type: Extract<EntityType, { kind: "class" | "interface" }>,
    ownership: Ownership,
): string => {
    const ancestor = fundamentalAncestor(context, type);

    return ancestor === undefined
        ? tObject(ownership, undefined, type.value.glibTypeName)
        : renderFundamental({ ...ancestor, ownership });
};

const renderSelfDescriptor = (context: ModuleContext, instance: GirParameter): string => {
    const ref = instance.type;

    if (ref === undefined) {
        return tObject("borrowed");
    }

    const type = context.library.typeFor(ref);

    if (type === undefined) {
        return tObject("borrowed");
    }

    if (isClassOrInterface(type)) {
        return classSelfDescriptor(context, type, transferOwnership(instance.transferOwnership));
    }

    if (type.kind === "record") {
        return recordExpression(context, type, transferOwnership(instance.transferOwnership), {
            isConst: isConstRecordPosition(context, instance),
        });
    }

    return tObject("borrowed");
};

const recordLayout = (placement: RecordPlacement): RecordLayout => ({
    isCallerAllocated: placement.isCallerAllocated ?? false,
    isInline: placement.isInline ?? false,
    isReceived: placement.isReceived === true,
    isConst: placement.isConst === true,
    isWritableWhenUnique: placement.isWritableWhenUnique === true,
});

const recordRefPair = (record: ResolvedRecord): { refFunc: string | undefined; unrefFunc: string | undefined } => ({
    refFunc: record.copyFunc,
    unrefFunc: record.freeFunc,
});

const isFundamentalRecord = (resolved: Extract<EntityType, { kind: "record" }>): boolean => {
    const record = resolved.value;

    if (!isInternRecord(record) || resolved.namespace.sharedLibrary === undefined) {
        return false;
    }

    const { refFunc, unrefFunc } = recordRefPair(record);

    return refFunc !== undefined && unrefFunc !== undefined;
};

const requiresFallbackClass = (record: ResolvedRecord): boolean => record.glibTypeName === undefined;

const structLifecycleLibrary = (resolved: Extract<EntityType, { kind: "record" }>): string | undefined => {
    const record = resolved.value;

    return record.copyFunc === undefined && record.freeFunc === undefined
        ? undefined
        : resolved.namespace.sharedLibrary;
};

const structSize = (context: LibraryContext, record: ResolvedRecord): number | undefined => {
    const { size } = computeRecordFieldSlots(context, record.fields, record.isUnion);

    return size > 0 ? size : EXTERNAL_RECORD_SIZES.get(record.cType ?? "");
};

const structExpression = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "record" }>,
    ownership: Ownership,
    options: { isCallerAllocated: boolean; isInline: boolean; isConst: boolean },
): string => {
    const record = resolved.value;
    const wrapperClass = context.qualify(resolved.namespace.name, sanitizeTypeIdentifier(record.name));
    const isCopyable = isValueMarshalable(context, resolved.namespace.name, record);
    const { refFunc, unrefFunc } = recordRefPair(record);
    const lib = structLifecycleLibrary(resolved);

    return tStruct(ownership, {
        typeName: plainRecordTypeName(resolved.namespace.name, record),
        size: structSize(context, record),
        wrapperClass,
        isCallerAllocated: options.isCallerAllocated,
        isInline: options.isInline,
        sharedLibrary: lib,
        copyFnName: lib === undefined ? undefined : refFunc,
        copyStrategy: EXTERNAL_RECORD_COPY_STRATEGIES.get(record.cType ?? ""),
        freeFnName: lib === undefined ? undefined : unrefFunc,
        isValueSafe: isCopyable,
        isConst: options.isConst,
    });
};

const fundamentalRecordExpression = (options: FundamentalRecordOptions): string => {
    const { resolved, lib, refFunc, unrefFunc, ownership, wrapperClass, fallbackClass } = options;

    return renderFundamental({
        lib,
        refFunc,
        unrefFunc,
        typeName: resolved.value.glibTypeName,
        ownership,
        wrapperClass,
        fallbackClass,
        isCallerAllocated: options.isCallerAllocated,
        isInline: options.isInline,
        isValueSafe: options.isValueSafe,
    });
};

const isMiniObjectRecord = (library: Library, resolved: Extract<EntityType, { kind: "record" }>): boolean => {
    const record = resolved.value;

    if (
        OPAQUE_MINI_OBJECT_RECORDS.has(record.cType ?? "") ||
        (resolved.namespace.name === "Gst" && record.name === "MiniObject")
    ) {
        return true;
    }

    const [first] = record.fields;
    const type = first?.cType?.endsWith("*") === false ? underlyingType(library, first.type) : undefined;

    return type?.kind === "record" && isMiniObjectRecord(library, type);
};

const isBorrowedMiniObject = (
    context: LibraryContext,
    type: GirType | undefined,
    borrower: Borrower | undefined,
): boolean =>
    borrower !== undefined &&
    type?.kind === "record" &&
    isRefCountedRecord(type.value) &&
    isMiniObjectRecord(context.library, type) &&
    (borrower === "vfunc" || (type.namespace.name === "Gst" && type.value.name === "Query"));

const isLentResult = (context: ModuleContext, fn: GirFunction): boolean =>
    fn.instance !== undefined &&
    transferOwnership(fn.returnValue.transferOwnership) === "borrowed" &&
    isBorrowedMiniObject(context, underlyingType(context.library, fn.returnValue.type), "callback");

const boxedRecordExpression = (options: {
    context: ModuleContext;
    resolved: Extract<EntityType, { kind: "record" }>;
    ownership: Ownership;
    isCallerAllocated: boolean;
    isInline: boolean;
    isReceived: boolean;
    isConst: boolean;
    isWritableWhenUnique: boolean;
    typeFnName: string;
}): string => {
    const { context, resolved, ownership, isCallerAllocated, isInline, isConst, isWritableWhenUnique, typeFnName } =
        options;

    const record = resolved.value;
    const glibName = record.glibTypeName ?? record.cType ?? record.name;
    const { size } = computeRecordFieldSlots(context, record.fields, record.isUnion);
    const isValueSafe = isValueMarshalable(context, resolved.namespace.name, record);

    return tBoxed(glibName, {
        ownership,
        sharedLibrary: resolved.namespace.sharedLibrary,
        getTypeFnName: typeFnName,
        freeFnName: record.freeFunc,
        isCallerAllocated,
        isInline,
        isValueSafe,
        isRefCounted: isRefCountedRecord(record),
        isWritableWhenUnique,
        isConst,
        size: size > 0 ? size : undefined,
        fallbackClass: fallbackClassThunk(context, resolved.namespace.name, record.name, options.isReceived),
    });
};

const plainRecordExpression = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "record" }>,
    ownership: Ownership,
    placement: RecordPlacement,
): string => {
    const record = resolved.value;
    const layout = recordLayout(placement);

    if (!isBoxedRecord(record)) {
        return structExpression(context, resolved, ownership, layout);
    }

    return boxedRecordExpression({ context, resolved, ownership, ...layout, typeFnName: record.glibGetType });
};

const isPlainStruct = (resolved: Extract<EntityType, { kind: "record" }>): boolean =>
    !isBoxedRecord(resolved.value) && !isFundamentalRecord(resolved);

const isUnownableStruct = (context: ModuleContext, resolved: Extract<EntityType, { kind: "record" }>): boolean => {
    if (!isPlainStruct(resolved)) {
        return false;
    }

    const record = resolved.value;

    if (structLifecycleLibrary(resolved) !== undefined && record.freeFunc !== undefined) {
        return false;
    }

    const { size } = computeRecordFieldSlots(context, record.fields, record.isUnion);

    return !(isValueMarshalable(context, resolved.namespace.name, record) && size > 0);
};

const isCopyableStruct = (context: LibraryContext, resolved: Extract<EntityType, { kind: "record" }>): boolean => {
    const record = resolved.value;

    const hasCopyFunctions =
        structLifecycleLibrary(resolved) !== undefined &&
        record.copyFunc !== undefined &&
        record.freeFunc !== undefined;

    return (
        hasCopyFunctions ||
        EXTERNAL_RECORD_COPY_STRATEGIES.has(record.cType ?? "") ||
        (isValueMarshalable(context, resolved.namespace.name, record) && structSize(context, record) !== undefined)
    );
};

const isReadInPlace = (
    context: LibraryContext,
    resolved: Extract<EntityType, { kind: "record" }>,
    borrower?: Borrower,
): boolean => {
    const record = resolved.value;

    if (isBoxedRecord(record)) {
        return borrower !== undefined
            ? (!isRefCountedRecord(record) || isBorrowedMiniObject(context, resolved, borrower)) &&
                  !isGErrorRecord(resolved.namespace.name, record)
            : POINTER_TYPE_RECORDS.has(record.cType ?? "");
    }

    return borrower !== undefined || !isCopyableStruct(context, resolved);
};

const isReadInPlaceRecord = (
    context: LibraryContext,
    type: GirType | undefined,
    borrower?: Borrower,
): type is Extract<EntityType, { kind: "record" }> =>
    type?.kind === "record" && !isFundamentalRecord(type) && isReadInPlace(context, type, borrower);

const isConstCType = (cType: string | undefined): boolean =>
    cType?.startsWith("const ") === true || cType?.trim() === "gconstpointer";

const isReadonlyView = (context: LibraryContext, value: ReceivedValue, borrower?: Borrower): boolean => {
    const type = underlyingType(context.library, value.type);

    if (type?.kind === "carray" || type?.kind === "list") {
        return (
            value.transferOwnership !== "full" &&
            isReadInPlaceRecord(context, underlyingType(context.library, type.element))
        );
    }

    if (transferOwnership(value.transferOwnership) !== "borrowed" || !isReadInPlaceRecord(context, type, borrower)) {
        return false;
    }

    return !isBorrowedMiniObject(context, type, borrower) || isConstCType(value.cType);
};

const isReadonlyResult = (context: ModuleContext, value: ReceivedValue): boolean => isReadonlyView(context, value);

const isReadonlyArgument = (
    context: LibraryContext,
    parameter: GirParameter,
    borrower: Borrower | undefined,
): boolean =>
    (parameter.direction === "in" || inoutHandleIndirection(context.library, parameter) === 2) &&
    !parameter.callerAllocates &&
    isReadonlyView(context, parameter, borrower);

const isConstRecordPosition = (context: ModuleContext, value: ReceivedValue, borrower?: Borrower): boolean => {
    const type = underlyingType(context.library, value.type);

    if (!isConstCType(value.cType) || type?.kind !== "record" || isFundamentalRecord(type)) {
        return false;
    }

    return !isRefCountedRecord(type.value) || isBorrowedMiniObject(context, type, borrower);
};

const fundamentalRecordPath = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "record" }>,
    ownership: Ownership,
    placement: RecordPlacement,
): string | undefined => {
    const record = resolved.value;
    const { refFunc, unrefFunc } = recordRefPair(record);
    const lib = resolved.namespace.sharedLibrary;

    if (refFunc === undefined || unrefFunc === undefined || lib === undefined || !isFundamentalRecord(resolved)) {
        return undefined;
    }

    const wrapperClass = requiresFallbackClass(record)
        ? context.qualify(resolved.namespace.name, sanitizeTypeIdentifier(record.name))
        : undefined;

    return fundamentalRecordExpression({
        resolved,
        lib,
        refFunc,
        unrefFunc,
        ownership,
        wrapperClass,
        fallbackClass:
            wrapperClass === undefined
                ? fallbackClassThunk(context, resolved.namespace.name, record.name, placement.isReceived === true)
                : undefined,
        ...recordLayout(placement),
        isValueSafe: isValueMarshalable(context, resolved.namespace.name, record),
    });
};

const recordExpression = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "record" }>,
    ownership: Ownership,
    placement: RecordPlacement = {},
): string => {
    if (resolved.namespace.name === "GLib" && resolved.value.name === "MatchInfo") {
        return tMatchInfo(
            ownership,
            fallbackClassThunk(context, resolved.namespace.name, resolved.value.name, placement.isReceived === true),
        );
    }

    return (
        fundamentalRecordPath(context, resolved, ownership, placement) ??
        plainRecordExpression(context, resolved, ownership, placement)
    );
};

const hiddenBits = (resolved: Extract<EntityType, { kind: "enum" }>): number =>
    resolved.value.hiddenMembers.reduce((bits, member) => (bits | Number(member.value)) >>> 0, 0);

const enumMembers = (resolved: Extract<EntityType, { kind: "enum" }>): number[] | undefined =>
    resolved.value.members.some(({ value }) => value === undefined)
        ? undefined
        : resolved.value.members.map((member) => Number(member.value));

const enumExpression = (resolved: Extract<EntityType, { kind: "enum" }>): string => {
    const getter = resolved.value.glibGetType;
    const isSigned = hasSignedValues(resolved.value);
    const lib = resolved.namespace.sharedLibrary;
    const isBitfield = resolved.value.kind === "bitfield";

    if (getter === undefined || getter === "" || lib === undefined) {
        const name = `${resolved.namespace.name}.${resolved.value.name}`;

        return isBitfield
            ? tFlags("", "", isSigned, { name, refusedBits: hiddenBits(resolved) })
            : tEnum("", "", isSigned, { name, members: enumMembers(resolved) });
    }

    return isBitfield ? tFlags(lib, getter, isSigned) : tEnum(lib, getter, isSigned);
};

const expressionForResolved = (
    context: ModuleContext,
    resolved: Extract<EntityType, { kind: "class" | "interface" | "record" | "enum" | "alias" }>,
    transfer: ParameterTransfer,
    options: RenderDescriptorOptions,
): string => {
    const ownership = transferOwnership(transfer);

    switch (resolved.kind) {
        case "class":
        case "interface": {
            const expression = classOrInterfaceExpression(context, resolved, ownership, {
                isReceived: options.isReceived === true,
            });

            return transfer === "floating" ? `{ ...${expression}, isFloating: true }` : expression;
        }
        case "record": {
            const expression = recordExpression(context, resolved, ownership, {
                isCallerAllocated: options.isCallerAllocated ?? false,
                isInline: options.isInline ?? false,
                isReceived: options.isReceived === true,
                isConst: options.isConst === true,
                isWritableWhenUnique: options.isWritableWhenUnique === true,
            });

            return options.isValueUnpacked === true && isValueRecord(resolved)
                ? `{ ...${expression}, isUnpacked: true }`
                : expression;
        }
        case "enum": {
            return enumExpression(resolved);
        }
        case "alias": {
            if (declaresPointerType(context.library, resolved.value)) {
                context.addRuntimeInternalImport("opaquePointerT");

                return tOpaquePointer(`${resolved.namespace.name}.${resolved.value.name}`, ownership);
            }

            return aliasExpression(context, resolved.value.target, transfer, options);
        }
    }
};

const elementExpression = (
    context: ModuleContext,
    ref: CArrayType,
    transfer: ParameterTransfer,
    options: CArrayExpressionOptions,
): string =>
    renderDescriptor(context, ref.element, deriveElementTransfer(transfer), {
        ...options,
        hasOutIndirection: false,
        isCallerAllocated: options.hasCallerAllocatedElements,
        hasCallerAllocatedElements: false,
    });

const statesTerminator = (context: ModuleContext, ref: CArrayType): boolean =>
    ref.isZeroTerminated &&
    (ref.lengthParameterIndex !== undefined ||
        ref.fixedSize !== undefined ||
        isScalarRef(context.library, ref.element));

const arrayLayout = (context: ModuleContext, ref: CArrayType, options: ArgIndexOptions): ArrayLayout => ({
    elementSize: inlineElementSize(context, ref, options.hasOutIndirection),
    isBytes: isByteSequence(context.library, ref),
    isZeroTerminated: statesTerminator(context, ref),
});

const fixedArrayLayout = (layout: ArrayLayout, isCallerAllocated: boolean): ArrayLayout =>
    isCallerAllocated ? { ...layout, isCallerAllocated: true } : layout;

const arrayExpression = (
    context: ModuleContext,
    ref: CArrayType,
    transfer: ParameterTransfer,
    options: CArrayExpressionOptions,
): string => {
    const layout = arrayLayout(context, ref, options);
    const ownership = transferOwnership(transfer);
    const element = elementExpression(context, ref, transfer, options);

    if (ref.lengthParameterIndex !== undefined) {
        return tSizedArray(
            element,
            mapArgIndex(options, ref.lengthParameterIndex),
            ownership,
            fixedArrayLayout(layout, options.isCallerAllocated),
        );
    }

    if (ref.fixedSize !== undefined) {
        return tFixedArray(element, ref.fixedSize, ownership, fixedArrayLayout(layout, options.isCallerAllocated));
    }

    return tArray(element, ownership, layout);
};

const elementPointerDepth = (elementCType: string | undefined, hasOutIndirection: boolean): number => {
    const declared = elementCType === undefined ? 0 : elementCType.split("*").length - 1;

    return hasOutIndirection ? declared - 1 : declared;
};

const inlineElementSize = (context: ModuleContext, ref: CArrayType, hasOutIndirection: boolean): number | undefined => {
    if (elementPointerDepth(ref.elementCType, hasOutIndirection) > 0) {
        return undefined;
    }

    const type = context.library.typeFor(ref.element);

    if (type?.kind !== "record") {
        return undefined;
    }

    return recordInlineSize(context, type.value);
};

const aliasExpression = (
    context: ModuleContext,
    target: TypeId | undefined,
    transfer: ParameterTransfer,
    options: RenderDescriptorOptions,
): string => {
    if (target === undefined) {
        return tObject(transferOwnership(transfer));
    }

    return renderDescriptor(context, target, transfer, options);
};

export {
    callbackErrorReturn,
    isEmptyWhenNull,
    callbackBorrower,
    isBorrowedMiniObject,
    isConstRecordPosition,
    isLentResult,
    isReadInPlaceRecord,
    isReadonlyArgument,
    isReadonlyResult,
    isUnownableStruct,
    preserveNullableArray,
    transferOwnership,
    errorReturnOption,
    fallbackReturnOption,
    isInlineCallbackRef,
    isSkippedPrimaryReturn,
    isVoidPrimaryReturn,
    primaryReturnKind,
    shouldOmitPrimaryReturn,
    renderDescriptor,
    isCellInout,
    renderParamDescriptor,
    renderCallbackType,
    recordExpression,
    renderSelfDescriptor,
    withRecordPassing,
    withStringLengths,
};
