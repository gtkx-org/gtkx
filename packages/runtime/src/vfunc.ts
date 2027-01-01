import { type AnyClass, getParentClass, walkClassChain } from "@gtkx/utils";
import type { Arg } from "./arg.js";
import type { Descriptor } from "./descriptor-types.js";
import { isCallerAllocatedOut } from "./callback.js";
import { biguint64T } from "./descriptors.js";
import { readPointerField } from "./field.js";
import { foldedOutputLengthIndices } from "./folded-lengths.js";
import { getTypeClass } from "./native.js";
import { getInterfaceVfuncRegistry, getVfuncRegistry, isDerivedType, type VfuncDescriptor } from "./registry.js";
import { typeName } from "./type.js";

type UnfillableSlot = {
    name: string;
    byteOffset: number;
    substitutes: string[];
};

const VFUNC_METHOD_PATTERN: RegExp = /^vfunc[A-Z0-9]/;
const unfillableSlots: unique symbol = Symbol("gtkx.unfillableSlots");
const unfillableSlotRegistry: WeakMap<AnyClass, UnfillableSlot[]> = new WeakMap();

function registerUnfillableSlots(cls: AnyClass, slots: UnfillableSlot[]): void {
    unfillableSlotRegistry.set(cls, slots);
}

const isReplaced = ({ substitutes }: UnfillableSlot, methods: ReadonlyMap<string, unknown>): boolean =>
    substitutes.length > 0 && substitutes.every((methodName) => methods.has(methodName));

function assertRequiredSlots(klass: AnyClass, parentType: bigint, methods: ReadonlyMap<string, unknown>): void {
    if (isDerivedType(parentType)) {
        return;
    }

    const missing = walkClassChain(getParentClass(klass), (cls) =>
        unfillableSlotRegistry
            .get(cls)
            ?.find(
                (slot) =>
                    !isReplaced(slot, methods) &&
                    readPointerField(getTypeClass(parentType), biguint64T, slot.byteOffset) === 0n,
            ),
    );

    if (missing !== undefined) {
        const remedy =
            missing.substitutes.length === 0 ? "" : `; implement ${missing.substitutes.join(" and ")} instead`;

        throw new TypeError(
            `registerClass: ${klass.name} cannot extend ${String(typeName(parentType))}, which requires the virtual ` +
                `function '${missing.name}' that JavaScript cannot implement${remedy}`,
        );
    }
}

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

function vfuncArgs(descriptor: VfuncDescriptor): Arg[] {
    const lengths = foldedOutputLengthIndices(descriptor);

    return descriptor.argDescriptors.map((argDescriptor, index) => ({
        ...vfuncArg(argDescriptor, lengths.has(index)),
        isRequired:
            (index === 0 && descriptor.hasInstanceArg !== false) || descriptor.requiredArgs?.includes(index) === true,
        isHidden: descriptor.hiddenArgs?.includes(index) === true,
    }));
}

export {
    assertRequiredSlots,
    findClassVfuncDescriptor,
    findInterfaceVfuncDescriptor,
    registerUnfillableSlots,
    unfillableSlots,
    VFUNC_METHOD_PATTERN,
    vfuncArgs,
};
