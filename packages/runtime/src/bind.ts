import { bind as nativeBind } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import { compileCallPlan, createCall } from "./call.js";
import { callLayout } from "./call-layout.js";

/**
 * Precompiles a call to a C function, marshalling the values it is given through the argument
 * descriptors and the result through the return one. The symbol is resolved in the shared library
 * on the first call. An argument that holds the element count of a sized input or inout array
 * receives the number of elements the array was encoded with, and the value given in its place is
 * ignored.
 *
 * @param sharedLibrary The shared library to resolve the symbol in.
 * @param symbol The name of the C function to bind.
 * @param argDescriptors Describe the C arguments, in declaration order.
 * @param returnDescriptor Describes the C return value.
 * @returns A function calling the bound symbol.
 */
function bind(
    sharedLibrary: string,
    symbol: string,
    argDescriptors: Descriptor[],
    returnDescriptor: Descriptor,
): (...values: unknown[]) => unknown {
    const plans = compileCallPlan(argDescriptors, returnDescriptor);
    const descriptor = nativeBind(
        sharedLibrary,
        symbol,
        plans.args.map((argument) => argument.compiled),
        plans.returns.compiled,
        callLayout(argDescriptors),
    );

    const invoke = createCall(descriptor, plans);

    return (...values) => invoke(values);
}

function createBindCache(): (key: string, ...args: Parameters<typeof bind>) => ReturnType<typeof bind> {
    const cache: Map<string, ReturnType<typeof bind>> = new Map();

    return (key, ...args) => cache.getOrInsertComputed(key, () => bind(...args));
}

export { bind, createBindCache };
