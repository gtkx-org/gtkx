import { camelCase, escapeIdentifierStart, sourceStringLiteral } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { callbackIgnoredParameters } from "../../analysis/callback-shape.js";
import {
    callbackBorrower,
    isConstRecordPosition,
    isEmptyWhenNull,
    isLentResult,
    isReadonlyArgument,
    isReadonlyResult,
    isSkippedPrimaryReturn,
    preserveNullableArray,
    renderCallbackType,
    renderDescriptor,
    renderParamDescriptor,
    renderSelfDescriptor,
    shouldOmitPrimaryReturn,
    withRecordPassing,
    withStringLengths,
} from "../../analysis/descriptor-render.js";
import { tOpaquePointer, tPointerValue, tSizeOrAll } from "../../analysis/descriptor.js";
import { isNullOnlyHashTable } from "../../analysis/hash-table-admission.js";
import {
    arrayLengthSources,
    closureAndDestroyIndices,
    emittedArgIndices,
    foldedLengthIndices,
    foldOutParamShape,
    type InputParameter,
    inputParameters,
    parameterIdentifier,
} from "../../analysis/param-structure.js";
import { isPointerValueParameter } from "../../analysis/scalar-pointer.js";
import {
    renderParameterTsType,
    renderReceivedTsType,
    renderResultTsType,
    renderTsType,
} from "../../analysis/ts-type.js";
import {
    isScalarRef,
    primitiveCategoryFor,
    primitiveCategoryThroughAliases,
    underlyingType,
} from "../../analysis/type-shape.js";
import { callbackAsFunction } from "../../gir/callback.js";
import { globalTypeRef } from "../../gir/namespace.js";
import {
    type GirParameter,
    type GirReturnValue,
    isCallerAllocatedOut,
    isInoutParameter,
    isOutParameter,
} from "../../gir/parameter.js";
import { resultClassParameter } from "../../gir/result-class-parameters.js";
import { renderBlock } from "../../writer/emit.js";
import { findFinishSource, getCallbackType, isCompletedFromPromise, keptReadyCallback } from "./async.js";
import { gtypeParamTsType } from "./gtype-binding.js";
import { itemComparatorArgDescriptors, itemComparatorTsType } from "./item-comparators.js";
import {
    isClosureType,
    isCollectibleCallerOut,
    isFixedArrayCallerOut,
    isSizedArrayCallerOut,
    isGrowableArrayCallerOut,
    isHandlePassedInPlace,
    isValueType,
    renderCallerOutInstance,
} from "./param-marshal.js";
import { findGetterProperty, isNullablePropertyRead } from "./property-accessor.js";

type InputParameterOptions = {
    shouldSkip: (parameter: GirParameter) => boolean;
    isOptionalExtra: (parameter: GirParameter) => boolean;
    isNullableExtra: (parameter: GirParameter) => boolean;
    isAbortable: (parameter: GirParameter) => boolean;
    direction: TypeDirection;
};

type TypeDirection = "from-native" | "to-native";

type ParameterAnnotationOptions = {
    isForcedNullable?: boolean;
    direction?: TypeDirection;
};

type ReturnedTsTypeOptions = {
    isNullable: boolean;
    isReadonly?: boolean;
    transferOwnership: GirParameter["transferOwnership"];
    direction: TypeDirection;
};

type MethodReturnTypeOptions = {
    primaryTypeOverride?: string;
    excludedParameters?: ReadonlySet<GirParameter>;
    direction?: TypeDirection;
};

type CallbackOverload = { deprecation: string; signature: string };

type PromisifiedSignature = {
    signature: string;
    returnType: string;
    callbackOverload: CallbackOverload | undefined;
};

type PromisifyContext = {
    context: ModuleContext;
    asyncFn: GirFunction;
    cancellableIndex: number;
    closureIndices: Set<number>;
    lengthSources: Map<number, number[]>;
};

type WriteMethodBodyOptions = {
    bindingExpression: string;
    returnTypeOverride?: string | undefined;
};

type CallArgPlan = {
    paramLiteral: string;
    inputExpr: string | undefined;
};

type ReturnDescriptorPlan = {
    descriptor: string;
    isSkipped: boolean;
};

type ParamDescriptorOptions = {
    direction?: "out" | "inout";
    isCallerAllocated?: boolean;
    isConsumed?: boolean;
    isRequired?: boolean;
    isReleased?: boolean;
    isReleasedOnFailure?: boolean;
    isValueRead?: boolean;
    isClosureInvoked?: boolean;
    closureSignature?: string;
    name?: string;
};

type FinishTarget = { fn: GirFunction; expression: string };

type PromisifiedDeclaration = {
    bindingName: string;
    header: (signature: string, returnType: string) => string;
};

type ArgIndexOptions = {
    argIndexOffset: number;
    argIndexMap: Map<number, number>;
};

type PlanArgsContext = {
    fn: GirFunction;
    instanceOffset: number;
    argIndex: ArgIndexOptions;
    lengthSources: Map<number, number[]>;
    closureIndices: Set<number>;
    folded: Set<number>;
    shouldLendReadyArguments: boolean;
};

const LOOKED_UP_CALLBACK_DEPRECATION =
    "/**\n * @deprecated Since 2.10. Pass `null`. The call never finds a function that JavaScript added. " +
    "This overload will be removed in 3.0.\n */\n";

const RESULT_CLASS = "C";

const RESULT_BOOLEAN_FINISH_FUNCTIONS: Set<string | undefined> = new Set([
    "gtk_source_search_context_backward_finish",
    "gtk_source_search_context_forward_finish",
]);

const SEARCH_FUNCTIONS: Set<string | undefined> = new Set([
    "gtk_source_search_context_backward_async",
    "gtk_source_search_context_forward_async",
]);

const PARAM_DESCRIPTOR_FLAGS = [
    "isCallerAllocated",
    "isConsumed",
    "isRequired",
    "isReleased",
    "isReleasedOnFailure",
    "isValueRead",
    "isClosureInvoked",
] as const;

const readyCallbackDeprecation = (since: string): string =>
    `/**\n * @deprecated Since ${since}. Leave out the callback and await the returned promise. ` +
    "This overload will be removed in 3.0.\n */\n";

const memberName = (girName: string): string => escapeIdentifierStart(camelCase(girName));
const methodExportName = (fn: GirFunction): string => memberName(fn.name);
const isNullableInput = (parameter: GirParameter): boolean => parameter.nullable || parameter.optional;
const isTextMethod = (fn: GirFunction): boolean => fn.instance !== undefined && methodExportName(fn) === "toString";

const requiresTextArguments = (context: ModuleContext, fn: GirFunction): boolean =>
    isTextMethod(fn) && inputParameters(context.library, fn).some(({ parameter }) => !isNullableInput(parameter));

const withNullableReceiver = (context: ModuleContext, fn: GirFunction, parameters: string): string => {
    if (fn.instance?.nullable !== true) {
        return parameters;
    }

    const receiver = `this: ${renderTsType(context, fn.instance.type, true)}`;

    return parameters === "" ? receiver : `${receiver}, ${parameters}`;
};

const renderMethodSignature = (
    context: ModuleContext,
    fn: GirFunction,
    excludedParameters: ReadonlySet<GirParameter> = new Set(),
    direction: TypeDirection = "to-native",
): string => {
    const parameters = renderInputParameters(context, fn, {
        shouldSkip: (parameter) => excludedParameters.has(parameter),
        isOptionalExtra: () => false,
        isNullableExtra: () => false,
        isAbortable: () => false,
        direction,
    });

    return withNullableReceiver(context, fn, parameters);
};

const lookedUpCallbackSignature = (context: ModuleContext, fn: GirFunction): string | undefined =>
    fn.parameters.some((parameter) => parameter.isLookedUpCallback)
        ? renderMethodSignature(context, {
              ...fn,
              parameters: fn.parameters.map((parameter) => ({ ...parameter, isLookedUpCallback: false })),
          })
        : undefined;

const isValueRead = (context: ModuleContext, parameter: GirParameter): boolean =>
    parameter.direction === "in" &&
    (parameter.cType?.includes("const ") === true ||
        parameter.transferOwnership === "full" ||
        !isUnwrappedValue(context, parameter.type));

const isBytesRead = (parameter: GirParameter): boolean => parameter.direction === "in";

const closureHandlerTsType = (context: ModuleContext, parameter: GirParameter): string | undefined => {
    if (parameter.closureSignature !== undefined) {
        return renderParameterTsType(context, parameter.closureSignature);
    }

    const type = underlyingType(context.library, parameter.closureHandler);

    if (type?.kind !== "callback") {
        return undefined;
    }

    const fn = callbackAsFunction(type.value);

    const excludedParameters = new Set([
        ...callbackIgnoredParameters(context.library, type.value),
        ...fn.parameters.filter(({ cType }) => cType === "GError**"),
    ]);

    const signature = renderMethodSignature(context, fn, excludedParameters, "from-native");

    return `((${signature}) => ${renderMethodReturnType(context, fn, { excludedParameters, direction: "to-native" })})`;
};

const parameterAnnotation = (
    context: ModuleContext,
    fn: GirFunction,
    parameter: GirParameter,
    options: ParameterAnnotationOptions = {},
): string => {
    if (
        parameter.isForkedChildCallback ||
        parameter.isLookedUpCallback ||
        isNullOnlyHashTable(context.library, parameter)
    ) {
        return "null";
    }

    const { isForcedNullable = false, direction = "to-native" } = options;
    const comparator = itemComparatorTsType(context, fn, parameter);

    if (comparator !== undefined) {
        return comparator;
    }

    if (parameter === resultClassParameter(fn)) {
        return RESULT_CLASS;
    }

    const isNullable = parameter.nullable || isForcedNullable;
    const handler = closureHandlerTsType(context, parameter);

    const base =
        direction === "to-native"
            ? renderParameterTsType(context, parameter.type, {
                  isNullable,
                  isValueWidened: isValueRead(context, parameter),
                  isBytesWidened: isBytesRead(parameter),
                  isClosureWidened: handler === undefined,
                  isTextWidened: true,
              })
            : renderReceivedTsType(context, parameter.type, {
                  isNullable,
                  isReadonly: isReadonlyArgument(context, parameter, callbackBorrower(parameter)),
              });

    return handler === undefined ? base : `${base} | ${handler}`;
};

const omittableParameters = (
    parameters: GirParameter[],
    isOptional: (parameter: GirParameter) => boolean,
): Set<GirParameter> => {
    const lastRequired = parameters.findLastIndex((parameter) => !isOptional(parameter) && !parameter.nullable);
    const firstOmittable = parameters.findIndex((parameter, index) => index > lastRequired && isOptional(parameter));

    return new Set(firstOmittable < 0 ? [] : parameters.slice(firstOmittable));
};

const renderInputParameters = (context: ModuleContext, fn: GirFunction, options: InputParameterOptions): string => {
    const parameters = inputParameters(context.library, fn).filter(({ parameter }) => !options.shouldSkip(parameter));
    const isOptional = (parameter: GirParameter): boolean => parameter.optional || options.isOptionalExtra(parameter);

    const omittable = omittableParameters(
        parameters.map(({ parameter }) => parameter),
        isOptional,
    );

    return parameters
        .map(({ parameter, index }) => {
            const name = parameterIdentifier(parameter, index);
            const isPositionalOptional = isOptional(parameter) && !omittable.has(parameter);

            const nativeAnnotation = parameterAnnotation(context, fn, parameter, {
                isForcedNullable: options.isNullableExtra(parameter) || isPositionalOptional,
                direction: options.direction,
            });

            const annotation = options.isAbortable(parameter) ? `${nativeAnnotation} | AbortSignal` : nativeAnnotation;

            if (omittable.has(parameter)) {
                return `${name}?: ${annotation}`;
            }

            return isPositionalOptional ? `${name}: ${annotation} | undefined` : `${name}: ${annotation}`;
        })
        .join(", ");
};

const isInPlaceInout = (context: ModuleContext, parameter: GirParameter): boolean =>
    isInoutParameter(parameter) && isHandlePassedInPlace(context, parameter);

const isReturnedOutParameter = (context: ModuleContext, parameter: GirParameter): boolean =>
    isOutParameter(parameter) ||
    (isCallerAllocatedOut(parameter) &&
        (isCollectibleCallerOut(context, parameter) ||
            isFixedArrayCallerOut(context, parameter) ||
            isSizedArrayCallerOut(context, parameter) ||
            isGrowableArrayCallerOut(context, parameter))) ||
    (isInoutParameter(parameter) && !isInPlaceInout(context, parameter));

const returnedOutParameters = (
    context: ModuleContext,
    fn: GirFunction,
    excludedParameters: ReadonlySet<GirParameter> = new Set(),
): InputParameter[] => {
    const folded = foldedLengthIndices(context.library, fn);
    const result: InputParameter[] = [];

    for (const [index, parameter] of fn.parameters.entries()) {
        if (isReturnedOutParameter(context, parameter) && !folded.has(index) && !excludedParameters.has(parameter)) {
            result.push({ parameter, index });
        }
    }

    return result;
};

const isUnwrappedValue = (context: ModuleContext, ref: TypeId | undefined): boolean =>
    ref !== undefined && isValueType(context, ref);

const renderReturnedTsType = (
    context: ModuleContext,
    ref: TypeId | undefined,
    options: ReturnedTsTypeOptions,
): string => {
    if (isUnwrappedValue(context, ref)) {
        return "unknown";
    }

    const { isNullable, isReadonly = false, transferOwnership, direction } = options;

    return direction === "to-native"
        ? renderParameterTsType(context, ref, {
              isNullable,
              isValueWidened: false,
              isClosureWidened: true,
              canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
              canAcceptTypedArrayViews: transferOwnership === "none",
          })
        : renderResultTsType(context, ref, { isNullable, isReadonly });
};

const isUnpackedOutParameter = (context: ModuleContext, parameter: GirParameter): boolean =>
    isCallerAllocatedOut(parameter) &&
    isCollectibleCallerOut(context, parameter) &&
    isUnwrappedValue(context, parameter.type);

const renderOutTsType = (context: ModuleContext, parameter: GirParameter, direction: TypeDirection): string => {
    if (isUnpackedOutParameter(context, parameter)) {
        return "unknown";
    }

    if (direction === "to-native") {
        return renderParameterTsType(context, parameter.type, {
            isNullable: parameter.nullable,
            isValueWidened: false,
            isClosureWidened: true,
            canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
            canAcceptTypedArrayViews: parameter.transferOwnership === "none",
        });
    }

    return renderResultTsType(context, parameter.type, {
        isNullable:
            isNullableResult(context, parameter) &&
            !(isCallerAllocatedOut(parameter) && isCollectibleCallerOut(context, parameter)) &&
            !isGrowableArrayCallerOut(context, parameter),
        isReadonly: isReadonlyResult(context, parameter),
    });
};

const resultClassBound = (context: ModuleContext, fn: GirFunction): string => {
    const outs = returnedOutParameters(context, fn);
    const [out] = outs;

    if (shouldTrimFinishBoolean(context, fn) && out !== undefined && outs.length === 1) {
        return renderOutTsType(context, out.parameter, "from-native");
    }

    return renderReturnedTsType(context, fn.returnValue.type, {
        isNullable: false,
        transferOwnership: fn.returnValue.transferOwnership,
        direction: "from-native",
    });
};

const resultClassTypeParameters = (context: ModuleContext, fn: GirFunction, finishFn?: GirFunction): string => {
    if (resultClassParameter(fn) === undefined) {
        return "";
    }

    const bound = resultClassBound(context, finishFn ?? fn);
    const instanceType = context.addRuntimeTypeImport("TypedClass");
    const constraint = gtypeParamTsType(context, bound === "unknown" ? instanceType : `${bound} & ${instanceType}`);

    return `<${RESULT_CLASS} extends ${constraint}>`;
};

const resultClassType = (context: ModuleContext, boundFn: GirFunction): string => {
    const bound = resultClassBound(context, boundFn);
    const anyClass = context.addRuntimeTypeImport("AnyClass");
    const instance = bound === "unknown" ? "infer I" : `infer I extends ${bound}`;

    return `(${RESULT_CLASS} extends ${anyClass}<${instance}> ? I : ${bound})`;
};

const isNullableResult = (context: ModuleContext, value: { type?: TypeId | undefined; nullable: boolean }): boolean =>
    value.nullable && !isEmptyWhenNull(underlyingType(context.library, value.type));

const getReturnValue = (context: ModuleContext, fn: GirFunction): GirReturnValue => {
    const property =
        context.library.future.v3NullableGetters && !fn.returnValue.isNeverNull
            ? findGetterProperty(context, fn)
            : undefined;

    return property === undefined
        ? fn.returnValue
        : { ...fn.returnValue, nullable: isNullablePropertyRead(context, property) };
};

const primaryReturnType = (
    context: ModuleContext,
    fn: GirFunction,
    override: string | undefined,
    direction: TypeDirection,
): string | undefined => {
    const returnValue = getReturnValue(context, fn);

    if (shouldOmitPrimaryReturn(context.library, returnValue)) {
        return undefined;
    }

    const isNullable = direction === "to-native" ? returnValue.nullable : isNullableResult(context, returnValue);

    if (override === undefined) {
        return renderReturnedTsType(context, returnValue.type, {
            isNullable,
            isReadonly: isReadonlyResult(context, returnValue),
            transferOwnership: returnValue.transferOwnership,
            direction,
        });
    }

    return isNullable ? `${override} | null` : override;
};

const renderMethodReturnType = (
    context: ModuleContext,
    fn: GirFunction,
    options: MethodReturnTypeOptions = {},
): string => {
    const { primaryTypeOverride, excludedParameters = new Set<GirParameter>(), direction = "from-native" } = options;
    const outs = returnedOutParameters(context, fn, excludedParameters);
    const override = resultClassParameter(fn) === undefined ? primaryTypeOverride : resultClassType(context, fn);
    const primary = primaryReturnType(context, fn, override, direction);

    if (outs.length === 0) {
        return primary ?? "void";
    }

    const outTypes = outs.map(({ parameter }) => renderOutTsType(context, parameter, direction));

    return foldOutParamShape(primary, outTypes);
};

const cancellableExpression = ({ context, asyncFn, cancellableIndex }: PromisifyContext): string => {
    const parameter = asyncFn.parameters[cancellableIndex];

    if (parameter === undefined) {
        return "null";
    }

    const name = parameterIdentifier(parameter, cancellableIndex);

    return context.library.future.v3CancelledSearchErrors && SEARCH_FUNCTIONS.has(asyncFn.cIdentifier)
        ? `${name} ?? new ${context.qualify("Gio", "Cancellable")}()`
        : name;
};

const shouldTrimFinishBoolean = (context: ModuleContext, finishFn: GirFunction): boolean =>
    finishFn.throws &&
    !RESULT_BOOLEAN_FINISH_FUNCTIONS.has(finishFn.cIdentifier) &&
    !shouldOmitPrimaryReturn(context.library, finishFn.returnValue) &&
    primitiveCategoryFor(context.library, finishFn.returnValue.type) === "boolean" &&
    returnedOutParameters(context, finishFn).length > 0;

const finishWithSource = (context: ModuleContext, asyncFn: GirFunction, { fn, expression }: FinishTarget): string => {
    const source = findFinishSource(context.library, asyncFn, fn);
    const [finished, result] = inputParameters(context.library, fn);

    if (source === undefined || finished === undefined || result === undefined) {
        return expression;
    }

    const name = parameterIdentifier(source.parameter, source.index);
    const isNarrowed = source.parameter.nullable && !finished.parameter.nullable;
    const passed = isNarrowed ? `${name} as ${parameterAnnotation(context, fn, finished.parameter)}` : name;

    return `(__result: ${parameterAnnotation(context, fn, result.parameter)}) => ${expression}(${passed}, __result)`;
};

const promisifiedFinishExpression = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: FinishTarget,
): string => {
    const finish = finishWithSource(context, asyncFn, finishTarget);

    return shouldTrimFinishBoolean(context, finishTarget.fn)
        ? `${context.addRuntimeInternalImport("trimFinish")}(${finish})`
        : finish;
};

const promisifiedArgument = (promisify: PromisifyContext, parameter: GirParameter, index: number): string[] => {
    const { context, cancellableIndex, closureIndices, lengthSources } = promisify;

    if (
        parameter.isVarargs ||
        closureIndices.has(index) ||
        lengthSources.has(index) ||
        (isOutParameter(parameter) && !isCallerAllocatedOut(parameter))
    ) {
        return [];
    }

    if (isAsyncReadyCallback(context, parameter)) {
        return ["__callback"];
    }

    if (index === cancellableIndex) {
        return ["__cancellable"];
    }

    const expression = parameterCallExpression(parameter, index);

    return [
        isSideCallbackParameter(context, parameter) && !parameter.nullable ? `${expression} ?? (() => {})` : expression,
    ];
};

const promisifiedCall = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: FinishTarget,
    bindingExpression: string,
): string => {
    const promisify: PromisifyContext = {
        context,
        asyncFn,
        cancellableIndex: findCancellableIndex(context, asyncFn.parameters),
        closureIndices: closureAndDestroyIndices(asyncFn),
        lengthSources: arrayLengthSources(context.library, asyncFn),
    };

    const callArguments = [
        ...(asyncFn.instance === undefined ? [] : ["this"]),
        ...asyncFn.parameters.flatMap((parameter, index) => promisifiedArgument(promisify, parameter, index)),
    ];

    const start = `(__cancellable, __callback) => ${bindingExpression}(${callArguments.join(", ")})`;
    const finish = promisifiedFinishExpression(context, asyncFn, finishTarget);

    return `${context.addRuntimeImport("promisify")}(${start}, ${finish}, ${cancellableExpression(promisify)})`;
};

const finishCallExpression = (asyncFn: GirFunction, finishFn: GirFunction, ownerName: string): string => {
    if (asyncFn.instance !== undefined && finishFn.instance === undefined) {
        return `${ownerName}.${methodExportName(finishFn)}.bind(${ownerName})`;
    }

    const receiver = asyncFn.instance?.nullable === true ? `(this ?? ${ownerName}.prototype)` : "this";

    return `${receiver}.${methodExportName(finishFn)}.bind(this)`;
};

const findCancellableIndex = (context: ModuleContext, parameters: GirParameter[]): number =>
    parameters.findIndex((parameter) => isCancellable(context, parameter));

const renderPromisifiedParameters = (context: ModuleContext, asyncFn: GirFunction): string => {
    const signature = renderInputParameters(context, asyncFn, {
        shouldSkip: (parameter) => isAsyncReadyCallback(context, parameter),
        isOptionalExtra: (parameter) =>
            isCancellable(context, parameter) || isSideCallbackParameter(context, parameter),
        isNullableExtra: (parameter) => isSideCallbackParameter(context, parameter),
        isAbortable: (parameter) => isCancellable(context, parameter),
        direction: "to-native",
    });

    return withNullableReceiver(context, asyncFn, signature);
};

const withRequiredFinishSource = (context: ModuleContext, asyncFn: GirFunction, finishFn: GirFunction): GirFunction => {
    const source = findFinishSource(context.library, asyncFn, finishFn);

    return source === undefined || source.isNullable
        ? asyncFn
        : {
              ...asyncFn,
              parameters: asyncFn.parameters.map((parameter) =>
                  parameter === source.parameter ? { ...parameter, nullable: false } : parameter,
              ),
          };
};

const callbackOverload = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishFn: GirFunction,
): CallbackOverload | undefined => {
    const ready = keptReadyCallback(context.library, asyncFn, finishFn);

    return ready === undefined
        ? undefined
        : {
              deprecation: readyCallbackDeprecation(ready.deprecatedSince),
              signature: renderMethodSignature(context, asyncFn),
          };
};

const renderPromisifiedSignature = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishFn: GirFunction,
): PromisifiedSignature => {
    const result = resultClassParameter(asyncFn) === undefined ? undefined : resultClassType(context, finishFn);
    const finishOuts = returnedOutParameters(context, finishFn);

    const finishReturn = shouldTrimFinishBoolean(context, finishFn)
        ? foldOutParamShape(
              undefined,
              result !== undefined && finishOuts.length === 1
                  ? [result]
                  : finishOuts.map(({ parameter }) => renderOutTsType(context, parameter, "from-native")),
          )
        : renderMethodReturnType(context, finishFn, result === undefined ? {} : { primaryTypeOverride: result });

    return {
        signature: renderPromisifiedParameters(context, withRequiredFinishSource(context, asyncFn, finishFn)),
        returnType: `${globalTypeRef(context.namespace, "Promise")}<${finishReturn}>`,
        callbackOverload: callbackOverload(context, asyncFn, finishFn),
    };
};

const promiseBindingName = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishFn: GirFunction,
    bindingName: string,
): string =>
    keptReadyCallback(context.library, asyncFn, finishFn) === undefined ? bindingName : `${bindingName}ForPromise`;

const renderPromisifiedDefinition = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: FinishTarget,
    { bindingName, header }: PromisifiedDeclaration,
): string => {
    const { signature, returnType } = renderPromisifiedSignature(context, asyncFn, finishTarget.fn);
    const promiseBinding = promiseBindingName(context, asyncFn, finishTarget.fn, bindingName);
    const call = promisifiedCall(context, asyncFn, finishTarget, promiseBinding);
    const result = resultClassParameter(asyncFn) === undefined ? call : `${call} as ${returnType}`;
    const body = `return ${result};`;
    const ready = keptReadyCallback(context.library, asyncFn, finishTarget.fn);

    if (ready === undefined) {
        return renderBlock(header(signature, returnType), body);
    }

    const name = parameterIdentifier(ready.parameter, ready.index);
    const readyParameter = `${name}?: ${parameterAnnotation(context, asyncFn, ready.parameter)}`;
    const parameters = renderPromisifiedParameters(context, asyncFn);
    const implementation = parameters === "" ? readyParameter : `${parameters}, ${readyParameter}`;
    const callbackCall = renderMethodBody(context, asyncFn, { bindingExpression: bindingName });

    return [
        `${header(signature, returnType)};`,
        `${readyCallbackDeprecation(ready.deprecatedSince)}${header(renderMethodSignature(context, asyncFn), "void")};`,
        renderBlock(
            header(implementation, `${returnType} | void`),
            `${renderBlock(`if (${name} !== undefined)`, `${callbackCall}\nreturn;`)}\n${body}`,
        ),
    ].join("\n");
};

const isCancellable = (context: ModuleContext, parameter: GirParameter): boolean =>
    parameter.type !== undefined && context.library.nameFor(parameter.type)?.typeName === "Cancellable";

const isCallbackParameter = (context: ModuleContext, parameter: GirParameter): boolean => {
    const ref = getCallbackType(parameter);

    if (ref === undefined) {
        return false;
    }

    return context.library.typeFor(ref)?.kind === "callback";
};

const isSideCallbackParameter = (context: ModuleContext, parameter: GirParameter): boolean =>
    isCallbackParameter(context, parameter) && !isAsyncReadyCallback(context, parameter);

const isAsyncReadyCallback = (context: ModuleContext, parameter: GirParameter): boolean => {
    const ref = getCallbackType(parameter);
    const name = ref === undefined ? undefined : context.library.nameFor(ref);

    return (
        ref !== undefined &&
        context.library.typeFor(ref)?.kind === "callback" &&
        name?.namespaceName === "Gio" &&
        name.typeName === "AsyncReadyCallback"
    );
};

const renderVariantTypeChecks = (context: ModuleContext, fn: GirFunction): string[] =>
    fn.parameters.flatMap((parameter, index) => {
        if (!parameter.isVariantTypeString) {
            return [];
        }

        const name = parameterIdentifier(parameter, index);

        return [
            renderBlock(
                `if (typeof ${name} === "string" && !${context.qualify("GLib", "VariantType")}.stringIsValid(${name}))`,
                `throw new globalThis.Error(\`Invalid GVariant type string "\${${name}}"\`);`,
            ),
        ];
    });

const renderMethodBody = (context: ModuleContext, fn: GirFunction, options: WriteMethodBodyOptions): string => {
    const { bindingExpression, returnTypeOverride } = options;

    const inputs = planCallArgs(context, fn)
        .map((arg) => arg.inputExpr)
        .filter((expression): expression is string => expression !== undefined);

    const callExpression = `${bindingExpression}(${inputs.join(", ")})`;
    const annotation = returnTypeOverride ?? renderMethodReturnType(context, fn);
    const call = annotation === "void" ? `${callExpression};` : `return ${callExpression} as ${annotation};`;

    return [...renderVariantTypeChecks(context, fn), call].join("\n");
};

const paramDescriptorLiteral = (descriptor: string, options: ParamDescriptorOptions): string => {
    const parts = [`type: ${descriptor}`];

    if (options.direction !== undefined) {
        parts.push(`direction: ${sourceStringLiteral(options.direction)}`);
    }

    parts.push(...PARAM_DESCRIPTOR_FLAGS.filter((flag) => options[flag] === true).map((flag) => `${flag}: true`));

    if (options.closureSignature !== undefined) {
        parts.push(`closureSignature: ${options.closureSignature}`);
    }

    if (options.name !== undefined) {
        parts.push(`name: ${sourceStringLiteral(options.name)}`);
    }

    return `{ ${parts.join(", ")} }`;
};

const renderReturnDescriptor = (context: ModuleContext, fn: GirFunction): ReturnDescriptorPlan => {
    const instanceOffset = fn.instance === undefined ? 0 : 1;

    const descriptor = preserveNullableArray(
        context,
        getReturnValue(context, fn),
        renderDescriptor(context, fn.returnValue.type, fn.returnValue.transferOwnership, {
            argIndexOffset: instanceOffset,
            argIndexMap: emittedArgIndices(fn, instanceOffset),
            isReceived: true,
            isValueUnpacked:
                context.library.future.v3ExactOutputTypes || isUnwrappedValue(context, fn.returnValue.type),
            isConst: isConstRecordPosition(context, fn.returnValue),
            isWritableWhenUnique: isLentResult(context, fn),
        }),
    );

    return {
        descriptor,
        isSkipped: isSkippedPrimaryReturn(context.library, fn.returnValue),
    };
};

const lentReadyArgDescriptors = (context: ModuleContext, parameter: GirParameter): Map<number, string> | undefined => {
    const callback = underlyingType(context.library, getCallbackType(parameter));

    if (callback?.kind !== "callback" || !isAsyncReadyCallback(context, parameter)) {
        return undefined;
    }

    return new Map(
        callback.value.parameters.flatMap((argument, index): [number, string][] => {
            const kind = underlyingType(context.library, argument.type)?.kind;

            return kind === "class" || kind === "interface"
                ? [[index, `{ ...${renderParamDescriptor(context, argument, argument.type)}, isCallScoped: true }`]]
                : [];
        }),
    );
};

const planCallArgs = (context: ModuleContext, fn: GirFunction, shouldLendReadyArguments = false): CallArgPlan[] => {
    const plan: CallArgPlan[] = [];

    if (fn.instance !== undefined) {
        plan.push({
            paramLiteral: paramDescriptorLiteral(renderSelfDescriptor(context, fn.instance), {
                isRequired: !fn.instance.nullable,
                isReleased: fn.instance.isReleased,
            }),
            inputExpr: "this",
        });
    }

    const instanceOffset = fn.instance === undefined ? 0 : 1;

    const planContext: PlanArgsContext = {
        fn,
        instanceOffset,
        argIndex: { argIndexOffset: instanceOffset, argIndexMap: emittedArgIndices(fn, instanceOffset) },
        lengthSources: arrayLengthSources(context.library, fn),
        closureIndices: closureAndDestroyIndices(fn),
        folded: foldedLengthIndices(context.library, fn),
        shouldLendReadyArguments,
    };

    for (const [index, parameter] of fn.parameters.entries()) {
        const entry = planParameter(context, parameter, index, planContext);

        if (entry !== undefined) {
            plan.push(entry);
        }
    }

    return plan;
};

const isSkippedPlanParameter = (parameter: GirParameter, index: number, closureIndices: Set<number>): boolean =>
    parameter.isVarargs || closureIndices.has(index);

const isRequiredParameter = (context: ModuleContext, parameter: GirParameter): boolean =>
    !isNullableInput(parameter) &&
    (!isScalarRef(context.library, parameter.type) ||
        primitiveCategoryThroughAliases(context.library, parameter.type) === "pointer" ||
        isPointerValueParameter(context.library, parameter));

const planParameter = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    planContext: PlanArgsContext,
): CallArgPlan | undefined => {
    const { folded, closureIndices, lengthSources } = planContext;

    if (isSkippedPlanParameter(parameter, index, closureIndices)) {
        return undefined;
    }

    if (isOutParameter(parameter)) {
        return planOutParam(context, parameter, planContext.argIndex, folded.has(index));
    }

    if (isCallerAllocatedOut(parameter)) {
        return planCallerOut(context, parameter, planContext.argIndex);
    }

    if (isInoutParameter(parameter)) {
        return planInoutArgument(context, parameter, index, planContext);
    }

    if (lengthSources.has(index)) {
        return planLengthArgument(context, parameter, planContext);
    }

    return planInParam(context, parameter, index, planContext);
};

const planInoutArgument = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const { folded, lengthSources } = planContext;

    return planInoutParam(context, parameter, {
        index,
        argIndex: planContext.argIndex,
        isConsumed: folded.has(index),
        isCount: lengthSources.has(index),
    });
};

const planLengthArgument = (
    context: ModuleContext,
    parameter: GirParameter,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, planContext.argIndex);

    return { paramLiteral: paramDescriptorLiteral(descriptor, {}), inputExpr: undefined };
};

const planOutParam = (
    context: ModuleContext,
    parameter: GirParameter,
    argIndex: ArgIndexOptions,
    isConsumed: boolean,
): CallArgPlan => {
    const descriptor = preserveNullableArray(
        context,
        parameter,
        renderDescriptor(context, parameter.type, parameter.transferOwnership, {
            ...argIndex,
            hasOutIndirection: true,
            isReceived: true,
            isValueUnpacked: context.library.future.v3ExactOutputTypes,
            isConst: isConstRecordPosition(context, parameter),
        }),
    );

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, { direction: "out", isConsumed }),
        inputExpr: undefined,
    };
};

const planCallerOut = (context: ModuleContext, parameter: GirParameter, argIndex: ArgIndexOptions): CallArgPlan => {
    if (isCollectibleCallerOut(context, parameter)) {
        return {
            paramLiteral: paramDescriptorLiteral(
                renderDescriptor(context, parameter.type, "none", { ...argIndex, isValueUnpacked: true }),
                {
                    direction: "out",
                    isCallerAllocated: true,
                    isReleasedOnFailure: parameter.isReleasedOnFailure,
                },
            ),
            inputExpr: renderCallerOutInstance(context, parameter),
        };
    }

    if (isGrowableArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, {
            ...argIndex,
            isValueUnpacked: context.library.future.v3ExactOutputTypes,
        });

        return {
            paramLiteral: paramDescriptorLiteral(`{ ...${descriptor}, isCallerAllocated: true }`, { direction: "out" }),
            inputExpr: undefined,
        };
    }

    if (isFixedArrayCallerOut(context, parameter) || isSizedArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, {
            ...argIndex,
            isCallerAllocated: true,
            isValueUnpacked: context.library.future.v3ExactOutputTypes,
        });

        return {
            paramLiteral: paramDescriptorLiteral(descriptor, { direction: "out" }),
            inputExpr: undefined,
        };
    }

    return {
        paramLiteral: paramDescriptorLiteral(renderDescriptor(context, parameter.type, "none", argIndex), {}),
        inputExpr: "undefined",
    };
};

const planInoutParam = (
    context: ModuleContext,
    parameter: GirParameter,
    options: {
        index: number;
        argIndex: ArgIndexOptions;
        isConsumed: boolean;
        isCount: boolean;
    },
): CallArgPlan => {
    const { index, argIndex, isConsumed, isCount } = options;

    if (isHandlePassedInPlace(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, "none", argIndex);

        return {
            paramLiteral: paramDescriptorLiteral(descriptor, {
                direction: "inout",
                isCallerAllocated: true,
                isConsumed: true,
                isRequired: isRequiredParameter(context, parameter),
                name: parameterIdentifier(parameter, index),
            }),
            inputExpr: parameterIdentifier(parameter, index),
        };
    }

    const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, {
        ...argIndex,
        hasOutIndirection: true,
        isValueUnpacked: context.library.future.v3ExactOutputTypes,
    });

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, {
            direction: "inout",
            isConsumed,
            isRequired: !isCount && isRequiredParameter(context, parameter),
            ...inputConversionOptions(context, parameter),
            ...(isCount ? {} : { name: parameterIdentifier(parameter, index) }),
        }),
        inputExpr: isCount ? undefined : parameterCallExpression(parameter, index),
    };
};

const nullOnlyDescriptor = (context: ModuleContext, parameter: GirParameter): string | undefined => {
    if (!isNullOnlyHashTable(context.library, parameter)) {
        return undefined;
    }

    context.addRuntimeInternalImport("opaquePointerT");

    return tOpaquePointer("GLib.HashTable", "borrowed");
};

const planInParam = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const { fn, shouldLendReadyArguments } = planContext;
    const lentArgDescriptors = shouldLendReadyArguments ? lentReadyArgDescriptors(context, parameter) : undefined;

    const callback = renderCallbackType(
        context,
        parameter,
        lentArgDescriptors ?? itemComparatorArgDescriptors(context, fn, parameter),
        planContext.argIndex.argIndexOffset,
    );

    const base =
        callback ??
        nullOnlyDescriptor(context, parameter) ??
        (parameter.isSizeOrAll ? tSizeOrAll : undefined) ??
        withRecordPassing(
            context,
            parameter,
            renderDescriptor(context, parameter.type, parameter.transferOwnership, {
                ...planContext.argIndex,
                isConst: isConstRecordPosition(context, parameter),
            }),
        );

    const descriptor = isPointerValueParameter(context.library, parameter)
        ? tPointerValue(base)
        : withStringLengths(parameter, base, planContext.argIndex);

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, {
            isRequired: isRequiredParameter(context, parameter),
            isReleased: parameter.isReleased,
            ...inputConversionOptions(context, parameter, lentArgDescriptors),
            name: parameterIdentifier(parameter, index),
        }),
        inputExpr: inputExpression(context, parameter, index),
    };
};

const inputExpression = (context: ModuleContext, parameter: GirParameter, index: number): string => {
    const expression = parameterCallExpression(parameter, index);
    const type = underlyingType(context.library, parameter.type);

    return type?.kind === "callback" && isCompletedFromPromise(context.library, type.value)
        ? `${context.addRuntimeInternalImport("completeFromPromise")}(${sourceStringLiteral(type.value.name)}, ${expression})`
        : expression;
};

const holdsValues = (context: ModuleContext, ref: TypeId): boolean => {
    const type = context.library.typeFor(ref);
    const element = type?.kind === "hashtable" ? type.value : collectionElement(type);

    return isValueType(context, ref) || (element !== undefined && isValueType(context, element));
};

const inputConversionOptions = (
    context: ModuleContext,
    parameter: GirParameter,
    argOverrides?: Map<number, string>,
): Pick<ParamDescriptorOptions, "isValueRead" | "isClosureInvoked" | "closureSignature"> => {
    const ref = parameter.type;

    if (ref !== undefined && isClosureType(context, ref)) {
        const signature = parameter.closureSignature;

        return signature === undefined
            ? { isClosureInvoked: true }
            : {
                  isClosureInvoked: true,
                  closureSignature: context.hoistDescriptor(
                      renderDescriptor(context, signature, "none", { argOverrides }),
                  ),
              };
    }

    return ref !== undefined && isValueRead(context, parameter) && holdsValues(context, ref)
        ? { isValueRead: true }
        : {};
};

const collectionElement = (type: GirType | undefined): TypeId | undefined =>
    type?.kind === "carray" || type?.kind === "list" ? type.element : undefined;

const parameterCallExpression = (parameter: GirParameter, index: number): string =>
    parameter.isIgnoredTrust ? "false" : parameterIdentifier(parameter, index);

export {
    type CallbackOverload,
    isAsyncReadyCallback,
    isCallbackParameter,
    isCancellable,
    isNullableInput,
    isRequiredParameter,
    isTextMethod,
    LOOKED_UP_CALLBACK_DEPRECATION,
    lookedUpCallbackSignature,
    memberName,
    methodExportName,
    renderMethodSignature,
    renderMethodReturnType,
    returnedOutParameters,
    finishCallExpression,
    promiseBindingName,
    renderPromisifiedDefinition,
    renderPromisifiedSignature,
    requiresTextArguments,
    resultClassTypeParameters,
    shouldTrimFinishBoolean,
    renderMethodBody,
    renderReturnDescriptor,
    planCallArgs,
};
