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

/** A class struct slot that the class's library requires and that JavaScript cannot fill. */
type UnfillableSlot = {
    /** Name of the slot's field in the struct. */
    name: string;
    /** Byte offset of the slot within the struct. */
    byteOffset: number;
    /** The methods that together keep the library from calling the slot; empty when nothing does. */
    substitutes: string[];
};

/** Matches the name of a method that implements or calls a virtual function. */
const VFUNC_METHOD_PATTERN: RegExp = /^vfunc[A-Z0-9]/;

/** Types an instance with the slots that keep `registerClass` from accepting any subclass of its class. */
const unfillableSlots: unique symbol = Symbol("gtkx.unfillableSlots");
const unfillableSlotRegistry: WeakMap<AnyClass, UnfillableSlot[]> = new WeakMap();

/** Registers the slots of a library's class that its subclasses have to inherit filled or do without. */
function registerUnfillableSlots(cls: AnyClass, slots: UnfillableSlot[]): void {
    unfillableSlotRegistry.set(cls, slots);
}

const isReplaced = ({ substitutes }: UnfillableSlot, methods: ReadonlyMap<string, unknown>): boolean =>
    substitutes.length > 0 && substitutes.every((methodName) => methods.has(methodName));

/**
 * Refuses a class that would leave a slot empty that its library calls and JavaScript cannot fill.
 *
 * @param klass The class `registerClass` registers.
 * @param parentType The GType it extends. One that `registerClass` registered has passed this check itself.
 * @param methods The methods the class brings, by name.
 */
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

export {
    assertRequiredSlots,
    findClassVfuncDescriptor,
    findInterfaceVfuncDescriptor,
    registerUnfillableSlots,
    unfillableSlots,
    VFUNC_METHOD_PATTERN,
    vfuncArgs,
};
