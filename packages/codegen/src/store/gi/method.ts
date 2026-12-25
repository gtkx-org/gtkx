import { tOpaquePointer, tPointerValue, tSizeOrAll } from "../../analysis/descriptor.js";
import { callbackIgnoredParameters } from "../../analysis/callback-shape.js";
import { isNullOnlyHashTable } from "../../analysis/hash-table-admission.js";
import { isPointerValueParameter } from "../../analysis/scalar-pointer.js";
import { camelCase, escapeIdentifierStart, sourceStringLiteral } from "@gtkx/utils";
import { callbackAsFunction } from "../../gir/callback.js";
import type { GirFunction } from "../../gir/function.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { renderBlock } from "../../writer/emit.js";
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
import { renderParameterTsType, renderReceivedTsType, renderTsType } from "../../analysis/ts-type.js";
import {
    isScalarRef,
    primitiveCategoryFor,
    primitiveCategoryThroughAliases,
    underlyingType,
} from "../../analysis/type-shape.js";
import {
    type GirParameter,
    type GirReturnValue,
    isCallerAllocatedOut,
    isInoutParameter,
    isOutParameter,
} from "../../gir/parameter.js";
import { resultClassParameter } from "../../gir/result-class-parameters.js";
import type { TypeId } from "../../gir/type-id.js";
import { getCallbackType, keptReadyCallback } from "./async.js";
import { gtypeParamTsType } from "./gtype-binding.js";
import { itemComparatorArgDescriptors, itemComparatorTsType } from "./item-comparators.js";
import {
    isBytesType,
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
    /** Whether the parameter also accepts an `AbortSignal`, which a promisified function turns into its cancellable. */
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

type PromisifiedSignature = {
    signature: string;
    returnType: string;
    /** The signature of the overload that takes the ready callback the function keeps. */
    callbackSignature: string | undefined;
};

type PromisifyContext = {
    context: ModuleContext;
    asyncFn: GirFunction;
    closureIndices: Set<number>;
    lengthSources: Map<number, number[]>;
};

type AdaptedPromisifyContext = PromisifyContext & {
    cancellableIndex: number;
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
    isUnpacked: boolean;
};

type ParamDescriptorOptions = {
    direction?: "out" | "inout";
    isCallerAllocated?: boolean;
    isConsumed?: boolean;
    isUnpacked?: boolean;
    isRequired?: boolean;
    isReleased?: boolean;
    isReleasedOnFailure?: boolean;
    isValueRead?: boolean;
    isClosureInvoked?: boolean;
    closureSignature?: string;
    name?: string;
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
    lendsReadyArguments: boolean;
};

const memberName = (girName: string): string => escapeIdentifierStart(camelCase(girName));
const methodExportName = (fn: GirFunction): string => memberName(fn.name);

const isNullableInput = (parameter: GirParameter): boolean => parameter.nullable || parameter.optional;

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

/** Deprecates the overload that takes a function for a callback that the callee looks up by its address. */
const LOOKED_UP_CALLBACK_DEPRECATION =
    "/**\n * @deprecated Since 2.10. Pass `null`. The call never finds a function that JavaScript added. " +
    "This overload will be removed in 3.0.\n */\n";

/** The signature of the overload that takes a function for a callback `fn` looks up by its address, when it has one. */
const lookedUpCallbackSignature = (context: ModuleContext, fn: GirFunction): string | undefined =>
    fn.parameters.some((parameter) => parameter.isLookedUpCallback)
        ? renderMethodSignature(context, {
              ...fn,
              parameters: fn.parameters.map((parameter) => ({ ...parameter, isLookedUpCallback: false })),
          })
        : undefined;

const isValueRead = (parameter: GirParameter): boolean =>
    !isInoutParameter(parameter) && parameter.cType?.includes("const ") === true;

const isBytesRead = (parameter: GirParameter): boolean => parameter.direction === "in";

/**
 * The function that a closure parameter takes, where the override tables name the callback it is invoked as. A closure
 * gets no location for an error, so it receives the callback's arguments without that one.
 */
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
                  isValueWidened: isValueRead(parameter),
                  isBytesWidened: isBytesRead(parameter),
                  isClosureWidened: handler === undefined,
                  isTextWidened: true,
                  canAcceptTypedArrayViews: parameter.transferOwnership === "none",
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
        : renderReceivedTsType(context, ref, { isNullable, isReadonly });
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

    return renderReceivedTsType(context, parameter.type, {
        isNullable:
            isNullableResult(context, parameter) &&
            !(isCallerAllocatedOut(parameter) && isCollectibleCallerOut(context, parameter)) &&
            !isGrowableArrayCallerOut(context, parameter),
        isReadonly: isReadonlyResult(context, parameter),
    });
};

/** The type parameter that stands for the class or GType a result-class parameter is given. */
const RESULT_CLASS = "C";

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

/**
 * The type parameters of a call whose result is an instance of the class its GType parameter names: the class or GType
 * the call is given, whose instances extend the type GIR gives the result, which `finishFn` returns for an
 * asynchronous call. Empty for any other call.
 */
const resultClassTypeParameters = (context: ModuleContext, fn: GirFunction, finishFn?: GirFunction): string => {
    if (resultClassParameter(fn) === undefined) {
        return "";
    }

    const bound = resultClassBound(context, finishFn ?? fn);
    const instanceType = context.addRuntimeTypeImport("TypedClass");
    const constraint = gtypeParamTsType(context, bound === "unknown" ? instanceType : `${bound} & ${instanceType}`);

    return `<${RESULT_CLASS} extends ${constraint}>`;
};

/**
 * The result of a result-class call: an instance of each class the call is given, so a union of classes gives a union
 * of instances, and the type GIR gives the result for a bare GType.
 */
const resultClassType = (context: ModuleContext, boundFn: GirFunction): string => {
    const bound = resultClassBound(context, boundFn);
    const anyClass = context.addRuntimeTypeImport("AnyClass");
    const instance = bound === "unknown" ? "infer I" : `infer I extends ${bound}`;

    return `(${RESULT_CLASS} extends ${anyClass}<${instance}> ? I : ${bound})`;
};

const isNullableResult = (context: ModuleContext, value: { type?: TypeId | undefined; nullable: boolean }): boolean =>
    value.nullable && !isEmptyWhenNull(underlyingType(context.library, value.type));

/**
 * What `fn` returns. Under `future.v3NullableGetters`, a property's getter returns what the property reads, so it can
 * return `null` where reading the property can.
 */
const getReturnValue = (context: ModuleContext, fn: GirFunction): GirReturnValue => {
    const property = context.library.future.v3NullableGetters ? findGetterProperty(context, fn) : undefined;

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

const collectPromisifiedArguments = (promisify: PromisifyContext, cancellableIndex: number): string[] =>
    promisify.asyncFn.parameters.flatMap((parameter, index) =>
        parameter.isVarargs || index === cancellableIndex || shouldSkipPromisifiedParameter(promisify, parameter, index)
            ? []
            : [promisifiedArgument(promisify, parameter, index)],
    );

const renderCancellableExpression = (parameters: GirParameter[], cancellableIndex: number): string => {
    if (cancellableIndex < 0) {
        return "null";
    }

    const parameter = parameters[cancellableIndex];

    return parameter === undefined ? "null" : parameterIdentifier(parameter, cancellableIndex);
};

/* Unlike other throwing finish functions, these return FALSE without an error when the search finds no match. */
const RESULT_BOOLEAN_FINISH_FUNCTIONS: Set<string | undefined> = new Set([
    "gtk_source_search_context_backward_finish",
    "gtk_source_search_context_forward_finish",
]);

const shouldTrimFinishBoolean = (context: ModuleContext, finishFn: GirFunction): boolean =>
    finishFn.throws &&
    !RESULT_BOOLEAN_FINISH_FUNCTIONS.has(finishFn.cIdentifier) &&
    !shouldOmitPrimaryReturn(context.library, finishFn.returnValue) &&
    primitiveCategoryFor(context.library, finishFn.returnValue.type) === "boolean" &&
    returnedOutParameters(context, finishFn).length > 0;

const promisifiedFinishExpression = (
    context: ModuleContext,
    finishFn: GirFunction,
    finishExpression: string,
): string => {
    if (!shouldTrimFinishBoolean(context, finishFn)) {
        return finishExpression;
    }

    context.addRuntimeInternalImport("trimFinish");

    return `trimFinish(${finishExpression})`;
};

const renderPromisifiedBody = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingExpression: string,
    returnType: string,
): string => {
    const call = promisifiedCall(context, asyncFn, finishTarget, bindingExpression);

    return resultClassParameter(asyncFn) === undefined ? `return ${call};` : `return ${call} as ${returnType};`;
};

const promisifiedCall = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingExpression: string,
): string => {
    const cancellableIndex = findCancellableIndex(context, asyncFn.parameters);

    if (cancellableIndex < 0 || hasAdaptedCallback(context, asyncFn)) {
        return adaptedPromisifiedCall(context, asyncFn, finishTarget, bindingExpression);
    }

    context.addRuntimeImport("promisify");
    const finish = promisifiedFinishExpression(context, finishTarget.fn, finishTarget.expression);

    const promisifyContext: PromisifyContext = {
        context,
        asyncFn,
        closureIndices: closureAndDestroyIndices(asyncFn),
        lengthSources: arrayLengthSources(context.library, asyncFn),
    };

    const leadingExpressions: string[] = [];

    if (asyncFn.instance !== undefined) {
        leadingExpressions.push("this");
    }

    leadingExpressions.push(...collectPromisifiedArguments(promisifyContext, cancellableIndex));
    const cancellableExpression = renderCancellableExpression(asyncFn.parameters, cancellableIndex);
    const leadingArguments = leadingExpressions.length > 0 ? `, ${leadingExpressions.join(", ")}` : "";

    return `promisify(${bindingExpression}, ${finish}, ${cancellableExpression}${leadingArguments})`;
};

const hasAdaptedCallback = (context: ModuleContext, fn: GirFunction): boolean =>
    fn.parameters.some(
        (parameter) => isSideCallbackParameter(context, parameter) || parameter.closureSignature !== undefined,
    );

const adaptedArgument = (
    promisify: AdaptedPromisifyContext,
    parameter: GirParameter,
    index: number,
): string | undefined => {
    if (
        parameter.isVarargs ||
        promisify.closureIndices.has(index) ||
        promisify.lengthSources.has(index) ||
        (isOutParameter(parameter) && !isCallerAllocatedOut(parameter))
    ) {
        return undefined;
    }

    if (isAsyncReadyCallback(promisify.context, parameter)) {
        return "__callback";
    }

    if (index === promisify.cancellableIndex) {
        return "__cancellable";
    }

    return promisifiedArgument(promisify, parameter, index);
};

const collectAdaptedArguments = (promisify: AdaptedPromisifyContext): string[] =>
    promisify.asyncFn.parameters.flatMap((parameter, index) => {
        const expression = adaptedArgument(promisify, parameter, index);

        return expression === undefined ? [] : [expression];
    });

const adaptedArguments = (context: ModuleContext, asyncFn: GirFunction, cancellableIndex: number): string[] => {
    const promisify: AdaptedPromisifyContext = {
        context,
        asyncFn,
        cancellableIndex,
        closureIndices: closureAndDestroyIndices(asyncFn),
        lengthSources: arrayLengthSources(context.library, asyncFn),
    };
    const expressions = collectAdaptedArguments(promisify);

    if (asyncFn.instance !== undefined) {
        expressions.unshift("this");
    }

    return expressions;
};

const adaptedPromisifiedCall = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingExpression: string,
): string => {
    context.addRuntimeImport("promisify");
    const finish = promisifiedFinishExpression(context, finishTarget.fn, finishTarget.expression);
    const cancellableIndex = findCancellableIndex(context, asyncFn.parameters);
    const cancellableExpression = renderCancellableExpression(asyncFn.parameters, cancellableIndex);
    const callArguments = adaptedArguments(context, asyncFn, cancellableIndex).join(", ");
    const adapter = `(__cancellable, __callback) => ${bindingExpression}(${callArguments})`;

    return `promisify(${adapter}, ${finish}, ${cancellableExpression})`;
};

const finishCallExpression = (asyncFn: GirFunction, finishFn: GirFunction, ownerName: string): string => {
    if (asyncFn.instance !== undefined && finishFn.instance === undefined) {
        return `${ownerName}.${methodExportName(finishFn)}.bind(${ownerName})`;
    }

    const receiver = asyncFn.instance?.nullable === true ? `(this ?? ${ownerName}.prototype)` : "this";

    return `${receiver}.${methodExportName(finishFn)}.bind(this)`;
};

const shouldSkipPromisifiedParameter = (promisify: PromisifyContext, parameter: GirParameter, index: number): boolean =>
    isAsyncReadyCallback(promisify.context, parameter) ||
    promisify.closureIndices.has(index) ||
    promisify.lengthSources.has(index) ||
    (isOutParameter(parameter) && !isCallerAllocatedOut(parameter));

const sideCallbackArgument = (parameter: GirParameter, index: number): string => {
    const name = parameterIdentifier(parameter, index);

    return `${name} ?? (() => {})`;
};

const promisifiedArgument = (promisify: PromisifyContext, parameter: GirParameter, index: number): string => {
    const { context } = promisify;

    if (isSideCallbackParameter(context, parameter) && !parameter.nullable) {
        return sideCallbackArgument(parameter, index);
    }

    return parameterCallExpression(context, parameter, index);
};

const findCancellableIndex = (context: ModuleContext, parameters: GirParameter[]): number =>
    parameters.findIndex((parameter) => isCancellable(context, parameter));

const renderPromisifiedSignature = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishFn: GirFunction,
): PromisifiedSignature => {
    const signature = renderInputParameters(context, asyncFn, {
        shouldSkip: (parameter) => isAsyncReadyCallback(context, parameter),
        isOptionalExtra: (parameter) =>
            isCancellable(context, parameter) || isSideCallbackParameter(context, parameter),
        isNullableExtra: (parameter) => isSideCallbackParameter(context, parameter),
        isAbortable: (parameter) => isCancellable(context, parameter),
        direction: "to-native",
    });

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
        signature: withNullableReceiver(context, asyncFn, signature),
        returnType: `Promise<${finishReturn}>`,
        callbackSignature:
            keptReadyCallback(context.library, asyncFn) === undefined
                ? undefined
                : renderMethodSignature(context, asyncFn),
    };
};

/** Deprecates the overload that takes the ready callback a promisified function keeps. */
const READY_CALLBACK_DEPRECATION =
    "/**\n * @deprecated Since 2.3. Leave out the callback and await the returned promise. " +
    "This overload will be removed in 3.0.\n */\n";

/**
 * Name of the binding that a promisified function's promise calls: `bindingName`, unless the function keeps its ready
 * callback, whose arguments that binding does not lend.
 */
const promiseBindingName = (context: ModuleContext, asyncFn: GirFunction, bindingName: string): string =>
    keptReadyCallback(context.library, asyncFn) === undefined ? bindingName : `${bindingName}ForPromise`;

/**
 * Renders a promisified function that `header` declares from a signature and a return type, with a deprecated
 * overload that takes the ready callback when the function keeps it.
 */
const renderPromisifiedDefinition = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingName: string,
    header: (signature: string, returnType: string) => string,
): string => {
    const { signature, returnType } = renderPromisifiedSignature(context, asyncFn, finishTarget.fn);
    const promiseBinding = promiseBindingName(context, asyncFn, bindingName);
    const body = renderPromisifiedBody(context, asyncFn, finishTarget, promiseBinding, returnType);
    const ready = keptReadyCallback(context.library, asyncFn);

    if (ready === undefined) {
        return renderBlock(header(signature, returnType), body);
    }

    const name = parameterIdentifier(ready.parameter, ready.index);
    const readyParameter = `${name}?: ${parameterAnnotation(context, asyncFn, ready.parameter)}`;
    const implementation = signature === "" ? readyParameter : `${signature}, ${readyParameter}`;
    const callbackCall = renderMethodBody(context, asyncFn, { bindingExpression: bindingName });

    return [
        `${header(signature, returnType)};`,
        `${READY_CALLBACK_DEPRECATION}${header(renderMethodSignature(context, asyncFn), "void")};`,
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

/** Refuses each GVariant type string the callee would hand to GLib unchecked, before the call. */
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

    if (options.isCallerAllocated === true) {
        parts.push("isCallerAllocated: true");
    }

    if (options.isConsumed === true) {
        parts.push("isConsumed: true");
    }

    if (options.isUnpacked === true) {
        parts.push("isUnpacked: true");
    }

    if (options.isRequired === true) {
        parts.push("isRequired: true");
    }

    if (options.isReleased === true) {
        parts.push("isReleased: true");
    }

    if (options.isReleasedOnFailure === true) {
        parts.push("isReleasedOnFailure: true");
    }

    if (options.isValueRead === true) {
        parts.push("isValueRead: true");
    }

    if (options.isClosureInvoked === true) {
        parts.push("isClosureInvoked: true");
    }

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
            isConst: isConstRecordPosition(context, fn.returnValue),
            isWritableWhenUnique: isLentResult(context, fn),
        }),
    );

    return {
        descriptor,
        isSkipped: isSkippedPrimaryReturn(context.library, fn.returnValue),
        isUnpacked: isUnwrappedValue(context, fn.returnValue.type),
    };
};

/**
 * The descriptors that lend a ready callback its source object and result, which a promise needs only until its finish
 * function returns. The operation can then end as soon as it has reported back, instead of when JavaScript collects the
 * result.
 */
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

const planCallArgs = (context: ModuleContext, fn: GirFunction, lendsReadyArguments = false): CallArgPlan[] => {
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
        lendsReadyArguments,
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

/**
 * Whether a call refuses `null` and `undefined` for the parameter: it is not nullable, and its value reaches C as a
 * pointer.
 */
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
        context.addRuntimeInternalImport("getHandle");

        return {
            paramLiteral: paramDescriptorLiteral(renderDescriptor(context, parameter.type, "none", argIndex), {
                direction: "out",
                isCallerAllocated: true,
                isUnpacked: isUnpackedOutParameter(context, parameter),
                isReleasedOnFailure: parameter.isReleasedOnFailure,
            }),
            inputExpr: renderCallerOutInstance(context, parameter),
        };
    }

    if (isGrowableArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, argIndex);
        return {
            paramLiteral: paramDescriptorLiteral(`{ ...${descriptor}, isCallerAllocated: true }`, { direction: "out" }),
            inputExpr: undefined,
        };
    }

    if (isFixedArrayCallerOut(context, parameter) || isSizedArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, {
            ...argIndex,
            isCallerAllocated: true,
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
    });

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, {
            direction: "inout",
            isConsumed,
            isRequired: !isCount && isRequiredParameter(context, parameter),
            ...inputConversionOptions(context, parameter),
            ...(isCount ? {} : { name: parameterIdentifier(parameter, index) }),
        }),
        inputExpr: isCount ? undefined : parameterCallExpression(context, parameter, index),
    };
};

/** The descriptor of a hash table that a call takes only `null` for: a handle no function hands out. */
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
    const { fn, lendsReadyArguments } = planContext;
    const lentArgDescriptors = lendsReadyArguments ? lentReadyArgDescriptors(context, parameter) : undefined;

    const callback = renderCallbackType(
        context,
        parameter.type,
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
        inputExpr: parameterCallExpression(context, parameter, index),
    };
};

/** Whether the type is a `GValue`, or an array or hash table of them. */
const holdsValues = (context: ModuleContext, ref: TypeId): boolean => {
    const type = context.library.typeFor(ref);
    const element = type?.kind === "hashtable" ? type.value : collectionElement(type);

    return isValueType(context, ref) || (element !== undefined && isValueType(context, element));
};

/** Whether the call itself converts the argument, to a new `GValue` or to a closure, before anything else. */
const isConvertedByCall = (context: ModuleContext, parameter: GirParameter): boolean => {
    const ref = parameter.type;

    return ref !== undefined && (isClosureType(context, ref) || (isValueRead(parameter) && holdsValues(context, ref)));
};

/** The conversion the call makes to the argument before anything else: to a new `GValue`, or to a closure. */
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

    return ref !== undefined && isValueRead(parameter) && holdsValues(context, ref) ? { isValueRead: true } : {};
};

const bytesArgument = (context: ModuleContext, name: string): string =>
    `${name} instanceof Uint8Array ? ${context.qualify("GLib", "Bytes")}.new(${name}) : ${name}`;

const collectionElement = (type: GirType | undefined): TypeId | undefined =>
    type?.kind === "carray" || type?.kind === "list" ? type.element : undefined;

const parameterCallExpression = (context: ModuleContext, parameter: GirParameter, index: number): string => {
    const name = parameterIdentifier(parameter, index);
    const ref = parameter.type;

    if (parameter.isIgnoredTrust) {
        return "false";
    }

    if (ref === undefined || isConvertedByCall(context, parameter)) {
        return name;
    }

    return isBytesRead(parameter) && isBytesType(context, ref) ? bytesArgument(context, name) : name;
};

export {
    isAsyncReadyCallback,
    isCallbackParameter,
    isCancellable,
    isNullableInput,
    isRequiredParameter,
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
    resultClassTypeParameters,
    shouldTrimFinishBoolean,
    renderMethodBody,
    renderReturnDescriptor,
    planCallArgs,
    READY_CALLBACK_DEPRECATION,
};
