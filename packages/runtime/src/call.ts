import { type BoundCall, type CallOptions, type Ref } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";

import { foldedInputLengthIndices } from "./folded-lengths.js";
import { identity } from "./numeric-plan.js";
import { compileDescriptors, type DescriptorPlans } from "./scalar-plan.js";
import { withTextScope } from "./text.js";

type CallPlan = DescriptorPlans & {
    /** Arguments holding the element count of an input or inout array, which the native call takes from the array. */
    countIndices: ReadonlySet<number>;
};

const compileCallPlan = (argDescriptors: Descriptor[], returnDescriptor: Descriptor): CallPlan => ({
    ...compileDescriptors(argDescriptors, returnDescriptor),
    countIndices: foldedInputLengthIndices({ argDescriptors, returnDescriptor }),
});

/** Turns the error thrown for the argument at `index` into the one the call throws. */
type ArgumentRejection = (index: number, error: unknown) => unknown;

const collect = (...received: unknown[]): unknown[] => received;

const createCall = (
    descriptor: BoundCall,
    { args, returns, countIndices }: CallPlan,
    rejectArgument?: ArgumentRejection,
): ((values: unknown[]) => unknown) => {
    const hasReferences = args.some((plan) => plan.referenceStorage !== undefined);
    const references = args.flatMap(({ inner }, index) => (inner === undefined ? [] : [{ index, inner }]));
    const options: CallOptions = { rejectArgument };
    const encoders = args.map((plan, index) => (countIndices.has(index) ? () => undefined : plan.encode));
    const encode = (values: unknown[], index: number): unknown => {
        const encoder = encoders[index];
        if (encoder === undefined) {
            throw new RangeError("Argument index exceeds the bound signature");
        }
        try {
            return encoder(values[index]);
        } catch (error) {
            throw rejectArgument === undefined ? error : rejectArgument(index, error);
        }
    };
    const arePassThrough = encoders.every((encoder) => encoder === identity);
    const encodeAll = (values: unknown[]): unknown[] => {
        if (arePassThrough) {
            return values;
        }
        const encoded = values.slice();
        for (let index = 0; index < values.length; index++) {
            encoded[index] = encode(values, index);
        }
        return encoded;
    };

    const invoke = (values: unknown[]): unknown => {
        const nativeCall = descriptor.function();
        if (references.length === 0) {
            return returns.decode(nativeCall(options, undefined, ...encodeAll(values)));
        }

        const received = (
            hasReferences
                ? nativeCall({ rejectArgument, produce: (index) => encode(values, index) }, collect)
                : nativeCall(options, collect, ...encodeAll(values))
        ) as unknown[];
        const returned = returns.decode(received[0]);
        const decoded = references.map(({ index, inner }, position) =>
            values[index] == null ? undefined : inner.decode(received[position + 1]),
        );
        references.forEach(({ index }, position) => {
            const cell = values[index] as Ref | null | undefined;
            if (cell != null) {
                cell.value = decoded[position];
            }
        });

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
