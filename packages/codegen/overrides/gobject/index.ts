import { disconnectSignal, type NativeInstance } from "@gtkx/runtime";
import type { Object as GObjectObject } from "./gobject.js";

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
