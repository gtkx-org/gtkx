import type { Descriptor } from "./descriptor-types.js";
import { callLayout } from "./call-layout.js";
import { compileCallPlan, createCall } from "./call.js";
import { bind as nativeBind } from "./native.js";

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
