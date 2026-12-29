import type { AnyClass } from "@gtkx/utils";
import type { Descriptor } from "./descriptor-types.js";
import type { ArrayKind, Ownership } from "./native.js";

type Int8Descriptor = Extract<Descriptor, { kind: "int8" }>;
type Uint8Descriptor = Extract<Descriptor, { kind: "uint8" }>;
type Int16Descriptor = Extract<Descriptor, { kind: "int16" }>;
type Uint16Descriptor = Extract<Descriptor, { kind: "uint16" }>;
type Int32Descriptor = Extract<Descriptor, { kind: "int32" }>;
type Uint32Descriptor = Extract<Descriptor, { kind: "uint32" }>;
type Int64Descriptor = Extract<Descriptor, { kind: "int64" }>;
type Uint64Descriptor = Extract<Descriptor, { kind: "uint64" }>;
type BigInt64Descriptor = Extract<Descriptor, { kind: "bigint64" }>;
type BigUint64Descriptor = Extract<Descriptor, { kind: "biguint64" }>;
type Float32Descriptor = Extract<Descriptor, { kind: "float32" }>;
type Float64Descriptor = Extract<Descriptor, { kind: "float64" }>;
type EnumDescriptor = Extract<Descriptor, { kind: "enum" }>;
type FlagsDescriptor = Extract<Descriptor, { kind: "flags" }>;
type BooleanDescriptor = Extract<Descriptor, { kind: "boolean" }>;
type StringDescriptor = Extract<Descriptor, { kind: "string" }>;

type ObjectDescriptor = Extract<Descriptor, { kind: "object" }> & {
    fallbackClass?: () => AnyClass;
};

type UnicharDescriptor = Extract<Descriptor, { kind: "unichar" }>;
type VoidDescriptor = Extract<Descriptor, { kind: "void" }>;
type BufferDescriptor = Extract<Descriptor, { kind: "buffer" }>;

type BoxedDescriptor = Extract<Descriptor, { kind: "boxed" }> & {
    fallbackClass?: () => AnyClass;
};

type MatchInfoDescriptor = Extract<Descriptor, { kind: "matchInfo" }> & {
    fallbackClass?: () => AnyClass;
};

type StructDescriptor = Extract<Descriptor, { kind: "struct" }> & {
    wrapperClass?: AnyClass;
};

type FundamentalDescriptor = Extract<Descriptor, { kind: "fundamental" }> & {
    wrapperClass?: AnyClass;
    fallbackClass?: () => AnyClass;
};

type ArrayDescriptor = Extract<Descriptor, { kind: "array" }>;
type HashTableDescriptor = Extract<Descriptor, { kind: "hashtable" }>;
type CallbackDescriptor = Extract<Descriptor, { kind: "callback" }>;
type RefDescriptor = Extract<Descriptor, { kind: "ref" }>;

type SizeOrAllDescriptor = Int64Descriptor & {
    isSizeOrAll: true;
};

type TypeDescriptor = BigUint64Descriptor & {
    type: true;
};

type BoxedOptions = {
    isCallerAllocated?: boolean;
    isInline?: boolean;
    ownership?: Ownership;
    sharedLibrary?: string;
    getTypeFnName?: string;
    freeFnName?: string;
    size?: number;
    fallbackClass?: () => AnyClass;
} & Pick<BoxedDescriptor, "isValueSafe" | "isRefCounted" | "isWritableWhenUnique" | "isConst">;

type CallbackOptions = Pick<
    CallbackDescriptor,
    | "name"
    | "hasDestroy"
    | "hasUserData"
    | "userDataIndex"
    | "canThrow"
    | "fallbackReturn"
    | "fallbackArgIndex"
    | "emissionValuesIndex"
    | "sharedLibrary"
    | "fallbackFnName"
    | "errorReturn"
    | "userDataArgIndex"
    | "destroyArgIndex"
> & {
    [Key in "destroyKind" | "scope"]?: CallbackDescriptor[Key] | undefined;
};

type ArrayOptions = Pick<ArrayDescriptor, "elementOwnership"> & {
    elementSize?: number | undefined;
    baseParamIndex?: number | undefined;
    sizeParamIndex?: number | undefined;
    fixedSize?: number | undefined;
    isBytes?: boolean | undefined;
    isCallerAllocated?: boolean | undefined;
    isZeroTerminated?: boolean | undefined;
};

type CursorBounds = {
    baseParamIndex: number;
    sizeParamIndex: number;
};

type FundamentalOptions = {
    ownership?: Ownership;
    typeName?: string;
    wrapperClass?: AnyClass;
    fallbackClass?: () => AnyClass;
    isCallerAllocated?: boolean;
    isInline?: boolean;
} & Pick<FundamentalDescriptor, "isValueSafe">;

type FundamentalLifecycle = {
    sharedLibrary: string;
    refFnName: string;
    unrefFnName: string;
};

type StructOptions = {
    typeName?: string;
    isCallerAllocated?: boolean;
    isInline?: boolean;
    size?: number;
    wrapperClass?: AnyClass;
    sharedLibrary?: string;
    copyFnName?: string;
    freeFnName?: string;
    copyStrategy?: "cairo-path";
} & Pick<StructDescriptor, "isValueSafe" | "isConst">;

const int8T: Int8Descriptor = { kind: "int8" };
const uint8T: Uint8Descriptor = { kind: "uint8" };
const int16T: Int16Descriptor = { kind: "int16" };
const uint16T: Uint16Descriptor = { kind: "uint16" };
const int32T: Int32Descriptor = { kind: "int32" };
const uint32T: Uint32Descriptor = { kind: "uint32" };
const int64T: Int64Descriptor = { kind: "int64" };
const uint64T: Uint64Descriptor = { kind: "uint64" };
const sizeOrAllT: SizeOrAllDescriptor = { kind: "int64", isSizeOrAll: true };
const bigint64T: BigInt64Descriptor = { kind: "bigint64" };
const biguint64T: BigUint64Descriptor = { kind: "biguint64" };
const gtypeT: TypeDescriptor = { kind: "biguint64", type: true };
const float32T: Float32Descriptor = { kind: "float32" };
const float64T: Float64Descriptor = { kind: "float64" };
const booleanT: BooleanDescriptor = { kind: "boolean" };
const voidT: VoidDescriptor = { kind: "void" };
const unicharT: UnicharDescriptor = { kind: "unichar" };
const bufferT: BufferDescriptor = { kind: "buffer" };
const transferredBufferT: BufferDescriptor = { kind: "buffer", ownership: "full" };
const opaqueNames = new Map<string, symbol>();
const fundamentalLifecycles: Map<string, FundamentalLifecycle> = new Map();

const opaquePointerT = (name: string, ownership: Ownership = "borrowed"): BufferDescriptor => ({
    kind: "buffer",
    ownership,
    name: opaqueNames.getOrInsertComputed(name, Symbol),
});

const opaqueTypeName = (name: symbol): string => {
    const typeName = name.description;

    if (typeName === undefined || opaqueNames.get(typeName) !== name) {
        throw new TypeError("A pointer descriptor's name must come from GTKX's own bindings");
    }

    return typeName;
};

const isSizeOrAllDescriptor = (descriptor: Descriptor): descriptor is SizeOrAllDescriptor =>
    descriptor.kind === "int64" && "isSizeOrAll" in descriptor;

const isGtypeDescriptor = (descriptor: Descriptor): descriptor is TypeDescriptor =>
    descriptor.kind === "biguint64" && "type" in descriptor;

const stringT = (ownership: Ownership = "borrowed", length?: number): StringDescriptor => {
    const result: StringDescriptor = { kind: "string", ownership };

    if (length !== undefined) {
        result.length = length;
    }

    return result;
};

const objectT = (
    ownership: Ownership = "borrowed",
    fallbackClass?: () => AnyClass,
    typeName?: string,
): ObjectDescriptor => {
    const result: ObjectDescriptor = { kind: "object", ownership };

    if (fallbackClass !== undefined) {
        result.fallbackClass = fallbackClass;
    }

    if (typeName !== undefined) {
        result.typeName = typeName;
    }

    return result;
};

const matchInfoT = (
    ownership: Ownership = "borrowed",
    subjectArgIndex?: number,
    fallbackClass?: () => AnyClass,
): MatchInfoDescriptor => ({
    kind: "matchInfo",
    ownership,
    ...(subjectArgIndex === undefined ? {} : { subjectArgIndex }),
    ...(fallbackClass === undefined ? {} : { fallbackClass }),
});

const refT = (innerDescriptor: Descriptor, isInout = false): RefDescriptor =>
    isInout ? { kind: "ref", innerDescriptor, inout: true } : { kind: "ref", innerDescriptor };

const indirectT = (
    innerDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
): Extract<Descriptor, { kind: "indirect" }> => ({ kind: "indirect", innerDescriptor, ownership });

const pointerValueT = (innerDescriptor: Descriptor): Extract<Descriptor, { kind: "pointerValue" }> => ({
    kind: "pointerValue",
    innerDescriptor,
});

const hashTableT = (
    keyDescriptor: Descriptor,
    valueDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
): HashTableDescriptor => ({
    kind: "hashtable",
    keyDescriptor,
    valueDescriptor,
    ownership,
});

const enumT = (
    sharedLibrary: string,
    typeFnName: string,
    isSigned: boolean,
    name?: string,
    members?: number[],
): EnumDescriptor => {
    const result: EnumDescriptor = {
        kind: "enum",
        sharedLibrary,
        getTypeFnName: typeFnName,
        isSigned,
    };

    if (name !== undefined) {
        result.name = name;
    }

    if (members !== undefined) {
        result.members = members;
    }

    return result;
};

const flagsT = (
    sharedLibrary: string,
    typeFnName: string,
    isSigned: boolean,
    name?: string,
    refusedBits?: number,
): FlagsDescriptor => {
    const result: FlagsDescriptor = {
        kind: "flags",
        sharedLibrary,
        getTypeFnName: typeFnName,
        isSigned,
    };

    if (name !== undefined) {
        result.name = name;
    }

    if (refusedBits !== undefined) {
        result.refusedBits = refusedBits;
    }

    return result;
};

const applyBoxedNames = (result: BoxedDescriptor, options: BoxedOptions): void => {
    if (options.sharedLibrary !== undefined) {
        result.sharedLibrary = options.sharedLibrary;
    }

    if (options.getTypeFnName !== undefined) {
        result.getTypeFnName = options.getTypeFnName;
    }

    if (options.freeFnName !== undefined) {
        result.freeFnName = options.freeFnName;
    }
};

const applyBoxedOptions = (result: BoxedDescriptor, options: BoxedOptions): void => {
    applyBoxedNames(result, options);

    if (options.fallbackClass !== undefined) {
        result.fallbackClass = options.fallbackClass;
    }

    if (options.isCallerAllocated) {
        result.isCallerAllocated = true;
    }

    if (options.isInline) {
        result.isInline = true;
    }

    if (options.size !== undefined) {
        result.size = options.size;
    }

    if (options.isValueSafe === true) {
        result.isValueSafe = true;
    }

    if (options.isRefCounted === true) {
        result.isRefCounted = true;
    }

    if (options.isWritableWhenUnique === true) {
        result.isWritableWhenUnique = true;
    }

    if (options.isConst === true) {
        result.isConst = true;
    }
};

const boxedT = (typeName: string, options: BoxedOptions = {}): BoxedDescriptor => {
    const result: BoxedDescriptor = {
        kind: "boxed",
        ownership: options.ownership ?? "borrowed",
        typeName,
    };

    applyBoxedOptions(result, options);

    return result;
};

const applyStructLifecycle = (result: StructDescriptor, options: StructOptions): void => {
    if (options.sharedLibrary === undefined) {
        return;
    }

    result.sharedLibrary = options.sharedLibrary;

    if (options.copyFnName !== undefined) {
        result.copyFnName = options.copyFnName;
    }

    if (options.copyStrategy !== undefined) {
        result.copyStrategy = options.copyStrategy;
    }

    if (options.freeFnName !== undefined) {
        result.freeFnName = options.freeFnName;
    }
};

const structT = (ownership: Ownership = "borrowed", options: StructOptions = {}): StructDescriptor => {
    const result: StructDescriptor = { kind: "struct", ownership };

    if (options.typeName !== undefined) {
        result.typeName = options.typeName;
    }

    if (options.size !== undefined) {
        result.size = options.size;
    }

    if (options.wrapperClass !== undefined) {
        result.wrapperClass = options.wrapperClass;
    }

    if (options.isCallerAllocated) {
        result.isCallerAllocated = true;
    }

    if (options.isInline) {
        result.isInline = true;
    }

    if (options.isValueSafe === true) {
        result.isValueSafe = true;
    }

    if (options.isConst === true) {
        result.isConst = true;
    }

    applyStructLifecycle(result, options);

    return result;
};

const recordFundamentalLifecycle = (typeName: string, lifecycle: FundamentalLifecycle): void => {
    if (!fundamentalLifecycles.has(typeName)) {
        fundamentalLifecycles.set(typeName, lifecycle);
    }
};

const fundamentalLifecycleFor = (typeName: string): FundamentalLifecycle | undefined =>
    fundamentalLifecycles.get(typeName);

const applyFundamentalClasses = (result: FundamentalDescriptor, options: FundamentalOptions): void => {
    if (options.wrapperClass !== undefined) {
        result.wrapperClass = options.wrapperClass;
    }

    if (options.fallbackClass !== undefined) {
        result.fallbackClass = options.fallbackClass;
    }
};

const fundamentalT = (
    sharedLibrary: string,
    refFnName: string,
    unrefFnName: string,
    options: FundamentalOptions = {},
): FundamentalDescriptor => {
    const ownership = options.ownership ?? "borrowed";
    const result: FundamentalDescriptor = { kind: "fundamental", ownership, sharedLibrary, refFnName, unrefFnName };

    if (options.typeName !== undefined) {
        result.typeName = options.typeName;
        recordFundamentalLifecycle(options.typeName, { sharedLibrary, refFnName, unrefFnName });
    }

    applyFundamentalClasses(result, options);

    if (options.isCallerAllocated) {
        result.isCallerAllocated = true;
    }

    if (options.isInline) {
        result.isInline = true;
    }

    if (options.isValueSafe === true) {
        result.isValueSafe = true;
    }

    return result;
};

const applyArrayMetadata = (result: ArrayDescriptor, options: ArrayOptions): void => {
    if (options.elementOwnership !== undefined) {
        result.elementOwnership = options.elementOwnership;
    }

    if (options.baseParamIndex !== undefined) {
        result.baseParamIndex = options.baseParamIndex;
    }

    if (options.sizeParamIndex !== undefined) {
        result.sizeParamIndex = options.sizeParamIndex;
    }

    if (options.fixedSize !== undefined) {
        result.fixedSize = options.fixedSize;
    }
};

const arrayT = (
    itemDescriptor: Descriptor,
    arrayKind: ArrayKind = "array",
    ownership: Ownership = "borrowed",
    options?: ArrayOptions,
): ArrayDescriptor => {
    const result: ArrayDescriptor = { kind: "array", itemDescriptor, arrayKind, ownership };

    if (options === undefined) {
        return result;
    }

    applyArrayMetadata(result, options);

    if (options.elementSize !== undefined) {
        result.elementSize = options.elementSize;
    }

    if (options.isBytes === true) {
        result.isBytes = true;
    }

    if (options.isCallerAllocated === true) {
        result.isCallerAllocated = true;
    }

    if (options.isZeroTerminated === true) {
        result.isZeroTerminated = true;
    }

    return result;
};

const preserveArrayNull = (descriptor: ArrayDescriptor): ArrayDescriptor => {
    descriptor.preserveNull = true;

    return descriptor;
};

const listT = (
    itemDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "glist", ownership, options);

const slistT = (
    itemDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "gslist", ownership, options);

const ptrArrayT = (
    itemDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "gptrarray", ownership, options);

const gArrayT = (
    itemDescriptor: Descriptor,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "garray", ownership, options);

const byteArrayT = (ownership: Ownership = "borrowed"): ArrayDescriptor =>
    arrayT(uint8T, "gbytearray", ownership, { isBytes: true });

const sizedArrayT = (
    itemDescriptor: Descriptor,
    sizeParamIndex: number,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "sized", ownership, { ...options, sizeParamIndex });

const cursorArrayT = (
    itemDescriptor: Descriptor,
    bounds: CursorBounds,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "cursor", ownership, { ...options, ...bounds });

const fixedArrayT = (
    itemDescriptor: Descriptor,
    fixedSize: number,
    ownership: Ownership = "borrowed",
    options: ArrayOptions = {},
): ArrayDescriptor => arrayT(itemDescriptor, "fixed", ownership, { ...options, fixedSize });

const applyClosureLifetimeOptions = (result: CallbackDescriptor, options: CallbackOptions): void => {
    if (options.hasDestroy !== undefined) {
        result.hasDestroy = options.hasDestroy;
    }

    if (options.destroyKind !== undefined) {
        result.destroyKind = options.destroyKind;
    }

    if (options.scope !== undefined) {
        result.scope = options.scope;
    }
};

const applyClosureOptions = (result: CallbackDescriptor, options: CallbackOptions): void => {
    applyClosureLifetimeOptions(result, options);

    if (options.name !== undefined) {
        result.name = options.name;
    }

    if (options.hasUserData !== undefined) {
        result.hasUserData = options.hasUserData;
    }

    if (options.userDataIndex !== undefined) {
        result.userDataIndex = options.userDataIndex;
    }

    if (options.userDataArgIndex !== undefined) {
        result.userDataArgIndex = options.userDataArgIndex;
    }

    if (options.destroyArgIndex !== undefined) {
        result.destroyArgIndex = options.destroyArgIndex;
    }

    if (options.canThrow !== undefined) {
        result.canThrow = options.canThrow;
    }

    if (options.fallbackReturn !== undefined) {
        result.fallbackReturn = options.fallbackReturn;
    }

    if (options.fallbackArgIndex !== undefined) {
        result.fallbackArgIndex = options.fallbackArgIndex;
    }

    if (options.emissionValuesIndex !== undefined) {
        result.emissionValuesIndex = options.emissionValuesIndex;
    }

    if (options.sharedLibrary !== undefined) {
        result.sharedLibrary = options.sharedLibrary;
    }

    if (options.fallbackFnName !== undefined) {
        result.fallbackFnName = options.fallbackFnName;
    }

    if (options.errorReturn !== undefined) {
        result.errorReturn = options.errorReturn;
    }
};

const callbackT = (
    argDescriptors: Descriptor[],
    returnDescriptor: Descriptor,
    options?: CallbackOptions,
): CallbackDescriptor => {
    const result: CallbackDescriptor = { kind: "callback", argDescriptors, returnDescriptor };

    if (options === undefined) {
        return result;
    }

    applyClosureOptions(result, options);

    return result;
};

export {
    int8T,
    uint8T,
    int16T,
    uint16T,
    int32T,
    uint32T,
    int64T,
    uint64T,
    sizeOrAllT,
    bigint64T,
    biguint64T,
    gtypeT,
    isGtypeDescriptor,
    isSizeOrAllDescriptor,
    float32T,
    float64T,
    booleanT,
    voidT,
    unicharT,
    bufferT,
    opaquePointerT,
    opaqueTypeName,
    transferredBufferT,
    stringT,
    objectT,
    refT,
    indirectT,
    pointerValueT,
    hashTableT,
    enumT,
    flagsT,
    boxedT,
    matchInfoT,
    structT,
    fundamentalLifecycleFor,
    fundamentalT,
    arrayT,
    preserveArrayNull,
    listT,
    slistT,
    ptrArrayT,
    gArrayT,
    byteArrayT,
    sizedArrayT,
    fixedArrayT,
    cursorArrayT,
    callbackT,
    type BoxedDescriptor,
    type ObjectDescriptor,
    type StructDescriptor,
    type FundamentalDescriptor,
    type ArrayDescriptor,
    type HashTableDescriptor,
    type CallbackDescriptor,
    type RefDescriptor,
};
