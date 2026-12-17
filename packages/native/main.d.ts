export {
    addWrapperHandler,
    alloc,
    allocWithFields,
    bindCall,
    bindFunction,
    checkReleasable,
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
        /** Receives the value each non-null reference cell receives, at the reference's argument index. */
        outputs?: unknown[] | undefined;
        /** Produces the value of the argument at an index, given in place of the values. */
        produce?: ((index: number) => unknown) | undefined;
        /** Turns the `TypeError` or `RangeError` refusing the argument at an index into the error the call throws. */
        rejectArgument?: ((index: number, error: Error) => unknown) | undefined;
    };
    /** Calls the native function a signature is bound to with `values`, the arguments in order. */
    export type BoundFunction = (options: CallOptions | undefined, ...values: unknown[]) => unknown;
    export type CallbackFailure = { nativeError: ExternalObject<Handle>; thrown: unknown };
}
