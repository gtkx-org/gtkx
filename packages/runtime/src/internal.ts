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

const retainWrapperClasses = (wrappers: readonly unknown[]): readonly unknown[] => wrappers;

type SignalMethodMember = "connect" | "disconnect" | "emit" | "off" | "on" | "once";

/**
 * `unknown` when the receiver's type keeps the signal method `K`, and the natural member's brand
 * when a GIR method of that name replaces it. It is an indexed access rather than a conditional
 * type so it also resolves for the polymorphic `this` of a subclass body.
 */
type SignalMethodReceiver<T, K extends SignalMethodMember> = NonNullable<
    (T & { [naturalSignalMember]?: Record<SignalMethodMember, unknown> })[typeof naturalSignalMember]
>[K];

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
    type Field,
    fixedArrayEntries,
    pointerFieldAt,
    read,
    readPointerField,
    type StridedField,
    write,
    writePointerField,
} from "./field.js";
export { toArrayItems, toHashTableEntries } from "./collections.js";
export { markSyntheticSignalMembers };
export { fromNative, toNative } from "./native-value.js";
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
    registerReadOnlyProperties,
    setObjectProperty,
    setProperty,
    setPropertyByName,
} from "./object.js";
export {
    getObjectPropertyDefault,
    newParamSpecOverride,
    propertyValueType,
    registerInterfacePropertyTarget,
} from "./properties.js";
export { propertyWriteComplete } from "./property-brand.js";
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
export {
    collectWrappers,
    getExactWrapperClass,
    getHandle,
    getVfuncRegistry,
    installInterfaces,
    isDerivedType,
    keepWrapper,
    peekTypeClass,
    registerClassStruct,
    registerInterface,
    registerWrapperClass,
    registerWrapperClassResolver,
    resolveWrapperClass,
    setHandle,
    wrapHandle,
    type WrapperClassResolver,
} from "./registry.js";
export type { SignalMethodReceiver };
export { embeddedRecords } from "./readonly-view.js";
export { classSignalMember, naturalSignalMember, signalEmitMapOverride, signalMapOverride } from "./signal-brand.js";
export { emitSignalByName, signalConnect, signalEmit };
export { hasSignalListener } from "./signal.js";
export {
    canonicalSignalName,
    connectSignal,
    connectSignalByName,
    emitSignal,
    installSignalDispatch,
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
export { undeclared, type UndeclaredName } from "./undeclared.js";
export {
    fromValue,
    getBoxedValue,
    getValueType,
    intoValue,
    setBoxedValue,
    toValue,
    toValueHandle,
    tryToValueHandle,
} from "./value.js";
export { callVfunc } from "./vfunc-call.js";
export { registerClassOption } from "./class-options.js";
export { sharedClass } from "./register-class.js";
export {
    connectNativeSignal,
    disconnectNativeSignalHandlers,
    findNativeSignalHandler,
    isNativeHandleAlive,
    type NativeHandle,
} from "./native-lifetime.js";
export { initializeWrapper } from "./wrapper-brand.js";
export { onTerminationSignal } from "./exit-hook.js";
export { keepAlive } from "./keep-alive.js";
export {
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
