import { markSyntheticSignalMembers as markSyntheticSignalMembersImpl } from "./mixin.js";
import { emitSignalByName as emitSignalByNameImpl } from "./signal.js";

const markSyntheticSignalMembers: typeof markSyntheticSignalMembersImpl = markSyntheticSignalMembersImpl;
const emitSignalByName: typeof emitSignalByNameImpl = emitSignalByNameImpl;

const retainWrapperClasses = (wrappers: () => readonly unknown[]): (() => readonly unknown[]) => wrappers;

export { argumentRejection } from "./arg.js";
export { toClosure, tryToClosure } from "./closure.js";
export type { Descriptor } from "./descriptor-types.js";
export { opaquePointerT, preserveArrayNull } from "./descriptors.js";
export { registerGeneratedClasses } from "./dropped-classes.js";
export { registerGeneratedBindings } from "./generated-bindings.js";
export {
    type BindingTransform,
    type Camelized,
    type Dashed,
    type DescriptorFreePropertySpec,
    getPropertyByName,
    type ReadableProperties,
    type ReadablePropertyValue,
    type RegisteredPropertyName,
    type RegisteredSignalName,
    setPropertyByName,
    type SignalEmitArguments,
    type SignalEmitName,
    type SignalEmitResult,
    signalConnect,
    signalEmit,
    type SignalHandlerId,
    type SignalMethodReceiver,
    type SignalName,
    type TypedSignalHandler,
    undeclared,
    type UndeclaredName,
    type WritableProperties,
    type WritablePropertyValue,
} from "./public-bindings.js";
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
    fromPropertyValue,
    getObjectProperty,
    getProperty,
    newObjectWithProperties,
    refusesNullWrite,
    registerConstructFactory,
    registerConstructProperties,
    registerReadableProperties,
    setObjectProperty,
    setProperty,
} from "./object.js";
export {
    getObjectPropertyDefault,
    newParamSpecOverride,
    propertyValueType,
    propertyWriteError,
    registerInterfacePropertyTarget,
} from "./properties.js";
export { trimFinish } from "./promisify.js";
export { completeFromPromise } from "./async-operation.js";
export {
    emulatedProperties,
    propertyReadComplete,
    propertyWriteComplete,
    propertyWriteStart,
    type RemotePropertyMap,
} from "./property-brand.js";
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
    registerSharedWrapper,
    registerWrapperClassResolver,
    reportDroppedInstanceClass,
    resolveWrapperClass,
    setHandle,
    unregisteredLabel,
    updateErrorMessage,
    wrapHandle,
    type WrapperClassResolver,
} from "./registry.js";
export { embeddedRecords } from "./readonly-view.js";
export { classSignalMember, naturalSignalMember, signalEmitMapOverride, signalMapOverride } from "./signal-brand.js";
export { emitSignalByName };
export { hasSignalListener, isRunningHandler, signalNamesFor } from "./signal.js";
export {
    borrowsEmitter,
    canonicalSignalName,
    connectSignal,
    connectSignalByName,
    emitSignal,
    installSignalDispatch,
    overrideSignalClassClosure,
    signalReturnsValue,
    type SignalMap,
} from "./signal.js";
export { retainWrapperClasses };
export { defineEnumType, defineStatics, resolveEnum, resolveEnumMembers } from "./statics.js";
export { t } from "./t.js";
export { type GTypeValue, resolveType } from "./type.js";
export { refuseInvalidText } from "./text.js";
export {
    fromValue,
    getBoxedValue,
    getValueType,
    intoValue,
    isByteArraySource,
    setBoxedValue,
    toValue,
    toValueHandle,
} from "./value.js";
export { describeValueKind } from "./value-description.js";
export { registerUnfillableSlots, unfillableSlots } from "./vfunc.js";
export { callVfunc } from "./vfunc-call.js";
export { registerClassOption } from "./class-options.js";
export { classStruct, type InterfaceImplSlot } from "./class-brand.js";
export { getSharedClass, type InterfaceInstance, registerVfuncGuard } from "./register-class.js";
export {
    connectNativeSignal,
    disconnectNativeSignalHandlers,
    findNativeSignalHandler,
    isNativeHandleAlive,
    type NativeHandle,
} from "./native-lifetime.js";
export { initializeWrapper } from "./wrapper-brand.js";
export { getSignalHandlerCount, keepAlive, onTerminationSignal, TERMINATION_SIGNALS } from "./exit-hook.js";
export { requestRelaunch, setRelaunchHandler } from "./relaunch.js";
export {
    addWrapperHandler,
    alloc,
    clearBeforeDispose,
    clearContextAfterRenderers,
    deferFinalization,
    type ExternalObject,
    type Handle,
    keepInstances,
    keepWhileFollowed,
    letSurfacesOutliveDisplays,
    readCountedArray,
    releaseHandle,
    reportExternalMemory,
    setLogWriter,
    setWrapperBorrow,
} from "./native.js";
export { openLibraries, resolveFunction } from "./native-bindings.js";
export { applyFuture } from "./future.js";
export { readProjectFuture, readProjectLibraries, type RuntimeFuture } from "@gtkx/utils";
