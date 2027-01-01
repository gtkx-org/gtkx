import type { GirCallback } from "../../gir/callback.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import type { GirNamespace } from "../../gir/namespace.js";
import type { GirParameter } from "../../gir/parameter.js";
import type { TypeId } from "../../gir/type-id.js";
import { type InputParameter, inputParameters } from "../../analysis/param-structure.js";
import { typeKey } from "../../analysis/type-key.js";
import { primitiveCategoryFor } from "../../analysis/type-shape.js";
import { FINISH_FUNC_OVERRIDES } from "../../gir/finish-func-overrides.js";

type ExternalFinishOwner = { member: GirFunction; namespaceName: string; typeName: string };
type FinishSource = InputParameter & { isNullable: boolean };
type KeptReadyCallback = InputParameter & { deprecatedSince: string };

const ASYNC_SUFFIX = "_async";
const FINISH_SUFFIX = "_finish";
const OPERATION_CALLBACKS: Set<string | undefined> = new Set(["GdkContentDeserializeFunc", "GdkContentSerializeFunc"]);

const matchAsyncFinish = (library: Library, fn: GirFunction, siblings: GirFunction[]): GirFunction | undefined => {
    if (!hasPromisifiableCallbacks(library, fn)) {
        return undefined;
    }

    const finishFn = findFinishSibling(library, fn, siblings);

    if (finishFn === undefined || !isPromisifiableFinish(library, fn, finishFn)) {
        return undefined;
    }

    return finishFn;
};

const findFinishSibling = (library: Library, fn: GirFunction, siblings: GirFunction[]): GirFunction | undefined => {
    if (fn.finishFunc === undefined) {
        return derivedFinishSibling(fn, siblings);
    }

    const annotated = annotatedFinishSibling(fn, siblings);

    if (annotated !== undefined || externalFinishOwner(library, fn) === undefined) {
        return annotated;
    }

    return derivedFinishSibling(fn, siblings) ?? genericFinishSibling(library, fn, siblings);
};

const annotatedFinishSibling = (fn: GirFunction, siblings: GirFunction[]): GirFunction | undefined => {
    const annotated = fn.finishFunc;

    return annotated === undefined
        ? undefined
        : siblings.find((sibling) => sibling.name === annotated || sibling.cIdentifier === annotated);
};

const derivedFinishSibling = (fn: GirFunction, siblings: GirFunction[]): GirFunction | undefined => {
    if (fn.name.endsWith(FINISH_SUFFIX)) {
        return undefined;
    }

    const root = fn.name.endsWith(ASYNC_SUFFIX) ? fn.name.slice(0, -ASYNC_SUFFIX.length) : fn.name;

    return (
        siblings.find((sibling) => sibling.name === `${root}${FINISH_SUFFIX}`) ??
        siblings.find((sibling) => sibling.name === `${fn.name}${FINISH_SUFFIX}`)
    );
};

const claimedFinishSiblings = (fn: GirFunction, siblings: GirFunction[]): Set<GirFunction> => {
    const claimed: Set<GirFunction> = new Set();

    for (const sibling of siblings) {
        const finishFn =
            sibling === fn
                ? undefined
                : (annotatedFinishSibling(sibling, siblings) ?? derivedFinishSibling(sibling, siblings));

        if (finishFn !== undefined) {
            claimed.add(finishFn);
        }
    }

    return claimed;
};

const genericFinishSibling = (library: Library, fn: GirFunction, siblings: GirFunction[]): GirFunction | undefined => {
    const claimed = claimedFinishSiblings(fn, siblings);

    const candidates = siblings.filter(
        (sibling) =>
            sibling.name.endsWith(FINISH_SUFFIX) &&
            !claimed.has(sibling) &&
            isPromisifiableFinish(library, fn, sibling),
    );

    return candidates.length === 1 ? candidates[0] : undefined;
};

const isCallbackParameter = (library: Library, ref: TypeId | undefined): boolean =>
    ref !== undefined && library.typeFor(ref)?.kind === "callback";

const isAsyncReadyCallback = (library: Library, ref: TypeId | undefined): boolean => {
    const name = ref === undefined ? undefined : library.nameFor(ref);

    return isCallbackParameter(library, ref) && name?.namespaceName === "Gio" && name.typeName === "AsyncReadyCallback";
};

const isCompletedFromPromise = (library: Library, callback: GirCallback): boolean =>
    library.future.v3AsyncSerializers && OPERATION_CALLBACKS.has(callback.cType);

const isVoidCallback = (library: Library, ref: TypeId | undefined): boolean => {
    const resolved = ref === undefined ? undefined : library.typeFor(ref);

    return resolved?.kind === "callback" && primitiveCategoryFor(library, resolved.value.returnValue.type) === "void";
};

const getCallbackType = (parameter: GirParameter): TypeId | undefined => parameter.closureSignature ?? parameter.type;

const sideCallbacks = (library: Library, fn: GirFunction): GirParameter[] =>
    fn.parameters.filter(
        (parameter) =>
            isCallbackParameter(library, getCallbackType(parameter)) &&
            !isAsyncReadyCallback(library, getCallbackType(parameter)),
    );

const hasPromisifiableCallbacks = (library: Library, fn: GirFunction): boolean =>
    fn.parameters.filter((parameter) => isAsyncReadyCallback(library, getCallbackType(parameter))).length === 1 &&
    sideCallbacks(library, fn).every(
        (parameter) => parameter.nullable || isVoidCallback(library, getCallbackType(parameter)),
    );

const isAsyncResult = (library: Library, { parameter }: InputParameter): boolean =>
    parameter.type !== undefined && library.nameFor(parameter.type)?.typeName === "AsyncResult";

const findFinishSource = (library: Library, fn: GirFunction, finishFn: GirFunction): FinishSource | undefined => {
    const [source, result, ...rest] = inputParameters(library, finishFn);

    if (source === undefined || result === undefined || rest.length > 0 || !isAsyncResult(library, result)) {
        return undefined;
    }

    const { name, type, nullable } = source.parameter;

    const passed = inputParameters(library, fn).find(
        ({ parameter }) => parameter.name === name && typeKey(library, parameter.type) === typeKey(library, type),
    );

    return passed === undefined ? undefined : { ...passed, isNullable: nullable };
};

const isPromisifiableFinish = (library: Library, fn: GirFunction, finishFn: GirFunction): boolean => {
    const [only, ...rest] = inputParameters(library, finishFn);

    return only !== undefined && rest.length === 0
        ? isAsyncResult(library, only)
        : findFinishSource(library, fn, finishFn) !== undefined;
};

const callbackDeprecationRelease = (
    library: Library,
    fn: GirFunction,
    finishFn: GirFunction,
    callback: GirParameter,
): string | undefined => {
    const isNamedAfterAsync = fn.finishFunc === undefined && finishFn.name.endsWith(`${ASYNC_SUFFIX}${FINISH_SUFFIX}`);

    if (isNamedAfterAsync || findFinishSource(library, fn, finishFn) !== undefined) {
        return "2.17";
    }

    const isKept =
        FINISH_FUNC_OVERRIDES.has(fn.cIdentifier ?? "") ||
        callback.closureSignature !== undefined ||
        sideCallbacks(library, fn).some((parameter) => !isVoidCallback(library, getCallbackType(parameter)));

    return isKept ? "2.3" : undefined;
};

const keptReadyCallback = (library: Library, fn: GirFunction, finishFn: GirFunction): KeptReadyCallback | undefined => {
    const last = inputParameters(library, fn).at(-1);

    if (last === undefined || !isAsyncReadyCallback(library, getCallbackType(last.parameter))) {
        return undefined;
    }

    const deprecatedSince = callbackDeprecationRelease(library, fn, finishFn, last.parameter);

    return deprecatedSince === undefined ? undefined : { ...last, deprecatedSince };
};

const externalFinishOwnerIn = (namespace: GirNamespace, finishFunc: string): ExternalFinishOwner | undefined => {
    const types = [...namespace.classes, ...namespace.interfaces, ...namespace.records];

    for (const type of types) {
        const member = [...type.methods, ...type.functions].find((candidate) => candidate.cIdentifier === finishFunc);

        if (member !== undefined) {
            return { member, namespaceName: namespace.name, typeName: type.name };
        }
    }

    return undefined;
};

const externalFinishOwner = (library: Library, fn: GirFunction): ExternalFinishOwner | undefined => {
    const finishFunc = fn.finishFunc;

    if (finishFunc === undefined) {
        return undefined;
    }

    for (const namespace of library.namespaces.values()) {
        const owner = externalFinishOwnerIn(namespace, finishFunc);

        if (owner !== undefined) {
            return owner;
        }
    }

    return undefined;
};

export {
    getCallbackType,
    externalFinishOwner,
    findFinishSource,
    isCompletedFromPromise,
    keptReadyCallback,
    matchAsyncFinish,
};
