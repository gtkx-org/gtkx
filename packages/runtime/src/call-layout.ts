import type { Descriptor } from "./descriptor-types.js";
import type { CallLayout } from "./native.js";

const argumentCount = (descriptor: Descriptor): number =>
    descriptor.kind === "callback"
        ? 1 + Number(descriptor.hasUserData === true) + Number(descriptor.hasDestroy === true)
        : 1;

const isCompletionCallback = (descriptor: Descriptor): boolean =>
    descriptor.kind === "callback" &&
    descriptor.scope === "async" &&
    descriptor.hasUserData === true &&
    descriptor.userDataIndex === 2 &&
    descriptor.returnDescriptor.kind === "void" &&
    descriptor.argDescriptors.length === 3 &&
    descriptor.argDescriptors[0]?.kind === "object" &&
    descriptor.argDescriptors[1]?.kind === "object";

const callLayout = (descriptors: Descriptor[], fixedArgCount?: number, canThrow = false): CallLayout => {
    if (
        fixedArgCount !== undefined &&
        (!Number.isInteger(fixedArgCount) || fixedArgCount < 0 || fixedArgCount > descriptors.length)
    ) {
        throw new RangeError("fixedArgCount must be an argument descriptor count");
    }

    const count = descriptors.reduce((total, descriptor) => total + argumentCount(descriptor), 0);
    const reserved = new Map<number, number>();
    const sequential: number[] = [];
    let source = 0;

    for (const descriptor of descriptors) {
        sequential.push(source++);

        if (descriptor.kind !== "callback") {
            continue;
        }

        const extras: [boolean, number | undefined][] = [
            [descriptor.hasUserData === true, descriptor.userDataArgIndex],
            [descriptor.hasDestroy === true, descriptor.destroyArgIndex],
        ];

        for (const [present, target] of extras) {
            if (!present) {
                if (target !== undefined) {
                    throw new TypeError("A callback position requires its matching argument");
                }

                continue;
            }

            if (target === undefined) {
                sequential.push(source++);
                continue;
            }

            if (!Number.isInteger(target) || target < 0 || target >= count) {
                throw new RangeError("Callback argument position exceeds the native signature");
            }

            if (reserved.has(target)) {
                throw new TypeError("Callback argument positions overlap");
            }

            reserved.set(target, source++);
        }
    }

    const argOrder = [...sequential];

    for (const [target, source] of [...reserved].toSorted(([left], [right]) => left - right)) {
        argOrder.splice(target, 0, source);
    }

    const layout: CallLayout = { argOrder };

    if (canThrow) {
        layout.errorIndex = descriptors.length - 1;
    }

    const completionIndex = descriptors.findIndex(isCompletionCallback);

    if (completionIndex !== -1) {
        layout.completionIndex = completionIndex;
    }

    if (fixedArgCount !== undefined) {
        layout.fixedArgCount = descriptors
            .slice(0, fixedArgCount)
            .reduce((total, descriptor) => total + argumentCount(descriptor), 0);

        const fixedCount = layout.fixedArgCount;

        if (argOrder.some((source, target) => source < fixedCount !== target < fixedCount)) {
            throw new TypeError("Callback argument positions cannot cross the fixed/variadic boundary");
        }
    }

    return layout;
};

export { callLayout };
