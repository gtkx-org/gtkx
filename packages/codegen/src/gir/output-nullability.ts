import { isScalarRef, primitiveCategoryFor, underlyingType } from "../analysis/type-shape.js";
import { getParameterizedCallables } from "./caller-allocated-parameters.js";
import type { Library } from "./library.js";
import { getCallables, type GirNamespace } from "./namespace.js";
import { type GirCallable, isOutParameter } from "./parameter.js";

/** Whether a callable tells its caller that it failed by returning `false`, without an error. */
const returnsSuccess = (library: Library, callable: GirCallable): boolean =>
    !callable.throws && primitiveCategoryFor(library, callable.returnValue.type) === "boolean";

const correctOutputs = (library: Library, callable: GirCallable, isUnsetOnFailure: boolean): void => {
    for (const parameter of callable.parameters.filter(isOutParameter)) {
        const kind = underlyingType(library, parameter.type)?.kind;

        if (isScalarRef(library, parameter.type)) {
            parameter.nullable = false;
        } else if (kind !== "carray" && kind !== "list") {
            parameter.nullable ||= isUnsetOnFailure && !parameter.isNeverNull;
        }
    }
};

/**
 * Corrects the outputs whose nullability GIR gets wrong. A number, boolean or enumeration value is never null, although
 * GIR marks it nullable where a C caller may pass `NULL` to skip it. Under `future.v3ExactOutputTypes`, this also holds
 * for what a virtual method or callback returns, and where the callable returns `false` on failure, an object, string
 * or hash table is nullable, because the library leaves it `NULL` then. The bindings read an array it leaves `NULL` as
 * empty.
 */
const normalizeOutputNullability = (library: Library, namespace: GirNamespace): void => {
    const hasExactOutputs = library.future.v3ExactOutputTypes;
    const callables = hasExactOutputs ? getParameterizedCallables(library, namespace) : getCallables(namespace);

    for (const callable of callables) {
        correctOutputs(library, callable, hasExactOutputs && returnsSuccess(library, callable));
    }
};

export { normalizeOutputNullability };
