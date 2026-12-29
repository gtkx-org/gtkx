import { isUint8Array } from "node:util/types";
import type { Descriptor } from "./descriptor-types.js";
import { alloc, type Descriptor as NativeDescriptor, type Ref } from "./native.js";
import { scalarStorageSize } from "./output-storage.js";

type RefDescriptor = Extract<Descriptor, { kind: "ref" }>;
type Conversion = (value: unknown) => unknown;

type ReferencePlan = {
    encode: (value: unknown) => Ref | null | undefined;
    read: (value: unknown) => unknown;
    write: (value: unknown, replacement: unknown) => void;
};

const MAX_JS_ARRAY_LENGTH = 134_217_728;

const fixedBuffer = (value: Uint8Array | null | undefined, length: number): Uint8Array => {
    if (length === 0) {
        throw new RangeError("A string reference needs room for its terminator");
    }

    const buffer = new Uint8Array(length);

    if (value == null) {
        return buffer;
    }

    buffer.set(value.subarray(0, length - 1));

    return buffer;
};

const arrayCapacity = (value: unknown): number => {
    const capacity = typeof value === "bigint" ? Number(value) : value;

    if (typeof capacity !== "number" || !Number.isSafeInteger(capacity) || capacity < 0) {
        throw new RangeError("Caller-allocated array capacity must be a nonnegative safe integer");
    }

    return capacity;
};

const allocateArray = (descriptor: Extract<NativeDescriptor, { kind: "array" }>, capacity: unknown): Ref => {
    if (descriptor.arrayKind === "garray" || descriptor.arrayKind === "gbytearray") {
        return { value: null };
    }

    const item = descriptor.itemDescriptor;

    const isHandle =
        item.kind === "object" || item.kind === "struct" || item.kind === "boxed" || item.kind === "fundamental";

    const stride = isHandle ? (descriptor.elementSize ?? 8) : (scalarStorageSize(item) ?? 8);
    const length = arrayCapacity(descriptor.arrayKind === "fixed" ? descriptor.fixedSize : capacity);
    const bytes = (length + Number(descriptor.isZeroTerminated)) * stride;

    if (!Number.isSafeInteger(bytes) || (!descriptor.isBytes && length > MAX_JS_ARRAY_LENGTH)) {
        throw new RangeError("Caller-allocated array size exceeds the supported range");
    }

    return { value: alloc(bytes) };
};

const nonEmptyBytes = (encoded: unknown): unknown => (isUint8Array(encoded) && encoded.length === 0 ? null : encoded);

const seedEncoder = (
    descriptor: RefDescriptor,
    inner: NativeDescriptor,
    convert: Conversion,
): ((seed: unknown) => Ref) => {
    if (inner.kind === "bytes" && inner.length !== undefined && inner.length !== null) {
        const { length } = inner;

        return (seed) => ({ value: fixedBuffer(seed == null ? seed : (convert(seed) as Uint8Array), length) });
    }

    if (descriptor.inout === true) {
        return (seed) => ({ value: seed == null ? seed : convert(seed) });
    }

    if (inner.kind === "array" && inner.isCallerAllocated) {
        return (seed) => allocateArray(inner, seed);
    }

    if (inner.kind === "array" && inner.arrayKind === "gbytearray") {
        return (seed) => ({ value: seed == null ? null : nonEmptyBytes(convert(seed)) });
    }

    return (seed) => ({ value: seed == null ? null : convert(seed) });
};

const compileReferencePlan = (
    descriptor: RefDescriptor,
    inner: NativeDescriptor,
    convert: Conversion,
): ReferencePlan => {
    const encodeSeed = seedEncoder(descriptor, inner, convert);

    return {
        encode: (value) => (value == null ? value : encodeSeed(Reflect.get(value, "value"))),
        read: (value) => (value as Ref).value,
        write(value, replacement) {
            (value as Ref).value = replacement;
        },
    };
};

export { compileReferencePlan, type ReferencePlan };
