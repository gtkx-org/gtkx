import { tIndirect, tPointerValue } from "../../analysis/descriptor.js";
import { isIndirectScalarParameter, isPointerValueParameter } from "../../analysis/scalar-pointer.js";
import { camelCase, escapeIdentifierStart, sourceStringLiteral } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { renderBlock } from "../../writer/emit.js";
import {
    isEmptyWhenNull,
    isSkippedPrimaryReturn,
    preserveNullableArray,
    renderCallbackType,
    renderByValueRecordDescriptor,
    renderDescriptor,
    renderSelfDescriptor,
    shouldOmitPrimaryReturn,
    transferOwnership,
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
import { renderParameterTsType, renderTsType } from "../../analysis/ts-type.js";
import { primitiveCategoryFor, underlyingType } from "../../analysis/type-shape.js";
import {
    type GirCallable,
    type GirParameter,
    isCallerAllocatedOut,
    isInoutParameter,
    isOutParameter,
} from "../../gir/parameter.js";
import type { TypeId } from "../../gir/type-id.js";
import { areClosuresInvoked } from "./closure-invocation.js";
import { itemComparatorArgDescriptors, itemComparatorTsType } from "./item-comparators.js";
import {
    isBytesType,
    isClosureType,
    isCollectibleCallerOut,
    isFixedArrayCallerOut,
    isSizedArrayCallerOut,
    isGArrayCallerOut,
    isHandlePassedInPlace,
    isHandlePassing,
    isValueType,
    renderCallerOutInstance,
} from "./param-marshal.js";

type InputParameterOptions = {
    shouldSkip: (parameter: GirParameter) => boolean;
    isOptionalExtra: (parameter: GirParameter) => boolean;
    isNullableExtra: (parameter: GirParameter) => boolean;
    direction: TypeDirection;
};

type TypeDirection = "from-native" | "to-native";

type ParameterAnnotationOptions = {
    isForcedNullable?: boolean;
    direction?: TypeDirection;
};

type ReturnedTsTypeOptions = {
    isNullable: boolean;
    transferOwnership: GirParameter["transferOwnership"];
    direction: TypeDirection;
};

type MethodReturnTypeOptions = {
    primaryTypeOverride?: string;
    excludedParameters?: ReadonlySet<GirParameter>;
    direction?: TypeDirection;
};

type CallExpressionOptions = {
    fn: GirFunction;
};

type MarshalledArgumentOptions = {
    context: ModuleContext;
    ref: TypeId;
    name: string;
    isNullable: boolean;
    isValueMarshalled: boolean;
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
};

type ArrayExpression = (parameter: GirParameter, index: number) => string;

const memberName = (girName: string): string => escapeIdentifierStart(camelCase(girName));
const methodExportName = (fn: GirFunction): string => memberName(fn.name);

const isNullableInput = (parameter: GirParameter): boolean => parameter.nullable || parameter.optional;

const arrayLengthArgument = (
    source: GirParameter,
    sourceIndex: number,
    arrayExpression: ArrayExpression = parameterIdentifier,
): string => {
    const identifier = arrayExpression(source, sourceIndex);

    return isNullableInput(source) ? `(${identifier}?.length ?? 0)` : `${identifier}.length`;
};

const listFormat = new Intl.ListFormat("en");

const renderSharedLengthGuard = (fn: GirCallable, indices: number[], arrayExpression: ArrayExpression): string[] => {
    const arrays = indices.flatMap((index) => {
        const parameter = fn.parameters[index];

        return parameter === undefined || isOutParameter(parameter)
            ? []
            : [
                  {
                      name: parameterIdentifier(parameter, index),
                      length: arrayLengthArgument(parameter, index, arrayExpression),
                  },
              ];
    });
    const count = arrays.at(-1);

    if (count === undefined || arrays.length < 2) {
        return [];
    }

    const condition = arrays
        .slice(0, -1)
        .map(({ length }) => `${length} !== ${count.length}`)
        .join(" || ");
    const names = listFormat.format(arrays.map(({ name }) => name));
    const lengths = listFormat.format(arrays.map(({ length }) => `\${${length}}`));

    return [
        renderBlock(
            `if (${condition})`,
            `throw new RangeError(\`${names} must have the same length, got ${lengths}\`);`,
        ),
    ];
};

const renderSharedLengthGuards = (
    context: ModuleContext,
    fn: GirCallable,
    arrayExpression: ArrayExpression = parameterIdentifier,
): string[] =>
    [...arrayLengthSources(context.library, fn).values()].flatMap((indices) =>
        renderSharedLengthGuard(fn, indices, arrayExpression),
    );

const withNullableReceiver = (context: ModuleContext, fn: GirFunction, parameters: string): string => {
    if (fn.instance?.nullable !== true) {
        return parameters;
    }

    const receiver = `this: ${renderTsType(context, fn.instance.type, true)}`;

    return parameters === "" ? receiver : `${receiver}, ${parameters}`;
};

const instanceHandleExpression = (instance: GirParameter): string =>
    instance.nullable ? "this == null ? null : getHandle(this)" : "getHandle(this)";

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
        direction,
    });

    return withNullableReceiver(context, fn, parameters);
};

const closureAnnotation = (context: ModuleContext, base: string): string => {
    context.addRuntimeTypeImport("ClosureCallback");

    return `${base} | ClosureCallback`;
};

const requiresClosureMarshal = (context: ModuleContext, fn: GirFunction, ref: TypeId): boolean =>
    isClosureType(context, ref) && areClosuresInvoked(fn);

const requiresClosureAnnotation = (context: ModuleContext, fn: GirFunction, parameter: GirParameter): boolean =>
    parameter.type !== undefined && requiresClosureMarshal(context, fn, parameter.type);

const isValueRead = (parameter: GirParameter): boolean =>
    !isInoutParameter(parameter) && parameter.cType?.includes("const ") === true;

const isBytesRead = (parameter: GirParameter): boolean => parameter.direction === "in";

const parameterAnnotation = (
    context: ModuleContext,
    fn: GirFunction,
    parameter: GirParameter,
    options: ParameterAnnotationOptions = {},
): string => {
    const { isForcedNullable = false, direction = "to-native" } = options;
    const comparator = itemComparatorTsType(context, fn, parameter);

    if (comparator !== undefined) {
        return comparator;
    }

    const isNullable = parameter.nullable || isForcedNullable;
    const base =
        direction === "to-native"
            ? renderParameterTsType(context, parameter.type, {
                  isNullable,
                  isValueWidened: isValueRead(parameter),
                  isBytesWidened: isBytesRead(parameter),
                  canAcceptTypedArrayViews: parameter.transferOwnership === "none",
              })
            : renderTsType(context, parameter.type, isNullable);

    return requiresClosureAnnotation(context, fn, parameter) ? closureAnnotation(context, base) : base;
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
            const annotation = parameterAnnotation(context, fn, parameter, {
                isForcedNullable: options.isNullableExtra(parameter) || isPositionalOptional,
                direction: options.direction,
            });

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
            isGArrayCallerOut(context, parameter))) ||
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

    const { isNullable, transferOwnership, direction } = options;

    return direction === "to-native"
        ? renderParameterTsType(context, ref, {
              isNullable,
              isValueWidened: false,
              canAcceptTypedArrayViews: transferOwnership === "none",
          })
        : renderTsType(context, ref, isNullable);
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
            canAcceptTypedArrayViews: parameter.transferOwnership === "none",
        });
    }

    return renderTsType(context, parameter.type, isNullableResult(context, parameter));
};

const isNullableResult = (context: ModuleContext, value: { type?: TypeId | undefined; nullable: boolean }): boolean =>
    value.nullable && !isEmptyWhenNull(underlyingType(context.library, value.type));

const primaryReturnType = (
    context: ModuleContext,
    fn: GirFunction,
    override: string | undefined,
    direction: TypeDirection,
): string | undefined => {
    if (shouldOmitPrimaryReturn(context.library, fn.returnValue)) {
        return undefined;
    }

    const isNullable = direction === "to-native" ? fn.returnValue.nullable : isNullableResult(context, fn.returnValue);

    if (override === undefined) {
        return renderReturnedTsType(context, fn.returnValue.type, {
            isNullable,
            transferOwnership: fn.returnValue.transferOwnership,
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
    const primary = primaryReturnType(context, fn, primaryTypeOverride, direction);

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

    context.addRuntimeImport("trimFinish");

    return `trimFinish(${finishExpression})`;
};

const renderPromisifiedBody = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingExpression: string,
): string =>
    [
        ...renderSharedLengthGuards(context, asyncFn),
        renderPromisifiedCall(context, asyncFn, finishTarget, bindingExpression),
    ].join("\n");

const renderPromisifiedCall = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishTarget: { fn: GirFunction; expression: string },
    bindingExpression: string,
): string => {
    const cancellableIndex = findCancellableIndex(context, asyncFn.parameters);

    if (cancellableIndex < 0 || hasSideCallback(context, asyncFn)) {
        return renderAdaptedPromisifiedBody(context, asyncFn, finishTarget, bindingExpression);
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
        context.addRuntimeInternalImport("getHandle");
        leadingExpressions.push(instanceHandleExpression(asyncFn.instance));
    }

    leadingExpressions.push(...collectPromisifiedArguments(promisifyContext, cancellableIndex));
    const cancellableExpression = renderCancellableExpression(asyncFn.parameters, cancellableIndex);
    const leadingArguments = leadingExpressions.length > 0 ? `, ${leadingExpressions.join(", ")}` : "";

    return `return promisify(${bindingExpression}, ${finish}, ${cancellableExpression}${leadingArguments});`;
};

const hasSideCallback = (context: ModuleContext, fn: GirFunction): boolean =>
    fn.parameters.some((parameter) => isSideCallbackParameter(context, parameter));

const adaptedArgument = (
    promisify: AdaptedPromisifyContext,
    parameter: GirParameter,
    index: number,
): string | undefined => {
    if (
        parameter.isVarargs ||
        promisify.closureIndices.has(index) ||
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
        context.addRuntimeInternalImport("getHandle");
        expressions.unshift(instanceHandleExpression(asyncFn.instance));
    }

    return expressions;
};

const renderAdaptedPromisifiedBody = (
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

    return `return promisify(${adapter}, ${finish}, ${cancellableExpression});`;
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
    (isOutParameter(parameter) && !isCallerAllocatedOut(parameter));

const sideCallbackArgument = (parameter: GirParameter, index: number): string => {
    const name = parameterIdentifier(parameter, index);

    return `${name} ?? (() => {})`;
};

const promisifiedArgument = (promisify: PromisifyContext, parameter: GirParameter, index: number): string => {
    const { context, asyncFn, lengthSources } = promisify;
    const sourceIndex = lengthSources.get(index)?.at(-1);
    const source = sourceIndex === undefined ? undefined : asyncFn.parameters[sourceIndex];

    if (sourceIndex !== undefined && source !== undefined) {
        return arrayLengthArgument(source, sourceIndex);
    }

    if (isSideCallbackParameter(context, parameter)) {
        return sideCallbackArgument(parameter, index);
    }

    return parameterCallExpression(context, parameter, index, { fn: asyncFn });
};

const findCancellableIndex = (context: ModuleContext, parameters: GirParameter[]): number =>
    parameters.findIndex((parameter) => isCancellable(context, parameter));

const renderPromisifiedSignature = (
    context: ModuleContext,
    asyncFn: GirFunction,
    finishFn: GirFunction,
): { signature: string; returnType: string } => {
    const signature = renderInputParameters(context, asyncFn, {
        shouldSkip: (parameter) => isAsyncReadyCallback(context, parameter),
        isOptionalExtra: (parameter) =>
            isCancellable(context, parameter) || isSideCallbackParameter(context, parameter),
        isNullableExtra: (parameter) => isSideCallbackParameter(context, parameter),
        direction: "to-native",
    });

    const finishReturn = shouldTrimFinishBoolean(context, finishFn)
        ? foldOutParamShape(
              undefined,
              returnedOutParameters(context, finishFn).map(({ parameter }) =>
                  renderOutTsType(context, parameter, "from-native"),
              ),
          )
        : renderMethodReturnType(context, finishFn);

    return { signature: withNullableReceiver(context, asyncFn, signature), returnType: `Promise<${finishReturn}>` };
};

const isCancellable = (context: ModuleContext, parameter: GirParameter): boolean =>
    parameter.type !== undefined && context.library.nameFor(parameter.type)?.typeName === "Cancellable";

const isCallbackParameter = (context: ModuleContext, parameter: GirParameter): boolean => {
    const ref = parameter.type;

    if (ref === undefined) {
        return false;
    }

    return context.library.typeFor(ref)?.kind === "callback";
};

const isSideCallbackParameter = (context: ModuleContext, parameter: GirParameter): boolean =>
    isCallbackParameter(context, parameter) && !isAsyncReadyCallback(context, parameter);

const isAsyncReadyCallback = (context: ModuleContext, parameter: GirParameter): boolean => {
    const ref = parameter.type;
    const name = ref === undefined ? undefined : context.library.nameFor(ref);

    return (
        ref !== undefined &&
        context.library.typeFor(ref)?.kind === "callback" &&
        name?.namespaceName === "Gio" &&
        name.typeName === "AsyncReadyCallback"
    );
};

const renderMethodBody = (context: ModuleContext, fn: GirFunction, options: WriteMethodBodyOptions): string => {
    const { bindingExpression, returnTypeOverride } = options;

    const inputs = planCallArgs(context, fn)
        .map((arg) => arg.inputExpr)
        .filter((expression): expression is string => expression !== undefined);

    const callExpression = `${bindingExpression}(${inputs.join(", ")})`;
    const annotation = returnTypeOverride ?? renderMethodReturnType(context, fn);
    const call = annotation === "void" ? `${callExpression};` : `return ${callExpression} as ${annotation};`;

    return [...renderSharedLengthGuards(context, fn), call].join("\n");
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

    return `{ ${parts.join(", ")} }`;
};

const renderReturnDescriptor = (context: ModuleContext, fn: GirFunction): ReturnDescriptorPlan => {
    const instanceOffset = fn.instance === undefined ? 0 : 1;

    const descriptor = preserveNullableArray(
        context,
        fn.returnValue,
        renderDescriptor(context, fn.returnValue.type, fn.returnValue.transferOwnership, {
            argIndexOffset: instanceOffset,
            argIndexMap: emittedArgIndices(fn, instanceOffset),
            isNewlyCreated: fn.instance === undefined,
            isReceived: true,
        }),
    );

    return {
        descriptor,
        isSkipped: isSkippedPrimaryReturn(context.library, fn.returnValue),
        isUnpacked: isUnwrappedValue(context, fn.returnValue.type),
    };
};

const planCallArgs = (context: ModuleContext, fn: GirFunction): CallArgPlan[] => {
    const plan: CallArgPlan[] = [];

    if (fn.instance !== undefined) {
        context.addRuntimeInternalImport("getHandle");

        plan.push({
            paramLiteral: `{ type: ${renderSelfDescriptor(context, fn.instance)} }`,
            inputExpr: instanceHandleExpression(fn.instance),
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

const isRequiredParameter = (parameter: GirParameter): boolean => !isNullableInput(parameter);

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

    const sourceIndex = lengthSources.get(index)?.at(-1);

    if (sourceIndex !== undefined) {
        return planLengthArgument(context, parameter, sourceIndex, planContext);
    }

    return planInParam(context, parameter, index, planContext);
};

const planInoutArgument = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const { fn, folded, lengthSources } = planContext;
    const lengthSourceIndex = lengthSources.get(index)?.at(-1);
    const lengthSourceParam = lengthSourceIndex === undefined ? undefined : fn.parameters[lengthSourceIndex];

    const lengthSource =
        lengthSourceIndex !== undefined && lengthSourceParam !== undefined
            ? { source: lengthSourceParam, index: lengthSourceIndex }
            : undefined;

    return planInoutParam(context, parameter, {
        fn,
        index,
        argIndex: planContext.argIndex,
        isConsumed: folded.has(index),
        lengthSource,
    });
};

const planLengthArgument = (
    context: ModuleContext,
    parameter: GirParameter,
    sourceIndex: number,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const source = planContext.fn.parameters[sourceIndex];
    const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, planContext.argIndex);

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, {}),
        inputExpr: source === undefined ? "0" : arrayLengthArgument(source, sourceIndex),
    };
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
        }),
    );

    return {
        paramLiteral: paramDescriptorLiteral(
            isIndirectScalarParameter(context.library, parameter)
                ? tIndirect(descriptor, transferOwnership(parameter.transferOwnership))
                : descriptor,
            { direction: "out", isConsumed },
        ),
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
            }),
            inputExpr: renderCallerOutInstance(context, parameter),
        };
    }

    if (isGArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, parameter.transferOwnership, argIndex);
        return {
            paramLiteral: paramDescriptorLiteral(`{ ...${descriptor}, isCallerAllocated: true }`, { direction: "out" }),
            inputExpr: undefined,
        };
    }

    if (isFixedArrayCallerOut(context, parameter) || isSizedArrayCallerOut(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, "none", {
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
        fn: GirFunction;
        index: number;
        argIndex: ArgIndexOptions;
        isConsumed: boolean;
        lengthSource?: { source: GirParameter; index: number } | undefined;
    },
): CallArgPlan => {
    const { fn, index, argIndex, isConsumed, lengthSource } = options;

    if (isHandlePassedInPlace(context, parameter)) {
        const descriptor = renderDescriptor(context, parameter.type, "none", argIndex);

        return {
            paramLiteral: paramDescriptorLiteral(descriptor, {
                direction: "inout",
                isCallerAllocated: true,
                isConsumed: true,
                isRequired: isRequiredParameter(parameter),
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
            isRequired: lengthSource === undefined && isRequiredParameter(parameter),
        }),
        inputExpr:
            lengthSource === undefined
                ? parameterCallExpression(context, parameter, index, { fn })
                : arrayLengthArgument(lengthSource.source, lengthSource.index),
    };
};

const planInParam = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    planContext: PlanArgsContext,
): CallArgPlan => {
    const { fn } = planContext;

    const callback = renderCallbackType(
        context,
        parameter.type,
        parameter,
        itemComparatorArgDescriptors(context, fn, parameter),
        planContext.argIndex.argIndexOffset,
    );

    const base =
        callback ??
        renderByValueRecordDescriptor(
            context,
            parameter,
            renderDescriptor(context, parameter.type, parameter.transferOwnership, planContext.argIndex),
        );
    const descriptor = isIndirectScalarParameter(context.library, parameter)
        ? tIndirect(base, transferOwnership(parameter.transferOwnership))
        : isPointerValueParameter(context.library, parameter)
          ? tPointerValue(base)
          : base;

    return {
        paramLiteral: paramDescriptorLiteral(descriptor, { isRequired: isRequiredParameter(parameter) }),
        inputExpr: parameterCallExpression(context, parameter, index, { fn }),
    };
};

const nullableHandleExpression = (name: string): string => `${name} == null ? null : getHandle(${name})`;

const handleArgument = (context: ModuleContext, name: string, isNullable: boolean): string => {
    context.addRuntimeInternalImport("getHandle");

    return isNullable ? nullableHandleExpression(name) : `getHandle(${name})`;
};

const closureArgument = (context: ModuleContext, name: string, isNullable: boolean): string => {
    const helper = isNullable ? "tryToClosure" : "toClosure";
    context.addRuntimeInternalImport(helper);

    return `${helper}(${name})`;
};

const valueArgument = (context: ModuleContext, name: string, isNullable: boolean): string => {
    const helper = isNullable ? "tryToValueHandle" : "toValueHandle";
    context.addRuntimeInternalImport(helper);

    return `${helper}(${name})`;
};

const bytesArgument = (context: ModuleContext, name: string, isNullable: boolean): string => {
    context.addRuntimeInternalImport("getHandle");
    const bytes = `getHandle(${name} instanceof Uint8Array ? ${context.qualify("GLib", "Bytes")}.new(${name}) : ${name})`;

    return isNullable ? `${name} == null ? null : ${bytes}` : bytes;
};

const hashtableArgument = (
    context: ModuleContext,
    valueRef: TypeId,
    name: string,
    isValueMarshalled: boolean,
): string => {
    context.addRuntimeInternalImport("toHashTableEntries");

    if (isValueMarshalled && isValueType(context, valueRef)) {
        context.addRuntimeInternalImport("toValueHandle");

        return `toHashTableEntries(${name})?.map(([k, v]) => [k, toValueHandle(v)]) ?? null`;
    }

    if (isHandlePassing(context, valueRef)) {
        context.addRuntimeInternalImport("getHandle");

        return `toHashTableEntries(${name})?.map(([k, v]) => [k, ${nullableHandleExpression("v")}]) ?? null`;
    }

    return `toHashTableEntries(${name})`;
};

const mapItemExpression = (name: string, isNullable: boolean, helper: string): string =>
    isNullable ? `${name}?.map((item) => ${helper}(item))` : `${name}.map((item) => ${helper}(item))`;

const itemHelper = (context: ModuleContext, element: TypeId, isValueMarshalled: boolean): string => {
    const helper = isValueMarshalled && isValueType(context, element) ? "toValueHandle" : "getHandle";
    context.addRuntimeInternalImport(helper);

    return helper;
};

const collectionArgument = (options: MarshalledArgumentOptions & { type: GirType | undefined }): string | undefined => {
    const { context, type, name, isNullable, isValueMarshalled } = options;

    if (type?.kind === "hashtable") {
        return hashtableArgument(context, type.value, name, isValueMarshalled);
    }

    const element = mappableElement(context, type);

    if (element === undefined) {
        return undefined;
    }

    return mapItemExpression(name, isNullable, itemHelper(context, element, isValueMarshalled));
};

const mappableElement = (context: ModuleContext, type: GirType | undefined): TypeId | undefined => {
    if (type?.kind === "carray") {
        return mappableRef(context, type.element);
    }

    return type?.kind === "list" ? mappableRef(context, type.element) : undefined;
};

const mappableRef = (context: ModuleContext, element: TypeId): TypeId | undefined =>
    isHandlePassing(context, element) ? element : undefined;

const parameterCallExpression = (
    context: ModuleContext,
    parameter: GirParameter,
    index: number,
    options: CallExpressionOptions,
): string => {
    const { fn } = options;
    const name = parameterIdentifier(parameter, index);
    const ref = parameter.type;

    if (ref === undefined) {
        return name;
    }

    const isNullable = isNullableInput(parameter);

    if (requiresClosureMarshal(context, fn, ref)) {
        return closureArgument(context, name, isNullable);
    }

    if (isBytesRead(parameter) && isBytesType(context, ref)) {
        return bytesArgument(context, name, isNullable);
    }

    const marshalled = marshalledArgument({
        context,
        ref,
        name,
        isNullable,
        isValueMarshalled: isValueRead(parameter),
    });

    if (marshalled !== undefined) {
        return marshalled;
    }

    const type = context.library.typeFor(ref);

    return (
        collectionArgument({
            context,
            ref,
            type,
            name,
            isNullable,
            isValueMarshalled: isValueRead(parameter),
        }) ?? name
    );
};

const marshalledArgument = (options: MarshalledArgumentOptions): string | undefined => {
    const { context, ref, name, isNullable, isValueMarshalled } = options;

    if (isValueMarshalled && isValueType(context, ref)) {
        return valueArgument(context, name, isNullable);
    }

    return isHandlePassing(context, ref) ? handleArgument(context, name, isNullable) : undefined;
};

export {
    type ArrayExpression,
    arrayLengthArgument,
    isCallbackParameter,
    isNullableInput,
    memberName,
    methodExportName,
    renderMethodSignature,
    renderMethodReturnType,
    returnedOutParameters,
    renderPromisifiedBody,
    finishCallExpression,
    renderPromisifiedSignature,
    shouldTrimFinishBoolean,
    renderMethodBody,
    renderReturnDescriptor,
    renderSharedLengthGuards,
    planCallArgs,
};
