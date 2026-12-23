import type { BoundCall, ExternalObject, Handle, Ref } from "./native.js";
import { bind as nativeBind, createFunction, isHandleReleasable, releaseHandle } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import type { RefSeeds } from "./vfunc-seeds.js";
import {
    type Arg,
    argumentRejection,
    isCallerAllocatedArg,
    isMissingArg,
    isOutputArg,
    isRefArg,
    isUnpackedArg,
    requiresInputArg,
} from "./arg.js";
import { type ArgumentRejection, type CallPlan, compileCallPlan, createCall } from "./call.js";
import { callLayout } from "./call-layout.js";
import { wrapCallbackValue } from "./callback.js";
import { toClosure, tryToClosure } from "./closure.js";
import { toHashTableEntries } from "./collections.js";
import { bufferT, isGtypeDescriptor, refT } from "./descriptors.js";
import { checkError } from "./error.js";
import { ERROR_T } from "./library.js";
import { fromNative, instanceToNative, isInstanceDescriptor, toNative } from "./native-value.js";
import { getHandle, keepWrapper } from "./registry.js";
import { compileCallbackDescriptor } from "./scalar-plan.js";
import { hasSurfacedPrimary, packTupleResult } from "./tuple.js";
import { toValueHandle, tryToValueHandle, unpackValueHandle } from "./value.js";

/** The signature a native function is bound against. */
type FnSpec = {
    /** The C arguments in declaration order, including the ones the callee writes into. */
    args: Arg[];
    /** Descriptor for the C return value, packed first when output arguments are also returned. */
    returns: Descriptor;
    /**
     * The callee returns a value the bindings do not surface, so the call is made against the
     * declared return type and the value is dropped instead of being packed into the result.
     */
    isReturnSkipped?: boolean;
    /** The function takes a trailing `GError**`, whose contents are thrown as an error on return. */
    canThrow?: boolean;
    /**
     * How many of `args` precede the callee's ellipsis, marking it variadic. Omitting it binds a
     * fixed-arity call, which passes the wrong argument classes to a variadic callee on some
     * architectures.
     */
    fixedArgCount?: number;
    /** The callee returns a `GValue`, surfaced as what it holds rather than as the value itself. */
    isReturnUnpacked?: boolean;
    /**
     * The callee's declaration rules out a NULL return, so a NULL return throws an `Error` naming the symbol instead
     * of surfacing as `null`, as when a constructor fails a precondition.
     */
    isReturnRequired?: boolean;
    /** The returned GObject owns all bare callback arguments until its lifetime ends. */
    returnsCallbackOwner?: boolean;
};

type ArgSpec = {
    arg: Arg;
    index: number;
    isRef: boolean;
    isCallerAllocated: boolean;
    isUnpacked: boolean;
    requiresInput: boolean;
    inputIndex: number;
    isCount: boolean;
    isOutParam: boolean;
    /**
     * Turns wrappers in the input into their handles, or classes into GTypes. Undefined for an input the call takes
     * as it is, and for one the call wraps, which the wrapper already turns into its native form.
     */
    convertInput: ((input: unknown) => unknown) | undefined;
    /**
     * What the call turns the input into before anything else: a new `GValue` holding a value, a closure wrapping a
     * function, or the bytes of a string. Undefined for an input the call takes as it is.
     */
    wrapInput: ((input: unknown) => unknown) | undefined;
};

/** An argument whose input the call wraps before anything else. */
type WrappedArgSpec = ArgSpec & { wrapInput: (input: unknown) => unknown };
/** An argument whose input the call converts. */
type ConvertedArgSpec = ArgSpec & { convertInput: (input: unknown) => unknown };

const NO_OUT_PARAMS: unknown[] = [];
const encoder = new TextEncoder();
const objectCallbacks: WeakMap<object, ExternalObject<Handle>[]> = new WeakMap();

/** Whether an input of this type is a GType, a native instance, or a container holding either. */
const isConvertedInput = (descriptor: Descriptor): boolean =>
    isGtypeDescriptor(descriptor) ||
    isInstanceDescriptor(descriptor) ||
    (descriptor.kind === "array" && isConvertedInput(descriptor.itemDescriptor)) ||
    (descriptor.kind === "hashtable" &&
        (isConvertedInput(descriptor.keyDescriptor) || isConvertedInput(descriptor.valueDescriptor)));

const inputConverterFor = (type: Descriptor): ((input: unknown) => unknown) | undefined => {
    if (isInstanceDescriptor(type)) {
        return instanceToNative;
    }

    return isConvertedInput(type) ? (input) => toNative(type, input) : undefined;
};

/** Stores the value, or every value an array or hash table holds, in a new `GValue`. */
const valueWrapperFor = (arg: Arg): ((input: unknown) => unknown) => {
    if (arg.type.kind === "array") {
        return (input) => (input as readonly unknown[] | null | undefined)?.map(toValueHandle);
    }

    if (arg.type.kind === "hashtable") {
        return (input) => toHashTableEntries(input)?.map(([key, value]) => [key, toValueHandle(value)]) ?? null;
    }

    return arg.isRequired === true ? toValueHandle : tryToValueHandle;
};

const isByteArrayDescriptor = (descriptor: Descriptor): descriptor is Extract<Descriptor, { kind: "array" }> =>
    descriptor.kind === "array" && descriptor.itemDescriptor.kind === "uint8";

/**
 * Encodes a string given for a byte array as UTF-8, into an array of numbers when the callee takes the bytes over,
 * since a typed array lends its own memory.
 */
const textEncoderFor = (type: Extract<Descriptor, { kind: "array" }>): ((input: unknown) => unknown) => {
    const encode =
        type.ownership === "full"
            ? (text: string) => Array.from(encoder.encode(text))
            : (text: string) => encoder.encode(text);

    return (input) => (typeof input === "string" ? encode(input) : input);
};

const inputWrapperFor = (arg: Arg): ((input: unknown) => unknown) | undefined => {
    if (arg.isClosureInvoked === true) {
        const { closureSignature } = arg;

        return arg.isRequired === true
            ? (input) => toClosure(input, closureSignature)
            : (input) => tryToClosure(input, closureSignature);
    }

    if (arg.isValueRead === true) {
        return valueWrapperFor(arg);
    }

    return requiresInputArg(arg) && isByteArrayDescriptor(arg.type) ? textEncoderFor(arg.type) : undefined;
};

const callerAllocatedType = (type: Descriptor): Descriptor =>
    type.kind === "boxed" || type.kind === "struct" ? { ...type, isCallerAllocated: true } : type;

const buildNativeArgType = (argSpec: Arg): Descriptor => {
    if (argSpec.isCallerAllocated === true) {
        return argSpec.direction === "out" ? callerAllocatedType(argSpec.type) : argSpec.type;
    }

    return argSpec.direction === undefined ? argSpec.type : refT(argSpec.type, argSpec.direction === "inout");
};

const buildNativeArgTypes = (args: Arg[], canThrow: boolean): Descriptor[] => {
    const nativeArgTypes = args.map(buildNativeArgType);

    if (canThrow) {
        nativeArgTypes.push(refT(ERROR_T));
    }

    return nativeArgTypes;
};

const buildArgSpecs = (args: Arg[], countIndices: ReadonlySet<number>): ArgSpec[] => {
    let inputCursor = 0;

    return args.map((arg, index) => {
        const isRef = isRefArg(arg);
        const isCount = countIndices.has(index);
        const requiresInput = requiresInputArg(arg) && !isCount;
        const isOutParam = isOutputArg(arg) && arg.isConsumed !== true;
        const wrapInput = inputWrapperFor(arg);

        return {
            arg,
            index,
            isRef,
            isCallerAllocated: isCallerAllocatedArg(arg),
            isUnpacked: isUnpackedArg(arg),
            requiresInput,
            inputIndex: requiresInput ? inputCursor++ : -1,
            isCount,
            isOutParam,
            convertInput: wrapInput === undefined ? inputConverterFor(arg.type) : undefined,
            wrapInput,
        };
    });
};

const resolveCallerAllocated = (inputs: unknown[], inputIndex: number): unknown => {
    const wrapper = inputs[inputIndex];

    return wrapper == null ? wrapper : getHandle(wrapper);
};

const inputValueFor = ({ convertInput, inputIndex }: ArgSpec, inputs: unknown[]): unknown =>
    convertInput === undefined ? inputs[inputIndex] : convertInput(inputs[inputIndex]);

const buildRefValue = (spec: ArgSpec, inputs: unknown[], seeds: RefSeeds | undefined): Ref => ({
    value: spec.requiresInput ? inputValueFor(spec, inputs) : (seeds?.get(spec.index) ?? null),
});

const buildNativeValue = (spec: ArgSpec, inputs: unknown[], seeds: RefSeeds | undefined): unknown => {
    const { arg, isRef, isCallerAllocated, inputIndex, isCount } = spec;

    if (isCount) {
        return undefined;
    }

    if (isCallerAllocated) {
        return resolveCallerAllocated(inputs, inputIndex);
    }

    if (isRef) {
        return buildRefValue(spec, inputs, seeds);
    }

    if (arg.type.kind === "callback") {
        return wrapCallbackValue(arg.type, inputs[inputIndex]);
    }

    return inputValueFor(spec, inputs);
};

/**
 * The capacity to allocate for a caller-allocated array whose count an input array also holds. It
 * only sizes the allocation: the call checks that the allocation holds the count it passes.
 */
const countedCapacity = (plans: ArgSpec[], values: unknown[], length: number): number => {
    const source = plans.find(
        ({ arg: { type }, isRef }) =>
            !isRef && type.kind === "array" && type.arrayKind === "sized" && type.sizeParamIndex === length,
    );
    const array = source === undefined ? undefined : (values[source.index] as ArrayLike<unknown> | null | undefined);

    return array?.length ?? 0;
};

/**
 * The capacity the length argument of a caller-allocated array passes: the count an input array
 * holds, an input, or what an in-out count carries in, which is zero when its cell holds null.
 */
const getCapacity = (plans: ArgSpec[], values: unknown[], length: number): unknown => {
    if (plans[length]?.isCount === true) {
        return countedCapacity(plans, values, length);
    }

    return plans[length]?.isRef === true ? ((values[length] as Ref).value ?? 0) : values[length];
};

/** A reference to an array its caller allocates, with a capacity another argument gives. */
type SizedArrayPlan = ArgSpec & { arg: { type: Extract<Descriptor, { kind: "array" }> } };

const isSizedArrayReference = (plan: ArgSpec): plan is SizedArrayPlan => {
    const { type } = plan.arg;

    return plan.isRef && type.kind === "array" && type.isCallerAllocated === true && type.arrayKind === "sized";
};

const buildNativeValues = (
    plans: ArgSpec[],
    sizedArrays: SizedArrayPlan[],
    inputs: unknown[],
    seeds: RefSeeds | undefined,
    rejectArgument: ArgumentRejection,
): unknown[] => {
    const values = plans.map((plan) => {
        try {
            return buildNativeValue(plan, inputs, seeds);
        } catch (error) {
            throw rejectArgument(plan.index, error);
        }
    });
    for (const { arg, index } of sizedArrays) {
        const length = arg.type.sizeParamIndex;
        if (length === undefined) throw new TypeError("A caller-allocated array requires a capacity argument");
        const capacity = getCapacity(plans, values, length);
        if (typeof capacity !== "number" && typeof capacity !== "bigint")
            throw new TypeError("Array capacity must be an integer input");
        (values[index] as Ref).value = capacity;
    }
    return values;
};

const readCallerAllocated = (plan: ArgSpec, inputs: unknown[]): unknown => {
    const wrapper = inputs[plan.inputIndex];

    if (!plan.isUnpacked) {
        return wrapper;
    }

    return unpackValueHandle(wrapper == null ? null : getHandle(wrapper));
};

const readOutParams = (outPlans: ArgSpec[], inputs: unknown[], nativeValues: unknown[]): unknown[] => {
    if (outPlans.length === 0) {
        return NO_OUT_PARAMS;
    }

    return outPlans.map((plan) =>
        plan.isCallerAllocated
            ? readCallerAllocated(plan, inputs)
            : fromNative(plan.arg.type, (nativeValues[plan.index] as Ref).value),
    );
};

const isPassThroughPlan = (plan: ArgSpec, index: number): boolean =>
    plan.inputIndex === index && !plan.isRef && !plan.isCallerAllocated && plan.arg.type.kind !== "callback";

const requiredInputs = (plans: ArgSpec[]): ArgSpec[] =>
    plans.filter((plan) => plan.requiresInput && plan.arg.isRequired === true);

const wrappedInputs = (plans: ArgSpec[]): WrappedArgSpec[] =>
    plans.filter((plan): plan is WrappedArgSpec => plan.wrapInput !== undefined);

/** Wraps in place the inputs the call converts before anything else, such as a value stored in a new `GValue`. */
const wrapInputs = (wrapped: WrappedArgSpec[], inputs: unknown[], rejectArgument: ArgumentRejection): void => {
    for (const { index, inputIndex, wrapInput } of wrapped) {
        try {
            inputs[inputIndex] = wrapInput(inputs[inputIndex]);
        } catch (error) {
            throw rejectArgument(index, error);
        }
    }
};

const assertRequiredInputs = (required: ArgSpec[], inputs: unknown[], rejectArgument: ArgumentRejection): void => {
    for (const { arg, index, inputIndex } of required) {
        if (isMissingArg(arg, inputs[inputIndex])) {
            throw rejectArgument(index, new TypeError("Missing required argument"));
        }
    }
};

const resizeInputs = (inputs: unknown[], argCount: number): unknown[] => {
    while (inputs.length < argCount) {
        inputs.push(undefined);
    }

    if (inputs.length > argCount) {
        inputs.length = argCount;
    }

    return inputs;
};

/** Builds the error for a NULL return that `label`'s declaration rules out, its stack starting at the caller of `entry`. */
const nullReturnRejection =
    (label: string, entry: (...inputs: never[]) => unknown): (() => Error) =>
    () => {
        const rejection = new Error(`${label} returned NULL`);
        Error.captureStackTrace(rejection, entry);

        return rejection;
    };

const returnReader = (spec: FnSpec, rejectNullReturn: () => Error): ((nativeResult: unknown) => unknown) => {
    const read =
        spec.isReturnUnpacked === true
            ? (nativeResult: unknown) => unpackValueHandle((nativeResult ?? null) as ExternalObject<Handle> | null)
            : (nativeResult: unknown) => fromNative(spec.returns, nativeResult);

    if (spec.isReturnRequired !== true) {
        return read;
    }

    return (nativeResult) => {
        const result = read(nativeResult);

        if (result === null) {
            throw rejectNullReturn();
        }

        return result;
    };
};

/** Converts in place the inputs of a call whose arguments each take the input at their own position. */
const convertInputs = (
    converted: ConvertedArgSpec[],
    inputs: unknown[],
    rejectArgument: ArgumentRejection,
): unknown[] => {
    for (const { index, convertInput } of converted) {
        try {
            inputs[index] = convertInput(inputs[index]);
        } catch (error) {
            throw rejectArgument(index, error);
        }
    }

    return inputs;
};

const directCallable = (
    invoke: ReturnType<typeof createCall>,
    readReturn: (nativeResult: unknown) => unknown,
    hasPrimary: boolean,
    plans: ArgSpec[],
    rejectArgument: ArgumentRejection,
): ((...inputs: unknown[]) => unknown) => {
    const argCount = plans.length;
    const wrapped = wrappedInputs(plans);
    const required = requiredInputs(plans);
    const converted = plans.filter((plan): plan is ConvertedArgSpec => plan.convertInput !== undefined);

    const marshal = (inputs: unknown[]): unknown => {
        resizeInputs(inputs, argCount);
        wrapInputs(wrapped, inputs, rejectArgument);
        assertRequiredInputs(required, inputs, rejectArgument);

        return readReturn(invoke(convertInputs(converted, inputs, rejectArgument)));
    };

    if (hasPrimary) {
        return (...inputs) => marshal(inputs);
    }

    return (...inputs) => {
        marshal(inputs);
    };
};

function fromNativeCallable(
    descriptor: BoundCall,
    spec: FnSpec,
    callPlan: CallPlan,
    getRefSeeds: (() => RefSeeds | undefined) | undefined,
    rejectArgument: ArgumentRejection,
    rejectNullReturn: () => Error,
): (...inputs: unknown[]) => unknown {
    const { args, returns: returnDescriptor, canThrow = false } = spec;
    const hasPrimary = hasSurfacedPrimary(returnDescriptor, spec.isReturnSkipped);
    const plans = buildArgSpecs(args, callPlan.countIndices);
    const outPlans = plans.filter((plan) => plan.isOutParam);
    const arePassThrough = plans.every(isPassThroughPlan);
    const readReturn = returnReader(spec, rejectNullReturn);
    const invoke = createCall(descriptor, callPlan, rejectArgument);

    if (!canThrow && arePassThrough) {
        return directCallable(invoke, readReturn, hasPrimary, plans, rejectArgument);
    }

    const wrapped = wrappedInputs(plans);
    const required = requiredInputs(plans);
    const releasedOnFailure = plans.filter((plan) => plan.arg.isReleasedOnFailure === true);
    const sizedArrays = plans.filter(isSizedArrayReference);

    const shape = (inputs: unknown[], nativeValues: unknown[], nativeResult: unknown): unknown => {
        if (nativeResult === false) {
            for (const plan of releasedOnFailure) {
                releaseHandle(nativeValues[plan.index] as ExternalObject<Handle>);
            }
        }

        return packTupleResult(readOutParams(outPlans, inputs, nativeValues), readReturn(nativeResult), hasPrimary);
    };

    if (canThrow) {
        return (...inputs) => {
            wrapInputs(wrapped, inputs, rejectArgument);
            assertRequiredInputs(required, inputs, rejectArgument);
            const nativeValues = buildNativeValues(plans, sizedArrays, inputs, getRefSeeds?.(), rejectArgument);
            const errorRef: Ref = { value: null };
            nativeValues.push(errorRef);
            const nativeResult = invoke(nativeValues);
            checkError(errorRef);

            return shape(inputs, nativeValues, nativeResult);
        };
    }

    return (...inputs) => {
        wrapInputs(wrapped, inputs, rejectArgument);
        assertRequiredInputs(required, inputs, rejectArgument);
        const nativeValues = buildNativeValues(plans, sizedArrays, inputs, getRefSeeds?.(), rejectArgument);

        return shape(inputs, nativeValues, invoke(nativeValues));
    };
}

const releasedHandle = (
    arg: Arg,
    input: unknown,
    index: number,
    rejectArgument: ArgumentRejection,
): ExternalObject<Handle> | null => {
    try {
        return toNative(arg.type, input) as ExternalObject<Handle> | null;
    } catch (error) {
        throw rejectArgument(index, error);
    }
};

/** Ends the records a call releases once it returns, so nothing reaches what they held. */
const releasingCallable = (
    callable: (...inputs: unknown[]) => unknown,
    plans: ArgSpec[],
    rejectArgument: ArgumentRejection,
): ((...inputs: unknown[]) => unknown) => {
    const released = plans.filter((plan) => plan.arg.isReleased === true);

    if (released.length === 0) {
        return callable;
    }

    return (...inputs) => {
        const handles = released.map(({ arg, index, inputIndex }) => {
            const handle = releasedHandle(arg, inputs[inputIndex], index, rejectArgument);

            if (handle !== null && !isHandleReleasable(handle)) {
                throw rejectArgument(
                    index,
                    new TypeError("the record is memory a library owns, so no call can release it"),
                );
            }

            return handle;
        });

        const result = callable(...inputs);

        for (const handle of handles) {
            if (handle !== null) {
                releaseHandle(handle);
            }
        }

        return result;
    };
};

const bindNativeCallable = (
    sharedLibrary: string,
    symbol: string,
    spec: FnSpec,
    entry: (...inputs: unknown[]) => unknown,
): ((...inputs: unknown[]) => unknown) => {
    if (spec.returnsCallbackOwner === true) {
        return bindCallbackOwner(sharedLibrary, symbol, spec, entry);
    }

    const nativeArgTypes = buildNativeArgTypes(spec.args, spec.canThrow ?? false);
    const plans = compileCallPlan(nativeArgTypes, spec.returns);
    const descriptor = nativeBind(
        sharedLibrary,
        symbol,
        plans.args.map((argument) => argument.compiled),
        plans.returns.compiled,
        callLayout(nativeArgTypes, spec.fixedArgCount, spec.canThrow),
    );

    const rejectArgument = argumentRejection(symbol, spec.args, entry);

    return releasingCallable(
        fromNativeCallable(descriptor, spec, plans, undefined, rejectArgument, nullReturnRejection(symbol, entry)),
        buildArgSpecs(spec.args, plans.countIndices),
        rejectArgument,
    );
};

const bindCallbackOwner = (
    sharedLibrary: string,
    symbol: string,
    spec: FnSpec,
    entry: (...inputs: unknown[]) => unknown,
): ((...inputs: unknown[]) => unknown) => {
    if (spec.returns.kind !== "object" || spec.args.some((arg) => arg.direction !== undefined)) {
        throw new TypeError("A callback owner factory requires a GObject return and input arguments");
    }
    const callbacks = spec.args.flatMap((arg, index) =>
        arg.type.kind === "callback"
            ? [{ index, descriptor: arg.type, plan: compileCallbackDescriptor(arg.type) }]
            : [],
    );
    const invoke = bindNativeCallable(
        sharedLibrary,
        symbol,
        {
            ...spec,
            returnsCallbackOwner: false,
            args: spec.args.map((arg) => (arg.type.kind === "callback" ? { ...arg, type: bufferT } : arg)),
        },
        entry,
    );

    return (...inputs) => {
        const handles: ExternalObject<Handle>[] = [];
        for (const { index, descriptor, plan } of callbacks) {
            const callback = inputs[index];
            if (callback == null) {
                continue;
            }
            const handle = createFunction(plan.abi.signature, plan.encode(wrapCallbackValue(descriptor, callback)), {
                kind: "pointer",
            });
            inputs[index] = handle;
            handles.push(handle);
        }
        const owner = invoke(...inputs);
        if (typeof owner === "object" && owner !== null) {
            objectCallbacks.set(owner, handles);
            keepWrapper(owner);
        }
        return owner;
    };
};

/**
 * Binds a native symbol, marshals inputs, and packs output arguments into the result.
 * Throws the reported `GError` when `spec.canThrow` is set, and an `Error` naming the symbol for a
 * NULL return when `spec.isReturnRequired` is set. An argument that holds the element
 * count of a sized input or inout array takes no input: the call passes the number of elements
 * the array was encoded with, and throws a `RangeError` when arrays sharing one count differ in
 * length. An argument whose type is a native instance takes its wrapper, never a handle. A
 * `TypeError` or `RangeError` for an argument the call rejects names the symbol and the
 * parameter, and its stack starts where the returned function was called.
 *
 * @remarks
 * A plain specification binds immediately; malformed descriptors throw during binding. A
 * specification factory defers descriptor construction and binding until the first invocation,
 * so defining the callable does not load its shared library.
 *
 * @param sharedLibrary Shared library containing the symbol.
 * @param symbol C symbol to bind.
 * @param spec Argument and return descriptors, or a factory for deferred binding.
 */
function fn(sharedLibrary: string, symbol: string, spec: FnSpec | (() => FnSpec)): (...inputs: unknown[]) => unknown {
    let bound: ((...inputs: unknown[]) => unknown) | undefined;
    const callable = (...inputs: unknown[]): unknown => {
        bound ??= bindNativeCallable(sharedLibrary, symbol, typeof spec === "function" ? spec() : spec, callable);

        return bound(...inputs);
    };

    if (typeof spec !== "function") {
        bound = bindNativeCallable(sharedLibrary, symbol, spec, callable);
    }

    return callable;
}

export { buildNativeArgTypes, fn, fromNativeCallable, nullReturnRejection };
