export {
    addWrapperHandler,
    alloc,
    allocWithFields,
    bindCall,
    bindFunction,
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

declare module "./index.js" {
    /**
     * An opaque handle to a native memory region: a GObject, a boxed value, or a raw allocation.
     * Produced by `alloc` and consumed by the memory and wrapper functions (`readField`, `writeField`,
     * `getType`, `getWrapper`, `setWrapper`). Its bytes are not accessible from JavaScript.
     */
    export type Handle = { _opaque: "Handle" };
    /** A validated native value codec reusable across fields, pointer values, and function signatures. */
    export type CompiledDescriptor = { _opaque: "CompiledDescriptor" };
    /** The fields a record constructor writes, compiled for `alloc` to write as it allocates the record. */
    export type CompiledFields = { _opaque: "CompiledFields" };
    /** A compiled ABI signature and marshalling plan shared by calls and callback trampolines. */
    export type FunctionSignature = { _opaque: "FunctionSignature" };
    /** A reference to a shared library that remains loaded for the life of the process. */
    export type LibraryHandle = { _opaque: "LibraryHandle" };
    export type Ref = { value: unknown };
    /** How a function `bindCall` returns runs one call, each part used only when given. */
    export type CallOptions = {
        /** Produces the value of the argument at an index, given in place of the values. */
        produce?: ((index: number) => unknown) | undefined;
        /** Turns the `TypeError` or `RangeError` refusing the argument at an index into the error the call throws. */
        rejectArgument?: ((index: number, error: Error) => unknown) | undefined;
    };
    /**
     * Receives the callee's result and then, for each reference argument in order, the value its cell received or what
     * was given in place of a cell. What it returns is what the call returns.
     */
    export type Collector = (result: unknown, ...outputs: unknown[]) => unknown;
    /**
     * Calls the native function a signature is bound to with `values`, the arguments in order. A signature with
     * reference arguments passes its result and outputs to `collect` when it is given.
     */
    export type BoundFunction = (
        options: CallOptions | undefined,
        collect: Collector | undefined,
        ...values: unknown[]
    ) => unknown;
    /** What a callback throws to report `nativeError` through the `GError` argument of its native caller. */
    export type CallbackFailure = {
        nativeError: ExternalObject<Handle>;
        /** Thrown in place of the failure when the native caller takes no error. */
        thrown: unknown;
        /** Called once the native caller's `GError` argument holds a copy of `nativeError`. */
        onStored?: (() => void) | undefined;
    };
}
