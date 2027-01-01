import type { Descriptor } from "./descriptor-types.js";
import type { Descriptor as NativeDescriptor } from "./native.js";
import { isGtypeDescriptor, isHeadRoomDescriptor, isSizeOrAllDescriptor } from "./descriptors.js";

type NumericKind =
    | "int8"
    | "uint8"
    | "int16"
    | "uint16"
    | "int32"
    | "uint32"
    | "int64"
    | "uint64"
    | "bigint64"
    | "biguint64"
    | "float32"
    | "float64";

type NumericDescriptor = Extract<Descriptor, { kind: NumericKind }>;

type NumericPlan = {
    abi: NativeDescriptor;
    encode: (value: unknown) => unknown;
    decode: (value: unknown) => unknown;
};

const exactLimit = 2 ** 53;
const float32Maximum = (2 - 2 ** -23) * 2 ** 127;

const integerRanges = {
    int8: [-128, 127],
    uint8: [0, 255],
    int16: [-32768, 32767],
    uint16: [0, 65535],
    int32: [-(2 ** 31), 2 ** 31 - 1],
    uint32: [0, 2 ** 32 - 1],
    int64: [-exactLimit, exactLimit],
    uint64: [0, exactLimit],
    sizeOrAll: [-1, exactLimit],
} as const;

const identity = (value: unknown): unknown => value;

const integer = (value: unknown, kind: keyof typeof integerRanges): number => {
    if (typeof value !== "number") {
        throw new TypeError(`Expected a Number for ${kind}`);
    }

    if (!Number.isFinite(value)) {
        throw new RangeError(`Value ${value} is not finite, ${kind} expects a whole number`);
    }

    if (!Number.isInteger(value)) {
        throw new RangeError(`Value ${value} is not an integer, ${kind} expects a whole number`);
    }

    const [minimum, maximum] = integerRanges[kind];

    if (value < minimum || value > maximum) {
        throw new RangeError(`Value ${value} is out of range for ${kind} [${minimum}, ${maximum}]`);
    }

    return value;
};

const exactNumber = (value: unknown): number => {
    if (typeof value !== "bigint") {
        throw new TypeError("Expected an exact native integer");
    }

    if (value < -9007199254740992n || value > 9007199254740992n) {
        throw new RangeError(
            `Value ${value} exceeds the 2^53 range JavaScript numbers represent exactly; use a bigint descriptor`,
        );
    }

    return Number(value);
};

const bigInteger = (value: unknown, isSigned: boolean): bigint => {
    const encoded = typeof value === "number" ? BigInt(integer(value, isSigned ? "int64" : "uint64")) : value;

    if (typeof encoded !== "bigint") {
        throw new TypeError("Expected an integer number within the exact 2^53 range or a bigint");
    }

    const minimum = isSigned ? -(2n ** 63n) : 0n;
    const maximum = isSigned ? 2n ** 63n - 1n : 2n ** 64n - 1n;

    if (encoded < minimum || encoded > maximum) {
        throw new RangeError(`Value ${encoded} is out of range for ${isSigned ? "bigint64" : "biguint64"}`);
    }

    return encoded;
};

const floatPlan = (descriptor: Extract<Descriptor, { kind: "float32" | "float64" }>): NumericPlan => {
    const { kind } = descriptor;

    return {
        abi: descriptor,
        encode(value: unknown) {
            if (typeof value !== "number") {
                throw new TypeError(`Expected a Number for ${kind}`);
            }

            if (kind === "float32" && Number.isFinite(value) && Math.abs(value) > float32Maximum) {
                throw new RangeError(`Value ${value} is out of range for ${kind}`);
            }

            return value;
        },
        decode: identity,
    };
};

const wholeNumberPlan = (descriptor: Extract<Descriptor, { kind: "int64" | "uint64" }>): NumericPlan => {
    const range = isSizeOrAllDescriptor(descriptor) ? "sizeOrAll" : descriptor.kind;
    const encode = (value: unknown): bigint => BigInt(integer(value, range));

    return {
        abi: { kind: descriptor.kind === "int64" ? "bigint64" : "biguint64", isDirectWord: true },
        encode: isHeadRoomDescriptor(descriptor) ? () => 0n : encode,
        decode: exactNumber,
    };
};

const bigIntegerPlan = (descriptor: Extract<Descriptor, { kind: "bigint64" | "biguint64" }>): NumericPlan => {
    const { kind } = descriptor;

    return {
        abi: isGtypeDescriptor(descriptor)
            ? { kind: "biguint64", isDirectWord: false, isType: true }
            : { kind, isDirectWord: false },
        encode: (value: unknown) => bigInteger(value, kind === "bigint64"),
        decode: identity,
    };
};

const numericPlan = (descriptor: NumericDescriptor): NumericPlan => {
    switch (descriptor.kind) {
        case "int64":
        case "uint64":
            return wholeNumberPlan(descriptor);
        case "bigint64":
        case "biguint64":
            return bigIntegerPlan(descriptor);
        case "float32":
        case "float64":
            return floatPlan(descriptor);
        default: {
            const { kind } = descriptor;

            return { abi: descriptor, encode: (value: unknown) => integer(value, kind), decode: identity };
        }
    }
};

export { identity, numericPlan };
