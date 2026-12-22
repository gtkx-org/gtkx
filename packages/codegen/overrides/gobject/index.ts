import { type ClosureCallback, disconnectSignal, type NativeInstance } from "@gtkx/runtime";
import { addWrapperHandler, getHandle } from "@gtkx/runtime/internal";
import {
    type Closure,
    type Object as GObjectObject,
    signalConnectClosure as connectClosure,
    signalConnectClosureById as connectClosureById,
} from "./gobject.js";

export {
    TYPE_BOOLEAN,
    TYPE_BOXED,
    TYPE_CHAR,
    TYPE_DOUBLE,
    TYPE_ENUM,
    TYPE_FLAGS,
    TYPE_FLOAT,
    TYPE_GTYPE,
    TYPE_INT,
    TYPE_INT64,
    TYPE_INTERFACE,
    TYPE_INVALID,
    TYPE_LONG,
    TYPE_NONE,
    TYPE_OBJECT,
    TYPE_PARAM,
    TYPE_POINTER,
    TYPE_STRING,
    TYPE_UCHAR,
    TYPE_UINT,
    TYPE_UINT64,
    TYPE_ULONG,
    TYPE_UNICHAR,
    TYPE_VARIANT,
} from "@gtkx/runtime";
export { disconnectSignal as signalDisconnect } from "@gtkx/runtime";
export {
    getPropertyByName as getProperty,
    setPropertyByName as setProperty,
    signalConnect,
    signalEmit,
    undeclared,
} from "@gtkx/runtime/internal";
export * from "./gobject.js";

/**
 * Disconnects the handler connected to `instance` under `handlerId`, such as an id that `GObject.signalConnect` or the
 * instance's `connect` returned. An id that names no connected handler is ignored.
 *
 * @param instance The object the handler was connected to.
 * @param handlerId The handler's id.
 */
export function signalHandlerDisconnect(instance: NativeInstance<GObjectObject>, handlerId: bigint | number): void {
    disconnectSignal(instance, handlerId);
}

const trackFunction = (instance: object, closure: Closure | ClosureCallback, handlerId: bigint): bigint => {
    if (typeof closure === "function") {
        addWrapperHandler(getHandle(instance), handlerId);
    }

    return handlerId;
};

/**
 * Connects a closure to a signal of `instance`. A function is disconnected once the instance's JavaScript object is
 * garbage-collected. The signal holds the function, so one that refers to the instance keeps it alive: use the emitter
 * it receives instead, or `connect`.
 *
 * @param instance The object to connect to.
 * @param detailedSignal The signal's name, optionally with a `::detail` suffix.
 * @param closure The closure to connect, or a function that receives the emitter and the signal's arguments.
 * @param after Whether the closure runs after the signal's default handler instead of before it.
 * @returns The handler's id.
 */
export function signalConnectClosure(
    instance: NativeInstance<GObjectObject>,
    detailedSignal: string,
    closure: Closure | ClosureCallback,
    after: boolean,
): bigint {
    return trackFunction(instance, closure, connectClosure(instance, detailedSignal, closure, after));
}

/**
 * Connects a closure to a signal of `instance` as {@link signalConnectClosure} does, for a signal given by its id.
 *
 * @param instance The object to connect to.
 * @param signalId The signal's id.
 * @param detail The detail to connect to, or 0 for every emission.
 * @param closure The closure to connect, or a function that receives the emitter and the signal's arguments.
 * @param after Whether the closure runs after the signal's default handler instead of before it.
 * @returns The handler's id.
 */
export function signalConnectClosureById(
    instance: NativeInstance<GObjectObject>,
    signalId: number,
    detail: number,
    closure: Closure | ClosureCallback,
    after: boolean,
): bigint {
    return trackFunction(instance, closure, connectClosureById(instance, signalId, detail, closure, after));
}
