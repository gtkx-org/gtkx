import { bind } from "./bind.js";
import { wrapCallbackValue } from "./callback.js";
import { callbackFailure } from "./callback-error.js";
import {
    biguint64T,
    booleanT,
    bufferT,
    type CallbackDescriptor,
    callbackT,
    objectT,
    sizedArrayT,
    uint64T,
    uint8T,
    voidT,
} from "./descriptors.js";
import { fn } from "./fn.js";
import { getJsObjectType } from "./js-object.js";
import { CONST_VALUE_T, ERROR_T, LIB, VALUE_T } from "./library.js";
import type { ExternalObject, Handle } from "./native.js";
import { promisify, trimFinish } from "./promisify.js";
import { type AsyncVfuncDescriptor, getHandle, setHandle, type VfuncDescriptor } from "./registry.js";
import { connectClosureSignal, disconnectSignal } from "./signal.js";
import { fromValue, intoValue, newValueForType } from "./value.js";
import { instanceClassName } from "./value-description.js";
import { vfuncArgs } from "./vfunc.js";

type VfuncMethod = (...args: never[]) => unknown;
type VfuncInvoker = (instance: object, inputs: unknown[]) => unknown;
type ReadyCallback = (source: object, result: object) => void;
type Task = ExternalObject<Handle>;
type Abortable = { signal: AbortSignal; detach: () => void };

const GIO = "libgio-2.0.so.0";
const OBJECT_T = objectT("borrowed");
const READY_CALLBACK_T: CallbackDescriptor = callbackT([bufferT, bufferT, bufferT], voidT, {
    hasUserData: true,
    userDataArgIndex: 3,
    userDataIndex: 2,
    scope: "async",
});

const gTaskNew = bind(GIO, "g_task_new", [OBJECT_T, OBJECT_T, READY_CALLBACK_T], objectT("full"));
const gTaskPropagateValue = fn(GIO, "g_task_propagate_value", () => ({
    args: [{ type: OBJECT_T }, { type: VALUE_T }],
    returns: booleanT,
    canThrow: true,
}));
const gTaskIsValid = bind(GIO, "g_task_is_valid", [OBJECT_T, OBJECT_T], booleanT);
const gTaskReturnValue = bind(GIO, "g_task_return_value", [OBJECT_T, CONST_VALUE_T], voidT);
const gTaskReturnError = bind(GIO, "g_task_return_error", [OBJECT_T, ERROR_T], voidT);
const gTaskReturnErrorIfCancelled = bind(GIO, "g_task_return_error_if_cancelled", [OBJECT_T], booleanT);
const gCancellableIsCancelled = bind(GIO, "g_cancellable_is_cancelled", [OBJECT_T], booleanT);
const memcpy = bind(LIB, "memcpy", [biguint64T, sizedArrayT(uint8T, 2), uint64T], voidT);

/** A signal that aborts when `cancellable` is cancelled, at once if it already is, and a function that stops that. */
const abortableFor = (cancellable: object | null): Abortable => {
    const controller = new AbortController();
    const { signal } = controller;

    if (cancellable === null) {
        return { signal, detach: () => undefined };
    }

    const handlerId = connectClosureSignal(cancellable, "cancelled", () => controller.abort(), false);

    if (gCancellableIsCancelled(getHandle(cancellable)) === true) {
        controller.abort();
    }

    return { signal, detach: () => disconnectSignal(cancellable, handlerId) };
};

/**
 * A new `GTask` that calls `ready` once it completes. The wrapper that `ready` takes has no class: a call only takes its
 * handle.
 */
const taskFor = (instance: object, cancellable: object | null, ready: ReadyCallback | null): Task => {
    const result = {};
    const callback = ready === null ? null : () => ready(instance, result);
    const task = gTaskNew(
        getHandle(instance),
        cancellable === null ? null : getHandle(cancellable),
        wrapCallbackValue(READY_CALLBACK_T, callback),
    ) as Task;
    setHandle(result, task);

    return task;
};

/** Copies `bytes` to the address of a buffer that its caller keeps until the operation completes. */
const fillBuffer = (buffer: bigint, size: number, bytes: Uint8Array): number => {
    if (bytes.length > size) {
        throw new RangeError(`resolved with ${String(bytes.length)} bytes for a buffer of ${String(size)}`);
    }

    memcpy(buffer, bytes, bytes.length);

    return bytes.length;
};

/** The arguments of the method: those of the slot, with the signal for the cancellable, less the callback and buffer. */
const methodArguments = (pair: AsyncVfuncDescriptor, inputs: unknown[], signal: AbortSignal): unknown[] => {
    const { bufferIndex, callbackIndex, cancellableIndex } = pair;

    return inputs
        .map((input, index) => (index === cancellableIndex ? signal : input))
        .filter((_, index) => index !== callbackIndex && index !== bufferIndex);
};

const returnTaskValue = (task: Task, result: unknown): void => {
    const value = newValueForType(getJsObjectType());
    intoValue(value, result);
    gTaskReturnValue(task, value);
};

/** What the task completed with, throwing the error it completed with or that of a cancelled operation. */
const takeTaskValue = (task: unknown): unknown => {
    const value = newValueForType(getJsObjectType());
    const wrapper = {};
    setHandle(wrapper, value);
    gTaskPropagateValue(task, wrapper);

    return fromValue(value);
};

const returnTaskError = (task: Task, name: string, thrown: unknown): void => {
    if (gTaskReturnErrorIfCancelled(task) === true) {
        return;
    }

    const { nativeError, onStored } = callbackFailure(name, thrown);
    gTaskReturnError(task, nativeError);
    onStored?.();
};

/**
 * Implements a slot that starts an asynchronous operation by calling `method`, whose promise completes a `GTask`. A
 * rejection becomes the task's error, and the method's signal aborts when the caller cancels the operation.
 */
const asyncVfuncStart = (method: VfuncMethod, methodName: string, pair: AsyncVfuncDescriptor): VfuncMethod => {
    const { bufferIndex, callbackIndex, cancellableIndex } = pair;

    return async function (this: object, ...inputs: unknown[]): Promise<void> {
        const cancellable = cancellableIndex === undefined ? null : (inputs[cancellableIndex] as object | null);
        const task = taskFor(this, cancellable, inputs[callbackIndex] as ReadyCallback | null);
        const { signal, detach } = abortableFor(cancellable);

        try {
            const result: unknown = await Reflect.apply(method, this, methodArguments(pair, inputs, signal));

            returnTaskValue(
                task,
                bufferIndex === undefined
                    ? result
                    : fillBuffer(inputs[bufferIndex] as bigint, Number(inputs[bufferIndex + 1]), result as Uint8Array),
            );
        } catch (error) {
            returnTaskError(task, `${instanceClassName(this)}.${methodName}`, error);
        } finally {
            detach();
        }
    };
};

/** How many outputs follow the boolean that says whether the operation succeeded, which the method leaves out. */
const outputsAfterSuccess = (finish: VfuncDescriptor): number =>
    finish.canThrow === true && finish.returnDescriptor.kind === "boolean"
        ? vfuncArgs(finish).filter((arg) => arg.direction !== undefined && arg.isConsumed !== true).length
        : 0;

/** Implements the slot that finishes an operation {@link asyncVfuncStart} started. */
const asyncVfuncFinish = (finish: VfuncDescriptor): VfuncMethod => {
    const outputs = outputsAfterSuccess(finish);

    return function (this: object, result: unknown): unknown {
        if (gTaskIsValid(getHandle(result as object), getHandle(this)) !== true) {
            throw new TypeError(`the result was not created by the operation that ${finish.vfuncName} finishes`);
        }

        const value = takeTaskValue(result);

        if (outputs === 0) {
            return value;
        }

        return outputs === 1 ? [true, value] : [true, ...(value as unknown[])];
    };
};

/** Calls an inherited pair of slots as the one method that returns a promise, as {@link asyncVfuncStart} takes it. */
const asyncVfuncInvoker = (
    start: VfuncInvoker,
    finish: VfuncInvoker,
    { callbackIndex, cancellableIndex, finish: descriptor }: AsyncVfuncDescriptor,
): VfuncInvoker => {
    return (instance, inputs) => {
        const finishOperation = (result: object): unknown => finish(instance, [result]);
        const startOperation = (cancellable: unknown, callback: unknown): void => {
            start(
                instance,
                inputs
                    .toSpliced(callbackIndex, 0, callback)
                    .map((input, index) => (index === cancellableIndex ? cancellable : input)),
            );
        };

        return promisify(
            startOperation,
            outputsAfterSuccess(descriptor) === 0
                ? finishOperation
                : trimFinish(finishOperation as (result: object) => readonly [boolean, unknown, ...unknown[]]),
            cancellableIndex === undefined ? null : (inputs[cancellableIndex] as AbortSignal),
        );
    };
};

export { asyncVfuncFinish, asyncVfuncInvoker, asyncVfuncStart };
