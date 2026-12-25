import { toCamelIdentifier } from "@gtkx/utils";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { TypeId } from "../gir/type-id.js";
import type { JsDocParam } from "../writer/doc-tags.js";
import {
    type GirCallable,
    type GirParameter,
    isCallerAllocatedOut,
    isOutParameter,
    type ParameterTransfer,
} from "../gir/parameter.js";
import { isValueTypeName } from "../store/gi/param-marshal.js";
import { isCellInout, isVoidPrimaryReturn } from "./descriptor-render.js";
import { isNullOnlyHashTable } from "./hash-table-admission.js";

type InputParameter = {
    parameter: GirParameter;
    index: number;
};

type RenderHandlerType = (
    ref: TypeId | undefined,
    isNullable: boolean,
    transfer: ParameterTransfer,
    parameter: GirParameter,
) => string;

type HandlerOutputOptions = {
    library: Library;
    signal: GirCallable;
    shouldIncludeCallerAllocated: boolean;
    shouldExcludeOut?: (parameter: GirParameter) => boolean;
    /** Whether the primary value only says that the call succeeded, so outputs leave it out. */
    isSuccessPrimary?: boolean;
};

type HandlerResultOptions = HandlerOutputOptions & {
    renderType: (ref: TypeId | undefined, isNullable: boolean, transfer: ParameterTransfer) => string;
    isOptOut: boolean;
};

const isInputParameter = (options: {
    parameter: GirParameter;
    index: number;
    lengthIndices: Set<number>;
    closureIndices: Set<number>;
}): boolean => {
    const { parameter, index, lengthIndices, closureIndices } = options;

    if (parameter.isVarargs) {
        return false;
    }

    if (isOutParameter(parameter)) {
        return false;
    }

    if (isCallerAllocatedOut(parameter)) {
        return false;
    }

    if (lengthIndices.has(index)) {
        return false;
    }

    return !closureIndices.has(index);
};

const inputParameters = (library: Library, fn: GirFunction): InputParameter[] => {
    const lengthIndices = arrayLengthIndices(library, fn);
    const closureIndices = closureAndDestroyIndices(fn);
    const result: InputParameter[] = [];

    for (const [index, parameter] of fn.parameters.entries()) {
        if (isInputParameter({ parameter, index, lengthIndices, closureIndices })) {
            result.push({ parameter, index });
        }
    }

    return result;
};

const closureAndDestroyIndices = (fn: Pick<GirCallable, "parameters">): Set<number> => {
    const indices: Set<number> = new Set();

    for (const parameter of fn.parameters) {
        if (parameter.closureIndex !== undefined) {
            indices.add(parameter.closureIndex);
        }

        if (parameter.destroyIndex !== undefined) {
            indices.add(parameter.destroyIndex);
        }
    }

    return indices;
};

const emittedArgIndices = (fn: GirFunction, instanceOffset: number): Map<number, number> => {
    const closureIndices = closureAndDestroyIndices(fn);
    const map: Map<number, number> = new Map();
    let emitted = instanceOffset;

    for (const [index, parameter] of fn.parameters.entries()) {
        if (parameter.isVarargs || closureIndices.has(index)) {
            continue;
        }

        map.set(index, emitted);
        emitted += 1;
    }

    return map;
};

const arrayLengthIndices = (library: Library, fn: GirFunction): Set<number> => {
    const map = arrayLengthSources(library, fn);

    return new Set(map.keys());
};

const carrayLengthIndex = (library: Library, ref: TypeId | undefined): number | undefined => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    if (type?.kind !== "carray") {
        return undefined;
    }

    return type.lengthParameterIndex;
};

const arrayLengthSources = (library: Library, fn: GirCallable): Map<number, number[]> => {
    const map: Map<number, number[]> = new Map();

    for (const [index, parameter] of fn.parameters.entries()) {
        const lengthIndex = carrayLengthIndex(library, parameter.type);

        if (lengthIndex !== undefined && !isCallerAllocatedOut(parameter)) {
            map.set(lengthIndex, [...(map.get(lengthIndex) ?? []), index]);
        }
    }

    return map;
};

const returnArrayLengthIndices = (library: Library, fn: GirCallable): Set<number> => {
    const returnType = fn.returnValue.type === undefined ? undefined : library.typeFor(fn.returnValue.type);

    if (returnType?.kind !== "carray") {
        return new Set();
    }

    const lengthIndex = returnType.lengthParameterIndex;

    if (lengthIndex === undefined) {
        return new Set();
    }

    return new Set([lengthIndex]);
};

const foldedLengthIndices = (library: Library, fn: GirCallable): Set<number> => {
    const indices: Set<number> = new Set(arrayLengthSources(library, fn).keys());

    for (const index of returnArrayLengthIndices(library, fn)) {
        indices.add(index);
    }

    return indices;
};

const foldedLengthParameters = (library: Library, fn: GirCallable): Set<GirParameter> => {
    const folded: Set<GirParameter> = new Set();

    for (const index of foldedLengthIndices(library, fn)) {
        const parameter = fn.parameters[index];

        if (parameter !== undefined) {
            folded.add(parameter);
        }
    }

    return folded;
};

const parameterIdentifier = (parameter: GirParameter, index: number): string => {
    if (parameter.name.length === 0) {
        return `arg${String(index)}`;
    }

    return toCamelIdentifier(parameter.name);
};

const handlerParameters = (
    parameters: GirParameter[],
    shouldExclude: (parameter: GirParameter) => boolean = () => false,
): GirParameter[] =>
    parameters.filter((parameter) => !parameter.isVarargs && !isOutParameter(parameter) && !shouldExclude(parameter));

/**
 * A parameter's documentation, which for a GVariant type string also says that a call refuses an invalid one, for a
 * callback looked up by its address that it must be `null`, and for an ignored claim of trust, a function run in a
 * forked child or a hash table of pointers says so in its place.
 */
const parameterDoc = (library: Library, parameter: GirParameter): string => {
    const doc = parameter.doc ?? "";

    if (parameter.isIgnoredTrust) {
        return "Ignored since 2.5, as the data is always checked. It will be removed in 3.0.";
    }

    if (parameter.isForkedChildCallback) {
        return "Must be `null`: the call would run a function in the child process it forks, where JavaScript cannot run.";
    }

    if (isNullOnlyHashTable(library, parameter)) {
        return "Must be `null`: JavaScript cannot make the pointers that the hash table would hold.";
    }

    const sentence = doc.length === 0 ? "" : `${doc.replace(/\.?$/u, ".")} `;

    if (parameter.isLookedUpCallback) {
        return `${sentence}Must be \`null\`: the call never finds a function that JavaScript added.`;
    }

    return parameter.isVariantTypeString ? `${sentence}An invalid GVariant type string throws an \`Error\`.` : doc;
};

const documentedParameters = (
    library: Library,
    fn: GirFunction,
    shouldSkip: (parameter: GirParameter) => boolean = () => false,
    renames?: Map<string, string>,
): JsDocParam[] =>
    inputParameters(library, fn)
        .filter(({ parameter }) => !shouldSkip(parameter))
        .map(({ parameter, index }) => ({
            name: renames?.get(parameter.name) ?? parameterIdentifier(parameter, index),
            doc: parameterDoc(library, parameter),
        }))
        .filter((entry) => entry.doc.length > 0);

const documentedHandlerParameters = (parameters: GirParameter[]): JsDocParam[] =>
    handlerParameters(parameters)
        .map((parameter, index) => ({ name: parameterIdentifier(parameter, index), doc: parameter.doc ?? "" }))
        .filter((entry) => entry.doc.length > 0);

const handlerRenames = (parameters: GirParameter[]): Map<string, string> => {
    const renames: Map<string, string> = new Map();

    for (const [index, parameter] of parameters.entries()) {
        renames.set(parameter.name, parameterIdentifier(parameter, index));
    }

    return renames;
};

const renamesWithInstance = (parameters: GirParameter[], instance: GirParameter | undefined): Map<string, string> => {
    const renames = handlerRenames(parameters);

    if (instance !== undefined && instance.name.length > 0) {
        renames.set(instance.name, "this");
    }

    return renames;
};

const renderHandlerParameters = (
    parameters: GirParameter[],
    renderType: RenderHandlerType,
    shouldExclude: (parameter: GirParameter) => boolean = () => false,
): string[] =>
    handlerParameters(parameters, shouldExclude).map(
        (parameter, index) =>
            `${parameterIdentifier(parameter, index)}: ${renderType(
                parameter.type,
                parameter.nullable,
                parameter.transferOwnership,
                parameter,
            )}`,
    );

/** The signal as its handlers see it: without the lengths of its arrays when the library unpacks signal arguments. */
const signalHandlerCallable = (library: Library, signal: GirCallable): GirCallable => {
    if (!library.future.v3SignalHandlerArguments) {
        return signal;
    }

    const folded = foldedLengthParameters(library, signal);

    return { ...signal, parameters: signal.parameters.filter((parameter) => !folded.has(parameter)) };
};

const isUnpackedSignalValue = (library: Library, parameter: GirParameter): boolean => {
    const name = parameter.type === undefined ? undefined : library.nameFor(parameter.type);

    return (
        library.future.v3SignalHandlerArguments &&
        parameter.direction === "in" &&
        name !== undefined &&
        isValueTypeName(name)
    );
};

/**
 * Renders the parameters of a handler {@link signalHandlerCallable} describes, typing a `GValue` the library unpacks
 * as `unknown`.
 */
const renderSignalHandlerParameters = (
    library: Library,
    handler: GirCallable,
    renderType: RenderHandlerType,
): string[] =>
    renderHandlerParameters(handler.parameters, (ref, isNullable, transfer, parameter) =>
        isUnpackedSignalValue(library, parameter) ? "unknown" : renderType(ref, isNullable, transfer, parameter),
    );

const foldOutParamShape = (primary: string | undefined, outTypes: string[]): string => {
    if (primary !== undefined) {
        return `[${primary}, ${outTypes.join(", ")}]`;
    }

    const [single, ...rest] = outTypes;

    if (single !== undefined && rest.length === 0) {
        return single;
    }

    return `[${outTypes.join(", ")}]`;
};

const isHandlerOutParameter = (options: {
    library: Library;
    parameter: GirParameter;
    shouldIncludeCallerAllocated: boolean;
}): boolean => {
    const { library, parameter, shouldIncludeCallerAllocated } = options;

    if (parameter.isVarargs) {
        return false;
    }

    if (isOutParameter(parameter)) {
        return true;
    }

    if (isCellInout(library, parameter)) {
        return true;
    }

    return shouldIncludeCallerAllocated && isCallerAllocatedOut(parameter);
};

/** The parameters that a handler returns values for, after the value it returns itself. */
const handlerOutputParameters = (options: HandlerOutputOptions): GirParameter[] => {
    const { library, signal, shouldIncludeCallerAllocated, shouldExcludeOut = () => false } = options;

    return signal.parameters.filter(
        (parameter) =>
            isHandlerOutParameter({ library, parameter, shouldIncludeCallerAllocated }) && !shouldExcludeOut(parameter),
    );
};

const scalarResultType = (primary: string | undefined, isOptOut: boolean): string => {
    if (primary === undefined) {
        return "void";
    }

    return isOptOut ? `${primary} | undefined` : primary;
};

const renderHandlerResultType = (options: HandlerResultOptions): string => {
    const { library, signal, renderType, isOptOut } = options;

    const primary = isVoidPrimaryReturn(library, signal.returnValue)
        ? undefined
        : renderType(signal.returnValue.type, signal.returnValue.nullable, signal.returnValue.transferOwnership);

    const outTypes = handlerOutputParameters(options).map((parameter) =>
        renderType(parameter.type, parameter.nullable, parameter.transferOwnership),
    );

    if (outTypes.length === 0) {
        return scalarResultType(primary, isOptOut);
    }

    return scalarResultType(foldOutParamShape(options.isSuccessPrimary ? undefined : primary, outTypes), isOptOut);
};

export {
    emittedArgIndices,
    inputParameters,
    closureAndDestroyIndices,
    arrayLengthSources,
    foldedLengthIndices,
    foldedLengthParameters,
    parameterIdentifier,
    documentedParameters,
    documentedHandlerParameters,
    handlerRenames,
    renamesWithInstance,
    handlerParameters,
    handlerOutputParameters,
    renderHandlerParameters,
    renderSignalHandlerParameters,
    signalHandlerCallable,
    foldOutParamShape,
    renderHandlerResultType,
    type HandlerOutputOptions,
    type InputParameter,
};
