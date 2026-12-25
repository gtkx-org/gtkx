import { type AnyClass, getParentClass, walkClassChain } from "@gtkx/utils";
import type { Arg } from "./arg.js";
import type { Descriptor } from "./descriptor-types.js";
import { isCallerAllocatedOut } from "./callback.js";
import { foldedOutputLengthIndices } from "./folded-lengths.js";
import { getInterfaceVfuncRegistry, getVfuncRegistry, type VfuncDescriptor } from "./registry.js";

/** Matches the name of a method that implements or calls a virtual function. */
const VFUNC_METHOD_PATTERN: RegExp = /^vfunc[A-Z0-9]/;

function findClassVfuncDescriptor(klass: AnyClass, methodName: string): VfuncDescriptor | null {
    return walkClassChain(getParentClass(klass), (cls) => getVfuncRegistry(cls)?.[methodName]) ?? null;
}

function findInterfaceVfuncDescriptor(interfaceGtype: bigint, methodName: string): VfuncDescriptor | undefined {
    return getInterfaceVfuncRegistry(interfaceGtype)?.[methodName];
}

function vfuncArg(descriptor: Descriptor, isFoldedLength: boolean): Arg {
    if (descriptor.kind === "ref") {
        return {
            type: descriptor.innerDescriptor,
            direction: descriptor.inout === true ? "inout" : "out",
            isConsumed: isFoldedLength,
        };
    }

    if (isCallerAllocatedOut(descriptor)) {
        return { type: descriptor, direction: "out", isCallerAllocated: true };
    }

    return { type: descriptor };
}

/**
 * The arguments of a virtual function's call, with the instance, unless the slot takes none, first. The instance and
 * the arguments the descriptor requires are required.
 */
function vfuncArgs(descriptor: VfuncDescriptor): Arg[] {
    const lengths = foldedOutputLengthIndices(descriptor);

    return descriptor.argDescriptors.map((argDescriptor, index) => ({
        ...vfuncArg(argDescriptor, lengths.has(index)),
        isRequired:
            (index === 0 && descriptor.hasInstanceArg !== false) || descriptor.requiredArgs?.includes(index) === true,
    }));
}

export { findClassVfuncDescriptor, findInterfaceVfuncDescriptor, VFUNC_METHOD_PATTERN, vfuncArgs };
