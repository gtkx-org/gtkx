import { type BoundCall, call as nativeCall, type Ref } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";

import { foldedInputLengthIndices } from "./folded-lengths.js";
import { compileDescriptors, type DescriptorPlans } from "./scalar-plan.js";
import { withTextScope } from "./text.js";

type CallPlan = DescriptorPlans & {
    completionIndex: number | undefined;
    /** Arguments holding the element count of an input or inout array, which the native call takes from the array. */
    countIndices: ReadonlySet<number>;
};

const isCompletionCallback = (descriptor: Descriptor): boolean =>
    descriptor.kind === "callback" &&
    descriptor.scope === "async" &&
    descriptor.hasUserData === true &&
    descriptor.userDataIndex === 2 &&
    descriptor.returnDescriptor.kind === "void" &&
    descriptor.argDescriptors.length === 3 &&
    descriptor.argDescriptors[0]?.kind === "object" &&
    descriptor.argDescriptors[1]?.kind === "object";

const compileCallPlan = (argDescriptors: Descriptor[], returnDescriptor: Descriptor): CallPlan => {
    const index = argDescriptors.findIndex(isCompletionCallback);
    return {
        ...compileDescriptors(argDescriptors, returnDescriptor),
        completionIndex: index === -1 ? undefined : index,
        countIndices: foldedInputLengthIndices({ argDescriptors, returnDescriptor }),
    };
};

/** Turns the error thrown for the argument at `index` into the one the call throws. */
type ArgumentRejection = (index: number, error: unknown) => unknown;

const createCall = (
    descriptor: BoundCall,
    { args, returns, completionIndex, countIndices }: CallPlan,
    rejectArgument?: ArgumentRejection,
): ((values: unknown[]) => unknown) => {
    const hasReferences = args.some((plan) => plan.referenceStorage !== undefined);
    const outputs = args.flatMap(({ inner }, index) => (inner === undefined ? [] : [{ index, inner }]));
    const encode = (values: unknown[], index: number): unknown => {
        const plan = args[index];
        if (plan === undefined) {
            throw new RangeError("Argument index exceeds the bound signature");
        }
        if (countIndices.has(index)) {
            return undefined;
        }
        try {
            return plan.encode(values[index]);
        } catch (error) {
            throw rejectArgument === undefined ? error : rejectArgument(index, error);
        }
    };

    const invoke = (values: unknown[]): unknown => {
        const normalized = hasReferences
            ? (index: number) => encode(values, index)
            : values.map((_, index) => encode(values, index));
        if (outputs.length === 0) {
            return returns.decode(nativeCall(descriptor, normalized, completionIndex, undefined, rejectArgument));
        }

        const written: unknown[] = [];
        const returned = returns.decode(nativeCall(descriptor, normalized, completionIndex, written, rejectArgument));
        const decoded = outputs.flatMap(({ index, inner }) =>
            Object.hasOwn(written, index) ? [{ index, value: inner.decode(written[index]) }] : [],
        );
        for (const { index, value } of decoded) {
            (values[index] as Ref).value = value;
        }

        return returned;
    };

    return (values) => {
        if (values.length !== args.length) {
            throw new TypeError("Argument count does not match the bound signature");
        }

        return withTextScope(() => invoke(values));
    };
};

export { compileCallPlan, createCall, type ArgumentRejection, type CallPlan };
