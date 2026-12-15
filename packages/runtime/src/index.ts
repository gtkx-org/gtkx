import "./exit-hook.js";

export { CallbackMarshalError } from "./callback.js";
export { type ClosureCallback, ClosureMarshalError } from "./closure.js";
export { createErrorDomain, type ErrorDomain } from "./error.js";
export { onExit, quit } from "./lifecycle.js";
export { keepAlive } from "./keep-alive.js";
export { offSignal, once, type OnceOptions, onceSignal, onSignal, type SignalArguments } from "./listeners.js";
export { installMixins, type Mixin } from "./mixin.js";
export type { OpaquePointer } from "./opaque-pointer.js";
export { promisify, trimFinish } from "./promisify.js";
export type { ReadonlyView } from "./readonly-view.js";
export { coerceObjectProperty, getDeclaredPropertyName, isReadableProperty } from "./properties.js";
export {
    type ClassStruct,
    type Interface,
    type LowerCaseSignals,
    registerClass,
    type RegisterClassOptions,
    type RegisteredClass,
    type RegisteredInstance,
    type RegisteredInstanceMembers,
    type SignalBaseClass,
    type SignalClass,
    type SignalGType,
    type SignalSpec,
    withSignals,
} from "./register-class.js";
export {
    getClassType,
    getInstanceType,
    getWrapperClass,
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
    typeFromName,
    typeInterfaces,
    typeIsA,
    typeName,
    typeParent,
    valueIsA,
} from "./type.js";
export { type JsValue, ValueMarshalError } from "./value.js";
export { callParent } from "./vfunc-call.js";
export { type AnyClass } from "@gtkx/utils";
