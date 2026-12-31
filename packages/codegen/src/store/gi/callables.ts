import { uniqBy } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { ModuleContext } from "../../writer/context.js";
import type { JsDocSpec } from "../../writer/doc.js";
import { isHiddenByInheritedProperty } from "../../analysis/hidden-methods.js";
import { hasUnmarshalableParam } from "../../analysis/param-capability.js";
import { inputParameters, parameterIdentifier } from "../../analysis/param-structure.js";
import { takesUnobtainableArgument } from "../../analysis/record-admission.js";
import { primitiveCategoryThroughAliases } from "../../analysis/type-shape.js";
import { getSharedLibrary } from "../../gir/namespace.js";
import { renderBlock } from "../../writer/emit.js";
import { matchAsyncFinish } from "./async.js";
import { callableDescription, callableDoc, callableNote, callableSpec } from "./callable-doc.js";
import { appendNativeBindings, nativeBindingName } from "./function.js";
import { gtypeMemberDeclaration } from "./gtype-binding.js";
import {
    finishCallExpression,
    isTextMethod,
    memberName,
    methodExportName,
    renderMethodBody,
    renderMethodReturnType,
    renderMethodSignature,
    READY_CALLBACK_DEPRECATION,
    renderPromisifiedDefinition,
    renderPromisifiedSignature,
    requiresTextArguments,
    resultClassTypeParameters,
    returnedOutParameters,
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

const RUNTIME_OWNED_LIFETIME_METHODS: Set<string> = new Set([
    "force_floating",
    "free",
    "ref",
    "ref_sink",
    "take_ref",
    "unref",
]);

const RUNTIME_OWNED_LIFETIME_SYMBOLS: Set<string> = new Set(["g_closure_sink", "g_param_spec_sink"]);

const OBJECT_TEXT = "return globalThis.Object.prototype.toString.call(this) as string;";

const declareInstanceMember = (
    context: ModuleContext,
    callable: GirFunction,
    { name, finishFn }: ResolvedInstanceMember,
): string => {
    const overload = requiresTextArguments(context, callable) ? `${name}(): string;\n` : "";
    const signature = memberSignatureText(context, callable, name, { finishFn });

    return `${overload}${memberDoc(context, callable, finishFn)}${signature};`;
};

const renderInstanceMethodSignature: InstanceMemberRenderer = instanceMemberRenderer(declareInstanceMember);

const renderShadowingInstanceMethodSignature: InstanceMemberRenderer = instanceMemberRenderer(
    (context, callable, member) =>
        `${declareInstanceMember(context, callable, member)}\n${member.name}(this: never, ...args: never[]): any;`,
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
    (context, callable, member, scope) => {
        const implementation = renderClassInstanceMember(context, callable, scope, member.name);

        return implementation === undefined
            ? undefined
            : `${declareInstanceMember(context, callable, member)}\n${member.name}(this: never, ...args: never[]): any;\n${implementation}`;
    },
);

const hasTextResult = (context: ModuleContext, callable: GirFunction): boolean =>
    returnedOutParameters(context, callable).length === 0 &&
    primitiveCategoryThroughAliases(context.library, callable.returnValue.type) === "string";

const renderTextOverloads = (
    context: ModuleContext,
    callable: GirFunction,
    { signature, returnType }: Pick<MemberSignature, "signature" | "returnType">,
    body: string,
): string => {
    const names = inputParameters(context.library, callable).map(({ parameter, index }) =>
        parameterIdentifier(parameter, index),
    );

    const implementation = renderBlock(
        `toString(...__args: [] | [${signature}]): string | ${returnType}`,
        `${renderBlock("if (__args.length === 0)", OBJECT_TEXT)}\n\nconst [${names.join(", ")}] = __args;\n${body}`,
    );

    return `${declareInstanceMember(context, callable, { name: "toString", finishFn: undefined })}\n${implementation}`;
};

const memberDoc = (context: ModuleContext, callable: GirFunction, finishFn: GirFunction | undefined): string =>
    callableDoc(context, callable, { finishFn });

const instanceMemberSpec = (context: ModuleContext, callable: GirFunction, scope: InstanceScope): JsDocSpec =>
    callableSpec(context, callable, { finishFn: matchFinishFunction(context, callable, scope) });

const instanceMemberDescription = (
    context: ModuleContext,
    callable: GirFunction,
    scope: InstanceScope,
): string | undefined => callableDescription(callable, matchFinishFunction(context, callable, scope));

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

const getEmittableCIdentifier = (context: ModuleContext, callable: GirFunction): string | undefined =>
    isEmittableCallable(context, callable) && getSharedLibrary(context.namespace) !== undefined
        ? callable.cIdentifier
        : undefined;

const generateBindings = (context: ModuleContext, callables: Callables, scope?: InstanceScope): void => {
    const constructors = new Set(callables.constructors);
    const statics = [...callables.constructors, ...callables.functions];

    const append = (callable: GirFunction, finishFn: GirFunction | undefined): void => {
        if (getEmittableCIdentifier(context, callable) !== undefined && runtimeOverrideFor(callable) === undefined) {
            appendNativeBindings(context, callable, {
                isConstructor: constructors.has(callable),
                isPromisified: finishFn !== undefined,
            });
        }
    };

    for (const callable of statics) {
        append(callable, matchStaticFinishFunction(context, callable, statics));
    }

    for (const callable of callables.methods) {
        append(callable, scope === undefined ? undefined : matchFinishFunction(context, callable, scope));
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
    const override = canUseRuntimeOverride ? renderRuntimeOverride(context, callable, name) : undefined;

    if (override !== undefined) {
        return `${doc}${override}`;
    }

    const signature = renderMethodSignature(context, callable);
    const returnType = options.returnTypeOverride ?? renderMethodReturnType(context, callable);

    const body = renderMethodBody(context, callable, {
        bindingExpression: nativeBindingName(cIdentifier),
        returnTypeOverride: options.returnTypeOverride,
    });

    if (requiresTextArguments(context, callable)) {
        return renderTextOverloads(context, callable, { signature, returnType }, body);
    }

    const prefix = options.isStatic ? "static " : "";
    const header = `${prefix}${name}${resultClassTypeParameters(context, callable)}(${signature}): ${returnType}`;
    const member = `${doc}${renderBlock(header, body)}`;

    return isTextMethod(callable) && !hasTextResult(context, callable)
        ? `${member}\n\n${renderBlock("[globalThis.Symbol.toPrimitive](): string", OBJECT_TEXT)}`
        : member;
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
        {
            bindingName: nativeBindingName(cIdentifier),
            header: (signature, returnType) => `${prefix}(${signature}): ${returnType}`,
        },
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

const isBindableCallable = (context: ModuleContext, callable: GirFunction): boolean =>
    callable.introspectable &&
    callable.shadowedBy === undefined &&
    callable.cIdentifier !== undefined &&
    !RUNTIME_OWNED_LIFETIME_METHODS.has(callable.name) &&
    !RUNTIME_OWNED_LIFETIME_SYMBOLS.has(callable.cIdentifier) &&
    !hasUnmarshalableParam(context, callable);

const isEmittableCallable = (context: ModuleContext, callable: GirFunction): boolean =>
    isBindableCallable(context, callable) &&
    !takesUnobtainableArgument(context.library, callable) &&
    !isHiddenByInheritedProperty(context.library, callable);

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
    instanceMemberDescription,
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
