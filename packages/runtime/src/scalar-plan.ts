import {
    type ExternalObject,
    getTypeClass,
    type Handle,
    type CompiledDescriptor,
    compileDescriptor as compileNativeDescriptor,
    bind as nativeBind,
    bindFunction,
    call as nativeCall,
    type Descriptor as NativeDescriptor,
    type Ref,
} from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import { callLayout } from "./call-layout.js";
import { functionResolver, typeResolver } from "./descriptor-lifecycle.js";
import { foldedOutputLengthIndices } from "./folded-lengths.js";
import { cairoPathConverter } from "./foreign-record.js";
import { identity, numericPlan } from "./numeric-plan.js";
import { compileReferencePlan, type ReferencePlan } from "./reference-storage.js";
import { callbackFailure } from "./callback-error.js";
import { type CallbackDescriptor, isGtypeDescriptor, opaqueTypeName } from "./descriptors.js";
import { toHashTableEntries } from "./collections.js";
import { LIB } from "./library.js";
import { decodeText, decodeTextArray, encodeText } from "./text.js";
import { describeValue } from "./value-description.js";
import {
    compileOutputStorage,
    isScalarStorageDescriptor,
    type OutputStorage,
    type StorageHandle,
} from "./output-storage.js";

type Conversion = (value: unknown) => unknown;
type PlanDefinition = {
    abi: NativeDescriptor;
    encode: Conversion;
    decode: Conversion;
    inner?: ScalarPlan;
    storage?: OutputStorage;
    referenceStorage?: ReferencePlan;
};
type ScalarPlan = PlanDefinition & { readonly compiled: ExternalObject<CompiledDescriptor> };
type CallbackPlanDefinition = PlanDefinition & { abi: Extract<NativeDescriptor, { kind: "callback" }> };
type CallbackPlan = CallbackPlanDefinition & Pick<ScalarPlan, "compiled">;
type DescriptorPlans = { args: ScalarPlan[]; returns: ScalarPlan };
type Callback = (...args: unknown[]) => unknown;
type CallbackShape = {
    argDescriptors: Descriptor[];
    returnDescriptor: Descriptor;
    userDataIndex?: number;
    canThrow?: boolean;
    /** Names the callback, such as `Class.vfuncName` or its callback type, in errors for results its native caller cannot take. */
    name?: string;
};
type EnumDescriptor = Extract<Descriptor, { kind: "enum" | "flags" }>;

const compilingDescriptors = new WeakSet<Descriptor>();
const enumClasses: Map<bigint, ExternalObject<Handle>> = new Map();
const integerT: NativeDescriptor = { kind: "int32" };
const unsignedT: NativeDescriptor = { kind: "uint32" };
const typeT: NativeDescriptor = { kind: "biguint64", isDirectWord: false, isType: true };
const pointerT: Descriptor = { kind: "struct", ownership: "borrowed" };
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const signalDefaultReturn: unique symbol = Symbol("signalDefaultReturn");

const defaultAbiReturn = (descriptor: NativeDescriptor): unknown => {
    if (descriptor.kind === "bigint64" || descriptor.kind === "biguint64") {
        return 0n;
    }
    if (isScalarStorageDescriptor(descriptor)) {
        return 0;
    }
    if (descriptor.kind === "void") {
        return undefined;
    }

    return null;
};

const textValue = (value: unknown): string => {
    if (typeof value !== "string" || value.includes("\0")) {
        throw new TypeError("Expected a string without NUL bytes");
    }

    return value;
};

const stringPlan = (descriptor: Extract<Descriptor, { kind: "string" }>): PlanDefinition => ({
    abi: { ...descriptor, kind: "bytes", isText: true },
    encode: (value) => (value == null ? value : encodeText(textValue(value))),
    decode: (value) => (value == null ? value : decodeText(value as number | Uint8Array)),
});

const encodeByteArray: Conversion = (value) => {
    if (value == null || ArrayBuffer.isView(value)) {
        return value;
    }

    return Uint8Array.from(value as readonly number[], (item) => {
        if (!Number.isSafeInteger(item) || item < 0 || item > 255) {
            throw new TypeError("Expected an integer byte between 0 and 255");
        }

        return item;
    });
};

const registeredTypeName = (gtype: bigint): string => {
    const nameCall = nativeBind(
        LIB,
        "g_type_name",
        [compileNativeDescriptor(typeT)],
        compileDescriptor({ kind: "bytes", ownership: "borrowed" }).compiled,
        { argOrder: [0] },
    );

    return decoder.decode(nativeCall(nameCall, [gtype]) as Uint8Array);
};

const resolveEnumType = ({ sharedLibrary, getTypeFnName }: EnumDescriptor): bigint =>
    nativeCall(
        nativeBind(sharedLibrary, getTypeFnName, [], compileNativeDescriptor(typeT), { argOrder: [] }),
        [],
    ) as bigint;

const enumTypeName = (descriptor: EnumDescriptor): string =>
    descriptor.name ?? registeredTypeName(resolveEnumType(descriptor));

const enumClassFor = (gtype: bigint): ExternalObject<Handle> =>
    enumClasses.getOrInsertComputed(gtype, () => {
        const type = compileNativeDescriptor(typeT);
        const fundamentalCall = nativeBind(LIB, "g_type_fundamental", [type], type, { argOrder: [0] });
        if (registeredTypeName(nativeCall(fundamentalCall, [gtype]) as bigint) !== "GEnum") {
            throw new TypeError("Expected a registered enum type");
        }

        return getTypeClass(gtype);
    });

const registeredMembership = (gtype: bigint): ((value: number) => boolean) => {
    const handle = enumClassFor(gtype);
    const pointer = compileDescriptor(pointerT).compiled;
    const valueCall = nativeBind(LIB, "g_enum_get_value", [pointer, compileNativeDescriptor(integerT)], pointer, {
        argOrder: [0, 1],
    });
    const declared = new Set<number>();

    return (value) => {
        if (!declared.has(value) && nativeCall(valueCall, [handle, value]) !== null) {
            declared.add(value);
        }

        return declared.has(value);
    };
};

const enumMembership = (descriptor: EnumDescriptor): ((value: number) => boolean) => {
    if (descriptor.kind === "flags") {
        const { refusedBits = 0 } = descriptor;

        return (value) => (value & refusedBits) === 0;
    }
    if (descriptor.getTypeFnName === "") {
        return (value) => descriptor.members === undefined || descriptor.members.includes(value);
    }

    return registeredMembership(resolveEnumType(descriptor));
};

const enumEncoder = (
    isSigned: boolean,
    typeName: () => string,
    membership: () => (value: number) => boolean,
): Conversion => {
    const minimum = isSigned ? -0x80_00_00_00 : 0;
    const maximum = isSigned ? 0x7f_ff_ff_ff : 0xff_ff_ff_ff;
    let contains: ((value: number) => boolean) | undefined;

    return (value) => {
        if (!Number.isSafeInteger(value)) {
            throw new TypeError(`Expected a value of type '${typeName()}', got ${describeValue(value)}`);
        }
        const number = value as number;
        contains ??= membership();
        if (number < minimum || number > maximum || !contains(number)) {
            throw new RangeError(`${number} is not a value of type '${typeName()}'`);
        }

        return number;
    };
};

const enumPlan = (descriptor: EnumDescriptor): PlanDefinition => ({
    abi: descriptor.isSigned ? integerT : unsignedT,
    encode: enumEncoder(
        descriptor.isSigned,
        () => enumTypeName(descriptor),
        () => enumMembership(descriptor),
    ),
    decode: identity,
});

const enumEncoders: Map<bigint, Conversion> = new Map();

/** Checks `value` for a GValue of the registered enum type `gtype`, which refuses what a call taking the enum does. */
const encodeEnum = (gtype: bigint, value: unknown): unknown =>
    enumEncoders.getOrInsertComputed(gtype, () =>
        enumEncoder(
            true,
            () => registeredTypeName(gtype),
            () => registeredMembership(gtype),
        ),
    )(value);

const codepoint = (value: number): number => {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0x10_ff_ff || (value >= 0xd8_00 && value <= 0xdf_ff)) {
        throw new RangeError("Invalid Unicode codepoint");
    }

    return value;
};

const encodeUnichar: Conversion = (value) => {
    if (value === "") {
        return 0;
    }
    if (typeof value === "number") {
        return codepoint(value);
    }
    const text = value as string;
    const point = text.toWellFormed().codePointAt(0) ?? 0;
    if (text.length !== (point > 0xff_ff ? 2 : 1)) {
        throw new TypeError("Expected a single Unicode character");
    }

    return codepoint(point);
};

const mapCollection = (convert: Conversion): Conversion => {
    if (convert === identity) {
        return identity;
    }

    return (value) => (value == null ? value : (value as readonly unknown[]).values().map(convert).toArray());
};

const byteOutputLayouts: Set<Extract<Descriptor, { kind: "array" }>["arrayKind"]> = new Set([
    "array",
    "sized",
    "fixed",
    "cursor",
    "garray",
]);

const hasByteTransport = (descriptor: Extract<Descriptor, { kind: "array" }>, item: NativeDescriptor): boolean =>
    descriptor.arrayKind === "gbytearray" || (item.kind === "uint8" && byteOutputLayouts.has(descriptor.arrayKind));

/** Encodes a string array into one buffer that holds each string followed by a NUL, which native code splits. */
const encodeTextArray: Conversion = (value) => {
    if (value == null) {
        return value;
    }
    const items = value as readonly unknown[];
    for (const item of items) {
        textValue(item);
    }

    return encodeText(items.length === 0 ? "" : `${items.join("\0")}\0`);
};

const arrayEncoder = (descriptor: Extract<Descriptor, { kind: "array" }>, encode: Conversion): Conversion => {
    if (descriptor.arrayKind === "gbytearray") {
        return encodeByteArray;
    }
    if (descriptor.itemDescriptor.kind === "string") {
        return encodeTextArray;
    }

    const convert = mapCollection(encode);
    return (value) => (ArrayBuffer.isView(value) ? value : convert(value));
};

/** The typed arrays native code returns an array of numbers as. */
type NumberView =
    | Int8Array
    | Uint8Array
    | Int16Array
    | Uint16Array
    | Int32Array
    | Uint32Array
    | Float32Array
    | Float64Array;

/**
 * Decodes an array native code returned: one text of its strings or a typed array of its numbers,
 * or else an array of its items.
 */
const arrayDecoder = (descriptor: Extract<Descriptor, { kind: "array" }>, decodeItem: Conversion): Conversion => {
    const items = mapCollection(decodeItem);
    if (descriptor.itemDescriptor.kind === "string") {
        return (value) => (Array.isArray(value) ? items(value) : decodeTextArray(value as number | Uint8Array));
    }

    return (value) => {
        if (!ArrayBuffer.isView(value)) {
            return items(value);
        }
        const numbers = value as NumberView;
        const decoded: unknown[] = new Array(numbers.length);
        for (let index = 0; index < numbers.length; index++) {
            decoded[index] = decodeItem(numbers[index]);
        }

        return decoded;
    };
};

const arrayPlan = (descriptor: Extract<Descriptor, { kind: "array" }>): PlanDefinition => {
    const item = compileDescriptor(descriptor.itemDescriptor);
    const { preserveNull = false, ...layout } = descriptor;
    const shouldUseByteTransport = hasByteTransport(descriptor, item.abi);
    const decode = descriptor.isBytes === true ? identity : arrayDecoder(descriptor, item.decode);

    return {
        abi: {
            ...layout,
            itemDescriptor: item.abi,
            elementOwnership: descriptor.elementOwnership ?? "separate",
            isBytes: shouldUseByteTransport || (descriptor.isBytes ?? false),
            isCallerAllocated: descriptor.isCallerAllocated ?? false,
            isZeroTerminated: descriptor.isZeroTerminated ?? false,
        },
        encode: arrayEncoder(descriptor, item.encode),
        decode(value) {
            if (value === null) {
                if (preserveNull) {
                    return null;
                }

                return descriptor.isBytes === true ? new Uint8Array() : [];
            }

            return decode(value);
        },
    };
};

const referencePlan = (descriptor: Extract<Descriptor, { kind: "ref" }>): PlanDefinition => {
    const inner = compileDescriptor(descriptor.innerDescriptor);
    const storage = compileOutputStorage(inner.abi, () => inner.compiled);
    const abi = { ...descriptor, innerDescriptor: inner.abi, inout: descriptor.inout ?? false };

    if (storage === undefined) {
        const referenceStorage = compileReferencePlan(descriptor, inner.abi, inner.encode);
        return {
            abi,
            inner,
            referenceStorage,
            encode: referenceStorage.encode,
            decode: (value) => ({
                value: value != null && descriptor.inout === true ? inner.decode(referenceStorage.read(value)) : null,
            }),
        };
    }

    return {
        abi,
        inner,
        storage,
        encode(value) {
            if (value == null) {
                return undefined;
            }
            const seed = (value as Ref).value;

            return seed == null ? null : inner.encode(seed);
        },
        decode: (value) => ({
            value:
                value != null && descriptor.inout === true ? inner.decode(storage.read(value as StorageHandle)) : null,
        }),
    };
};

const writeCallbackOutputs = (
    plans: ScalarPlan[],
    values: unknown[],
    decoded: unknown[],
    counts: ReadonlySet<number>,
): void => {
    const outputs = plans.flatMap((plan, index) =>
        plan.inner !== undefined && values[index] != null && !counts.has(index)
            ? [
                  {
                      index,
                      storage: plan.storage,
                      referenceStorage: plan.referenceStorage,
                      value: plan.inner.encode((decoded[index] as Ref).value),
                  },
              ]
            : [],
    );

    for (const output of outputs) {
        if (output.storage !== undefined) {
            output.storage.write(values[output.index] as StorageHandle, output.value);
        } else {
            output.referenceStorage?.write(values[output.index], output.value);
        }
    }
};

type ResultEncoder = (returned: unknown, values: unknown[], decoded: unknown[]) => unknown;

/**
 * The error for a result its native caller cannot take, identifying `owner`, the callback that returned it, rather than
 * the conversion that rejected it, since the callback's own frames are gone from the stack by then.
 */
const resultRejection = (owner: string, error: unknown): Error => {
    const reason = error instanceof Error ? error.message : String(error);
    const Rejection = error instanceof RangeError ? RangeError : TypeError;

    return new Rejection(`${owner} returned a value its native caller cannot take: ${reason}`, { cause: error });
};

const ownedResultEncoder = (owner: string | undefined, encodeResults: ResultEncoder): ResultEncoder => {
    if (owner === undefined) {
        return encodeResults;
    }

    return (returned, values, decoded) => {
        try {
            return encodeResults(returned, values, decoded);
        } catch (error) {
            throw resultRejection(owner, error);
        }
    };
};

/** Builds what every function given for `shape` goes through, which wraps one function at a time. */
const callbackAdapter = (shape: CallbackShape, plans: DescriptorPlans): ((callback: Callback) => Callback) => {
    const args = plans.args.filter((_, index) => index !== shape.userDataIndex);
    const result = plans.returns;
    const counts = foldedOutputLengthIndices(shape);
    const encode = ownedResultEncoder(shape.name, (returned, values, decoded) => {
        const encodedReturn = result.encode(returned);
        writeCallbackOutputs(args, values, decoded, counts);

        return encodedReturn;
    });

    const invoke = (callback: Callback, values: unknown[]): unknown => {
        const decoded = args.map((plan, index) => plan.decode(values[index]));
        const returned = callback(...decoded);
        if (returned === signalDefaultReturn) {
            return defaultAbiReturn(result.abi);
        }

        return encode(returned, values, decoded);
    };

    if (shape.canThrow !== true) {
        return (callback) =>
            (...values) =>
                invoke(callback, values);
    }

    return (callback) =>
        (...values) => {
            try {
                return invoke(callback, values);
            } catch (error) {
                let failure: Error;
                try {
                    failure = callbackFailure(shape.name ?? "callback", error);
                } catch {
                    throw error;
                }
                throw failure;
            }
        };
};

type NestedDescriptor = Extract<Descriptor, { kind: "array" | "hashtable" | "ref" | "callback" }>;

const mapEntries = (key: Conversion, item: Conversion): Conversion => {
    return (value) => {
        const entries = toHashTableEntries(value);

        return entries === null ? null : entries.map(([entryKey, entryValue]) => [key(entryKey), item(entryValue)]);
    };
};

const callbackScope = (
    descriptor: Extract<Descriptor, { kind: "callback" }>,
): Extract<NativeDescriptor, { kind: "callback" }>["scope"] => {
    if (descriptor.scope === "notified" && descriptor.hasDestroy !== true) {
        return "forever";
    }
    if (descriptor.scope !== undefined) {
        return descriptor.scope;
    }
    if (descriptor.hasDestroy === true) {
        return "notified";
    }

    return descriptor.hasUserData === true ? "call" : "forever";
};

const callbackPlan = (descriptor: CallbackDescriptor): CallbackPlanDefinition => {
    const plans = compileDescriptors(descriptor.argDescriptors, descriptor.returnDescriptor);
    const adapt = callbackAdapter(descriptor, plans);
    return {
        abi: {
            kind: "callback",
            scope: callbackScope(descriptor),
            hasDestroy: descriptor.hasDestroy ?? false,
            destroyKind: descriptor.destroyKind ?? "destroyNotify",
            hasUserData: descriptor.hasUserData ?? false,
            releaseWithCompletion:
                descriptor.scope === "notified" && descriptor.hasDestroy !== true && descriptor.hasUserData === true,
            ...(descriptor.fallbackFnName === undefined
                ? {}
                : {
                      fallbackResolver: functionResolver(
                          descriptor.sharedLibrary ?? "(no library)",
                          descriptor.fallbackFnName,
                      ),
                  }),
            signature: bindFunction(
                plans.args.map((argument) => argument.compiled),
                plans.returns.compiled,
                descriptor.name ?? "callback",
                callLayout(descriptor.argDescriptors),
                {
                    canThrow: descriptor.canThrow ?? false,
                    ...(descriptor.userDataIndex === undefined ? {} : { userDataIndex: descriptor.userDataIndex }),
                    ...(descriptor.fallbackReturn === undefined ? {} : { fallbackReturn: descriptor.fallbackReturn }),
                    ...(descriptor.fallbackArgIndex === undefined
                        ? {}
                        : { fallbackArgIndex: descriptor.fallbackArgIndex }),
                    ...(descriptor.emissionValuesIndex === undefined
                        ? {}
                        : { emissionValuesIndex: descriptor.emissionValuesIndex }),
                    ...(descriptor.errorReturn === undefined ? {} : { errorReturn: descriptor.errorReturn }),
                },
            ),
        },
        encode: (value) => (value == null ? value : adapt(value as Callback)),
        decode: identity,
    };
};

const nestedPlan = (descriptor: NestedDescriptor): PlanDefinition => {
    switch (descriptor.kind) {
        case "array": {
            return arrayPlan(descriptor);
        }
        case "hashtable": {
            if (isGtypeDescriptor(descriptor.valueDescriptor)) {
                throw new TypeError("GType hash-table values are not supported");
            }
            const key = compileDescriptor(descriptor.keyDescriptor);
            const item = compileDescriptor(descriptor.valueDescriptor);

            return {
                abi: { ...descriptor, keyDescriptor: key.abi, valueDescriptor: item.abi },
                encode: mapEntries(key.encode, item.encode),
                decode: mapEntries(key.decode, item.decode),
            };
        }
        case "ref": {
            return referencePlan(descriptor);
        }
        case "callback": {
            return callbackPlan(descriptor);
        }
    }
};

const booleanPlan: PlanDefinition = {
    abi: integerT,
    encode(value) {
        if (typeof value !== "boolean") {
            throw new TypeError("Expected a boolean");
        }

        return value ? 1 : 0;
    },
    decode: (value) => value !== 0,
};

const indirectPlan = (descriptor: Extract<Descriptor, { kind: "indirect" }>): PlanDefinition => {
    const inner = compileDescriptor(descriptor.innerDescriptor);
    if (!isScalarStorageDescriptor(inner.abi)) {
        throw new TypeError("An indirect descriptor requires a scalar value");
    }
    return {
        abi: toAbi({
            kind: "array",
            arrayKind: "fixed",
            fixedSize: 1,
            itemDescriptor: descriptor.innerDescriptor,
            ownership: descriptor.ownership,
        }),
        encode: (value) => (value == null ? null : [inner.encode(value)]),
        decode: (value) => (value == null ? null : inner.decode((value as unknown[])[0])),
    };
};

const pointerValuePlan = (descriptor: Extract<Descriptor, { kind: "pointerValue" }>): PlanDefinition => {
    const inner = compileDescriptor(descriptor.innerDescriptor);
    const widths: Partial<Record<NativeDescriptor["kind"], number>> = {
        int8: 8,
        uint8: 8,
        int16: 16,
        uint16: 16,
        int32: 32,
        uint32: 32,
        bigint64: 64,
        biguint64: 64,
    };
    const bits = widths[inner.abi.kind];
    if (bits === undefined) throw new TypeError("A pointer value requires an integer descriptor");
    const signed = inner.abi.kind.startsWith("int") || inner.abi.kind === "bigint64";
    const bigint = inner.abi.kind === "bigint64" || inner.abi.kind === "biguint64";
    return {
        abi: { kind: "biguint64", isDirectWord: true },
        encode(value) {
            const encoded = inner.encode(value);
            if (typeof encoded !== "number" && typeof encoded !== "bigint")
                throw new TypeError("Expected an integer pointer value");
            const word = BigInt(encoded);
            const narrowed = signed ? BigInt.asIntN(bits, word) : BigInt.asUintN(bits, word);
            if (narrowed !== word) throw new RangeError("Integer pointer value exceeds its declared range");
            return BigInt.asUintN(64, word);
        },
        decode(value) {
            const word = value == null ? 0n : (value as bigint);
            const narrowed = signed ? BigInt.asIntN(bits, word) : BigInt.asUintN(bits, word);
            return inner.decode(bigint ? narrowed : Number(narrowed));
        },
    };
};

const buildPlan = (descriptor: Descriptor): PlanDefinition => {
    switch (descriptor.kind) {
        case "indirect":
            return indirectPlan(descriptor);
        case "pointerValue":
            return pointerValuePlan(descriptor);
        case "boolean": {
            return booleanPlan;
        }
        case "unichar": {
            return {
                abi: unsignedT,
                encode: encodeUnichar,
                decode: (value) => String.fromCodePoint(codepoint(value as number)),
            };
        }
        case "enum":
        case "flags": {
            return enumPlan(descriptor);
        }
        case "array":
        case "hashtable":
        case "ref":
        case "callback": {
            return nestedPlan(descriptor);
        }
        case "string": {
            return stringPlan(descriptor);
        }
        case "bigint64":
        case "biguint64":
        case "int8":
        case "uint8":
        case "int16":
        case "uint16":
        case "int32":
        case "uint32":
        case "int64":
        case "uint64":
        case "float32":
        case "float64":
            return numericPlan(descriptor);
        case "bytes": {
            return { abi: descriptor, encode: identity, decode: identity };
        }
        case "object": {
            const { typeName, ...layout } = descriptor;
            return {
                abi: {
                    ...layout,
                    isCallScoped: descriptor.isCallScoped ?? false,
                    ...(typeName === undefined ? {} : { typeResolver: typeResolver(typeName) }),
                },
                encode: identity,
                decode: identity,
            };
        }
        case "boxed": {
            const { abiFields, sharedLibrary, getTypeFnName, freeFnName, ...layout } = descriptor;
            return {
                abi: {
                    ...layout,
                    typeResolver: typeResolver(descriptor.typeName, sharedLibrary, getTypeFnName),
                    hasTypeGetter: sharedLibrary !== undefined && getTypeFnName !== undefined,
                    ...(freeFnName === undefined
                        ? {}
                        : { freeResolver: functionResolver(sharedLibrary ?? "(no library)", freeFnName) }),
                    isCallerAllocated: descriptor.isCallerAllocated ?? false,
                    isInline: descriptor.isInline ?? false,
                    isValueSafe: descriptor.isValueSafe ?? false,
                    ...(abiFields === undefined ? {} : { abiFields: abiFields.map(toAbi) }),
                },
                encode: identity,
                decode: identity,
            };
        }
        case "struct": {
            const { abiFields, sharedLibrary, copyFnName, freeFnName, copyStrategy, ...layout } = descriptor;
            if (copyStrategy !== undefined && copyStrategy !== "cairo-path") {
                throw new TypeError(`Unsupported foreign record copy strategy '${copyStrategy}'`);
            }
            return {
                abi: {
                    ...layout,
                    ...(sharedLibrary === undefined || freeFnName === undefined
                        ? {}
                        : {
                              freeResolver: functionResolver(sharedLibrary, freeFnName),
                              ...(copyFnName === undefined
                                  ? {}
                                  : { copyResolver: functionResolver(sharedLibrary, copyFnName) }),
                          }),
                    ...(copyStrategy === undefined
                        ? {}
                        : { copyConverter: cairoPathConverter(sharedLibrary ?? "(no library)") }),
                    isCallerAllocated: descriptor.isCallerAllocated ?? false,
                    isInline: descriptor.isInline ?? false,
                    isValueSafe: descriptor.isValueSafe ?? false,
                    ...(abiFields === undefined ? {} : { abiFields: abiFields.map(toAbi) }),
                },
                encode: identity,
                decode: identity,
            };
        }
        case "fundamental": {
            const { sharedLibrary, refFnName, unrefFnName, typeName, ...layout } = descriptor;
            return {
                abi: {
                    ...layout,
                    ...(typeName === undefined ? {} : { typeResolver: typeResolver(typeName) }),
                    unrefLabel: unrefFnName,
                    ...(refFnName === "" ? {} : { refResolver: functionResolver(sharedLibrary, refFnName) }),
                    ...(unrefFnName === "" ? {} : { unrefResolver: functionResolver(sharedLibrary, unrefFnName) }),
                    isCallerAllocated: descriptor.isCallerAllocated ?? false,
                    isInline: descriptor.isInline ?? false,
                    isValueSafe: descriptor.isValueSafe ?? false,
                },
                encode: identity,
                decode: identity,
            };
        }
        case "buffer": {
            const ownership = descriptor.ownership ?? "borrowed";

            return {
                abi:
                    descriptor.name === undefined
                        ? { kind: "buffer", ownership }
                        : { kind: "buffer", ownership, name: opaqueTypeName(descriptor.name) },
                encode: identity,
                decode: identity,
            };
        }
        case "matchInfo":
        case "void": {
            return { abi: descriptor, encode: identity, decode: identity };
        }
    }
};

const compilePlan = <D extends Descriptor, P extends PlanDefinition>(
    descriptor: D,
    build: (descriptor: D) => P,
): P & Pick<ScalarPlan, "compiled"> => {
    if (compilingDescriptors.has(descriptor)) {
        throw new TypeError("Descriptor nesting must not contain cycles");
    }
    compilingDescriptors.add(descriptor);
    try {
        const plan = build(descriptor);
        let compiled: ExternalObject<CompiledDescriptor> | undefined;
        return {
            ...plan,
            get compiled() {
                return (compiled ??= compileNativeDescriptor(plan.abi));
            },
        };
    } finally {
        compilingDescriptors.delete(descriptor);
    }
};

const compileDescriptor = (descriptor: Descriptor): ScalarPlan => compilePlan(descriptor, buildPlan);

const compileCallbackDescriptor = (descriptor: CallbackDescriptor): CallbackPlan =>
    compilePlan(descriptor, callbackPlan);

const toAbi = (descriptor: Descriptor): NativeDescriptor => compileDescriptor(descriptor).abi;

const compileDescriptors = (args: Descriptor[], returns: Descriptor): DescriptorPlans => ({
    args: args.map(compileDescriptor),
    returns: compileDescriptor(returns),
});

export {
    callbackAdapter,
    compileCallbackDescriptor,
    compileDescriptor,
    compileDescriptors,
    encodeEnum,
    resultRejection,
    signalDefaultReturn,
    toAbi,
};
export type { DescriptorPlans };
