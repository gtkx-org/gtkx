declare module "./index.js" {
    export type Handle = { _opaque: "Handle" };
    export type CompiledDescriptor = { _opaque: "CompiledDescriptor" };
    export type CompiledFields = { _opaque: "CompiledFields" };
    export type FunctionSignature = { _opaque: "FunctionSignature" };
    export type LibraryHandle = { _opaque: "LibraryHandle" };
    export type Ref = { value: unknown };
    export type CallOptions = {
        produce?: ((index: number) => unknown) | undefined;
        rejectArgument?: ((index: number, error: Error) => unknown) | undefined;
    };
    export type Collector = (result: unknown, ...outputs: unknown[]) => unknown;
    export type BoundFunction = (
        options: CallOptions | undefined,
        collect: Collector | undefined,
        ...values: unknown[]
    ) => unknown;
    export type CallbackFailure = {
        nativeError: ExternalObject<Handle>;
        thrown: unknown;
        onStored?: (() => void) | undefined;
    };
}

export {
    addWrapperHandler,
    alloc,
    allocWithFields,
    bindCall,
    bindFunction,
    clearBeforeDispose,
    clearContextAfterRenderers,
    compileDescriptor,
    compileFields,
    createFunction,
    deferFinalization,
    emitSignal,
    findBorrowedFundamentalKey,
    findOwnedFundamentalKey,
    getObjectProperty,
    getType,
    getTypeClass,
    getWrapper,
    init,
    isHandleAlive,
    isHandleReleasable,
    keepInstances,
    keepWhileFollowed,
    letSurfacesOutliveDisplays,
    newObject,
    openLibrary,
    quit,
    readCountedArray,
    readField,
    readValueField,
    registerClass,
    releaseHandle,
    reportExternalMemory,
    resolveSymbol,
    retainWrapper,
    runWaitingCallbacks,
    setLogWriter,
    setObjectProperty,
    setValuePointer,
    setWrapper,
    setWrapperBorrow,
    writeField,
    writeValueField,
} from "./index.js";
export type {
    ArrayKind,
    BoundFunction,
    CallbackFailure,
    CallbackOptions,
    CallbackScope,
    CallLayout,
    CallOptions,
    Collector,
    CompiledDescriptor,
    CompiledFields,
    CountedArray,
    DecodedCallback,
    Descriptor,
    DestroyNotifyKind,
    ElementOwnership,
    ExternalObject,
    FunctionOptions,
    FunctionSignature,
    Handle,
    LibraryHandle,
    Ownership,
    RecordConverterOptions,
    Ref,
    RegisterClassInterface,
    RegisterClassOptions,
    RegisterClassVfunc,
    TypeClassOptions,
} from "./index.js";
