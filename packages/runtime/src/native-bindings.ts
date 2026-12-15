import {
    type CallLayout,
    type FunctionSignature,
    call as nativeCall,
    bindFunction,
    type CompiledDescriptor,
    compileDescriptor,
    type ExternalObject,
    type Handle,
    type LibraryHandle,
    openLibrary,
    getTypeClass,
    readField,
    type DecodedCallback,
    resolveSymbol,
} from "@gtkx/native";

type BoundCall = {
    signature: ExternalObject<FunctionSignature>;
    resolve: () => ExternalObject<Handle>;
};
type BindVfuncOptions = {
    instanceType?: bigint;
    interfaceType?: bigint;
    byteOffset: number;
    vtableSize?: number;
    label: string;
    argDescriptors: ExternalObject<CompiledDescriptor>[];
    returnDescriptor: ExternalObject<CompiledDescriptor>;
    layout: CallLayout;
};

const libraries: Map<string, ExternalObject<LibraryHandle>> = new Map();

const libraryFor = (candidates: string): ExternalObject<LibraryHandle> => {
    const cached = libraries.get(candidates);
    if (cached !== undefined) {
        return cached;
    }
    let failure: unknown;
    for (const candidate of candidates.split(",")) {
        if (candidate.includes("\0")) {
            throw new TypeError("Failed to load library: library names must not contain NUL bytes");
        }
        try {
            const library = openLibrary(candidate);
            libraries.set(candidates, library);
            return library;
        } catch (error) {
            failure = error;
        }
    }
    const reason = failure instanceof Error ? failure.message : String(failure);
    throw new Error(`Failed to load library '${candidates}': ${reason}`, { cause: failure });
};

/**
 * Opens shared libraries in the given order, ahead of the first call into them, so each is loaded before every library
 * opened after it, as gtk4-layer-shell must be before GTK.
 *
 * @param sharedLibraries Each entry names a library as a GIR `shared-library` attribute does: comma-separated
 * candidates, of which the first that opens is used.
 * @throws If none of an entry's candidates can be opened.
 */
const openLibraries = (sharedLibraries: readonly string[]): void => {
    for (const sharedLibrary of sharedLibraries) {
        libraryFor(sharedLibrary);
    }
};

const resolveFunctionOptional = (sharedLibrary: string, symbol: string): ExternalObject<Handle> | null =>
    resolveSymbol(libraryFor(sharedLibrary), symbol, true) ?? null;

const resolveFunction = (sharedLibrary: string, symbol: string): ExternalObject<Handle> => {
    const handle = resolveSymbol(libraryFor(sharedLibrary), symbol, false);
    if (handle == null) {
        throw new Error(`Failed to find symbol '${symbol}'`);
    }
    return handle;
};

const lazyCall = (signature: ExternalObject<FunctionSignature>, target: () => ExternalObject<Handle>): BoundCall => {
    let resolved: ExternalObject<Handle> | undefined;
    return { signature, resolve: () => (resolved ??= target()) };
};

const bind = (
    sharedLibrary: string,
    symbol: string,
    argDescriptors: ExternalObject<CompiledDescriptor>[],
    returnDescriptor: ExternalObject<CompiledDescriptor>,
    layout: CallLayout,
): BoundCall => {
    const signature = bindFunction(argDescriptors, returnDescriptor, symbol, layout);
    return lazyCall(signature, () => resolveFunction(sharedLibrary, symbol));
};

const bindFunctionPointer = (
    handle: ExternalObject<Handle>,
    argDescriptors: ExternalObject<CompiledDescriptor>[],
    returnDescriptor: ExternalObject<CompiledDescriptor>,
    label: string,
    layout: CallLayout,
): BoundCall => {
    const signature = bindFunction(argDescriptors, returnDescriptor, label, layout);
    return { signature, resolve: () => handle };
};

const bindVfunc = ({ argDescriptors, returnDescriptor, layout, ...options }: BindVfuncOptions): BoundCall => {
    if (!Number.isSafeInteger(options.byteOffset) || options.byteOffset < 0 || options.byteOffset % 8 !== 0) {
        throw new RangeError(`${options.label}: a vfunc offset must be a nonnegative aligned byte count`);
    }
    const type = options.instanceType ?? options.interfaceType;
    if (type === undefined) throw new TypeError(`${options.label}: a vfunc requires an owning type`);
    const signature = bindFunction(argDescriptors, returnDescriptor, options.label, layout);
    const descriptor = compileDescriptor({
        kind: "callback",
        signature,
        scope: "call",
        hasUserData: false,
        hasDestroy: false,
        destroyKind: "destroyNotify",
        releaseWithCompletion: false,
    });
    return lazyCall(signature, () => {
        const vtable = getTypeClass(type, {
            ...(options.instanceType === undefined || options.interfaceType === undefined
                ? {}
                : { interfaceType: options.interfaceType }),
            ...(options.vtableSize === undefined ? {} : { vtableSize: options.vtableSize }),
        });
        const callback = readField(descriptor, vtable, options.byteOffset) as DecodedCallback | null;
        if (callback === null) throw new Error(`${options.label}: the owning type provides no implementation`);
        return callback.function;
    });
};

const call = (
    descriptor: BoundCall,
    values: unknown[] | ((index: number) => unknown),
    completionIndex?: number,
    outputs?: unknown[],
    rejectArgument?: (index: number, error: Error) => unknown,
): unknown => nativeCall(descriptor.signature, descriptor.resolve(), values, completionIndex, outputs, rejectArgument);

export { bind, bindFunctionPointer, bindVfunc, call, openLibraries, resolveFunction, resolveFunctionOptional };
export type { BoundCall, BindVfuncOptions };
