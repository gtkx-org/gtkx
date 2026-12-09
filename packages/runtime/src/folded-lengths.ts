import type { Descriptor } from "./descriptor-types.js";

type FoldedLengthSpec = {
    argDescriptors: Descriptor[];
    returnDescriptor: Descriptor;
    userDataIndex?: number | undefined;
};

const sizedArrayLengthIndex = (descriptor: Descriptor): number | undefined =>
    descriptor.kind === "array" && descriptor.arrayKind === "sized" ? descriptor.sizeParamIndex : undefined;

const outArgLengthIndex = (descriptor: Descriptor | undefined): number | undefined =>
    descriptor?.kind === "ref" ? sizedArrayLengthIndex(descriptor.innerDescriptor) : undefined;

const inputArgLengthIndex = (descriptor: Descriptor | undefined): number | undefined => {
    if (descriptor === undefined) {
        return undefined;
    }

    if (descriptor.kind === "ref") {
        return descriptor.inout === true ? sizedArrayLengthIndex(descriptor.innerDescriptor) : undefined;
    }

    return sizedArrayLengthIndex(descriptor);
};

const effectiveArgIndex = (argIndex: number | undefined, userDataIndex: number | undefined): number | undefined => {
    if (argIndex === undefined || userDataIndex === undefined || argIndex < userDataIndex) {
        return argIndex;
    }

    return argIndex === userDataIndex ? undefined : argIndex - 1;
};

const collectIndices = (spec: FoldedLengthSpec, lengthIndices: (number | undefined)[]): ReadonlySet<number> => {
    const indices: Set<number> = new Set();

    for (const declaredIndex of lengthIndices) {
        const argIndex = effectiveArgIndex(declaredIndex, spec.userDataIndex);

        if (argIndex !== undefined) {
            indices.add(argIndex);
        }
    }

    return indices;
};

/** Arguments that hold the length of any array the signature passes or returns. */
const foldedLengthArgIndices = (spec: FoldedLengthSpec): ReadonlySet<number> =>
    collectIndices(spec, [
        sizedArrayLengthIndex(spec.returnDescriptor),
        ...spec.argDescriptors.flatMap((descriptor) => [
            sizedArrayLengthIndex(descriptor),
            outArgLengthIndex(descriptor),
        ]),
    ]);

/** Arguments that hold the length of an input or inout array, which a call takes from the array itself. */
const foldedInputLengthIndices = (spec: FoldedLengthSpec): ReadonlySet<number> =>
    collectIndices(spec, spec.argDescriptors.map(inputArgLengthIndex));

/** Output arguments that hold the length of an array a callback returns or writes back, which native code writes. */
const foldedOutputLengthIndices = (spec: FoldedLengthSpec): ReadonlySet<number> =>
    collectIndices(spec, [sizedArrayLengthIndex(spec.returnDescriptor), ...spec.argDescriptors.map(outArgLengthIndex)]);

export { foldedInputLengthIndices, foldedLengthArgIndices, foldedOutputLengthIndices };
