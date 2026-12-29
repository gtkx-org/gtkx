import { bind } from "./bind.js";
import { wrapCallbackValue } from "./callback.js";
import {
    boxedT,
    bufferT,
    type CallbackDescriptor,
    callbackT,
    sizedArrayT,
    structT,
    uint32T,
    voidT,
} from "./descriptors.js";
import { LIB, VALUE_SIZE, VALUE_T } from "./library.js";
import { createFunction, type ExternalObject, type Handle } from "./native.js";
import { getHandle, getRecordDescriptor } from "./registry.js";
import { compileCallbackDescriptor, resultRejection } from "./scalar-plan.js";
import { resolveBoxedType } from "./type.js";
import { fromValue, getLentBoxedValue, getValueType, intoValue } from "./value.js";

/**
 * Handler backing a `GClosure`. It receives the closure's parameters already converted from their
 * `GValue`s, and its result is written back into the closure's return `GValue` when it has one.
 *
 * A parameter that is itself a `GValue`, such as the target a property binding transform fills in,
 * arrives as the caller's own `GObject.Value` rather than a copy, so writing to it is how the
 * handler produces that parameter's value. So does a record a signal passes by reference
 * (`G_SIGNAL_TYPE_STATIC_SCOPE`), unless it is reference counted, and a `Gst.Query` however the
 * signal passes it, which the handler borrows so that it can answer it. Each stops being valid once
 * the handler returns.
 */
type ClosureCallback = (...args: never[]) => unknown;
type ClosureKind = "callback" | "signal";

const N_PARAM_VALUES_INDEX = 2;
const MARSHAL_DATA_INDEX = 5;
const CLOSURE_T = boxedT("GClosure", { sharedLibrary: LIB, getTypeFnName: "g_closure_get_type" });

const MARSHAL_VALUE_T = boxedT("GValue", {
    sharedLibrary: LIB,
    getTypeFnName: "g_value_get_type",
    size: VALUE_SIZE,
    isCallerAllocated: true,
});

const MARSHAL_T = callbackT(
    [
        CLOSURE_T,
        MARSHAL_VALUE_T,
        uint32T,
        sizedArrayT(MARSHAL_VALUE_T, N_PARAM_VALUES_INDEX, "borrowed", { elementSize: VALUE_SIZE }),
        structT("borrowed"),
        bufferT,
    ],
    voidT,
    {
        hasUserData: true,
        userDataIndex: MARSHAL_DATA_INDEX,
        hasDestroy: true,
        destroyKind: "closureNotify",
        scope: "notified",
    },
);

const marshalPlan = compileCallbackDescriptor(MARSHAL_T);
const gValueReset = bind(LIB, "g_value_reset", [VALUE_T], voidT);
const callbackPlans: WeakMap<CallbackDescriptor, ReturnType<typeof compileCallbackDescriptor>> = new WeakMap();

const isLentInPlace = (type: bigint, isStaticScope: boolean): boolean => {
    if (type === resolveBoxedType(VALUE_T)) {
        return true;
    }

    const descriptor = getRecordDescriptor(type);

    return (
        descriptor !== undefined &&
        ((isStaticScope && descriptor.isRefCounted !== true) || descriptor.isWritableWhenUnique === true)
    );
};

function marshalFor(
    callback: ClosureCallback,
    kind: ClosureKind,
    staticScopes: readonly boolean[],
    owner: string | undefined,
): (...args: unknown[]) => void {
    return (_closure: unknown, returnValue: unknown, _count: unknown, paramValues: unknown): void => {
        const values = paramValues as ExternalObject<Handle>[];

        const args = values.map((param, index) =>
            isLentInPlace(getValueType(param), staticScopes[index - 1] === true)
                ? getLentBoxedValue(param)
                : fromValue(param),
        );

        const result = (callback as (...values: unknown[]) => unknown)(...(args as never[]));

        if (returnValue === null) {
            return;
        }

        if (result === undefined && kind === "signal") {
            gValueReset(returnValue);

            return;
        }

        try {
            intoValue(returnValue as ExternalObject<Handle>, result);
        } catch (error) {
            throw owner === undefined ? error : resultRejection(owner, error);
        }
    };
}

function createClosure(
    callback: ClosureCallback,
    kind: ClosureKind,
    staticScopes: readonly boolean[],
    owner: string | undefined,
    isFloating = false,
): ExternalObject<Handle> {
    const marshal = marshalFor(callback, kind, staticScopes, owner);

    return createFunction(marshalPlan.abi.signature, marshalPlan.encode(marshal), {
        kind: "closure",
        genericMarshal: false,
        isFloating,
    });
}

function newClosure(callback: ClosureCallback, isFloating = false): ExternalObject<Handle> {
    return createClosure(callback, "callback", [], undefined, isFloating);
}

function newSignalClosure(
    callback: ClosureCallback,
    owner: string,
    staticScopes: readonly boolean[],
): ExternalObject<Handle> {
    return createClosure(callback, "signal", staticScopes, owner);
}

function newCCallbackClosure(callback: CallbackDescriptor, fn: unknown, owner?: string): ExternalObject<Handle> {
    const plan = callbackPlans.getOrInsertComputed(callback, () =>
        compileCallbackDescriptor(owner === undefined ? callback : { ...callback, name: owner }),
    );

    return createFunction(plan.abi.signature, plan.encode(fn), {
        kind: "closure",
        genericMarshal: true,
        isFloating: false,
    });
}

function toClosure(value: unknown, callback?: CallbackDescriptor): ExternalObject<Handle> {
    if (typeof value === "function") {
        return callback === undefined
            ? newClosure(value as ClosureCallback)
            : newCCallbackClosure(callback, wrapCallbackValue(callback, value));
    }

    return getHandle(value as object);
}

function tryToClosure(value: unknown, callback?: CallbackDescriptor): ExternalObject<Handle> | undefined {
    return value == null ? undefined : toClosure(value, callback);
}

/**
 * Thrown by earlier releases when a value passed where a `GObject.Closure` is expected cannot be marshalled into one.
 *
 * @deprecated Since 2.5. Nothing throws it: a value that is neither a function nor a closure throws a `TypeError`
 * instead. It will be removed in 3.0.
 */
class ClosureMarshalError extends TypeError {
    /** Name callers match on when the error is caught as a plain `TypeError`. */
    public override name = "ClosureMarshalError";
}

export {
    type ClosureCallback,
    ClosureMarshalError,
    newCCallbackClosure,
    newClosure,
    newSignalClosure,
    toClosure,
    tryToClosure,
};
