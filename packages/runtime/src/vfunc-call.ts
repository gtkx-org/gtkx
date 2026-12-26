import type { AnyClass } from "@gtkx/utils";
import { bindVfunc, type BindVfuncOptions } from "./native.js";
import { type Arg, argumentRejection, requiresInputArg } from "./arg.js";
import { type CallPlan, compileCallPlan } from "./call.js";
import { asyncVfuncInvoker } from "./async-vfunc.js";
import { callLayout } from "./call-layout.js";
import type { Descriptor } from "./descriptor-types.js";
import { buildNativeArgTypes, fromNativeCallable, nullReturnRejection } from "./fn.js";
import { foldedInputLengthIndices } from "./folded-lengths.js";
import {
    getClassType,
    getInterfaceVfuncRegistry,
    getVfuncRegistry,
    resolveWrapperType,
    type VfuncDescriptor,
} from "./registry.js";
import { TYPE_INVALID, typeInterfaces, typeIsA, typeParent } from "./type.js";
import { instanceClassName } from "./value-description.js";
import { type RefSeeds, seedsFor } from "./vfunc-seeds.js";
import { findClassVfuncDescriptor, findInterfaceVfuncDescriptor, vfuncArgs } from "./vfunc.js";

type Invoker = (instance: object, inputs: unknown[]) => unknown;
type InvokerCache = WeakMap<AnyClass, Map<string, Invoker>>;
type ResolvedSlot = { descriptor: VfuncDescriptor; interfaceType?: bigint };
type VtableOwner = Pick<BindVfuncOptions, "vtableType" | "interfaceType">;

const NO_BASELINE = -1;

const SEEDED_SLOTS: Record<string, RefSeeds> = {
    "LayoutManagerClass.measure": new Map([
        [6, NO_BASELINE],
        [7, NO_BASELINE],
    ]),
    "WidgetClass.measure": new Map([
        [5, NO_BASELINE],
        [6, NO_BASELINE],
    ]),
};

const parentInvokers: InvokerCache = new WeakMap();
const vfuncInvokers: InvokerCache = new WeakMap();

const vtableOwner = (vtableType: bigint, { interfaceType }: ResolvedSlot): VtableOwner =>
    interfaceType === undefined ? { vtableType } : { vtableType, interfaceType };

function vfuncInputs(args: Arg[], descriptor: VfuncDescriptor): Arg[] {
    const counts = foldedInputLengthIndices(descriptor);

    return args
        .filter((arg, index) => requiresInputArg(arg) && !counts.has(index))
        .slice(descriptor.hasInstanceArg === false ? 0 : 1);
}

function bindOptionsFor(
    slot: ResolvedSlot,
    vtable: VtableOwner,
    argDescriptors: Descriptor[],
    plans: CallPlan,
    label: string,
): BindVfuncOptions {
    const { descriptor } = slot;

    const options: BindVfuncOptions = {
        ...vtable,
        byteOffset: descriptor.byteOffset,
        label,
        argDescriptors: plans.args.map((argument) => argument.compiled),
        returnDescriptor: plans.returns.compiled,
        layout: callLayout(argDescriptors, undefined, descriptor.canThrow),
    };

    if (descriptor.vtableSize !== undefined) {
        options.vtableSize = descriptor.vtableSize;
    }

    return options;
}

function buildInvoker(slot: ResolvedSlot, vtable: VtableOwner, caller: string): Invoker {
    const start = buildSlotInvoker(slot, vtable, caller);
    const pair = slot.descriptor.async;

    return pair === undefined
        ? start
        : asyncVfuncInvoker(start, buildSlotInvoker({ ...slot, descriptor: pair.finish }, vtable, caller), pair);
}

function buildSlotInvoker(slot: ResolvedSlot, vtable: VtableOwner, caller: string): Invoker {
    const { descriptor } = slot;

    if (descriptor.canCall === false) {
        throw new Error(`${caller}: ${descriptor.className}.${descriptor.vfuncName} cannot be called`);
    }

    const args = vfuncArgs(descriptor);
    const canThrow = descriptor.canThrow === true;
    const argDescriptors = buildNativeArgTypes(args, canThrow);
    const plans = compileCallPlan(argDescriptors, descriptor.returnDescriptor);
    const label = `${descriptor.className}.${descriptor.vfuncName}`;
    const inputCount = vfuncInputs(args, descriptor).length;
    let pendingSeeds: RefSeeds | undefined;

    const takeRefSeeds = (): RefSeeds | undefined => {
        const seeds = pendingSeeds;
        pendingSeeds = undefined;

        return seeds;
    };

    const shaped = fromNativeCallable(
        bindVfunc(bindOptionsFor(slot, vtable, argDescriptors, plans, label)),
        {
            args,
            returns: descriptor.returnDescriptor,
            canThrow,
        },
        plans,
        takeRefSeeds,
        argumentRejection(label, args, invoke),
        nullReturnRejection(label, invoke),
    );

    function invoke(instance: object, inputs: unknown[]): unknown {
        if (inputs.length !== inputCount) {
            throw new Error(
                `${caller}: ${label} expects ${String(inputCount)} arguments, ` + `received ${String(inputs.length)}`,
            );
        }

        pendingSeeds = SEEDED_SLOTS[label] ?? seedsFor(descriptor.argDescriptors, instance);

        return descriptor.hasInstanceArg === false ? shaped(...inputs) : shaped(instance, ...inputs);
    }

    return invoke;
}

function cachedInvoker(cache: InvokerCache, owner: AnyClass, key: string, build: () => Invoker): Invoker {
    const byKey = cache.getOrInsertComputed(owner, () => new Map<string, Invoker>());

    return byKey.getOrInsertComputed(key, build);
}

function resolveParentSlot(klass: AnyClass, parentType: bigint, methodName: string): ResolvedSlot | undefined {
    const classDescriptor = findClassVfuncDescriptor(klass, methodName);

    if (classDescriptor) {
        return { descriptor: classDescriptor };
    }

    for (const interfaceType of typeInterfaces(parentType)) {
        const descriptor = findInterfaceVfuncDescriptor(interfaceType, methodName);

        if (descriptor) {
            return { descriptor, interfaceType };
        }
    }

    return undefined;
}

function resolveParentType(klass: AnyClass, methodName: string): bigint {
    const gtype = getClassType(klass);

    if (gtype === TYPE_INVALID) {
        throw new Error(
            `callParent: cannot call '${methodName}' because ${klass.name} was never passed to registerClass`,
        );
    }

    return typeParent(gtype);
}

function buildParentInvoker(klass: AnyClass, methodName: string): Invoker {
    const parentType = resolveParentType(klass, methodName);
    const slot = resolveParentSlot(klass, parentType, methodName);

    if (!slot) {
        throw new Error(`callParent: ${klass.name} inherits no '${methodName}' vtable slot`);
    }

    return buildInvoker(slot, vtableOwner(parentType, slot), "callParent");
}

/**
 * Calls a parent virtual function from an override. Use it where `super` cannot: for a slot with no generated member,
 * such as `vfuncDispose`, and for an interface's slot that TypeScript does not resolve through `super`.
 *
 * Use the lexical class declaring the override as `klass`, not the instance's runtime class,
 * so each override advances exactly one level. Arguments follow the override convention:
 * pure out parameters are omitted and returned instead, with multiple outputs forming a tuple.
 *
 * @param klass Registered class whose override is chaining up.
 * @param methodName Overridden method, such as `vfuncMeasure`.
 * @param instance Instance passed to the override.
 * @param inputs Arguments passed to the override.
 * @throws If `klass` is unregistered, inherits no matching slot, or has an empty parent slot, or if an argument the
 * slot requires is `null`.
 */
function callParent(klass: AnyClass, methodName: string, instance: object, ...inputs: unknown[]): unknown {
    const invoker = cachedInvoker(parentInvokers, klass, methodName, () => buildParentInvoker(klass, methodName));

    return invoker(instance, inputs);
}

function resolveOwnerSlot(owner: AnyClass, key: string): ResolvedSlot {
    const classDescriptor = getVfuncRegistry(owner)?.[key];

    if (classDescriptor !== undefined) {
        return { descriptor: classDescriptor };
    }

    const interfaceType = getClassType(owner);
    const descriptor = getInterfaceVfuncRegistry(interfaceType)?.[key];

    if (descriptor === undefined) {
        throw new Error(`callVfunc: ${owner.name} declares no '${key}' vtable slot`);
    }

    return { descriptor, interfaceType };
}

function resolveVtableOwner(key: string, instance: object, slot: ResolvedSlot): VtableOwner {
    const instanceType = resolveWrapperType(instance);

    if (instanceType === TYPE_INVALID) {
        const name = instanceClassName(instance);
        throw new Error(`callVfunc: cannot call '${key}' because ${name} descends from no registered wrapper class`);
    }

    return slot.interfaceType !== undefined && !typeIsA(instanceType, slot.interfaceType)
        ? { vtableType: slot.interfaceType }
        : vtableOwner(instanceType, slot);
}

/**
 * Calls a virtual-function slot for a generated `vfunc` member.
 *
 * @remarks
 * The slot comes from the nearest generated wrapper in the instance's ancestry, so `super`
 * calls the replaced implementation without re-entering the override. If that wrapper does
 * not implement the interface owning the slot, use the interface's default vtable: a subclass
 * adopted the interface, replacing that default.
 *
 * Arguments follow the override convention. Pure out parameters are omitted and returned
 * instead; multiple outputs form a tuple.
 *
 * @param owner Wrapper class or interface declaring the slot.
 * @param key Generated member name, such as `vfuncMeasure`.
 * @param instance Instance to invoke the slot on.
 * @param inputs Arguments passed to the slot.
 * @throws If the owner declares no matching slot, the instance has no wrapper ancestor,
 * the resolved vtable slot is empty, or an argument the slot requires is `null`.
 */
function callVfunc(owner: AnyClass, key: string, instance: object, inputs: unknown[]): unknown {
    const slot = resolveOwnerSlot(owner, key);
    const vtable = resolveVtableOwner(key, instance, slot);

    const invoker = cachedInvoker(vfuncInvokers, owner, `${key}:${String(vtable.vtableType)}`, () =>
        buildInvoker(slot, vtable, "callVfunc"),
    );

    return invoker(instance, inputs);
}

export { callParent, callVfunc };
