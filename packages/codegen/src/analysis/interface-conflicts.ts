import type { GirClass } from "../gir/class.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { GirParameter } from "../gir/parameter.js";
import type { ModuleContext } from "../writer/context.js";
import { ancestorChain, isSubtype, type ResolvedAncestor, supertypes } from "../gir/ancestry.js";
import {
    type InstanceScope,
    instanceScope,
    isEmittableCallable,
    renderInstanceMethodReturnType,
} from "../store/gi/callables.js";
import { memberName } from "../store/gi/method.js";
import { protectedChainSlotKeys, type VfuncCallable, vfuncCallables, vfuncMemberNames } from "../store/gi/vtable.js";
import { comparisonContextFor } from "../writer/comparison-context.js";
import { canTakeInheritedName, collectInheritedMethods } from "./inheritance.js";
import { inputParameters } from "./param-structure.js";
import { typeKey } from "./type-key.js";

type Member = { callable: GirFunction } & ({ scope: InstanceScope } | { returnType: string });
type MemberTable = Map<string, Member>;

type ClaimedMembers = {
    inherited: MemberTable;
    interfaces: MemberTable;
};

type InterfaceConflictOptions = {
    context: ModuleContext;
    klass: GirClass;
    iface: GirClass;
    ifaceNamespace: string;
};

type CallableKeys = {
    inputs: string[];
    output: string;
};

type CallableKeyPair = {
    own: CallableKeys;
    other: CallableKeys;
};

const CHAINABLE_SIGNAL_MEMBERS = ["off", "on", "once"];
const SYNTHETIC_SIGNAL_MEMBERS = new Set(["connect", "disconnect", "emit", ...CHAINABLE_SIGNAL_MEMBERS]);

const valueKey = (library: Library, value: GirParameter): string =>
    `${typeKey(library, value.type)}${value.nullable ? " | null" : ""}`;

const callableKeys = (context: ModuleContext, member: Member): CallableKeys => ({
    inputs: inputParameters(context.library, member.callable).map(
        ({ parameter }) => `${valueKey(context.library, parameter)}${parameter.optional ? " | undefined" : ""}`,
    ),
    output:
        "returnType" in member
            ? member.returnType
            : renderInstanceMethodReturnType(comparisonContextFor(context), member.callable, member.scope),
});

const areKeysEqual = (left: string[], right: string[]): boolean =>
    left.length === right.length && left.every((key, index) => key === right[index]);

const callableKeyPair = (context: ModuleContext, own: Member, other: Member): CallableKeyPair => ({
    own: callableKeys(context, own),
    other: callableKeys(context, other),
});

const areCallablesIdentical = (context: ModuleContext, own: Member, other: Member): boolean => {
    const keys = callableKeyPair(context, own, other);

    return areKeysEqual(keys.own.inputs, keys.other.inputs) && keys.own.output === keys.other.output;
};

const hasOnlyInputs = ({ callable }: Member): boolean =>
    callable.parameters.every((parameter) => parameter.direction === "in");

const narrowsReturn = (context: ModuleContext, own: Member, other: Member): boolean => {
    const { returnValue } = own.callable;
    const base = other.callable.returnValue;

    return (
        (base.nullable || !returnValue.nullable) &&
        isSubtype(context.library, returnValue.type, base.type) &&
        [own, other].every(hasOnlyInputs)
    );
};

const areCallablesAssignable = (context: ModuleContext, own: Member, other: Member): boolean => {
    const keys = callableKeyPair(context, own, other);

    if (keys.own.inputs.length > keys.other.inputs.length) {
        return false;
    }

    if (keys.own.inputs.some((key, index) => key !== keys.other.inputs[index])) {
        return false;
    }

    return keys.other.output === "void" || keys.own.output === keys.other.output || narrowsReturn(context, own, other);
};

const collectMethods = (context: ModuleContext, klass: GirClass, members: MemberTable): void => {
    const scope = instanceScope(klass.name, klass);

    for (const method of klass.methods) {
        const name = memberName(method.name);

        if (isEmittableCallable(context, method) && !members.has(name)) {
            members.set(name, { callable: method, scope });
        }
    }
};

const claimInheritedVfuncs = (context: ModuleContext, iface: ResolvedAncestor, inherited: MemberTable): void => {
    for (const [name, member] of vfuncCallables(comparisonContextFor(context), iface.namespaceName, iface.klass)) {
        const owned = inherited.get(name);

        if (owned === undefined || areCallablesAssignable(context, member, owned)) {
            inherited.set(name, member);
        }
    }
};

const inheritedMembers = (context: ModuleContext, klass: GirClass): ClaimedMembers => {
    const inherited: MemberTable = new Map();
    collectMethods(context, klass, inherited);

    for (const [name, member] of collectInheritedMethods(context, klass)) {
        if (!inherited.has(name)) {
            inherited.set(name, { callable: member.method, returnType: member.returnType });
        }
    }

    const [, parent] = ancestorChain(context.library, klass, context.namespace.name);

    for (const base of parent === undefined ? [] : supertypes(context.library, parent)) {
        if (base.klass.isInterface) {
            claimInheritedVfuncs(context, base, inherited);
        }
    }

    return { inherited, interfaces: new Map() };
};

const interfaceVfuncs = ({ context, iface, ifaceNamespace }: InterfaceConflictOptions): Map<string, VfuncCallable> => {
    const source = { klass: iface, namespaceName: ifaceNamespace };
    const scratch = comparisonContextFor(context);
    const vfuncs: Map<string, VfuncCallable> = new Map();

    for (const { klass, namespaceName } of [source, ...supertypes(context.library, source)]) {
        for (const [name, vfunc] of klass.isInterface ? vfuncCallables(scratch, namespaceName, klass) : []) {
            if (!vfuncs.has(name)) {
                vfuncs.set(name, vfunc);
            }
        }
    }

    return vfuncs;
};

const interfaceMembers = (options: InterfaceConflictOptions): MemberTable => {
    const { context, iface, ifaceNamespace } = options;
    const members: MemberTable = new Map();
    collectMethods(context, iface, members);

    for (const { klass } of supertypes(context.library, { klass: iface, namespaceName: ifaceNamespace })) {
        collectMethods(context, klass, members);
    }

    return new Map([...members, ...interfaceVfuncs(options)]);
};

const claimInterfaceMembers = (options: InterfaceConflictOptions, claimed: ClaimedMembers): void => {
    for (const [key, callable] of interfaceMembers(options)) {
        if (!claimed.interfaces.has(key)) {
            claimed.interfaces.set(key, callable);
        }
    }
};

const isConflictingMember = (context: ModuleContext, claimed: ClaimedMembers, entry: [string, Member]): boolean => {
    const [name, method] = entry;
    const owned = claimed.inherited.get(name);

    if (owned !== undefined) {
        return !areCallablesIdentical(context, owned, method);
    }

    const sibling = claimed.interfaces.get(name);

    return sibling !== undefined && !areCallablesIdentical(context, sibling, method);
};

const conflictingMemberNames = (options: InterfaceConflictOptions, claimed: ClaimedMembers): string[] =>
    [...interfaceMembers(options)]
        .filter((entry) => isConflictingMember(options.context, claimed, entry))
        .map(([name]) => name);

/** Signatures of the virtual functions whose result the interface narrows from the one the class already inherits. */
const claimNarrowedVfuncs = (options: InterfaceConflictOptions, claimed: ClaimedMembers): Map<string, string> => {
    const narrowed: Map<string, string> = new Map();

    for (const [name, vfunc] of interfaceVfuncs(options)) {
        const owned = claimed.inherited.get(name) ?? claimed.interfaces.get(name);

        if (owned !== undefined && narrowsReturn(options.context, vfunc, owned)) {
            narrowed.set(name, vfunc.renderSignature(options.context));
            claimed.inherited.set(name, vfunc);
        }
    }

    return narrowed;
};

const protectedVfuncNames = (options: InterfaceConflictOptions): string[] => {
    const { context, klass, iface, ifaceNamespace } = options;
    const protectedKeys = protectedChainSlotKeys(context, klass);

    return vfuncMemberNames(context, ifaceNamespace, iface).filter((key) => protectedKeys.has(key));
};

const precedentInterfaceMethods = (options: InterfaceConflictOptions, claimed: ClaimedMembers): GirFunction[] => {
    const { context, klass, iface } = options;

    if (!context.library.future.v3InterfaceMethodPrecedence) {
        return [];
    }

    const own = new Set(
        klass.methods.filter((method) => isEmittableCallable(context, method)).map((method) => memberName(method.name)),
    );

    return iface.methods.filter((method) => {
        const name = memberName(method.name);

        return (
            isEmittableCallable(context, method) &&
            canTakeInheritedName(method) &&
            claimed.inherited.has(name) &&
            !own.has(name) &&
            !claimed.interfaces.has(name)
        );
    });
};

const interfaceConflicts = (options: InterfaceConflictOptions, claimed: ClaimedMembers): string[] => {
    const names = [...conflictingMemberNames(options, claimed), ...protectedVfuncNames(options)];

    return names.length === 0 ? names : [...new Set([...names, ...CHAINABLE_SIGNAL_MEMBERS])];
};

const supertypeMembers = (context: ModuleContext, base: ResolvedAncestor): MemberTable => {
    const members: MemberTable = new Map();
    collectMethods(context, base.klass, members);

    for (const { klass } of supertypes(context.library, base)) {
        collectMethods(context, klass, members);
    }

    return members;
};

const isPrerequisiteConflict = (context: ModuleContext, inherited: MemberTable, entry: [string, Member]): boolean => {
    const [name, method] = entry;
    const owned = inherited.get(name);

    return (
        SYNTHETIC_SIGNAL_MEMBERS.has(name) || (owned !== undefined && !areCallablesAssignable(context, method, owned))
    );
};

const prerequisiteConflicts = (context: ModuleContext, iface: GirClass, base: ResolvedAncestor): string[] => {
    const members: MemberTable = new Map();
    collectMethods(context, iface, members);
    const inherited = supertypeMembers(context, base);

    return [...members].filter((entry) => isPrerequisiteConflict(context, inherited, entry)).map(([name]) => name);
};

const omittedKeys = (omissions: string[]): string =>
    [...new Set(omissions)].map((name) => JSON.stringify(name)).join(" | ");

const omittedTypeRef = (typeRef: string, omissions: string[]): string =>
    omissions.length === 0 ? typeRef : `Omit<${typeRef}, ${omittedKeys(omissions)}>`;

export {
    type ClaimedMembers,
    claimInterfaceMembers,
    claimNarrowedVfuncs,
    inheritedMembers,
    interfaceConflicts,
    omittedKeys,
    omittedTypeRef,
    precedentInterfaceMethods,
    prerequisiteConflicts,
};
