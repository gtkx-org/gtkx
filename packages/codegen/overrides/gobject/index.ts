import type { Variant } from "@gtkx/gi/glib";
import {
    type AnyClass,
    type ClosureCallback,
    disconnectSignal,
    type NativeInstance,
    TYPE_OBJECT as objectType,
    TYPE_PARAM as paramType,
    type TypedClass,
    type TypedEnum,
    type TypedGType,
    TYPE_VARIANT as variantType,
} from "@gtkx/runtime";
import { addWrapperHandler, borrowsEmitter, getHandle, overrideSignalClassClosure } from "@gtkx/runtime/internal";
import {
    type Closure,
    type Object as GObjectObject,
    type ParamSpec,
    signalConnectClosure as connectClosure,
    signalConnectClosureById as connectClosureById,
    signalOverrideClassClosure as overrideClassClosure,
    type Type,
} from "./gobject.js";

/** GType tag for the base GObject type. */
const TYPE_OBJECT: TypedGType<GObjectObject> = objectType;
/** GType tag for the base GParam type. */
const TYPE_PARAM: TypedGType<ParamSpec> = paramType;
/** GType tag for GVariant. */
const TYPE_VARIANT: TypedGType<Variant> = variantType;

/**
 * Disconnects the handler connected to `instance` under `handlerId`, such as an id that `GObject.signalConnect` or the
 * instance's `connect` returned. An id that matches no connected handler is ignored.
 *
 * @param instance The object the handler was connected to.
 * @param handlerId The handler's id.
 */
function signalHandlerDisconnect(instance: NativeInstance<GObjectObject>, handlerId: bigint | number): void {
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
 * @param isAfter Whether the closure runs after the signal's default handler instead of before it.
 * @returns The handler's id.
 */
function signalConnectClosure(
    instance: NativeInstance<GObjectObject>,
    detailedSignal: string,
    closure: Closure | ClosureCallback,
    isAfter: boolean,
): bigint {
    return trackFunction(instance, closure, connectClosure(instance, detailedSignal, closure, isAfter));
}

/**
 * Connects a closure to a signal of `instance` as {@link signalConnectClosure} does, for a signal given by its id.
 *
 * @param instance The object to connect to.
 * @param signalId The signal's id.
 * @param detail The detail to connect to, or 0 for every emission.
 * @param closure The closure to connect, or a function that receives the emitter and the signal's arguments.
 * @param isAfter Whether the closure runs after the signal's default handler instead of before it.
 * @returns The handler's id.
 */
function signalConnectClosureById(
    instance: NativeInstance<GObjectObject>,
    signalId: number,
    detail: number,
    closure: Closure | ClosureCallback,
    isAfter: boolean,
): bigint {
    return trackFunction(instance, closure, connectClosureById(instance, signalId, detail, closure, isAfter));
}

/**
 * Overrides the default handler of a signal for the instances of `instanceType`. For `Gtk.Widget`'s `destroy`, which
 * GTK emits as it disposes the widget, a function receives a widget that JavaScript does not reference only for the
 * length of the call.
 *
 * @param signalId The signal's id.
 * @param instanceType The type to override the handler for, which derives from the type that has the signal.
 * @param classClosure The closure that becomes the default handler, or a function that receives the emitter and the
 * signal's arguments.
 */
function signalOverrideClassClosure(
    signalId: number,
    instanceType: Type | AnyClass<TypedClass> | TypedEnum,
    classClosure: Closure | ClosureCallback,
): void {
    if (typeof classClosure !== "function" || !borrowsEmitter(signalId)) {
        overrideClassClosure(signalId, instanceType, classClosure);

        return;
    }

    overrideSignalClassClosure(instanceType, signalId, function (this: unknown, ...args: unknown[]) {
        return Reflect.apply(classClosure, undefined, [this, ...args]);
    });
}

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
    TYPE_POINTER,
    TYPE_STRING,
    TYPE_UCHAR,
    TYPE_UINT,
    TYPE_UINT64,
    TYPE_ULONG,
    TYPE_UNICHAR,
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
export {
    TYPE_OBJECT,
    TYPE_PARAM,
    TYPE_VARIANT,
    signalHandlerDisconnect,
    signalConnectClosure,
    signalConnectClosureById,
    signalOverrideClassClosure,
};
