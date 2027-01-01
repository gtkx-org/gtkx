import "./report-error.js";
import type { AnyClass } from "@gtkx/utils";
import { installMixins as installMixinsImpl, type Mixin } from "./mixin.js";
import { type FinishResult, type TrimmedFinish, trimFinish as trimFinishImpl } from "./promisify.js";
import { coerceProperty } from "./properties.js";
import { getWrapperClass as getWrapperClassImpl } from "./registry.js";
import { valueIsA as valueIsAImpl } from "./type.js";

/**
 * Coerces a finite number to a native property's accepted range, as `coerceProperty` does.
 *
 * @param obj Object whose property will be written.
 * @param propertyName Dashed or camelCased property name.
 * @param value Value to coerce.
 * @returns The coerced value, or the original value when coercion does not apply.
 * @deprecated Since 2.6. Use `coerceProperty`. It will be removed in 3.0.
 */
const coerceObjectProperty: (obj: object, propertyName: string, value: unknown) => unknown = coerceProperty;
/**
 * Returns the wrapper class registered for a GType, walking up to ancestor types, and throws if none is registered.
 *
 * @deprecated Since 2.6. It has no replacement. It will be removed in 3.0.
 */
const getWrapperClass: (type: bigint) => AnyClass = getWrapperClassImpl;

/**
 * Copies each mixin's prototype members onto the target class prototype, skipping any member already defined anywhere
 * in the target's class chain.
 *
 * @param target The class whose prototype receives the mixin members.
 * @param mixins The mixins to apply, in order.
 * @deprecated Since 2.6. Only the generated bindings call it, and it has no replacement. It will be removed in 3.0.
 */
const installMixins: (target: AnyClass, mixins: Mixin[], inheritedOverrideNames?: Iterable<string>) => void =
    installMixinsImpl;

/**
 * Wraps a finish function whose result leads with the success boolean of a throwing C call, dropping that boolean.
 *
 * @param finish Extracts the boolean-led result from the async result passed to the completion callback.
 * @returns A finish function resolving to the result without its leading boolean.
 * @deprecated Since 2.6. Only the generated bindings call it, and it has no replacement. It will be removed in 3.0.
 */
const trimFinish: <R extends object, T extends readonly [boolean, unknown, ...unknown[]]>(
    finish: FinishResult<R, T>,
) => FinishResult<R, TrimmedFinish<T>> = trimFinishImpl;

/**
 * Returns whether `value` is a typed wrapper whose GType is or descends from `gtype`.
 *
 * @deprecated Since 2.6. Use `typeIsA` with the type that `getClassType` returns. It will be removed in 3.0.
 */
const valueIsA: (value: unknown, gtype: bigint) => boolean = valueIsAImpl;

export { coerceObjectProperty, getWrapperClass, installMixins, trimFinish, valueIsA };
export { CallbackMarshalError } from "./callback.js";
export { type ClosureCallback, ClosureMarshalError } from "./closure.js";
export { createErrorDomain, type ErrorDomain } from "./error.js";
export type { ArrayProp, FutureTypes } from "./future-types.js";
export { quit } from "./lifecycle.js";
export { keepAlive, onExit } from "./exit-hook.js";
export { offSignal, once, type OnceOptions, onceSignal, onSignal, type SignalArguments } from "./listeners.js";
export type { Mixin };
export type { OpaquePointer } from "./opaque-pointer.js";
export { promisify } from "./promisify.js";
export type { ReadonlyView } from "./readonly-view.js";
export { coerceProperty, getDeclaredPropertyName, isReadableProperty } from "./properties.js";
export {
    type ClassStruct,
    type Interface,
    type LowerCaseSignals,
    registerClass,
    type RegisterClassOptions,
    type RegisteredClass,
    type RegisteredInstance,
    type RegisteredInstanceMembers,
    type RegisteredParts,
    type SignalBaseClass,
    type SignalClass,
    type SignalGType,
    type SignalSpec,
    withSignals,
} from "./register-class.js";
export {
    getClassType,
    getInstanceType,
    type InterfaceClass,
    type StaticBase,
    type WrapperClass,
    type NativeIdentity,
    type NativeInstance,
} from "./registry.js";
export {
    disconnectSignal,
    getSignalBaseName,
    type SignalHandler,
    type SignalHandlerId,
    signalForHandlerName,
} from "./signal.js";
export { readThirdPartyNotices } from "./third-party-notices.js";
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
    type TypedClass,
    type TypedEnum,
    type TypedGType,
    typeFromName,
    typeInterfaces,
    typeIsA,
    typeName,
    typeParent,
} from "./type.js";
export { type JsValue, ValueMarshalError } from "./value.js";
export { callParent } from "./vfunc-call.js";
export { type AnyClass } from "@gtkx/utils";
