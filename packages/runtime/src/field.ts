import { type ExternalObject, type Handle, readField, writeField } from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import { compileDescriptor } from "./scalar-plan.js";

/**
 * A field of a native struct at a fixed offset, bound once against the runtime conversion plan for its descriptor.
 */
type Field = {
    /** Reads and decodes the field out of `handle`'s memory. */
    read: (handle: ExternalObject<Handle>) => unknown;
    /** Encodes `value` and writes it into the field of `handle`'s memory. */
    write: (handle: ExternalObject<Handle>, value: unknown) => void;
};

/**
 * A field of a native struct whose offset is supplied per access, bound once against the
 * descriptor its bytes are marshalled through, for walking records stored at a stride.
 */
type StridedField = {
    /** Reads and decodes the field `offset` bytes into `handle`'s memory. */
    read: (handle: ExternalObject<Handle>, offset: number) => unknown;
    /** Encodes `value` and writes it `offset` bytes into `handle`'s memory. */
    write: (handle: ExternalObject<Handle>, offset: number, value: unknown) => void;
};

type FixedArrayValue<T> = {
    readonly length: number;
    entries: () => Iterable<[number, T]>;
};

const VALUE_KINDS: ReadonlySet<Descriptor["kind"]> = new Set<Descriptor["kind"]>([
    "int8",
    "uint8",
    "int16",
    "uint16",
    "int32",
    "uint32",
    "int64",
    "uint64",
    "bigint64",
    "biguint64",
    "float32",
    "float64",
    "boolean",
    "unichar",
    "enum",
    "flags",
    "pointerValue",
]);

const isValueDescriptor = (descriptor: Descriptor): boolean =>
    VALUE_KINDS.has(descriptor.kind) ||
    ((descriptor.kind === "struct" || descriptor.kind === "boxed") &&
        descriptor.isInline === true &&
        descriptor.isValueSafe === true);

const valueDescriptor = (descriptor: Descriptor): Descriptor => {
    if (!isValueDescriptor(descriptor)) {
        throw new TypeError(
            `Fields of kind '${descriptor.kind}' hold pointers and are reached only through generated accessors; read and write take numbers, booleans, enums and inline records that hold no pointers`,
        );
    }

    return descriptor;
};

const fixedArrayEntries = <T>(value: FixedArrayValue<T>, expectedLength: number): Iterable<[number, T]> => {
    if (value.length !== expectedLength) {
        throw new RangeError(
            `Expected an array of exactly ${String(expectedLength)} elements, got ${String(value.length)}`,
        );
    }

    return value.entries();
};

const compileField = (descriptor: Descriptor): StridedField => {
    const plan = compileDescriptor(descriptor);
    const compiled = plan.compiled;

    return {
        read: (handle, offset) => plan.decode(readField(compiled, handle, offset)),
        write: (handle, offset, value) => {
            writeField(compiled, handle, offset, plan.encode(value));
        },
    };
};

/**
 * Compiles a struct field descriptor once, with a byte offset supplied on each access.
 * Use it to walk consecutive records in a buffer; use {@link field} for a fixed offset.
 *
 * @param descriptor Describes how the field's bytes are marshalled: a number, boolean, enum or flags
 * descriptor, or an inline record descriptor marked `isValueSafe`.
 * @returns Read/write accessors accepting a handle and byte offset.
 * @throws {TypeError} When the descriptor describes a pointer, such as a string, object, record pointer, array or callback.
 */
const fieldAt = (descriptor: Descriptor): StridedField => compileField(valueDescriptor(descriptor));

/**
 * Compiles a struct field descriptor once and binds it to a fixed byte offset.
 *
 * @param descriptor Describes how the field's bytes are marshalled, as {@link fieldAt} accepts.
 * @param offset Byte offset of the field within its owner's memory.
 * @returns Read/write accessors accepting the field's owner handle.
 * @throws {TypeError} When the descriptor describes a pointer.
 */
const field = (descriptor: Descriptor, offset: number): Field => {
    if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new RangeError(`A field offset must be a safe whole byte count, got ${String(offset)}`);
    }

    const bound = fieldAt(descriptor);

    return {
        read: (handle) => bound.read(handle, offset),
        write: (handle, value) => {
            bound.write(handle, offset, value);
        },
    };
};

const compiledFields = new WeakMap<Descriptor, StridedField>();

const compiledField = (descriptor: Descriptor): StridedField =>
    compiledFields.getOrInsertComputed(descriptor, compileField);

/**
 * Reads the field described by `descriptor` at `offset` bytes into `handle`'s memory. The field must
 * lie inside the memory the handle records the size of; a handle of unknown size is refused.
 *
 * @param handle The memory to read from.
 * @param descriptor A number, boolean, enum or flags descriptor, or an inline record descriptor marked `isValueSafe`.
 * @param offset Byte offset of the field.
 * @returns The decoded value.
 * @throws {TypeError} When the descriptor describes a pointer.
 */
const read = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    compiledField(valueDescriptor(descriptor)).read(handle, offset);

/**
 * Writes `value` into the field described by `descriptor` at `offset` bytes into `handle`'s memory,
 * under the same conditions as {@link read}.
 *
 * @param handle The memory to write to.
 * @param descriptor A number, boolean, enum or flags descriptor, or an inline record descriptor marked `isValueSafe`.
 * @param offset Byte offset of the field.
 * @param value The value to encode.
 * @throws {TypeError} When the descriptor describes a pointer.
 */
const write = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number, value: unknown): void => {
    compiledField(valueDescriptor(descriptor)).write(handle, offset, value);
};

/**
 * Reads a field of any descriptor kind, including pointers, for an accessor whose offset and
 * descriptor come from the GIR or from GTKX's own layouts.
 */
const readPointerField = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    compiledField(descriptor).read(handle, offset);

/** Writes a field of any descriptor kind, the counterpart of {@link readPointerField}. */
const writePointerField = (
    handle: ExternalObject<Handle>,
    descriptor: Descriptor,
    offset: number,
    value: unknown,
): void => {
    compiledField(descriptor).write(handle, offset, value);
};

export {
    read,
    write,
    field,
    type Field,
    fieldAt,
    fixedArrayEntries,
    readPointerField,
    type StridedField,
    writePointerField,
};
