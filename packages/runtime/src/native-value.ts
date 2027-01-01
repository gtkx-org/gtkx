import type { AnyClass } from "@gtkx/utils";
import { isUint8Array } from "node:util/types";
import type { Descriptor } from "./descriptor-types.js";
import { newBytes } from "./bytes.js";
import { callLayout } from "./call-layout.js";
import { callSignature, compileCallPlan, createCall } from "./call.js";
import { toHashTableEntries } from "./collections.js";
import {
    type ArrayDescriptor,
    type BoxedDescriptor,
    bufferT,
    type CallbackDescriptor,
    type FundamentalDescriptor,
    type HashTableDescriptor,
    isGtypeDescriptor,
    type ObjectDescriptor,
    refT,
    type StructDescriptor,
} from "./descriptors.js";
import { checkError } from "./error.js";
import { ERROR_T } from "./library.js";
import {
    bindFunctionPointer,
    type DecodedCallback,
    type ExternalObject,
    getType,
    type Handle,
    type Ref,
    reportExternalMemory,
} from "./native.js";
import {
    coerceGType,
    getHandle,
    getWrapperClass,
    resolveWrapperClass,
    wrapCallScopedObject,
    wrapFundamentalHandle,
    wrapHandle,
    wrapObject,
} from "./registry.js";
import { resolveDescriptorType } from "./type.js";
import { unpackValueHandle } from "./value.js";

type InstanceKind = "object" | "struct" | "boxed" | "matchInfo" | "fundamental";
type MarshalledKind = InstanceKind | "array" | "hashtable";
type MarshalledDescriptor = Extract<Descriptor, { kind: MarshalledKind }>;

function isInstanceDescriptor(descriptor: Descriptor): boolean {
    switch (descriptor.kind) {
        case "object":
        case "struct":
        case "boxed":
        case "matchInfo":
        case "fundamental":
            return true;
        default:
            return false;
    }
}

const isBytesDescriptor = (descriptor: Descriptor): boolean =>
    descriptor.kind === "boxed" && descriptor.typeName === "GBytes";

const isUnpackedDescriptor = (descriptor: Descriptor): boolean =>
    descriptor.kind === "boxed" && descriptor.isUnpacked === true;

function isMarshalledDescriptor(descriptor: Descriptor): descriptor is MarshalledDescriptor {
    return isInstanceDescriptor(descriptor) || descriptor.kind === "array" || descriptor.kind === "hashtable";
}

function mapCollection(
    descriptor: ArrayDescriptor,
    value: unknown,
    convert: (itemDescriptor: Descriptor, item: unknown) => unknown,
): unknown[] {
    return (value as unknown[]).map((item) => convert(descriptor.itemDescriptor, item));
}

function collectionFromNative(descriptor: ArrayDescriptor, value: unknown): unknown {
    const item = descriptor.itemDescriptor;

    if (value === null || (item.kind !== "callback" && !isMarshalledDescriptor(item))) {
        return value;
    }

    return mapCollection(descriptor, value, fromNative);
}

function boxedFromNative(descriptor: Descriptor, value: unknown): unknown {
    if (value == null) {
        return null;
    }

    const handle = value as ExternalObject<Handle>;
    const type = resolveDescriptorType(descriptor);
    const registered = resolveWrapperClass(type);

    if (registered !== null) {
        return wrapHandle(handle, registered);
    }

    const fallback = (descriptor as BoxedDescriptor).fallbackClass?.();

    if (fallback !== undefined) {
        return wrapHandle(handle, fallback);
    }

    return wrapHandle(handle, getWrapperClass(type));
}

function structFromNative(descriptor: StructDescriptor, value: unknown): unknown {
    return wrapHandle(value as ExternalObject<Handle> | null | undefined, descriptor.wrapperClass);
}

function fundamentalWrapperClass(descriptor: FundamentalDescriptor, handle: ExternalObject<Handle>): AnyClass {
    if (descriptor.wrapperClass !== undefined) {
        return descriptor.wrapperClass;
    }

    const declaredType = resolveDescriptorType(descriptor);
    const registered = resolveWrapperClass(getType(handle, declaredType));

    if (registered !== null) {
        return registered;
    }

    const fallback = descriptor.fallbackClass?.();

    if (fallback !== undefined) {
        return fallback;
    }

    return getWrapperClass(declaredType);
}

function fundamentalFromNative(descriptor: FundamentalDescriptor, value: unknown): unknown {
    if (value == null) {
        return null;
    }

    const handle = value as ExternalObject<Handle>;

    return wrapFundamentalHandle(handle, () => fundamentalWrapperClass(descriptor, handle));
}

const errorRefDescriptor = (): Descriptor => refT(ERROR_T);

function decodedCallbackValues(descriptor: CallbackDescriptor, target: DecodedCallback, inputs: unknown[]): unknown[] {
    const values: unknown[] = [];
    let cursor = 0;

    for (const [index, argDescriptor] of descriptor.argDescriptors.entries()) {
        if (index === descriptor.userDataIndex) {
            values.push(target.userData);
        } else {
            values.push(toNative(argDescriptor, inputs[cursor]));
            cursor += 1;
        }
    }

    return values;
}

function decodedCallbackCallable(
    descriptor: CallbackDescriptor,
    target: DecodedCallback,
): (...inputs: unknown[]) => unknown {
    const canThrow = descriptor.canThrow === true;

    const callbackArgs = descriptor.argDescriptors.map((arg, index) =>
        index === descriptor.userDataIndex ? bufferT : arg,
    );

    const argDescriptors = canThrow ? [...callbackArgs, errorRefDescriptor()] : callbackArgs;
    let invoke: ReturnType<typeof createCall> | undefined;

    return (...inputs) => {
        if (invoke === undefined) {
            const plans = compileCallPlan(argDescriptors, descriptor.returnDescriptor);

            invoke = createCall(
                bindFunctionPointer(
                    target.function,
                    "decoded callback",
                    callSignature(plans, callLayout(argDescriptors, undefined, canThrow)),
                ),
                plans,
            );
        }

        const values = decodedCallbackValues(descriptor, target, inputs);

        if (!canThrow) {
            return fromNative(descriptor.returnDescriptor, invoke(values));
        }

        const errorRef: Ref = { value: null };
        values.push(errorRef);
        const result = invoke(values);
        checkError(errorRef);

        return fromNative(descriptor.returnDescriptor, result);
    };
}

function callbackFromNative(descriptor: CallbackDescriptor, value: DecodedCallback | null): unknown {
    return value === null ? null : decodedCallbackCallable(descriptor, value);
}

function hashTableFromNative(descriptor: HashTableDescriptor, value: unknown): unknown {
    if (value === null) {
        return null;
    }

    const entries = value as [unknown, unknown][];

    return new Map(
        entries.map(([key, val]): [unknown, unknown] => [
            fromNative(descriptor.keyDescriptor, key),
            fromNative(descriptor.valueDescriptor, val),
        ]),
    );
}

function fromNative(descriptor: Descriptor, value: unknown): unknown {
    if (descriptor.kind === "callback") {
        return callbackFromNative(descriptor, value as DecodedCallback | null);
    }

    if (!isMarshalledDescriptor(descriptor)) {
        return value;
    }

    switch (descriptor.kind) {
        case "object": {
            const fallbackClass = (descriptor as ObjectDescriptor).fallbackClass;

            return descriptor.isCallScoped === true
                ? wrapCallScopedObject(value, fallbackClass)
                : wrapObject(value, fallbackClass);
        }
        case "struct": {
            return structFromNative(descriptor, value);
        }
        case "boxed":
        case "matchInfo": {
            return isUnpackedDescriptor(descriptor)
                ? unpackValueHandle((value ?? null) as ExternalObject<Handle> | null)
                : boxedFromNative(descriptor, value);
        }
        case "fundamental": {
            return fundamentalFromNative(descriptor, value);
        }
        case "array": {
            return collectionFromNative(descriptor, value);
        }
        case "hashtable": {
            return hashTableFromNative(descriptor, value);
        }
    }
}

function collectionToNative(descriptor: ArrayDescriptor, value: unknown): unknown {
    if (ArrayBuffer.isView(value)) {
        return value;
    }

    return value == null ? null : mapCollection(descriptor, value, itemToNative);
}

function bytesToNative(contents: Uint8Array): ExternalObject<Handle> {
    const handle = newBytes(contents);
    reportExternalMemory(handle, contents.byteLength);

    return handle;
}

const instanceHandle = (descriptor: Descriptor, instance: unknown): ExternalObject<Handle> =>
    isBytesDescriptor(descriptor) && isUint8Array(instance) ? bytesToNative(instance) : getHandle(instance as object);

function itemToNative(descriptor: Descriptor, item: unknown): unknown {
    return isInstanceDescriptor(descriptor) ? instanceHandle(descriptor, item) : toNative(descriptor, item);
}

function hashTableToNative(descriptor: HashTableDescriptor, value: unknown): unknown {
    const entries = toHashTableEntries(value);

    if (entries === null) {
        return null;
    }

    return entries.map(([key, val]): [unknown, unknown] => [
        toNative(descriptor.keyDescriptor, key),
        toNative(descriptor.valueDescriptor, val),
    ]);
}

const instanceToNative = (instance: unknown): ExternalObject<Handle> | null =>
    instance == null ? null : getHandle(instance);

function toNative(descriptor: Descriptor, value: unknown): unknown {
    if (isGtypeDescriptor(descriptor)) {
        return coerceGType(value);
    }

    if (!isMarshalledDescriptor(descriptor)) {
        return value;
    }

    switch (descriptor.kind) {
        case "object":
        case "struct":
        case "boxed":
        case "matchInfo":
        case "fundamental": {
            return value == null ? null : instanceHandle(descriptor, value);
        }
        case "array": {
            return collectionToNative(descriptor, value);
        }
        case "hashtable": {
            return hashTableToNative(descriptor, value);
        }
    }
}

export { fromNative, instanceToNative, isBytesDescriptor, isInstanceDescriptor, isUnpackedDescriptor, toNative };
