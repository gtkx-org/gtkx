import { markSyntheticSignalMembers as markSyntheticSignalMembersImpl } from "./mixin.js";
import { naturalSignalMember } from "./signal-brand.js";
import {
    emitSignalByName as emitSignalByNameImpl,
    signalConnect as signalConnectImpl,
    signalEmit as signalEmitImpl,
} from "./signal.js";

const markSyntheticSignalMembers: typeof markSyntheticSignalMembersImpl = markSyntheticSignalMembersImpl;
const emitSignalByName: typeof emitSignalByNameImpl = emitSignalByNameImpl;

const signalConnect: typeof signalConnectImpl = signalConnectImpl;

const signalEmit: typeof signalEmitImpl = signalEmitImpl;

const retainWrapperClasses = (wrappers: () => readonly unknown[]): (() => readonly unknown[]) => wrappers;

type SignalMethodMember = "connect" | "disconnect" | "emit" | "off" | "on" | "once";

type SignalMethodReceiver<T, K extends SignalMethodMember> = NonNullable<
    (T & { [naturalSignalMember]?: Record<SignalMethodMember, unknown> })[typeof naturalSignalMember]
>[K];

export { argumentRejection } from "./arg.js";
export { toClosure, tryToClosure } from "./closure.js";
export type { Descriptor } from "./descriptor-types.js";
export { opaquePointerT, preserveArrayNull } from "./descriptors.js";
export { registerGeneratedClasses } from "./dropped-classes.js";
export { registerGeneratedBindings } from "./generated-bindings.js";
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
