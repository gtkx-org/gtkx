import { naturalSignalMember } from "./signal-brand.js";
import { signalConnect as signalConnectImpl, signalEmit as signalEmitImpl } from "./signal.js";

/**
 * Connects `handler` to the signal named `signal` on `instance` and returns the handler id that
 * `GObject.signalHandlerDisconnect` and the instance's `disconnect` take. The handler receives the arguments the signal
 * lists, without the emitting instance, and returns the value the signal expects, if any. A detailed name such as
 * `"notify::label"` connects to one detail of the signal.
 *
 * @param instance The object to connect to.
 * @param signal The signal's name, or one marked with `GObject.undeclared`.
 * @param handler The function to run on each emission.
 * @param isAfter Run the handler after the default handler rather than before it.
 * @returns The handler id.
 * @throws {TypeError} When `instance` has no signal of that name.
 */
const signalConnect: typeof signalConnectImpl = signalConnectImpl;

/**
 * Emits the signal named `signal` on `instance` with `args`, the arguments the signal lists without the emitting
 * instance, and returns the signal's return value.
 *
 * @param instance The object to emit the signal on.
 * @param signal The signal's name, or one marked with `GObject.undeclared`.
 * @param args The signal's arguments.
 * @returns The signal's return value, or `undefined` for a signal that returns nothing.
 * @throws {RangeError} When an integer argument is a fractional number or one outside its type's range.
 * @throws {TypeError} When `instance` has no signal of that name, when an argument has the wrong type, when an
 * argument that is not nullable and reaches C as a pointer, such as an object or a string, is left out or `null`, or
 * when a signal no generated class or registered subclass describes gets more or fewer arguments than it takes.
 */
const signalEmit: typeof signalEmitImpl = signalEmitImpl;

type SignalMethodMember = "connect" | "disconnect" | "emit" | "off" | "on" | "once";

/**
 * `unknown` when the receiver's type keeps the signal method `K`, and the natural member's brand
 * when a GIR method of that name replaces it. It is an indexed access rather than a conditional
 * type so it also resolves for the polymorphic `this` of a subclass body.
 */
type SignalMethodReceiver<T, K extends SignalMethodMember> = NonNullable<
    (T & { [naturalSignalMember]?: Record<SignalMethodMember, unknown> })[typeof naturalSignalMember]
>[K];

export { getPropertyByName, setPropertyByName } from "./object.js";
export type { DescriptorFreePropertySpec } from "./property-brand.js";
export type {
    BindingTransform,
    Camelized,
    Dashed,
    ReadableProperties,
    ReadablePropertyValue,
    RegisteredPropertyName,
    WritableProperties,
    WritablePropertyValue,
} from "./property-types.js";
export type {
    RegisteredSignalName,
    SignalEmitArguments,
    SignalEmitName,
    SignalEmitResult,
    SignalHandlerId,
    SignalName,
    TypedSignalHandler,
} from "./signal.js";
export { undeclared, type UndeclaredName } from "./undeclared.js";
export { signalConnect, signalEmit, type SignalMethodReceiver };
