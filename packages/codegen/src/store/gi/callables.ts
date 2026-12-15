import { uniqBy } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { ModuleContext } from "../../writer/context.js";
import type { JsDocSpec } from "../../writer/doc.js";
import { hasUnmarshalableParam } from "../../analysis/param-capability.js";
import { takesUnobtainableArgument } from "../../analysis/record-admission.js";
import { getSharedLibrary } from "../../gir/namespace.js";
import { renderBlock } from "../../writer/emit.js";
import { matchAsyncFinish } from "./async.js";
import { callableDoc, callableNote, callableSpec } from "./callable-doc.js";
import { nativeBindingName, renderFnExpression } from "./function.js";
import { gtypeMemberDeclaration } from "./gtype-binding.js";
import {
    finishCallExpression,
    memberName,
    methodExportName,
    renderMethodBody,
    renderMethodReturnType,
    renderMethodSignature,
    READY_CALLBACK_DEPRECATION,
    renderPromisifiedDefinition,
    renderPromisifiedSignature,
    resultClassTypeParameters,
} from "./method.js";
import {
    importRuntimeOverride,
    renderRuntimeOverride,
    type RuntimeOverride,
    runtimeOverrideFor,
    runtimeOverrideParamDocs,
    runtimeOverrideRenames,
} from "./runtime-override.js";

type Callables = {
    constructors: GirFunction[];
    functions: GirFunction[];
    methods: GirFunction[];
};

type InstanceScope = {
    ownerName: string;
    methodByName: Map<string, GirFunction>;
    statics: GirFunction[];
};

type CallableMemberOptions = {
    resolveName: (callable: GirFunction) => string | undefined;
    isStatic: boolean;
    returnTypeOverride?: string | undefined;
    canUseRuntimeOverride?: boolean;
};

type StaticEntryOptions = {
    resolveName: (callable: GirFunction) => string | undefined;
    ownerName: string;
    returnTypeOverride?: string | undefined;
};

type ResolvedInstanceMember = {
    name: string;
    finishFn: GirFunction | undefined;
};

type StaticMember = {
    callable: GirFunction;
    name: string;
};

type MemberSignature = Pick<RuntimeOverride, "signature" | "returnType" | "generics"> & {
    callbackSignature?: string | undefined;
};

type MemberSignatureOptions = {
    finishFn: GirFunction | undefined;
    returnTypeOverride?: string | undefined;
};

type InstanceMemberRenderer = (
    context: ModuleContext,
    callable: GirFunction,
    scope: InstanceScope,
    nameOverride?: string,
) => string | undefined;

type PlainTypeMembersOptions = {
    context: ModuleContext;
    className: string;
    callables: Callables;
    hasGtype: boolean;
};

const NEWV_GUARD = [
    "if (!Array.isArray(parameters)) {",
    '    if (typeof this !== "function") {',
    '        throw new TypeError("GObject.Object.newv must be called on a class, " +',
    '            "as GObject.Object.newv(objectType, parameters)");',
    "    }",
    "    throw new TypeError(",
    '        globalThis.Object.hasOwn(this, "new")',
    "            ? `Use ${this.name}.new(...)`",
    "            : `${this.name}.newv(objectType, parameters) takes an array of GObject.Parameter; ` +",
    "                `construct with new ${this.name}(...) or the factory of the class you need instead`,",
    "    );",
    "}",
].join("\n");

const RUNTIME_OWNED_LIFETIME_METHODS: Set<string> = new Set([
    "force_floating",
    "free",
    "ref",
    "ref_sink",
    "take_ref",
    "unref",
]);
const RUNTIME_OWNED_LIFETIME_SYMBOLS: Set<string> = new Set(["g_closure_sink", "g_param_spec_sink"]);

const renderInstanceMethodSignature: InstanceMemberRenderer = instanceMemberRenderer(
    (context, callable, { name, finishFn }) =>
        `${memberDoc(context, callable, finishFn)}${memberSignatureText(context, callable, name, { finishFn })};`,
);

const renderShadowingInstanceMethodSignature: InstanceMemberRenderer = instanceMemberRenderer(
    (context, callable, { name, finishFn }) =>
        `${memberDoc(context, callable, finishFn)}${memberSignatureText(context, callable, name, { finishFn })};\n` +
        `${name}(this: never, ...args: never[]): any;`,
);

const renderClassInstanceMember: InstanceMemberRenderer = instanceMemberRenderer(
    (context, callable, { name, finishFn }, scope) =>
        finishFn === undefined
            ? renderInstanceMethod(context, callable, name)
            : renderPromisifiedCallable(context, callable, finishFn, {
                  name,
                  isStatic: false,
                  ownerName: scope.ownerName,
              }),
);

const renderShadowingClassInstanceMember: InstanceMemberRenderer = instanceMemberRenderer(
    (context, callable, { name, finishFn }, scope) => {
        const implementation = renderClassInstanceMember(context, callable, scope, name);

        if (implementation === undefined) {
            return undefined;
        }

        const signature = memberSignatureText(context, callable, name, { finishFn });

        return `${memberDoc(context, callable, finishFn)}${signature};\n${name}(this: never, ...args: never[]): any;\n${implementation}`;
    },
);

const memberDoc = (context: ModuleContext, callable: GirFunction, finishFn: GirFunction | undefined): string =>
    callableDoc(context, callable, { finishFn });

const instanceMemberSpec = (context: ModuleContext, callable: GirFunction, scope: InstanceScope): JsDocSpec =>
    callableSpec(context, callable, { finishFn: matchFinishFunction(context, callable, scope) });

const instanceMemberNote = (context: ModuleContext, callable: GirFunction, scope: InstanceScope): string | undefined =>
    callableNote(context, callable, matchFinishFunction(context, callable, scope));

const instanceScope = (ownerName: string, callables: Callables): InstanceScope => ({
    ownerName,
    methodByName: indexMethodsByName(callables.methods),
    statics: [...callables.constructors, ...callables.functions],
});

const dedupeCallables = (callables: GirFunction[]): GirFunction[] =>
    uniqBy(
        callables.filter(
            (callable): callable is GirFunction & { cIdentifier: string } => callable.cIdentifier !== undefined,
        ),
        (callable) => callable.cIdentifier,
    );

/** The C identifier of a callable of the module's own namespace that the module binds, and so declares and calls. */
const getEmittableCIdentifier = (context: ModuleContext, callable: GirFunction): string | undefined =>
    isEmittableCallable(context, callable) && getSharedLibrary(context.namespace) !== undefined
        ? callable.cIdentifier
        : undefined;

const renderBinding = (
    context: ModuleContext,
    callable: GirFunction,
): { text: string; cIdentifier: string } | undefined => {
    const cIdentifier = getEmittableCIdentifier(context, callable);

    if (cIdentifier === undefined || runtimeOverrideFor(callable) !== undefined) {
        return undefined;
    }

    const expression = renderFnExpression(context, callable);

    if (expression === undefined) {
        return undefined;
    }

    return { text: `const ${nativeBindingName(cIdentifier)} = ${expression};`, cIdentifier };
};

const generateBindings = (context: ModuleContext, callables: Callables): void => {
    const all = [...callables.constructors, ...callables.functions, ...callables.methods];

    for (const callable of all) {
        const binding = renderBinding(context, callable);

        if (binding !== undefined) {
            context.module.appendBinding(binding.text, binding.cIdentifier);
        }
    }
};

const resolveCallableMember = (
    context: ModuleContext,
    callable: GirFunction,
    resolveName: (callable: GirFunction) => string | undefined,
): { cIdentifier: string; name: string } | undefined => {
    const cIdentifier = getEmittableCIdentifier(context, callable);

    if (cIdentifier === undefined) {
        return undefined;
    }

    const name = resolveName(callable);

    if (name === undefined || !isEmittableMemberName(name)) {
        return undefined;
    }

    return { cIdentifier, name };
};

const runtimeOverrideMember = (
    context: ModuleContext,
    callable: GirFunction,
    name: string,
    doc: string,
    canUseRuntimeOverride: boolean | undefined,
): string | undefined => {
    if (canUseRuntimeOverride !== true) {
        return undefined;
    }

    const override = renderRuntimeOverride(context, callable, name);

    return override === undefined ? undefined : `${doc}${override}`;
};

const renderCallableMember = (
    context: ModuleContext,
    callable: GirFunction,
    options: CallableMemberOptions,
): string | undefined => {
    const resolved = resolveCallableMember(context, callable, options.resolveName);

    if (resolved === undefined) {
        return undefined;
    }

    const { cIdentifier, name } = resolved;
    const canUseRuntimeOverride = options.canUseRuntimeOverride === true;
    const renames = canUseRuntimeOverride ? runtimeOverrideRenames(callable) : undefined;
    const paramDocs = canUseRuntimeOverride ? runtimeOverrideParamDocs(callable) : undefined;
    const doc = callableDoc(context, callable, { renames, paramDocs });
    const override = runtimeOverrideMember(context, callable, name, doc, options.canUseRuntimeOverride);

    if (override !== undefined) {
        return override;
    }

    const signature = renderMethodSignature(context, callable);
    const returnType = options.returnTypeOverride ?? renderMethodReturnType(context, callable);

    const methodBody = renderMethodBody(context, callable, {
        bindingExpression: nativeBindingName(cIdentifier),
        returnTypeOverride: options.returnTypeOverride,
    });
    const body = cIdentifier === "g_object_newv" ? `${NEWV_GUARD}\n${methodBody}` : methodBody;

    const prefix = options.isStatic ? "static " : "";
    const header = `${prefix}${name}${resultClassTypeParameters(context, callable)}(${signature}): ${returnType}`;

    return `${doc}${renderBlock(header, body)}`;
};

const constructorReturnOverride = (
    context: ModuleContext,
    callable: GirFunction,
    override: string | undefined,
): string | undefined => {
    if (override === undefined) {
        return undefined;
    }

    return renderMethodReturnType(context, callable, {
        primaryTypeOverride: context.qualifyType(context.namespace.name, override),
    });
};

const renderStaticEntry = (
    context: ModuleContext,
    callable: GirFunction,
    siblings: GirFunction[],
    options: StaticEntryOptions,
): string | undefined => {
    const finishFn = matchStaticFinishFunction(context, callable, siblings);

    if (finishFn !== undefined) {
        const name = options.resolveName(callable);

        if (name === undefined || !isEmittableMemberName(name)) {
            return undefined;
        }

        return renderPromisifiedCallable(context, callable, finishFn, {
            name,
            isStatic: true,
            ownerName: options.ownerName,
        });
    }

    return renderCallableMember(context, callable, {
        resolveName: options.resolveName,
        isStatic: true,
        returnTypeOverride: constructorReturnOverride(context, callable, options.returnTypeOverride),
    });
};

const renderInstanceMethod = (
    context: ModuleContext,
    callable: GirFunction,
    nameOverride?: string,
): string | undefined =>
    renderCallableMember(context, callable, {
        resolveName: (member) => nameOverride ?? methodExportName(member),
        isStatic: false,
        canUseRuntimeOverride: true,
    });

const isEmittableMemberName = (name: string): boolean => name !== "constructor" && name.length > 0;

const resolveInstanceMember = (
    context: ModuleContext,
    callable: GirFunction,
    scope: InstanceScope,
    nameOverride?: string,
): ResolvedInstanceMember | undefined => {
    if (getEmittableCIdentifier(context, callable) === undefined) {
        return undefined;
    }

    const name = nameOverride ?? methodExportName(callable);

    if (!isEmittableMemberName(name)) {
        return undefined;
    }

    const finishFn = matchFinishFunction(context, callable, scope);

    if (finishFn !== undefined && !isEmittableCallable(context, finishFn)) {
        return undefined;
    }

    return { name, finishFn };
};

function instanceMemberRenderer(
    render: (
        context: ModuleContext,
        callable: GirFunction,
        member: ResolvedInstanceMember,
        scope: InstanceScope,
    ) => string | undefined,
): InstanceMemberRenderer {
    return (context, callable, scope, nameOverride) => {
        const member = resolveInstanceMember(context, callable, scope, nameOverride);

        return member === undefined ? undefined : render(context, callable, member, scope);
    };
}

const memberSignature = (
    context: ModuleContext,
    callable: GirFunction,
    options: MemberSignatureOptions,
): MemberSignature => {
    const override = importRuntimeOverride(context, callable);

    if (override !== undefined) {
        return override;
    }

    const promisified =
        options.finishFn === undefined ? undefined : renderPromisifiedSignature(context, callable, options.finishFn);

    const signature = promisified?.signature ?? renderMethodSignature(context, callable);

    const returnType =
        promisified?.returnType ?? options.returnTypeOverride ?? renderMethodReturnType(context, callable);

    return {
        signature,
        returnType,
        generics: resultClassTypeParameters(context, callable, options.finishFn),
        callbackSignature: promisified?.callbackSignature,
    };
};

const memberSignatureText = (
    context: ModuleContext,
    callable: GirFunction,
    name: string,
    options: MemberSignatureOptions,
): string => {
    const { signature, returnType, generics = "", callbackSignature } = memberSignature(context, callable, options);
    const text = `${name}${generics}(${signature}): ${returnType}`;

    return callbackSignature === undefined
        ? text
        : `${text};\n${READY_CALLBACK_DEPRECATION}${name}${generics}(${callbackSignature}): void`;
};

const renderInstanceMethodReturnType = (context: ModuleContext, callable: GirFunction, scope: InstanceScope): string =>
    memberSignature(context, callable, { finishFn: matchFinishFunction(context, callable, scope) }).returnType;

const matchFinishFunction = (
    context: ModuleContext,
    callable: GirFunction,
    scope: InstanceScope,
): GirFunction | undefined =>
    matchAsyncFinish(context.library, callable, [...scope.methodByName.values(), ...scope.statics]);

const matchStaticFinishFunction = (
    context: ModuleContext,
    callable: GirFunction,
    siblings: GirFunction[],
): GirFunction | undefined => {
    if (!isEmittableCallable(context, callable)) {
        return undefined;
    }

    const finishFn = matchAsyncFinish(context.library, callable, siblings);

    if (finishFn === undefined || !isEmittableCallable(context, finishFn)) {
        return undefined;
    }

    return finishFn;
};

const renderPromisifiedCallable = (
    context: ModuleContext,
    callable: GirFunction,
    finishFn: GirFunction,
    member: { name: string; isStatic: boolean; ownerName: string },
): string | undefined => {
    const cIdentifier = getEmittableCIdentifier(context, callable);

    if (cIdentifier === undefined) {
        return undefined;
    }

    const prefix = `${member.isStatic ? "static " : ""}${member.name}${resultClassTypeParameters(context, callable, finishFn)}`;
    const definition = renderPromisifiedDefinition(
        context,
        callable,
        { fn: finishFn, expression: finishCallExpression(callable, finishFn, member.ownerName) },
        nativeBindingName(cIdentifier),
        (signature, returnType) => `${prefix}(${signature}): ${returnType}`,
    );

    return `${memberDoc(context, callable, finishFn)}${definition}`;
};

const indexMethodsByName = (methods: GirFunction[]): Map<string, GirFunction> => {
    const map: Map<string, GirFunction> = new Map();

    for (const callable of methods) {
        map.set(callable.name, callable);
    }

    return map;
};

/** Whether GTKX can call a callable, whatever the records and handles it takes. */
const isBindableCallable = (context: ModuleContext, callable: GirFunction): boolean =>
    callable.introspectable &&
    callable.shadowedBy === undefined &&
    callable.cIdentifier !== undefined &&
    !RUNTIME_OWNED_LIFETIME_METHODS.has(callable.name) &&
    !RUNTIME_OWNED_LIFETIME_SYMBOLS.has(callable.cIdentifier) &&
    !hasUnmarshalableParam(context, callable);

const isEmittableCallable = (context: ModuleContext, callable: GirFunction): boolean =>
    isBindableCallable(context, callable) && !takesUnobtainableArgument(context.library, callable);

const constructorMemberName = (girName: string): string | undefined => {
    const camel = memberName(girName);

    return isEmittableMemberName(camel) ? camel : undefined;
};

const renderStaticSignature = (
    context: ModuleContext,
    callable: GirFunction,
    options?: { returnTypeOverride?: string | undefined; siblings?: GirFunction[] | undefined },
): { name: string; signature: string } | undefined => {
    if (!isEmittableCallable(context, callable)) {
        return undefined;
    }

    const name = constructorMemberName(callable.name);

    if (name === undefined) {
        return undefined;
    }

    const finishFn =
        options?.siblings === undefined ? undefined : matchStaticFinishFunction(context, callable, options.siblings);

    return {
        name,
        signature: memberSignatureText(context, callable, name, {
            finishFn,
            returnTypeOverride: constructorReturnOverride(context, callable, options?.returnTypeOverride),
        }),
    };
};

const staticMemberName = (
    context: ModuleContext,
    callable: GirFunction,
    resolveName: (girName: string) => string | undefined,
): string | undefined => {
    if (!isEmittableCallable(context, callable)) {
        return undefined;
    }

    const name = resolveName(callable.name);

    return name !== undefined && isEmittableMemberName(name) ? name : undefined;
};

const collectStaticMembers = (
    context: ModuleContext,
    group: GirFunction[],
    resolveName: (girName: string) => string | undefined,
): StaticMember[] => {
    const members: StaticMember[] = [];

    for (const callable of group) {
        const name = staticMemberName(context, callable, resolveName);

        if (name !== undefined) {
            members.push({ callable, name });
        }
    }

    return members;
};

const staticMembers = (context: ModuleContext, callables: Callables): StaticMember[] => [
    ...collectStaticMembers(context, callables.constructors, memberName),
    ...collectStaticMembers(context, callables.functions, memberName),
];

const collectStaticEntries = (
    context: ModuleContext,
    group: GirFunction[],
    siblings: GirFunction[],
    options: StaticEntryOptions,
): string[] => {
    const blocks: string[] = [];

    for (const callable of group) {
        const block = renderStaticEntry(context, callable, siblings, options);

        if (block !== undefined) {
            blocks.push(block);
        }
    }

    return blocks;
};

const renderStaticHead = (context: ModuleContext, callables: Callables, ownerClassName: string): string[] => {
    const siblings = [...callables.constructors, ...callables.functions];

    return [
        ...collectStaticEntries(context, callables.constructors, siblings, {
            resolveName: (member) => constructorMemberName(member.name),
            ownerName: ownerClassName,
            returnTypeOverride: ownerClassName,
        }),
        ...collectStaticEntries(context, callables.functions, siblings, {
            resolveName: (member) => memberName(member.name),
            ownerName: ownerClassName,
        }),
    ];
};

const renderPlainInstanceMethods = (
    context: ModuleContext,
    methods: GirFunction[],
    claimedNames: Set<string>,
): string[] => {
    const blocks: string[] = [];

    for (const callable of methods) {
        const block = renderInstanceMethod(context, callable);

        if (block === undefined) {
            continue;
        }

        blocks.push(block);
        claimedNames.add(methodExportName(callable));
    }

    return blocks;
};

const renderPlainTypeMembers = (options: PlainTypeMembersOptions): { members: string[]; claimedNames: Set<string> } => {
    const { context, className, callables, hasGtype } = options;
    const claimedNames: Set<string> = new Set();

    const members: string[] = [
        ...(hasGtype ? [gtypeMemberDeclaration(context)] : []),
        ...renderStaticHead(context, callables, className),
        ...renderPlainInstanceMethods(context, callables.methods, claimedNames),
    ];

    return { members, claimedNames };
};

export {
    renderInstanceMethodSignature,
    renderInstanceMethodReturnType,
    renderClassInstanceMember,
    renderShadowingClassInstanceMember,
    renderShadowingInstanceMethodSignature,
    instanceMemberSpec,
    instanceMemberNote,
    instanceScope,
    dedupeCallables,
    generateBindings,
    getEmittableCIdentifier,
    matchStaticFinishFunction,
    isBindableCallable,
    isEmittableCallable,
    renderStaticSignature,
    renderStaticHead,
    renderPlainTypeMembers,
    resolveInstanceMember,
    staticMembers,
    type Callables,
    constructorMemberName,
    type InstanceMemberRenderer,
    type InstanceScope,
};
