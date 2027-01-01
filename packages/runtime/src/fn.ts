import { AsyncLocalStorage } from "node:async_hooks";
import type { Descriptor } from "./descriptor-types.js";
import type { BoundCall, ExternalObject, Handle, Ref } from "./native.js";
import type { RefSeeds } from "./vfunc-seeds.js";
import {
    type Arg,
    argumentRejection,
    isCallerAllocatedArg,
    isMissingArg,
    isOutputArg,
    isRefArg,
    requiresInputArg,
} from "./arg.js";
import { callLayout } from "./call-layout.js";
import { type ArgumentRejection, type CallPlan, callSignature, compileCallPlan, createCall } from "./call.js";
import { wrapCallbackValue } from "./callback.js";
import { toClosure, tryToClosure } from "./closure.js";
import { toHashTableEntries } from "./collections.js";
import { bufferT, isGtypeDescriptor, refT } from "./descriptors.js";
import { checkError } from "./error.js";
import { ERROR_T } from "./library.js";
import {
    fromNative,
    instanceToNative,
    isBytesDescriptor,
    isInstanceDescriptor,
    isUnpackedDescriptor,
    toNative,
} from "./native-value.js";
import {
    bind as nativeBind,
    createFunction,
    isHandleReleasable,
    releaseHandle,
    runWaitingCallbacks,
} from "./native.js";
import { getHandle, keepWrapper } from "./registry.js";
import { callbackScope, compileCallbackDescriptor } from "./scalar-plan.js";
import { hasSurfacedPrimary, packTupleResult } from "./tuple.js";
import { toValueHandle, tryToValueHandle } from "./value.js";

type FnSpec = {
    args: Arg[];
    returns: Descriptor;
    isReturnSkipped?: boolean;
    canThrow?: boolean;
    fixedArgCount?: number;
    isReturnRequired?: boolean;
    returnsCallbackOwner?: boolean;
    runsWaitingCallbacks?: boolean;
    connectsHandler?: boolean;
};

type ArgSpec = {
    arg: Arg;
    index: number;
    isRef: boolean;
    isCallerAllocated: boolean;
    requiresInput: boolean;
    inputIndex: number;
    isCount: boolean;
    isOutParam: boolean;
    convertInput: ((input: unknown) => unknown) | undefined;
    wrapInput: ((input: unknown) => unknown) | undefined;
};

type WrappedArgSpec = ArgSpec & { wrapInput: (input: unknown) => unknown };
type ConvertedArgSpec = ArgSpec & { convertInput: (input: unknown) => unknown };
type ReturnReader = (nativeResult: unknown) => unknown;
type ReturnPlan = { readReturn: ReturnReader; hasPrimary: boolean };
type PlannedCall = { descriptor: BoundCall; plans: CallPlan };
type CallRejections = { argument: ArgumentRejection; nullReturn: () => Error };
type SizedArrayPlan = ArgSpec & { arg: { type: Extract<Descriptor, { kind: "array" }> } };

const NO_OUT_PARAMS: unknown[] = [];
const encoder = new TextEncoder();
const objectCallbacks: WeakMap<object, ExternalObject<Handle>[]> = new WeakMap();

const isConvertedInput = (descriptor: Descriptor): boolean =>
    isGtypeDescriptor(descriptor) ||
    isInstanceDescriptor(descriptor) ||
    (descriptor.kind === "array" && isConvertedInput(descriptor.itemDescriptor)) ||
    (descriptor.kind === "hashtable" &&
        (isConvertedInput(descriptor.keyDescriptor) || isConvertedInput(descriptor.valueDescriptor)));

const inputConverterFor = (type: Descriptor): ((input: unknown) => unknown) | undefined => {
    if (isInstanceDescriptor(type) && !isBytesDescriptor(type)) {
        return instanceToNative;
    }

    return isConvertedInput(type) ? (input) => toNative(type, input) : undefined;
};

const valueWrapperFor = (arg: Arg): ((input: unknown) => unknown) => {
    if (arg.type.kind === "array") {
        return (input) => (input as readonly unknown[] | null | undefined)?.map(toValueHandle);
    }

    if (arg.type.kind === "hashtable") {
        return (input) => toHashTableEntries(input)?.map(([key, value]) => [key, toValueHandle(value)]) ?? null;
    }

    return arg.isRequired === true ? toValueHandle : tryToValueHandle;
};

const isByteArrayDescriptor = (descriptor: Descriptor): boolean =>
    descriptor.kind === "array" && descriptor.itemDescriptor.kind === "uint8";

const encodeBytes = (input: unknown): unknown => (typeof input === "string" ? encoder.encode(input) : input);

const keepAsyncContext = (input: unknown): unknown =>
    typeof input === "function" ? AsyncLocalStorage.bind(input as (...args: unknown[]) => unknown) : input;

const closureWrapperFor = ({ isRequired, closureSignature }: Arg): ((input: unknown) => unknown) =>
    isRequired === true
        ? (input) => toClosure(input, closureSignature)
        : (input) => tryToClosure(input, closureSignature);

const inputWrapperFor = (arg: Arg, connectsHandler: boolean): ((input: unknown) => unknown) | undefined => {
    if (arg.isClosureInvoked === true) {
        const wrapClosure = closureWrapperFor(arg);

        return connectsHandler ? wrapClosure : (input) => wrapClosure(keepAsyncContext(input));
    }

    if (arg.type.kind === "callback") {
        return connectsHandler || callbackScope(arg.type) === "call" ? undefined : keepAsyncContext;
    }

    if (arg.isValueRead === true) {
        return valueWrapperFor(arg);
    }

    return requiresInputArg(arg) && isByteArrayDescriptor(arg.type) ? encodeBytes : undefined;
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

const buildArgSpecs = ({ args, connectsHandler = false }: FnSpec, countIndices: ReadonlySet<number>): ArgSpec[] => {
    let inputCursor = 0;

    return args.map((arg, index) => {
        const isRef = isRefArg(arg);
        const isCount = countIndices.has(index);
        const requiresInput = requiresInputArg(arg) && !isCount;
        const isOutParam = isOutputArg(arg) && arg.isConsumed !== true;
        const wrapInput = inputWrapperFor(arg, connectsHandler);

        return {
            arg,
            index,
            isRef,
            isCallerAllocated: isCallerAllocatedArg(arg),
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

const countedCapacity = (plans: ArgSpec[], values: unknown[], length: number): number => {
    const source = plans.find(
        ({ arg: { type }, isRef }) =>
            !isRef && type.kind === "array" && type.arrayKind === "sized" && type.sizeParamIndex === length,
    );

    const array = source === undefined ? undefined : (values[source.index] as ArrayLike<unknown> | null | undefined);

    return array?.length ?? 0;
};

const getCapacity = (plans: ArgSpec[], values: unknown[], length: number): unknown => {
    if (plans[length]?.isCount === true) {
        return countedCapacity(plans, values, length);
    }

    return plans[length]?.isRef === true ? ((values[length] as Ref).value ?? 0) : values[length];
};

const isSizedArrayReference = (plan: ArgSpec): plan is SizedArrayPlan => {
    const { type } = plan.arg;

    return plan.isRef && type.kind === "array" && type.isCallerAllocated === true && type.arrayKind === "sized";
};

const buildNativeValues = (
    plans: ArgSpec[],
    inputs: unknown[],
    seeds: RefSeeds | undefined,
    rejectArgument: ArgumentRejection,
): unknown[] =>
    plans.map((plan) => {
        try {
            return buildNativeValue(plan, inputs, seeds);
        } catch (error) {
            throw rejectArgument(plan.index, error);
        }
    });

const fillCapacities = (plans: ArgSpec[], sizedArrays: SizedArrayPlan[], values: unknown[]): void => {
    for (const { arg, index } of sizedArrays) {
        const length = arg.type.sizeParamIndex;

        if (length === undefined) {
            throw new TypeError("A caller-allocated array requires a capacity argument");
        }

        const capacity = getCapacity(plans, values, length);

        if (typeof capacity !== "number" && typeof capacity !== "bigint") {
            throw new TypeError("Array capacity must be an integer input");
        }

        (values[index] as Ref).value = capacity;
    }
};

const readCallerAllocated = (plan: ArgSpec, inputs: unknown[]): unknown => {
    const wrapper = inputs[plan.inputIndex];

    return isUnpackedDescriptor(plan.arg.type) ? fromNative(plan.arg.type, instanceToNative(wrapper)) : wrapper;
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

const callRejections = (label: string, args: Arg[], entry: (...inputs: never[]) => unknown): CallRejections => ({
    argument: argumentRejection(label, args, entry),
    nullReturn: () => {
        const rejection = new Error(`${label} returned NULL`);
        Error.captureStackTrace(rejection, entry);

        return rejection;
    },
});

const returnReader = (spec: FnSpec, rejectNullReturn: () => Error): ReturnReader => {
    const read: ReturnReader = (nativeResult) => fromNative(spec.returns, nativeResult);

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
    { readReturn, hasPrimary }: ReturnPlan,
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
    { descriptor, plans: callPlan }: PlannedCall,
    spec: FnSpec,
    { argument: rejectArgument, nullReturn: rejectNullReturn }: CallRejections,
    getRefSeeds?: () => RefSeeds | undefined,
): (...inputs: unknown[]) => unknown {
    const { returns: returnDescriptor, canThrow = false } = spec;
    const hasPrimary = hasSurfacedPrimary(returnDescriptor, spec.isReturnSkipped);
    const plans = buildArgSpecs(spec, callPlan.countIndices);
    const outPlans = plans.filter((plan) => plan.isOutParam);
    const arePassThrough = plans.every(isPassThroughPlan);
    const readReturn = returnReader(spec, rejectNullReturn);
    const invoke = createCall(descriptor, callPlan, rejectArgument);

    if (!canThrow && arePassThrough) {
        return directCallable(invoke, { readReturn, hasPrimary }, plans, rejectArgument);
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

    const marshal = (inputs: unknown[]): unknown[] => {
        wrapInputs(wrapped, inputs, rejectArgument);
        assertRequiredInputs(required, inputs, rejectArgument);
        const nativeValues = buildNativeValues(plans, inputs, getRefSeeds?.(), rejectArgument);
        fillCapacities(plans, sizedArrays, nativeValues);

        return nativeValues;
    };

    if (canThrow) {
        return (...inputs) => {
            const nativeValues = marshal(inputs);
            const errorRef: Ref = { value: null };
            nativeValues.push(errorRef);
            const nativeResult = invoke(nativeValues);
            checkError(errorRef);

            return shape(inputs, nativeValues, nativeResult);
        };
    }

    return (...inputs) => {
        const nativeValues = marshal(inputs);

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
    const layout = callLayout(nativeArgTypes, spec.fixedArgCount, spec.canThrow);
    const descriptor = nativeBind(sharedLibrary, symbol, callSignature(plans, layout), entry);
    const rejections = callRejections(symbol, spec.args, entry);

    const callable = releasingCallable(
        fromNativeCallable({ descriptor, plans }, spec, rejections),
        buildArgSpecs(spec, plans.countIndices),
        rejections.argument,
    );

    if (spec.runsWaitingCallbacks !== true) {
        return callable;
    }

    return (...inputs) => {
        runWaitingCallbacks();

        return callable(...inputs);
    };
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

            const handle = createFunction(
                plan.abi.signature,
                plan.encode(wrapCallbackValue(descriptor, keepAsyncContext(callback))),
                { kind: "pointer" },
            );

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

export { buildNativeArgTypes, callRejections, fn, fromNativeCallable };
