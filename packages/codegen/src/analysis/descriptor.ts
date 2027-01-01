import type { Ownership } from "@gtkx/native";
import type { Descriptor, t } from "@gtkx/runtime/internal";
import { sourceStringLiteral } from "@gtkx/utils";
import { joinArgs, privateName, pure } from "../writer/emit.js";

type RuntimeDescriptors = typeof t;
type DescriptorName = keyof RuntimeDescriptors;

type ScalarDescriptorName = {
    [K in DescriptorName]: RuntimeDescriptors[K] extends Descriptor
        ? keyof RuntimeDescriptors[K] extends "kind"
            ? Exclude<K, "buffer" | "void">
            : never
        : never;
}[DescriptorName];

type SourceOptions<TOptions, TExpressions extends keyof TOptions = never> = {
    [K in keyof TOptions]: (K extends TExpressions ? string : TOptions[K]) | undefined;
};

type RuntimeBoxedOptions = NonNullable<Parameters<RuntimeDescriptors["boxed"]>[1]>;

type BoxedOptions = SourceOptions<RuntimeBoxedOptions, "fallbackClass"> &
    Required<Pick<RuntimeBoxedOptions, "ownership" | "getTypeFnName" | "isCallerAllocated">>;

type RuntimeStructOptions = NonNullable<Parameters<RuntimeDescriptors["struct"]>[1]>;

type StructOptions = SourceOptions<Omit<RuntimeStructOptions, "size">, "wrapperClass"> & {
    size?: RuntimeStructOptions["size"] | string;
};

type RuntimeFundamentalOptions = NonNullable<Parameters<RuntimeDescriptors["fundamental"]>[3]>;

type FundamentalOptions = SourceOptions<RuntimeFundamentalOptions, "wrapperClass" | "fallbackClass"> &
    Required<Pick<RuntimeFundamentalOptions, "ownership">>;

type EnumOptions = { name?: string; members?: number[] | undefined };
type FlagsOptions = { name?: string; refusedBits?: number };
type ListDescriptorName = Extract<DescriptorName, "list" | "slist" | "ptrArray" | "gArray">;
type RuntimeArrayOptions = NonNullable<Parameters<RuntimeDescriptors["array"]>[3]>;

type ArrayLayout = Pick<RuntimeArrayOptions, "elementSize" | "isCallerAllocated" | "isZeroTerminated"> &
    Required<Pick<RuntimeArrayOptions, "isBytes">>;

type BindArgs = {
    libExpr: string;
    symbolExpr: string;
    argList: string;
    returnType: string;
};

type RuntimeFnSpec = Extract<Parameters<RuntimeDescriptors["fn"]>[2], { args: unknown }>;

type FnSpecParts = {
    args: string;
    returns: string;
} & Required<
    Pick<
        RuntimeFnSpec,
        | "isReturnSkipped"
        | "isReturnUnpacked"
        | "isReturnRequired"
        | "canThrow"
        | "returnsCallbackOwner"
        | "runsWaitingCallbacks"
    >
>;

type CallbackSpecParts = {
    argTypes: string[];
    returns: string;
    options: string[];
};

const SKIPPED_RETURN_ENTRY = "isReturnSkipped: true";
const UNPACKED_RETURN_ENTRY = "isReturnUnpacked: true";
const ARRAY_LAYOUT_FLAGS = ["isBytes", "isCallerAllocated", "isZeroTerminated"] as const;

const descriptorName = (name: DescriptorName): string => `${privateName("t")}.${name}`;

const tVoid: string = descriptorName("void");
const tBoolean: string = descriptorName("boolean");
const tUint8: string = descriptorName("uint8");
const tUint64: string = descriptorName("uint64");
const tSizeOrAll: string = descriptorName("sizeOrAll");
const tHeadRoom: string = descriptorName("headRoom");
const tGtype: string = descriptorName("gtype");
const tBuffer: string = descriptorName("buffer");
const tTransferredBuffer: string = descriptorName("transferredBuffer");

const tOpaquePointer = (name: string, ownership: Ownership): string =>
    `${privateName("opaquePointerT")}(${joinArgs([sourceStringLiteral(name), ownership === "full" ? sourceStringLiteral(ownership) : undefined])})`;

const call = (name: DescriptorName, args: (string | undefined)[]): string =>
    `${descriptorName(name)}(${joinArgs(args)})`;

const optionsObject = (parts: (string | undefined)[]): string | undefined => {
    const present = parts.filter((part): part is string => part !== undefined);

    return present.length === 0 ? undefined : `{ ${present.join(", ")} }`;
};

const optionalLiteralEntry = (key: string, value: string | undefined): string | undefined =>
    value === undefined ? undefined : `${key}: ${sourceStringLiteral(value)}`;

const optionalTrueEntry = (key: string, isSet: boolean | undefined): string | undefined =>
    isSet === true ? `${key}: true` : undefined;

const tScalar: (name: ScalarDescriptorName) => string = descriptorName;

const tString = (ownership: Ownership, length?: string): string =>
    call("string", [sourceStringLiteral(ownership), length]);

const tObject = (ownership: Ownership, fallbackClass?: string, typeName?: string): string =>
    call("object", [
        sourceStringLiteral(ownership),
        typeName === undefined ? fallbackClass : (fallbackClass ?? "undefined"),
        typeName === undefined ? undefined : sourceStringLiteral(typeName),
    ]);

const tMatchInfo = (ownership: Ownership, fallbackClass?: string): string =>
    call("matchInfo", [
        sourceStringLiteral(ownership),
        fallbackClass === undefined ? undefined : "undefined",
        fallbackClass,
    ]);

const tBoxed = (glibName: string, options: BoxedOptions): string =>
    call("boxed", [
        sourceStringLiteral(glibName),
        optionsObject([
            `ownership: ${sourceStringLiteral(options.ownership)}`,
            optionalLiteralEntry("sharedLibrary", options.sharedLibrary),
            `getTypeFnName: ${sourceStringLiteral(options.getTypeFnName)}`,
            optionalLiteralEntry("freeFnName", options.freeFnName),
            options.isCallerAllocated ? "isCallerAllocated: true" : undefined,
            options.isInline === true ? "isInline: true" : undefined,
            optionalTrueEntry("isValueSafe", options.isValueSafe),
            optionalTrueEntry("isRefCounted", options.isRefCounted),
            optionalTrueEntry("isWritableWhenUnique", options.isWritableWhenUnique),
            optionalTrueEntry("isConst", options.isConst),
            options.size === undefined ? undefined : `size: ${String(options.size)}`,
            options.fallbackClass === undefined ? undefined : `fallbackClass: ${options.fallbackClass}`,
        ]),
    ]);

const tStruct = (ownership: Ownership, options: StructOptions): string =>
    call("struct", [
        sourceStringLiteral(ownership),
        optionsObject([
            optionalLiteralEntry("typeName", options.typeName),
            options.size === undefined ? undefined : `size: ${String(options.size)}`,
            options.wrapperClass === undefined ? undefined : `wrapperClass: ${options.wrapperClass}`,
            options.isCallerAllocated ? "isCallerAllocated: true" : undefined,
            options.isInline === true ? "isInline: true" : undefined,
            optionalTrueEntry("isValueSafe", options.isValueSafe),
            optionalLiteralEntry("sharedLibrary", options.sharedLibrary),
            optionalLiteralEntry("copyFnName", options.copyFnName),
            optionalLiteralEntry("copyStrategy", options.copyStrategy),
            optionalLiteralEntry("freeFnName", options.freeFnName),
            optionalTrueEntry("isConst", options.isConst),
        ]),
    ]);

const tFundamental = (lib: string, refFunc: string, unrefFunc: string, options: FundamentalOptions): string =>
    call("fundamental", [
        sourceStringLiteral(lib),
        sourceStringLiteral(refFunc),
        sourceStringLiteral(unrefFunc),
        optionsObject([
            `ownership: ${sourceStringLiteral(options.ownership)}`,
            options.typeName === undefined ? undefined : `typeName: ${sourceStringLiteral(options.typeName)}`,
            options.wrapperClass === undefined ? undefined : `wrapperClass: ${options.wrapperClass}`,
            options.fallbackClass === undefined ? undefined : `fallbackClass: ${options.fallbackClass}`,
            options.isCallerAllocated === true ? "isCallerAllocated: true" : undefined,
            options.isInline === true ? "isInline: true" : undefined,
            optionalTrueEntry("isValueSafe", options.isValueSafe),
        ]),
    ]);

const tPointerValue = (inner: string): string => call("pointerValue", [inner]);
const tRef = (inner: string, isInout = false): string => call("ref", [inner, isInout ? "true" : undefined]);

const tHashTable = (key: string, value: string, ownership: Ownership): string =>
    call("hashTable", [key, value, sourceStringLiteral(ownership)]);

const tEnum = (lib: string, typeFnName: string, isSigned: boolean, { name, members }: EnumOptions = {}): string =>
    call("enum", [
        sourceStringLiteral(lib),
        sourceStringLiteral(typeFnName),
        String(isSigned),
        optionsObject([
            optionalLiteralEntry("name", name),
            members === undefined ? undefined : `members: [${members.join(", ")}]`,
        ]),
    ]);

const tFlags = (
    lib: string,
    typeFnName: string,
    isSigned: boolean,
    { name, refusedBits = 0 }: FlagsOptions = {},
): string =>
    call("flags", [
        sourceStringLiteral(lib),
        sourceStringLiteral(typeFnName),
        String(isSigned),
        optionsObject([
            optionalLiteralEntry("name", name),
            refusedBits === 0 ? undefined : `refusedBits: 0x${refusedBits.toString(16)}`,
        ]),
    ]);

const tByteArray = (ownership: Ownership): string => call("byteArray", [sourceStringLiteral(ownership)]);

const arrayLayoutArg = (ownership: Ownership | undefined, layout: ArrayLayout): string | undefined => {
    if (ownership === undefined) {
        return undefined;
    }

    const entries = ARRAY_LAYOUT_FLAGS.filter((flag) => layout[flag] === true).map((flag) => `${flag}: true`);

    if (layout.elementSize !== undefined) {
        entries.unshift(`elementSize: ${String(layout.elementSize)}`);
    }

    return entries.length === 0 ? undefined : `{ ${entries.join(", ")} }`;
};

const tList = (name: ListDescriptorName, element: string, ownership: Ownership, layout: ArrayLayout): string =>
    call(name, [element, sourceStringLiteral(ownership), arrayLayoutArg(ownership, layout)]);

const tArray = (element: string, ownership: Ownership | undefined, layout: ArrayLayout): string =>
    call("array", [
        element,
        ownership === undefined ? undefined : sourceStringLiteral("array"),
        ownership === undefined ? undefined : sourceStringLiteral(ownership),
        arrayLayoutArg(ownership, layout),
    ]);

const tSizedArray = (
    element: string,
    lengthIndex: number,
    ownership: Ownership | undefined,
    layout: ArrayLayout,
): string =>
    call("sizedArray", [
        element,
        String(lengthIndex),
        ownership === undefined ? undefined : sourceStringLiteral(ownership),
        arrayLayoutArg(ownership, layout),
    ]);

const tFixedArray = (element: string, length: number, ownership: Ownership | undefined, layout: ArrayLayout): string =>
    call("fixedArray", [
        element,
        String(length),
        ownership === undefined ? undefined : sourceStringLiteral(ownership),
        arrayLayoutArg(ownership, layout),
    ]);

const tCallback = (spec: CallbackSpecParts): string => {
    const optionsArg = spec.options.length > 0 ? `{ ${spec.options.join(", ")} }` : undefined;

    return call("callback", [`[${spec.argTypes.join(", ")}]`, spec.returns, optionsArg]);
};

const tBind = (args: BindArgs): string => call("bind", [args.libExpr, args.symbolExpr, args.argList, args.returnType]);

const tFn = (lib: string, cIdentifier: string, spec: FnSpecParts): string => {
    const skipEntry = spec.isReturnSkipped ? `, ${SKIPPED_RETURN_ENTRY}` : "";
    const unpackEntry = spec.isReturnUnpacked ? `, ${UNPACKED_RETURN_ENTRY}` : "";
    const requiredEntry = spec.isReturnRequired ? ", isReturnRequired: true" : "";
    const throwsEntry = spec.canThrow ? ", canThrow: true" : "";
    const ownerEntry = spec.returnsCallbackOwner ? ", returnsCallbackOwner: true" : "";
    const waitingEntry = spec.runsWaitingCallbacks ? ", runsWaitingCallbacks: true" : "";

    return pure(
        call("fn", [
            sourceStringLiteral(lib),
            sourceStringLiteral(cIdentifier),
            `() => ({ args: ${spec.args}, returns: ${spec.returns}${skipEntry}${unpackEntry}${requiredEntry}${throwsEntry}${ownerEntry}${waitingEntry} })`,
        ]),
    );
};

export {
    tVoid,
    tBoolean,
    tUint8,
    tSizeOrAll,
    tHeadRoom,
    tUint64,
    tGtype,
    tBuffer,
    tTransferredBuffer,
    tOpaquePointer,
    tScalar,
    tString,
    tObject,
    tMatchInfo,
    tBoxed,
    tStruct,
    tFundamental,
    tRef,
    tPointerValue,
    tHashTable,
    tEnum,
    tFlags,
    tByteArray,
    tList,
    tArray,
    tSizedArray,
    tFixedArray,
    tCallback,
    tBind,
    tFn,
    type ArrayLayout,
    type ScalarDescriptorName,
    type ListDescriptorName,
};
export type { Ownership } from "@gtkx/native";
