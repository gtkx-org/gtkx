import {
    type BoundFunction,
    type CallLayout,
    type FunctionSignature,
    bindCall,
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
import { errorMessage } from "@gtkx/utils";

type BoundCall = {
    function: () => BoundFunction;
};

type CallSignature = {
    argDescriptors: ExternalObject<CompiledDescriptor>[];
    returnDescriptor: ExternalObject<CompiledDescriptor>;
    layout: CallLayout;
};

type CallEntry = (...inputs: never[]) => unknown;

type BindVfuncOptions = CallSignature & {
    vtableType: bigint;
    interfaceType?: bigint;
    byteOffset: number;
    vtableSize?: number;
    label: string;
};

const SYMBOL_REPLACING_LIBRARY = "libgtk4-layer-shell.so";
const libraries: Map<string, ExternalObject<LibraryHandle>> = new Map();
let areSymbolsGlobal = false;

const openNamedLibrary = (name: string): ExternalObject<LibraryHandle> =>
    openLibrary(name, areSymbolsGlobal || name.includes(SYMBOL_REPLACING_LIBRARY));

const openListedLibrary = (name: string, failures: unknown[]): ExternalObject<LibraryHandle> | undefined => {
    if (name.includes("\0")) {
        throw new TypeError("Failed to load library: library names must not contain NUL bytes");
    }

    try {
        return libraries.getOrInsertComputed(name, openNamedLibrary);
    } catch (error) {
        failures.push(error);

        return undefined;
    }
};

function* loadedLibraries(
    sharedLibrary: string,
    failures: unknown[] = [],
): Generator<ExternalObject<LibraryHandle>, void> {
    const names = sharedLibrary.split(",");

    for (const name of names) {
        const library = openListedLibrary(name, failures);

        if (library !== undefined) {
            yield library;
        }
    }

    if (failures.length === names.length) {
        throw new Error(`Failed to load library '${sharedLibrary}': ${failures.map(errorMessage).join("; ")}`, {
            cause: failures[0],
        });
    }
}

const openLibraries = (sharedLibraries: readonly string[]): void => {
    for (const sharedLibrary of sharedLibraries) {
        loadedLibraries(sharedLibrary).next();
    }
};

const makeSymbolsGlobal = (): void => {
    const opened = [...libraries.keys()];
    areSymbolsGlobal = true;
    libraries.clear();
    openLibraries(opened);
};

const resolveFunctionOptional = (
    sharedLibrary: string,
    symbol: string,
    failures?: unknown[],
): ExternalObject<Handle> | null => {
    for (const library of loadedLibraries(sharedLibrary, failures)) {
        const handle = resolveSymbol(library, symbol, true);

        if (handle != null) {
            return handle;
        }
    }

    return null;
};

const resolveFunction = (sharedLibrary: string, symbol: string): ExternalObject<Handle> => {
    const failures: unknown[] = [];
    const handle = resolveFunctionOptional(sharedLibrary, symbol, failures);

    if (handle === null) {
        const reasons = [`Failed to find symbol '${symbol}' in '${sharedLibrary}'`, ...failures.map(errorMessage)];
        throw new Error(reasons.join("; "));
    }

    return handle;
};

const lazyCall = (
    signature: ExternalObject<FunctionSignature>,
    target: () => ExternalObject<Handle>,
    entry?: CallEntry,
): BoundCall => {
    let bound: BoundFunction | undefined;

    const bindTarget = (): BoundFunction => {
        try {
            return bindCall(signature, target());
        } catch (error) {
            if (entry !== undefined && error instanceof Error) {
                Error.captureStackTrace(error, entry);
            }

            throw error;
        }
    };

    return { function: () => (bound ??= bindTarget()) };
};

const bind = (
    sharedLibrary: string,
    symbol: string,
    { argDescriptors, returnDescriptor, layout }: CallSignature,
    entry?: CallEntry,
): BoundCall => {
    const signature = bindFunction(argDescriptors, returnDescriptor, symbol, layout);

    return lazyCall(signature, () => resolveFunction(sharedLibrary, symbol), entry);
};

const bindFunctionPointer = (
    handle: ExternalObject<Handle>,
    label: string,
    { argDescriptors, returnDescriptor, layout }: CallSignature,
): BoundCall => lazyCall(bindFunction(argDescriptors, returnDescriptor, label, layout), () => handle);

const bindVfunc = (
    { argDescriptors, returnDescriptor, layout, ...options }: BindVfuncOptions,
    entry: CallEntry,
): BoundCall => {
    if (!Number.isSafeInteger(options.byteOffset) || options.byteOffset < 0 || options.byteOffset % 8 !== 0) {
        throw new RangeError(`${options.label}: a vfunc offset must be a nonnegative aligned byte count`);
    }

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

    const target = (): ExternalObject<Handle> => {
        const vtable = getTypeClass(options.vtableType, {
            ...(options.interfaceType === undefined ? {} : { interfaceType: options.interfaceType }),
            ...(options.vtableSize === undefined ? {} : { vtableSize: options.vtableSize }),
        });

        const callback = readField(descriptor, vtable, options.byteOffset) as DecodedCallback | null;

        if (callback === null) {
            throw new Error(`${options.label}: the owning type provides no implementation`);
        }

        return callback.function;
    };

    return lazyCall(signature, target, entry);
};

const call = (descriptor: BoundCall, values: unknown[]): unknown =>
    descriptor.function()(undefined, undefined, ...values);

export {
    bind,
    bindFunctionPointer,
    bindVfunc,
    call,
    makeSymbolsGlobal,
    openLibraries,
    resolveFunction,
    resolveFunctionOptional,
};
export type { BoundCall, BindVfuncOptions, CallSignature };
