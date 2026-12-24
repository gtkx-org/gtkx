import { toCamelIdentifier } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { ModuleContext } from "../../writer/context.js";
import { getSharedLibrary } from "../../gir/namespace.js";
import { tFn } from "../../analysis/descriptor.js";
import { hasUnmarshalableParam } from "../../analysis/param-capability.js";
import { takesUnobtainableArgument } from "../../analysis/record-admission.js";
import { inputParameters } from "../../analysis/param-structure.js";
import { arrayLiteral, privateName, renderBlock } from "../../writer/emit.js";
import { matchAsyncFinish } from "./async.js";
import { callableDoc } from "./callable-doc.js";
import {
    LOOKED_UP_CALLBACK_DEPRECATION,
    lookedUpCallbackSignature,
    planCallArgs,
    promiseBindingName,
    renderMethodBody,
    renderMethodReturnType,
    renderMethodSignature,
    renderPromisifiedDefinition,
    renderReturnDescriptor,
    resultClassTypeParameters,
} from "./method.js";

type NamespaceFinish = {
    fn: GirFunction;
    exportName: string;
};

type BindingOptions = {
    isConstructor?: boolean;
    /** Whether the binding's caller is a promise, to which the binding lends the ready callback's arguments. */
    isForPromise?: boolean;
};

type NamespaceFunctionOptions = {
    context: ModuleContext;
    fn: GirFunction;
    finish: NamespaceFinish | undefined;
    exportName: string;
    bindingName: string;
};

const DESCRIPTOR_FREE_PROPERTY_SPEC_FACTORIES: Set<string> = new Set([
    "g_param_spec_boolean",
    "g_param_spec_boxed",
    "g_param_spec_char",
    "g_param_spec_double",
    "g_param_spec_enum",
    "g_param_spec_flags",
    "g_param_spec_float",
    "g_param_spec_gtype",
    "g_param_spec_int",
    "g_param_spec_int64",
    "g_param_spec_long",
    "g_param_spec_object",
    "g_param_spec_param",
    "g_param_spec_string",
    "g_param_spec_uchar",
    "g_param_spec_uint",
    "g_param_spec_uint64",
    "g_param_spec_ulong",
    "g_param_spec_variant",
]);

const CALLBACK_OWNER_FACTORIES: Set<string> = new Set(["gtk_custom_layout_new"]);

/** The binding of `fn`, which throws for a NULL return when `fn` is a constructor that GIR declares never returns one. */
const renderFnExpression = (
    context: ModuleContext,
    fn: GirFunction,
    { isConstructor = false, isForPromise = false }: BindingOptions,
): string | undefined => {
    if (fn.cIdentifier === undefined) {
        return undefined;
    }

    const library = getSharedLibrary(context.namespace);

    if (library === undefined) {
        return undefined;
    }

    context.addRuntimeInternalImport("t");
    const params = planCallArgs(context, fn, isForPromise).map((arg) => arg.paramLiteral);
    const returnPlan = renderReturnDescriptor(context, fn);

    return tFn(library, fn.cIdentifier, {
        args: arrayLiteral(params),
        returns: returnPlan.descriptor,
        isReturnSkipped: returnPlan.isSkipped,
        isReturnUnpacked: returnPlan.isUnpacked,
        isReturnRequired: isConstructor && !fn.returnValue.nullable,
        canThrow: fn.throws,
        returnsCallbackOwner: CALLBACK_OWNER_FACTORIES.has(fn.cIdentifier),
    });
};

/**
 * Appends the binding of `fn` to the module, and the one its promise calls when it is promisified, and returns the name
 * of the former. Nothing is appended when `fn` cannot be bound.
 */
const appendNativeBindings = (
    context: ModuleContext,
    fn: GirFunction,
    options: { isConstructor?: boolean; isPromisified: boolean },
): string | undefined => {
    if (fn.cIdentifier === undefined) {
        return undefined;
    }

    const { isConstructor = false, isPromisified } = options;
    const bindingName = nativeBindingName(fn.cIdentifier);
    const promiseBinding = isPromisified ? promiseBindingName(context, fn, bindingName) : undefined;

    for (const name of new Set([bindingName, promiseBinding ?? bindingName])) {
        const expression = renderFnExpression(context, fn, { isConstructor, isForPromise: name === promiseBinding });

        if (expression === undefined) {
            return undefined;
        }

        context.module.appendBinding(`const ${name} = ${expression};`, name);
    }

    return bindingName;
};

/** Whether GTKX can call a namespace function, whatever the records and handles it takes. */
const isBindableNamespaceFunction = (context: ModuleContext, fn: GirFunction): boolean =>
    fn.introspectable &&
    fn.shadowedBy === undefined &&
    fn.cIdentifier !== undefined &&
    !hasUnmarshalableParam(context, fn);

const isEmittableNamespaceFunction = (context: ModuleContext, fn: GirFunction): boolean =>
    isBindableNamespaceFunction(context, fn) && !takesUnobtainableArgument(context.library, fn);

type EnumStaticFunction = {
    name: string;
    exportName: string;
    fn: GirFunction;
};

/**
 * Namespace functions GIR moves onto an enumeration or error domain, which become its statics under
 * the member name, as in GJS, while keeping their namespace export.
 */
const enumStaticFunctions = (context: ModuleContext, enumName: string): EnumStaticFunction[] => {
    const statics: EnumStaticFunction[] = [];

    for (const fn of context.namespace.functions) {
        const [typeName, memberName] = fn.movedTo?.split(".") ?? [];
        const cIdentifier = fn.cIdentifier;

        if (
            typeName !== enumName ||
            memberName === undefined ||
            cIdentifier === undefined ||
            getSharedLibrary(context.namespace) === undefined ||
            !isEmittableNamespaceFunction(context, fn)
        ) {
            continue;
        }

        const exportName = namespaceFunctionExportName(cIdentifier, fn.name, context.namespace.cSymbolPrefixes);

        if (exportName.length > 0) {
            statics.push({ name: toCamelIdentifier(memberName), exportName, fn });
        }
    }

    return statics;
};

const generateNamespaceFunction = (context: ModuleContext, fn: GirFunction): void => {
    if (!isEmittableNamespaceFunction(context, fn)) {
        return;
    }

    const cIdentifier = fn.cIdentifier;

    if (cIdentifier === undefined) {
        return;
    }

    const exportName = namespaceFunctionExportName(cIdentifier, fn.name, context.namespace.cSymbolPrefixes);

    if (exportName.length === 0) {
        return;
    }

    const finish = matchNamespaceFinish(context, fn);
    const bindingName = appendNativeBindings(context, fn, { isPromisified: finish !== undefined });

    if (bindingName === undefined) {
        return;
    }

    const declaration = renderNamespaceFunctionDeclaration({ context, fn, finish, exportName, bindingName });
    const doc = callableDoc(context, fn, { finishFn: finish?.fn });
    context.declare({ name: exportName, code: `${doc}${declaration}` });
    appendBootstrapRegistration(context, fn, exportName);
};

/** Name of the module-private constant holding the native binding of a C function. */
const nativeBindingName = (cIdentifier: string): string => privateName(toCamelIdentifier(cIdentifier));

const matchNamespaceFinish = (context: ModuleContext, fn: GirFunction): NamespaceFinish | undefined => {
    const finishFn = matchAsyncFinish(context.library, fn, context.namespace.functions);
    const cIdentifier = finishFn?.cIdentifier;

    if (finishFn === undefined || cIdentifier === undefined || !isEmittableNamespaceFunction(context, finishFn)) {
        return undefined;
    }

    return {
        fn: finishFn,
        exportName: namespaceFunctionExportName(cIdentifier, finishFn.name, context.namespace.cSymbolPrefixes),
    };
};

const renderPromisifiedNamespaceFunction = (options: NamespaceFunctionOptions, finish: NamespaceFinish): string => {
    const { context, fn, exportName, bindingName } = options;
    const name = `${exportName}${resultClassTypeParameters(context, fn, finish.fn)}`;

    return renderPromisifiedDefinition(
        context,
        fn,
        { fn: finish.fn, expression: finish.exportName },
        bindingName,
        (signature, returnType) => `export function ${name}(${signature}): ${returnType}`,
    );
};

const renderNamespaceFunctionDeclaration = (options: NamespaceFunctionOptions): string => {
    const { context, fn, finish, exportName, bindingName } = options;

    if (finish !== undefined) {
        return renderPromisifiedNamespaceFunction(options, finish);
    }

    const signature = renderMethodSignature(context, fn);
    const renderedReturnType = renderMethodReturnType(context, fn);
    const descriptorFreeSpec = DESCRIPTOR_FREE_PROPERTY_SPEC_FACTORIES.has(fn.cIdentifier ?? "")
        ? context.addRuntimeInternalTypeImport("DescriptorFreePropertySpec")
        : undefined;
    const returnType =
        descriptorFreeSpec === undefined ? renderedReturnType : `${descriptorFreeSpec}<${renderedReturnType}>`;
    const body = renderMethodBody(context, fn, { bindingExpression: bindingName, returnTypeOverride: returnType });

    const generic = `${exportName}${resultClassTypeParameters(context, fn)}`;
    const header = (parameters: string): string => `export function ${generic}(${parameters}): ${returnType}`;
    const deprecatedSignature = lookedUpCallbackSignature(context, fn);

    if (deprecatedSignature === undefined) {
        return renderBlock(header(signature), body);
    }

    return [
        `${header(signature)};`,
        `${LOOKED_UP_CALLBACK_DEPRECATION}${header(deprecatedSignature)};`,
        renderBlock(header(deprecatedSignature), body),
    ].join("\n");
};

const namespaceFunctionExportName = (cIdentifier: string, girName: string, symbolPrefixes: string[]): string => {
    if (girName.length > 0) {
        return toCamelIdentifier(girName);
    }

    const stripped = stripLongestPrefix(cIdentifier, symbolPrefixes);

    return toCamelIdentifier(stripped);
};

const stripLongestPrefix = (input: string, prefixes: string[]): string => {
    let best = "";

    for (const prefix of prefixes) {
        const candidate = `${prefix}_`;

        if (input.startsWith(candidate) && candidate.length > best.length) {
            best = candidate;
        }
    }

    return best.length === 0 ? input : input.slice(best.length);
};

const appendInitBootstrap = (context: ModuleContext, exportName: string): void => {
    context.addBootstrapCall(`${exportName}();`, { moduleExports: [exportName] });
};

const isCallableWithoutArguments = (context: ModuleContext, fn: GirFunction): boolean =>
    inputParameters(context.library, fn).every(({ parameter }) => parameter.optional);

const appendBootstrapRegistration = (context: ModuleContext, fn: GirFunction, exportName: string): void => {
    if (fn.name === "init" && isCallableWithoutArguments(context, fn)) {
        appendInitBootstrap(context, exportName);
    }
};

export {
    appendNativeBindings,
    enumStaticFunctions,
    type EnumStaticFunction,
    generateNamespaceFunction,
    isBindableNamespaceFunction,
    isEmittableNamespaceFunction,
    namespaceFunctionExportName,
    nativeBindingName,
};
