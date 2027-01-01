import { isRecord } from "@gtkx/utils";
import type { GirAnnotations } from "./annotations.js";
import type { ParseContext } from "./type-id.js";
import {
    type ArrayLength,
    PARAMETER_ARRAY_LENGTH_OVERRIDES,
    RETURN_ARRAY_LENGTH_OVERRIDES,
} from "./array-length-overrides.js";
import { PARAMETER_C_TYPE_OVERRIDES } from "./c-type-overrides.js";
import { PARAMETER_CLOSURE_HANDLERS, PARAMETER_CLOSURE_SIGNATURES } from "./closure-signatures.js";
import {
    type DirectionOverride,
    PARAMETER_DIRECTION_OVERRIDES,
    V3_PARAMETER_DIRECTION_OVERRIDES,
} from "./direction-overrides.js";
import { isNullDocumented } from "./documented-null.js";
import { FINISH_FUNC_OVERRIDES } from "./finish-func-overrides.js";
import { FORKED_CHILD_CALLBACKS } from "./forked-child-callbacks.js";
import { HEAD_ROOM_DOC, HEAD_ROOM_PARAMETERS } from "./head-room-parameters.js";
import { HIDDEN_SYMBOLS, LOOKED_UP_CALLBACKS, UNUSABLE_CALLBACK_SYMBOLS } from "./hidden-symbols.js";
import { IGNORED_TRUST_PARAMETERS } from "./ignored-trust-parameters.js";
import {
    NULLABILITY_OVERRIDES,
    V3_NEVER_NULL_RESULTS,
    V3_NULLABLE_HANDLER_VALUES,
    V3_NULLABLE_RESULTS,
} from "./nullability-overrides.js";
import { PARAMETER_OPAQUE_HANDLE_OVERRIDES, RETURN_OPAQUE_HANDLE_OVERRIDES } from "./opaque-handle-overrides.js";
import {
    type GirCallable,
    type GirParameter,
    type GirReturnValue,
    parameterFromNode,
    parseCallable,
} from "./parameter.js";
import { attr, getChild, getChildren, intAttr, isAttrTrue, type RawNode } from "./parse.js";
import { HANDED_OVER_PARAMETERS, RELEASED_ON_FAILURE_PARAMETERS, RELEASED_PARAMETERS } from "./released-parameters.js";
import { SIZE_OR_ALL_PARAMETERS } from "./size-or-all-parameters.js";
import { PARAMETER_STRING_LENGTH_OVERRIDES } from "./string-length-overrides.js";
import { PARAMETER_TRANSFER_OVERRIDES, RETURN_TRANSFER_OVERRIDES } from "./transfer-overrides.js";
import { typeRefFromNode } from "./type-ref.js";
import { VARIANT_TYPE_PARAMETERS } from "./variant-type-parameters.js";

type GirFunction = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cIdentifier: string | undefined;
    throws: boolean;
    introspectable: boolean;
    movedTo: string | undefined;
    shadowedBy: string | undefined;
    finishFunc: string | undefined;
    getProperty: string | undefined;
    instance: GirParameter | undefined;
    parameters: GirParameter[];
    returnValue: GirReturnValue;
};

const PARAMETER_INDEX_ATTRIBUTES: Set<string> = new Set(["@_length", "@_closure", "@_destroy"]);
const DECLARED_FUNCTION_NAMES: WeakMap<GirFunction, string> = new WeakMap();

const OVERRIDDEN_DIRECTIONS: Record<DirectionOverride, GirParameter["direction"]> = {
    in: "in",
    out: "out",
    inout: "inout",
    "out caller-allocates": "out",
    "in caller-allocates": "in",
};

const isNullResultDocumented = (callable: RawNode): boolean =>
    !isAttrTrue(callable, "throws") && isNullDocumented(getChild(callable, "return-value"));

const applyReturnOverrides = (
    owner: string,
    returnValue: GirReturnValue,
    node: RawNode,
    context: ParseContext,
): void => {
    const key = `${owner}:return`;
    returnValue.transferOwnership = RETURN_TRANSFER_OVERRIDES.get(owner) ?? returnValue.transferOwnership;
    returnValue.isNeverNull = NULLABILITY_OVERRIDES.get(key) === false;

    returnValue.nullable =
        NULLABILITY_OVERRIDES.get(key) ??
        ((returnValue.nullable && !(context.hasNullableReturns && V3_NEVER_NULL_RESULTS.has(key))) ||
            (context.hasNullableReturns && (V3_NULLABLE_RESULTS.has(key) || isNullResultDocumented(node))) ||
            (context.hasExactHandlers && V3_NULLABLE_HANDLER_VALUES.has(key)));
};

const applyDirectionOverride = (key: string, parameter: GirParameter, context: ParseContext): void => {
    const direction =
        PARAMETER_DIRECTION_OVERRIDES.get(key) ??
        (context.hasExactOutputs ? V3_PARAMETER_DIRECTION_OVERRIDES.get(key) : undefined);

    if (direction !== undefined) {
        parameter.direction = OVERRIDDEN_DIRECTIONS[direction];
        parameter.callerAllocates ||= direction.endsWith(" caller-allocates");
    }
};

const applyParameterOverrides = (owner: string, parameters: GirParameter[], context: ParseContext): void => {
    for (const [index, parameter] of parameters.entries()) {
        const key = `${owner}:${parameter.name}`;
        parameter.transferOwnership = PARAMETER_TRANSFER_OVERRIDES.get(key) ?? parameter.transferOwnership;
        parameter.cType = PARAMETER_C_TYPE_OVERRIDES.get(key) ?? parameter.cType;
        applyDirectionOverride(key, parameter, context);
        parameter.isNeverNull = NULLABILITY_OVERRIDES.get(key) === false;

        parameter.nullable =
            NULLABILITY_OVERRIDES.get(key) ??
            (parameter.nullable ||
                (context.hasNullableReturns && V3_NULLABLE_RESULTS.has(key)) ||
                (context.hasExactHandlers && V3_NULLABLE_HANDLER_VALUES.has(key)));

        parameter.isSizeOrAll = SIZE_OR_ALL_PARAMETERS.has(key);
        parameter.isVariantTypeString = VARIANT_TYPE_PARAMETERS.has(key);
        parameter.isIgnoredTrust = IGNORED_TRUST_PARAMETERS.has(key);
        parameter.isHandedOver = HANDED_OVER_PARAMETERS.has(key);
        parameter.isForkedChildCallback = FORKED_CHILD_CALLBACKS.has(parameter.cType ?? "");
        parameter.isLookedUpCallback = LOOKED_UP_CALLBACKS.has(key);
        parameter.optional ||= parameter.isIgnoredTrust && index === parameters.length - 1;

        if (HEAD_ROOM_PARAMETERS.has(key)) {
            parameter.type = context.addPrimitive("headRoom");
            parameter.doc = HEAD_ROOM_DOC;
        }
    }
};

const getArrayNode = (raw: RawNode, length: ArrayLength, parameters: GirParameter[]): RawNode => {
    const element = getChild(raw, "type");
    const pointerCType = attr(element, "c:type");

    const array = getChild(raw, "array") ?? {
        "@_zero-terminated": length === null ? "1" : "0",
        "@_c:type": pointerCType,
        type: { ...element, "@_c:type": pointerCType?.replace(/^const\s+/u, "").replace(/\s*\*$/u, "") },
    };

    if (length === null) {
        return array;
    }

    return typeof length === "number"
        ? { ...array, "@_fixed-size": String(length) }
        : { ...array, "@_length": String(parameters.findIndex(({ name }) => name === length)) };
};

const applyArrayLengthOverrides = (
    owner: string,
    parameters: GirParameter[],
    node: RawNode,
    context: ParseContext,
): void => {
    const rawParameters = getChildren(getChild(node, "parameters"), "parameter");

    for (const [index, parameter] of parameters.entries()) {
        const length = PARAMETER_ARRAY_LENGTH_OVERRIDES.get(`${owner}:${parameter.name}`);
        const raw = rawParameters[index];

        if (length !== undefined && raw !== undefined) {
            parameter.type = typeRefFromNode({ ...raw, array: getArrayNode(raw, length, parameters) }, context);
        }
    }
};

const applyReturnArrayLengthOverride = (fn: GirFunction, node: RawNode, context: ParseContext): void => {
    const length = RETURN_ARRAY_LENGTH_OVERRIDES.get(fn.cIdentifier ?? "");
    const raw = getChild(node, "return-value");

    if (length !== undefined && raw !== undefined) {
        fn.returnValue.type = typeRefFromNode({ ...raw, array: getArrayNode(raw, length, fn.parameters) }, context);
    }
};

const applyStringLengthOverrides = (owner: string, parameters: GirParameter[]): void => {
    const position = (key: string, name: string): number => {
        const index = parameters.findIndex((parameter) => parameter.name === name);

        if (index === -1) {
            throw new Error(`The string length of ${key} refers to ${name}, which ${owner} does not take`);
        }

        return index;
    };

    for (const [lengthIndex, parameter] of parameters.entries()) {
        const key = `${owner}:${parameter.name}`;
        const entry = PARAMETER_STRING_LENGTH_OVERRIDES.get(key);

        if (entry !== undefined) {
            parameters[position(key, entry.string)]?.stringLengths.push({
                lengthIndex,
                offsetIndex: entry.offset === undefined ? undefined : position(key, entry.offset),
                unit: entry.unit ?? "bytes",
                wholeString: entry.wholeString,
            });
        }
    }
};

const applyOpaqueHandleOverrides = (owner: string, callable: GirCallable, context: ParseContext): void => {
    const handle = RETURN_OPAQUE_HANDLE_OVERRIDES.get(owner);

    if (handle !== undefined) {
        callable.returnValue.type = context.findType(handle);
    }

    for (const parameter of callable.parameters) {
        const parameterHandle = PARAMETER_OPAQUE_HANDLE_OVERRIDES.get(`${owner}:${parameter.name}`);

        if (parameterHandle !== undefined) {
            parameter.type = context.findType(parameterHandle);
        }
    }
};

const applyCallableOverrides = (owner: string, callable: GirCallable, node: RawNode, context: ParseContext): void => {
    applyOpaqueHandleOverrides(owner, callable, context);
    applyArrayLengthOverrides(owner, callable.parameters, node, context);
    applyStringLengthOverrides(owner, callable.parameters);
    applyParameterOverrides(owner, callable.parameters, context);
    applyReturnOverrides(owner, callable.returnValue, node, context);
};

const applyDocumentedNulls = (parameters: GirParameter[], node: RawNode): void => {
    const rawParameters = getChildren(getChild(node, "parameters"), "parameter");

    for (const [index, parameter] of parameters.entries()) {
        parameter.nullable ||=
            parameter.direction === "in" && !parameter.isNeverNull && isNullDocumented(rawParameters[index]);
    }
};

const applyHandlerOverrides = (owner: string, handler: GirCallable, node: RawNode, context: ParseContext): void => {
    applyCallableOverrides(owner, handler, node, context);

    if (context.hasNullableReturns) {
        applyDocumentedNulls(handler.parameters, node);
    }
};

const applyReleasedParameters = (fn: GirFunction): void => {
    for (const parameter of [fn.instance, ...fn.parameters]) {
        if (parameter !== undefined) {
            const key = `${fn.cIdentifier ?? ""}:${parameter.name}`;
            parameter.isReleased = RELEASED_PARAMETERS.has(key);
            parameter.isReleasedOnFailure = RELEASED_ON_FAILURE_PARAMETERS.has(key);
        }
    }
};

const applyClosureSignatures = (fn: GirFunction, context: ParseContext): void => {
    for (const parameter of fn.parameters) {
        const key = `${fn.cIdentifier ?? ""}:${parameter.name}`;
        const signature = PARAMETER_CLOSURE_SIGNATURES.get(key);
        const handler = context.hasExactHandlers ? PARAMETER_CLOSURE_HANDLERS.get(key) : undefined;

        if (signature !== undefined) {
            parameter.closureSignature = context.findType(signature);
        }

        if (handler !== undefined) {
            parameter.closureHandler = context.findType(handler);
        }
    }
};

const isHiddenSymbol = (cIdentifier: string | undefined): boolean =>
    cIdentifier !== undefined && HIDDEN_SYMBOLS.has(cIdentifier);

const annotationsFor = (cIdentifier: string | undefined, declared: GirAnnotations): GirAnnotations => {
    const reason = UNUSABLE_CALLBACK_SYMBOLS.get(cIdentifier ?? "");

    return reason === undefined
        ? declared
        : {
              since: declared.since,
              isDeprecated: true,
              deprecatedSince: "2.10",
              deprecationDoc: `${reason} It will be removed in 3.0.`,
          };
};

const getCapacityDirection = (cType: string): GirParameter["direction"] =>
    /\*|g(?:const)?pointer/.test(cType) ? "inout" : "in";

const normalizeCallerArrayLengths = (fn: GirFunction, node: RawNode): void => {
    const parameters = getChildren(getChild(node, "parameters"), "parameter");

    for (const [index, raw] of parameters.entries()) {
        if (fn.parameters[index]?.callerAllocates !== true) {
            continue;
        }

        const length = intAttr(getChild(raw, "array") ?? {}, "length");
        const capacity = length === undefined ? undefined : fn.parameters[length];

        if (capacity?.direction === "out" && capacity.cType !== undefined) {
            capacity.direction = getCapacityDirection(capacity.cType);
        }
    }
};

const shiftParameterIndices = (value: unknown, key = ""): unknown => {
    if (Array.isArray(value)) {
        return value.map((entry) => shiftParameterIndices(entry));
    }

    if (isRecord(value)) {
        return Object.fromEntries(
            Object.entries(value).map(([name, entry]) => [name, shiftParameterIndices(entry, name)]),
        );
    }

    return PARAMETER_INDEX_ATTRIBUTES.has(key) ? String(Number(value) + 1) : value;
};

const withPlainInstance = (node: RawNode): RawNode => {
    const instance = getChild(getChild(node, "parameters"), "instance-parameter");

    if (instance === undefined) {
        return node;
    }

    const shifted = shiftParameterIndices(node) as RawNode;

    return {
        ...shifted,
        parameters: { parameter: [instance, ...getChildren(getChild(shifted, "parameters"), "parameter")] },
    };
};

const functionFromNode = (node: RawNode, context: ParseContext): GirFunction => {
    const instanceNode = getChild(getChild(node, "parameters"), "instance-parameter");
    const callable = parseCallable(node, context);
    const cIdentifier = attr(node, "c:identifier");
    const declaredName = attr(node, "name") ?? "";

    const fn: GirFunction = {
        ...callable,
        annotations: annotationsFor(cIdentifier, callable.annotations),
        introspectable: callable.introspectable && !isHiddenSymbol(cIdentifier),
        name: attr(node, "shadows") ?? declaredName,
        cIdentifier,
        movedTo: attr(node, "moved-to"),
        shadowedBy: attr(node, "shadowed-by"),
        finishFunc: FINISH_FUNC_OVERRIDES.get(cIdentifier ?? "") ?? attr(node, "glib:finish-func"),
        getProperty: attr(node, "glib:get-property"),
        instance: instanceNode === undefined ? undefined : parameterFromNode(instanceNode, context),
    };

    if (declaredName !== fn.name) {
        DECLARED_FUNCTION_NAMES.set(fn, declaredName);
    }

    normalizeCallerArrayLengths(fn, node);
    applyClosureSignatures(fn, context);
    applyReleasedParameters(fn);
    applyCallableOverrides(cIdentifier ?? "", fn, node, context);
    applyReturnArrayLengthOverride(fn, node, context);
    applyParameterOverrides(cIdentifier ?? "", fn.instance === undefined ? [] : [fn.instance], context);

    return fn;
};

const constructorFromNode = (node: RawNode, context: ParseContext): GirFunction => {
    const fn = functionFromNode(node, context);
    fn.returnValue.nullable &&= !(context.hasNullableReturns && fn.throws);

    return fn;
};

const methodFromNode = (node: RawNode, owner: string, context: ParseContext): GirFunction => {
    const fn = functionFromNode(node, context);
    fn.instance ??= parameterFromNode({ "@_name": "self", type: { "@_name": owner } }, context);

    return fn;
};

const methodAsConstructor = (method: GirFunction): GirFunction => ({
    ...method,
    instance: undefined,
    parameters: method.instance === undefined ? method.parameters : [method.instance, ...method.parameters],
});

const declaredFunctionName = (fn: GirFunction): string => DECLARED_FUNCTION_NAMES.get(fn) ?? fn.name;

export {
    applyHandlerOverrides,
    constructorFromNode,
    declaredFunctionName,
    functionFromNode,
    withPlainInstance,
    methodAsConstructor,
    methodFromNode,
    type GirFunction,
};
