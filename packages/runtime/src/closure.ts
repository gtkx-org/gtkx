import { createFunction, type ExternalObject, type Handle } from "./native.js";
import { type AnyClass } from "@gtkx/utils";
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
import { describeValueKind, getClassType, getHandle, getRecordDescriptor } from "./registry.js";
import { resolveBoxedType, typeIsA } from "./type.js";
import { fromValue, getLentBoxedValue, getValueType, intoValue } from "./value.js";
import { compileDescriptor, resultRejection } from "./scalar-plan.js";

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
type ClosureRelease = () => void;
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

const marshalPlan = compileDescriptor(MARSHAL_T);
const gValueReset = bind(LIB, "g_value_reset", [VALUE_T], voidT);
const callbackPlans = new Map<string | CallbackDescriptor, ReturnType<typeof compileDescriptor>>();
const closureReleaseRegistry: FinalizationRegistry<ClosureRelease> = new FinalizationRegistry((release) => {
    release();
});

const isClosureInstance = (value: object): boolean =>
    typeIsA(getClassType(value.constructor as AnyClass), resolveBoxedType(CLOSURE_T));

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
    release?: ClosureRelease,
    isFloating = false,
): ExternalObject<Handle> {
    const marshal = marshalFor(callback, kind, staticScopes, owner);
    if (marshalPlan.abi.kind !== "callback") throw new TypeError("A closure requires a callback signature");
    const handle = createFunction(marshalPlan.abi.signature, marshalPlan.encode(marshal), {
        kind: "closure",
        genericMarshal: false,
        isFloating,
    });

    if (release !== undefined) {
        closureReleaseRegistry.register(marshal, release);
    }

    return handle;
}

/**
 * Builds a closure that receives its parameters from their `GValue`s. A floating one is what
 * `g_cclosure_new()` returns: C that takes ownership of it sinks it, as it sinks a closure a C
 * implementation returns.
 */
function newClosure(callback: ClosureCallback, isFloating = false): ExternalObject<Handle> {
    return createClosure(callback, "callback", [], undefined, undefined, isFloating);
}

/**
 * Builds the closure of a signal handler that receives its parameters from their `GValue`s. `owner` names the handler
 * in the error for a result the signal cannot take, and `staticScopes` says, for each parameter after the emitter,
 * whether the signal passes it by reference.
 */
function newSignalClosure(
    callback: ClosureCallback,
    owner: string,
    staticScopes: readonly boolean[],
    release?: ClosureRelease,
): ExternalObject<Handle> {
    return createClosure(callback, "signal", staticScopes, owner, release);
}

function newCCallbackClosure(
    key: string | CallbackDescriptor,
    callback: CallbackDescriptor,
    fn: unknown,
    release?: ClosureRelease,
): ExternalObject<Handle> {
    const plan = callbackPlans.getOrInsertComputed(key, () => compileDescriptor(callback));
    if (plan.abi.kind !== "callback") throw new TypeError("A closure requires a callback signature");
    const handle = createFunction(plan.abi.signature, plan.encode(fn), {
        kind: "closure",
        genericMarshal: true,
        isFloating: false,
    });

    if (release !== undefined && typeof fn === "function") {
        closureReleaseRegistry.register(fn, release);
    }

    return handle;
}

/**
 * Marshals a value passed where a `GObject.Closure` is expected into a closure handle: a function
 * becomes a new `GClosure` dispatching into it, and an existing closure yields its own handle.
 * @param value Function to wrap, or an already-built closure.
 * @param callback Signature the closure is invoked with. The function then receives its arguments
 * as a callback of that signature does. Without one, each argument is read from its `GValue`.
 * @throws {ClosureMarshalError} When the value is neither.
 */
function toClosure(value: unknown, callback?: CallbackDescriptor): ExternalObject<Handle> {
    if (typeof value === "function") {
        return callback === undefined
            ? newClosure(value as ClosureCallback)
            : newCCallbackClosure(callback, callback, wrapCallbackValue(callback, value));
    }

    if (typeof value === "object" && value !== null && isClosureInstance(value)) {
        return getHandle(value);
    }

    throw new ClosureMarshalError(`Cannot marshal ${describeValueKind(value)} into a GObject.Closure`);
}

/** Same as {@link toClosure}, but passes a null or undefined value through as no closure at all. */
function tryToClosure(value: unknown, callback?: CallbackDescriptor): ExternalObject<Handle> | undefined {
    return value == null ? undefined : toClosure(value, callback);
}

/** Thrown when a value passed where a `GObject.Closure` is expected cannot be marshalled into one. */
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
