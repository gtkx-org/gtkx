import { bindFunctionPointer, call, compileDescriptor, resolveFunctionOptional } from "./native.js";

const resolvedTypes: Map<string, Map<string, bigint>> = new Map();

const resolveType = (sharedLibrary: string, typeFnName: string): bigint => {
    const library = resolvedTypes.getOrInsertComputed(sharedLibrary, () => new Map());

    return library.getOrInsertComputed(typeFnName, () => {
        const handle = resolveFunctionOptional(sharedLibrary, typeFnName);

        if (handle == null) {
            return 0n;
        }

        const descriptor = bindFunctionPointer(
            handle,
            [],
            compileDescriptor({ kind: "biguint64", isDirectWord: false }),
            typeFnName,
            {
                argOrder: [],
            },
        );

        return call(descriptor, []) as bigint;
    });
};

export { resolveType };
