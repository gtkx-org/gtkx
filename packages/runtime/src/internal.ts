import { markSyntheticSignalMembers as markSyntheticSignalMembersImpl } from "./mixin.js";
import { naturalSignalMember } from "./signal-brand.js";
import {
    emitSignalByName as emitSignalByNameImpl,
    signalConnect as signalConnectImpl,
    signalEmit as signalEmitImpl,
} from "./signal.js";

const markSyntheticSignalMembers: typeof markSyntheticSignalMembersImpl = markSyntheticSignalMembersImpl;
const emitSignalByName: typeof emitSignalByNameImpl = emitSignalByNameImpl;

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

/**
 * Keeps classes and interfaces in a production bundle that keeps the call.
 * @param wrappers Returns them. It is never called, so it may name classes defined later in a module.
 */
const retainWrapperClasses = (wrappers: () => readonly unknown[]): (() => readonly unknown[]) => wrappers;

type SignalMethodMember = "connect" | "disconnect" | "emit" | "off" | "on" | "once";

/**
 * `unknown` when the receiver's type keeps the signal method `K`, and the natural member's brand
 * when a GIR method of that name replaces it. It is an indexed access rather than a conditional
 * type so it also resolves for the polymorphic `this` of a subclass body.
 */
type SignalMethodReceiver<T, K extends SignalMethodMember> = NonNullable<
    (T & { [naturalSignalMember]?: Record<SignalMethodMember, unknown> })[typeof naturalSignalMember]
>[K];

export { argumentRejection } from "./arg.js";
export { toClosure, tryToClosure } from "./closure.js";
export type { Descriptor } from "./descriptor-types.js";
export { opaquePointerT, preserveArrayNull } from "./descriptors.js";
export { registerGeneratedClasses } from "./dropped-classes.js";
export { registerGeneratedBindings } from "./generated-bindings.js";
/** @internal */
export { registerElementMetadata } from "./element-metadata.js";
export {
    type ElementPropertyEntry,
    elementMetadataVersion,
    registeredElementProperties,
    registeredElementSignals,
} from "./element-metadata.js";
export {
    allocRecord,
    type Field,
    fixedArrayEntries,
    pointerFieldAt,
    read,
    readPointerField,
    type StridedField,
    write,
    writePointerField,
} from "./field.js";
export { markSyntheticSignalMembers };
export { getJsObjectType } from "./js-object.js";
export { fromNative, toNative } from "./native-value.js";
export { awaitInitialization, runInitialization } from "./initialization.js";
export { installMixins } from "./mixin.js";
export {
    type ConstructBinding,
    type ConstructBindings,
    constructFitted,
    getObjectProperty,
    getProperty,
    getPropertyByName,
    newObjectWithProperties,
    refusesNullWrite,
    registerConstructFactory,
    registerConstructProperties,
    registerReadableProperties,
    setObjectProperty,
    setProperty,
    setPropertyByName,
} from "./object.js";
export {
    getObjectPropertyDefault,
    newParamSpecOverride,
    propertyValueType,
    propertyWriteError,
    registerInterfacePropertyTarget,
} from "./properties.js";
export { trimFinish } from "./promisify.js";
export {
    emulatedProperties,
    propertyReadComplete,
    propertyWriteComplete,
    propertyWriteStart,
} from "./property-brand.js";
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
export { createRegexBindings } from "./regex.js";
export { areReplyDescriptorsClosed, closeReplyDescriptors } from "./reply-descriptors.js";
export {
    collectWrappers,
    getExactWrapperClass,
    getHandle,
    getVfuncRegistry,
    hasHandle,
    installInterfaces,
    isDerivedType,
    isUnregisteredClass,
    keepWrapper,
    peekTypeClass,
    registerClassStruct,
    registerInterface,
    registerWrapperClass,
    registerWrapperClassResolver,
    reportDroppedInstanceClass,
    resolveWrapperClass,
    setHandle,
    unregisteredLabel,
    wrapHandle,
    type WrapperClassResolver,
} from "./registry.js";
export type { SignalMethodReceiver };
export { embeddedRecords } from "./readonly-view.js";
export { classSignalMember, naturalSignalMember, signalEmitMapOverride, signalMapOverride } from "./signal-brand.js";
export { emitSignalByName, signalConnect, signalEmit };
export { hasSignalListener, signalNamesFor } from "./signal.js";
export {
    borrowsEmitter,
    canonicalSignalName,
    connectSignal,
    connectSignalByName,
    emitSignal,
    installSignalDispatch,
    overrideSignalClassClosure,
    signalReturnsValue,
    type RegisteredSignalName,
    type SignalEmitArguments,
    type SignalEmitName,
    type SignalEmitResult,
    type SignalHandlerId,
    type SignalMap,
    type SignalName,
    type TypedSignalHandler,
} from "./signal.js";
export { retainWrapperClasses };
export { defineEnumType, defineStatics } from "./statics.js";
export { t } from "./t.js";
export { resolveType } from "./type.js";
export { refuseInvalidText } from "./text.js";
export { undeclared, type UndeclaredName } from "./undeclared.js";
export { fromValue, getBoxedValue, getValueType, intoValue, setBoxedValue, toValue, toValueHandle } from "./value.js";
export { describeValueKind } from "./value-description.js";
export { registerUnfillableSlots, unfillableSlots } from "./vfunc.js";
export { callVfunc } from "./vfunc-call.js";
export { registerClassOption } from "./class-options.js";
export { getSharedClass } from "./register-class.js";
export {
    connectNativeSignal,
    disconnectNativeSignalHandlers,
    findNativeSignalHandler,
    isNativeHandleAlive,
    type NativeHandle,
} from "./native-lifetime.js";
export { initializeWrapper } from "./wrapper-brand.js";
export { getSignalHandlerCount, onTerminationSignal, TERMINATION_SIGNALS } from "./exit-hook.js";
export { requestRelaunch, setRelaunchHandler } from "./relaunch.js";
export { keepAlive } from "./keep-alive.js";
export {
    addWrapperHandler,
    alloc,
    deferFinalization,
    type ExternalObject,
    type Handle,
    readCountedArray,
    releaseHandle,
    reportExternalMemory,
    setLogWriter,
    setWrapperBorrow,
} from "./native.js";
export { openLibraries, resolveFunction } from "./native-bindings.js";
export { readProjectLibraries } from "@gtkx/utils";
