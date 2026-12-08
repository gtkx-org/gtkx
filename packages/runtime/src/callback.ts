import { type CompiledDescriptor, compileDescriptor, type ExternalObject, type Handle, writeField } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import type { CallbackDescriptor, RefDescriptor } from "./descriptors.js";
import {
    foldedLengthArgIndices,
    foldedLengthSources,
    foldedValueLength,
    type LengthSource,
    type LengthSources,
} from "./folded-lengths.js";
import { fromNative, toNative } from "./native-value.js";
import { describeValueKind, getHandle } from "./registry.js";
import { signalDefaultReturn } from "./scalar-plan.js";
import { splitTupleResult } from "./tuple.js";
import { copyValue, unpackValueHandle } from "./value.js";
import { popSeedFrame, pushSeedFrame, type RefSeeds } from "./vfunc-seeds.js";

type Callback = (...args: unknown[]) => unknown;
type CallbackKind =
    | "vfunc"
    | "static-vfunc"
    | "signal"
    | "signal-class"
    | "unpacked-signal"
    | "unpacked-signal-class"
    | "callback";
type CallbackTraits = {
    isInstanceBound: boolean;
    hasInstanceArg: boolean;
    hasFoldedLengths: boolean;
    hasFoldedInputs: boolean;
    hasUnpackedValues: boolean;
    isSignal: boolean;
};
type OutParam = { value: unknown; descriptor: Descriptor; argIndex: number };
type CollectedArgs = { params: OutParam[]; argIndex: number; isFolded: boolean };
type PartitionedArgs = { inputs: unknown[]; outParams: OutParam[] };
type LengthLink = { target: OutParam; sources: LengthSource[] };
type OutParamGroups = { lengthLinks: LengthLink[]; valueParams: OutParam[] };
type OutValues = Map<number, unknown>;

type CallbackSpec = {
    argDescriptors: Descriptor[];
    returnDescriptor: Descriptor;
    userDataIndex?: number;
};

type CallbackPlan = {
    fn: Callback;
    effectiveTypes: Descriptor[];
    returnDescriptor: Descriptor;
    hasPrimary: boolean;
    start: number;
    isInstanceBound: boolean;
    lengthSources: LengthSources;
    hasOutParams: boolean;
    hasRefOutParams: boolean;
    isSignal: boolean;
    foldedInputIndices: ReadonlySet<number>;
    unpackedValueIndices: ReadonlySet<number>;
};

const CALLBACK_TRAITS: Record<CallbackKind, CallbackTraits> = {
    "static-vfunc": {
        isInstanceBound: false,
        hasInstanceArg: false,
        hasFoldedLengths: true,
        hasFoldedInputs: true,
        hasUnpackedValues: false,
        isSignal: false,
    },
    callback: {
        isInstanceBound: false,
        hasInstanceArg: false,
        hasFoldedLengths: true,
        hasFoldedInputs: true,
        hasUnpackedValues: false,
        isSignal: false,
    },
    signal: {
        isInstanceBound: false,
        hasInstanceArg: true,
        hasFoldedLengths: false,
        hasFoldedInputs: false,
        hasUnpackedValues: false,
        isSignal: true,
    },
    "signal-class": {
        isInstanceBound: true,
        hasInstanceArg: true,
        hasFoldedLengths: false,
        hasFoldedInputs: false,
        hasUnpackedValues: false,
        isSignal: true,
    },
    "unpacked-signal": {
        isInstanceBound: false,
        hasInstanceArg: true,
        hasFoldedLengths: true,
        hasFoldedInputs: true,
        hasUnpackedValues: true,
        isSignal: true,
    },
    "unpacked-signal-class": {
        isInstanceBound: true,
        hasInstanceArg: true,
        hasFoldedLengths: true,
        hasFoldedInputs: true,
        hasUnpackedValues: true,
        isSignal: true,
    },
    vfunc: {
        isInstanceBound: true,
        hasInstanceArg: true,
        hasFoldedLengths: true,
        hasFoldedInputs: true,
        hasUnpackedValues: false,
        isSignal: false,
    },
};

const inlineRecords = new Map<number, ExternalObject<CompiledDescriptor>>();

const fillCallerAllocatedBuffer = (descriptor: Descriptor, target: object, source: object): void => {
    if (descriptor.kind === "boxed" && descriptor.typeName === "GValue") {
        copyValue(getHandle(target), getHandle(source));

        return;
    }

    if ((descriptor.kind === "boxed" || descriptor.kind === "struct") && descriptor.size !== undefined) {
        const record = inlineRecords.getOrInsertComputed(descriptor.size, (size) => {
            if (!Number.isInteger(size) || size < 0 || size > 0xffffffff) {
                throw new RangeError("A caller-allocated record size must fit an unsigned 32-bit byte count");
            }
            return compileDescriptor({
                kind: "struct",
                ownership: "borrowed",
                size,
                isCallerAllocated: false,
                isInline: true,
                isValueSafe: false,
            });
        });
        writeField(record, getHandle(target), 0, getHandle(source));

        return;
    }

    throw new Error(`Cannot write caller-allocated ${descriptor.kind} out-parameter: no known byte size`);
};

const isCallerAllocatedOut = (descriptor: Descriptor): boolean =>
    (descriptor.kind === "boxed" || descriptor.kind === "struct") && descriptor.isCallerAllocated === true;

const collectRefArg = (
    descriptor: RefDescriptor,
    wrappedValue: unknown,
    inputs: unknown[],
    out: CollectedArgs,
): void => {
    if (descriptor.inout === true && !out.isFolded) {
        inputs.push(fromNative(descriptor.innerDescriptor, (wrappedValue as { value: unknown }).value));
    }

    out.params.push({ value: wrappedValue, descriptor, argIndex: out.argIndex });
};

const collectCallbackArg = (
    descriptor: Descriptor | undefined,
    wrappedValue: unknown,
    inputs: unknown[],
    out: CollectedArgs,
): void => {
    if (descriptor?.kind === "ref") {
        collectRefArg(descriptor, wrappedValue, inputs, out);

        return;
    }

    if (!out.isFolded) {
        inputs.push(wrappedValue);
    }

    if (descriptor !== undefined && isCallerAllocatedOut(descriptor)) {
        out.params.push({ value: wrappedValue, descriptor, argIndex: out.argIndex });
    }
};

const partitionCallbackArgs = (plan: CallbackPlan, wrapped: unknown[]): PartitionedArgs => {
    const inputs: unknown[] = [];
    const params: OutParam[] = [];
    const collected: CollectedArgs = { params, argIndex: plan.start, isFolded: false };

    for (let i = plan.start; i < plan.effectiveTypes.length; i++) {
        collected.argIndex = i;
        collected.isFolded = plan.foldedInputIndices.has(i);
        collectCallbackArg(plan.effectiveTypes[i], wrapped[i], inputs, collected);
    }

    return { inputs, outParams: params };
};

const hasOutParamArg = (descriptor: Descriptor | undefined): boolean =>
    descriptor !== undefined && (descriptor.kind === "ref" || isCallerAllocatedOut(descriptor));

const hasRefOutParamArg = (descriptor: Descriptor | undefined): boolean =>
    descriptor?.kind === "ref" && descriptor.inout !== true;

const haveOutParamArgs = (effectiveTypes: Descriptor[], start: number): boolean =>
    effectiveTypes.slice(start).some(hasOutParamArg);

const haveRefOutParamArgs = (effectiveTypes: Descriptor[], start: number): boolean =>
    effectiveTypes.slice(start).some(hasRefOutParamArg);

const groupOutParams = (outParams: OutParam[], lengthSources: LengthSources): OutParamGroups => {
    const groups: OutParamGroups = { lengthLinks: [], valueParams: [] };

    for (const outParam of outParams) {
        const sources = lengthSources.get(outParam.argIndex);

        if (sources === undefined) {
            groups.valueParams.push(outParam);
        } else {
            groups.lengthLinks.push({ target: outParam, sources });
        }
    }

    return groups;
};

const lengthSourceValue = (source: LengthSource, outValues: OutValues, primary: unknown): unknown =>
    source.kind === "return" ? primary : outValues.get(source.argIndex);

const foldedLength = (sources: LengthSource[], outValues: OutValues, primary: unknown): number =>
    Math.min(...sources.map((source) => foldedValueLength(lengthSourceValue(source, outValues, primary))));

const resolveOutValues = (groups: OutParamGroups, values: unknown[], primary: unknown): OutValues => {
    const outValues: OutValues = new Map();

    for (const [position, outParam] of groups.valueParams.entries()) {
        outValues.set(outParam.argIndex, values[position]);
    }

    for (const link of groups.lengthLinks) {
        outValues.set(link.target.argIndex, foldedLength(link.sources, outValues, primary));
    }

    return outValues;
};

const writeOutParams = (outParams: OutParam[], outValues: OutValues): void => {
    for (const outParam of outParams) {
        const { descriptor } = outParam;
        const outValue = outValues.get(outParam.argIndex);

        if (descriptor.kind === "ref") {
            (outParam.value as { value: unknown }).value = toNative(descriptor.innerDescriptor, outValue);
        } else if (outValue != null && outParam.value != null) {
            fillCallerAllocatedBuffer(descriptor, outParam.value, outValue);
        }
    }
};

const collectRefSeeds = (outParams: OutParam[]): RefSeeds => {
    const seeds: RefSeeds = new Map();

    for (const outParam of outParams) {
        const seed = (outParam.value as { value?: unknown } | null)?.value;

        if (seed != null && hasRefOutParamArg(outParam.descriptor)) {
            seeds.set(outParam.argIndex, seed);
        }
    }

    return seeds;
};

const applyCallback = (plan: CallbackPlan, thisArg: unknown, inputs: unknown[], outParams: OutParam[]): unknown => {
    if (!plan.hasRefOutParams) {
        return plan.fn.apply(thisArg, inputs);
    }

    pushSeedFrame({ argDescriptors: plan.effectiveTypes, instance: thisArg, seeds: collectRefSeeds(outParams) });

    try {
        return plan.fn.apply(thisArg, inputs);
    } finally {
        popSeedFrame();
    }
};

const getThisArg = (isInstanceBound: boolean, wrapped: unknown[]): unknown =>
    isInstanceBound ? (wrapped[0] ?? null) : null;

const wrapCallbackArgs = (plan: CallbackPlan, rawArgs: unknown[]): void => {
    let index = 0;

    for (const descriptor of plan.effectiveTypes) {
        rawArgs[index] = plan.unpackedValueIndices.has(index)
            ? unpackValueHandle(rawArgs[index] as ExternalObject<Handle> | null)
            : fromNative(descriptor, rawArgs[index]);
        index += 1;
    }
};

const trimCallbackInputs = (plan: CallbackPlan, wrapped: unknown[]): unknown[] => {
    const inputs: unknown[] = [];

    for (let index = plan.start; index < plan.effectiveTypes.length; index++) {
        if (!plan.foldedInputIndices.has(index)) {
            inputs.push(wrapped[index]);
        }
    }

    return inputs;
};

const nativeReturn = (plan: CallbackPlan, primary: unknown): unknown =>
    toNative(plan.returnDescriptor, plan.hasPrimary ? primary : undefined);

const runCallbackWithoutOutputs = (plan: CallbackPlan, thisArg: unknown, rawArgs: unknown[]): unknown => {
    const result = plan.fn.apply(thisArg, trimCallbackInputs(plan, rawArgs));

    return result === undefined && plan.isSignal && plan.hasPrimary ? signalDefaultReturn : nativeReturn(plan, result);
};

const runCallback = (plan: CallbackPlan, rawArgs: unknown[]): unknown => {
    wrapCallbackArgs(plan, rawArgs);
    const thisArg = getThisArg(plan.isInstanceBound, rawArgs);

    if (!plan.hasOutParams) {
        return runCallbackWithoutOutputs(plan, thisArg, rawArgs);
    }

    const { inputs, outParams } = partitionCallbackArgs(plan, rawArgs);
    const result = applyCallback(plan, thisArg, inputs, outParams);

    if (result === undefined && plan.isSignal) {
        return signalDefaultReturn;
    }

    if (outParams.length === 0) {
        return nativeReturn(plan, result);
    }

    const groups = groupOutParams(outParams, plan.lengthSources);
    const { primary, outValues } = splitTupleResult(result, plan.hasPrimary, groups.valueParams.length);
    writeOutParams(outParams, resolveOutValues(groups, outValues, primary));

    return nativeReturn(plan, primary);
};

const planLengthSources = (spec: CallbackSpec, hasFoldedLengths: boolean): LengthSources =>
    hasFoldedLengths ? foldedLengthSources(spec) : new Map<number, LengthSource[]>();

const getEffectiveTypes = (spec: CallbackSpec): Descriptor[] => {
    const { userDataIndex } = spec;

    if (userDataIndex === undefined) {
        return spec.argDescriptors;
    }

    return spec.argDescriptors.filter((_, i) => i !== userDataIndex);
};

const wrapCallbackValue = (spec: CallbackDescriptor, callback: unknown): unknown => {
    if (callback == null) {
        return callback;
    }
    if (typeof callback !== "function") {
        throw new CallbackMarshalError(`Cannot marshal ${describeValueKind(callback)} into a callback`);
    }

    return wrapCallback(callback as Callback, spec, "callback");
};

const planFoldedInputIndices = (spec: CallbackSpec, hasFoldedInputs: boolean): ReadonlySet<number> =>
    hasFoldedInputs ? foldedLengthArgIndices(spec) : new Set<number>();

const isValueInput = (descriptor: Descriptor): boolean =>
    descriptor.kind === "boxed" && descriptor.typeName === "GValue" && !isCallerAllocatedOut(descriptor);

const planUnpackedValueIndices = (effectiveTypes: Descriptor[], hasUnpackedValues: boolean): ReadonlySet<number> =>
    hasUnpackedValues
        ? new Set(
              effectiveTypes
                  .entries()
                  .filter(([, descriptor]) => isValueInput(descriptor))
                  .map(([index]) => index),
          )
        : new Set<number>();

/** Thrown when a value passed where a callback, signal handler or vfunc is expected cannot be called. */
class CallbackMarshalError extends TypeError {
    /** Name callers match on when the error is caught as a plain `TypeError`. */
    public override name = "CallbackMarshalError";
}

function wrapCallback(fn: Callback, spec: CallbackSpec, kind: CallbackKind): Callback {
    const effectiveTypes = getEffectiveTypes(spec);
    const { isInstanceBound, hasInstanceArg, hasFoldedLengths, hasFoldedInputs, hasUnpackedValues, isSignal } =
        CALLBACK_TRAITS[kind];
    const start = hasInstanceArg ? 1 : 0;

    const plan: CallbackPlan = {
        fn,
        effectiveTypes,
        returnDescriptor: spec.returnDescriptor,
        hasPrimary: spec.returnDescriptor.kind !== "void",
        start,
        isInstanceBound,
        lengthSources: planLengthSources(spec, hasFoldedLengths),
        hasOutParams: haveOutParamArgs(effectiveTypes, start),
        hasRefOutParams: haveRefOutParamArgs(effectiveTypes, start),
        isSignal,
        foldedInputIndices: planFoldedInputIndices(spec, hasFoldedInputs),
        unpackedValueIndices: planUnpackedValueIndices(effectiveTypes, hasUnpackedValues),
    };

    return (...rawArgs: unknown[]): unknown => runCallback(plan, rawArgs);
}

export { CallbackMarshalError, isCallerAllocatedOut, wrapCallbackValue, wrapCallback };
