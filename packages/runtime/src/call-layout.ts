import type { Descriptor } from "./descriptor-types.js";
import type { CallLayout } from "./native.js";

type NativeArg = { isPresent: boolean; position: number | undefined };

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

const nativeArgCount = (descriptors: Descriptor[]): number =>
    descriptors.reduce((total, descriptor) => total + argumentCount(descriptor), 0);

const nativeArgs = (descriptor: Descriptor): NativeArg[] => {
    const own: NativeArg = { isPresent: true, position: undefined };

    return descriptor.kind === "callback"
        ? [
              own,
              { isPresent: descriptor.hasUserData === true, position: descriptor.userDataArgIndex },
              { isPresent: descriptor.hasDestroy === true, position: descriptor.destroyArgIndex },
          ]
        : [own];
};

const assertFreePosition = (position: number, count: number, reserved: ReadonlyMap<number, number>): void => {
    if (!Number.isInteger(position) || position < 0 || position >= count) {
        throw new RangeError("Callback argument position exceeds the native signature");
    }

    if (reserved.has(position)) {
        throw new TypeError("Callback argument positions overlap");
    }
};

const argumentOrder = (descriptors: Descriptor[]): number[] => {
    const count = nativeArgCount(descriptors);
    const reserved = new Map<number, number>();
    const argOrder: number[] = [];
    let source = 0;

    for (const { isPresent, position } of descriptors.flatMap(nativeArgs)) {
        if (!isPresent) {
            if (position !== undefined) {
                throw new TypeError("A callback position requires its matching argument");
            }

            continue;
        }

        if (position === undefined) {
            argOrder.push(source++);
            continue;
        }

        assertFreePosition(position, count, reserved);
        reserved.set(position, source++);
    }

    for (const [position, reservedSource] of [...reserved].toSorted(([left], [right]) => left - right)) {
        argOrder.splice(position, 0, reservedSource);
    }

    return argOrder;
};

const callLayout = (descriptors: Descriptor[], fixedArgCount?: number, canThrow = false): CallLayout => {
    if (
        fixedArgCount !== undefined &&
        (!Number.isInteger(fixedArgCount) || fixedArgCount < 0 || fixedArgCount > descriptors.length)
    ) {
        throw new RangeError("fixedArgCount must be an argument descriptor count");
    }

    const argOrder = argumentOrder(descriptors);
    const layout: CallLayout = { argOrder };

    if (canThrow) {
        layout.errorIndex = descriptors.length - 1;
    }

    const completionIndex = descriptors.findIndex(isCompletionCallback);

    if (completionIndex !== -1) {
        layout.completionIndex = completionIndex;
    }

    if (fixedArgCount !== undefined) {
        const fixedCount = nativeArgCount(descriptors.slice(0, fixedArgCount));
        layout.fixedArgCount = fixedCount;

        if (argOrder.some((source, target) => source < fixedCount !== target < fixedCount)) {
            throw new TypeError("Callback argument positions cannot cross the fixed/variadic boundary");
        }
    }

    return layout;
};

export { callLayout };
