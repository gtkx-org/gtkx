import type { Descriptor } from "./descriptor-types.js";
import { foldedInputLengthIndices } from "./folded-lengths.js";
import { type BoundCall, type CallLayout, type CallOptions, type CallSignature, type Ref } from "./native.js";
import { identity } from "./numeric-plan.js";
import { compileDescriptors, type DescriptorPlans, type ScalarPlan } from "./scalar-plan.js";
import { withTextScope } from "./text.js";

type CallPlan = DescriptorPlans & {
    countIndices: ReadonlySet<number>;
};

type ArgumentRejection = (index: number, error: unknown) => unknown;
type ArgumentEncoder = (values: unknown[], index: number) => unknown;
type Conversion = ScalarPlan["encode"];
type Reference = { index: number; inner: ScalarPlan };

const compileCallPlan = (argDescriptors: Descriptor[], returnDescriptor: Descriptor): CallPlan => ({
    ...compileDescriptors(argDescriptors, returnDescriptor),
    countIndices: foldedInputLengthIndices({ argDescriptors, returnDescriptor }),
});

const callSignature = (plans: DescriptorPlans, layout: CallLayout): CallSignature => ({
    argDescriptors: plans.args.map((argument) => argument.compiled),
    returnDescriptor: plans.returns.compiled,
    layout,
});

const collect = (...received: unknown[]): unknown[] => received;

const argumentEncoder =
    (encoders: Conversion[], rejectArgument: ArgumentRejection | undefined): ArgumentEncoder =>
    (values, index) => {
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

const argumentListEncoder = (encoders: Conversion[], encode: ArgumentEncoder): ((values: unknown[]) => unknown[]) => {
    if (encoders.every((encoder) => encoder === identity)) {
        return (values) => values;
    }

    return (values) => {
        const encoded = values.slice();

        for (let index = 0; index < values.length; index++) {
            encoded[index] = encode(values, index);
        }

        return encoded;
    };
};

const updateReferences = (references: Reference[], values: unknown[], received: unknown[]): void => {
    const decoded = references.map(({ index, inner }, position) =>
        values[index] == null ? undefined : inner.decode(received[position + 1]),
    );

    references.forEach(({ index }, position) => {
        const cell = values[index] as Ref | null | undefined;

        if (cell != null) {
            cell.value = decoded[position];
        }
    });
};

const createCall = (
    descriptor: BoundCall,
    { args, returns, countIndices }: CallPlan,
    rejectArgument?: ArgumentRejection,
): ((values: unknown[]) => unknown) => {
    const hasReferences = args.some((plan) => plan.referenceStorage !== undefined);
    const references = args.flatMap(({ inner }, index) => (inner === undefined ? [] : [{ index, inner }]));
    const options: CallOptions = { rejectArgument };
    const encoders = args.map((plan, index) => (countIndices.has(index) ? () => undefined : plan.encode));
    const encode = argumentEncoder(encoders, rejectArgument);
    const encodeAll = argumentListEncoder(encoders, encode);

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
        updateReferences(references, values, received);

        return returned;
    };

    return (values) => {
        if (values.length !== args.length) {
            throw new TypeError("Argument count does not match the bound signature");
        }

        return withTextScope(() => invoke(values));
    };
};

export { callSignature, compileCallPlan, createCall, type ArgumentRejection, type CallPlan };
