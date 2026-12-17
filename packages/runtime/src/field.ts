import {
    alloc,
    allocWithFields,
    type CompiledFields,
    compileFields,
    type ExternalObject,
    type Handle,
    readField,
    readValueField,
    writeField,
    writeValueField,
} from "./native.js";
import type { Descriptor } from "./descriptor-types.js";
import { toNative } from "./native-value.js";
import { compileDescriptor } from "./scalar-plan.js";
import { withTextScope } from "./text.js";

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

/** A field a record's constructor writes: how its bytes are marshalled, and its byte offset in the record. */
type RecordField = { readonly descriptor: Descriptor; readonly offset: number };

type CompiledRecordFields = {
    encoders: ((value: unknown) => unknown)[];
    compiled: ExternalObject<CompiledFields>;
};

type FieldAccess = {
    read: typeof readField;
    write: typeof writeField;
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

const ANY_MEMORY: FieldAccess = { read: readField, write: writeField };

const VALUE_MEMORY: FieldAccess = { read: readValueField, write: writeValueField };

const fixedArrayEntries = <T>(value: FixedArrayValue<T>, expectedLength: number): Iterable<[number, T]> => {
    if (value.length !== expectedLength) {
        throw new RangeError(
            `Expected an array of exactly ${String(expectedLength)} elements, got ${String(value.length)}`,
        );
    }

    return value.entries();
};

const compileField = (descriptor: Descriptor, access: FieldAccess): StridedField => {
    const plan = compileDescriptor(descriptor);
    const compiled = plan.compiled;

    return {
        read: (handle, offset) => withTextScope(() => plan.decode(access.read(compiled, handle, offset))),
        write: (handle, offset, value) => {
            withTextScope(() => access.write(compiled, handle, offset, plan.encode(value)));
        },
    };
};

const compileValueField = (descriptor: Descriptor): StridedField => compileField(descriptor, VALUE_MEMORY);

const compilePointerField = (descriptor: Descriptor): StridedField => compileField(descriptor, ANY_MEMORY);

/**
 * Compiles a struct field descriptor once, with a byte offset supplied on each access.
 * Use it to walk consecutive records in a buffer; use {@link field} for a fixed offset.
 * The accessors take the same handles as {@link read}.
 *
 * @param descriptor Describes how the field's bytes are marshalled: a number, boolean, enum or flags
 * descriptor, or an inline record descriptor marked `isValueSafe`.
 * @returns Read/write accessors accepting a handle and byte offset.
 * @throws {TypeError} When the descriptor describes a pointer, such as a string, object, record pointer, array or callback.
 */
const fieldAt = (descriptor: Descriptor): StridedField => compileValueField(valueDescriptor(descriptor));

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

const valueFields = new WeakMap<Descriptor, StridedField>();

const pointerFields = new WeakMap<Descriptor, StridedField>();

const valueField = (descriptor: Descriptor): StridedField =>
    valueFields.getOrInsertComputed(valueDescriptor(descriptor), compileValueField);

/**
 * Compiles a field descriptor of any kind, including pointers, with a byte offset supplied on each
 * access, for accessors whose offsets and descriptors come from the GIR or from GTKX's own layouts.
 * Unlike {@link fieldAt}, it reaches records whose layout holds pointers.
 */
const pointerFieldAt = (descriptor: Descriptor): StridedField =>
    pointerFields.getOrInsertComputed(descriptor, compilePointerField);

/**
 * Reads the field described by `descriptor` at `offset` bytes into `handle`'s memory. The field must
 * lie inside the memory the handle records the size of; a handle of unknown size is refused. The memory
 * must hold plain values only: a block `alloc` made without a type, or a record that holds no
 * pointer and no GType. Read any other record through its generated field accessors.
 *
 * @param handle The memory to read from.
 * @param descriptor A number, boolean, enum or flags descriptor, or an inline record descriptor marked `isValueSafe`.
 * @param offset Byte offset of the field.
 * @returns The decoded value.
 * @throws {TypeError} When the descriptor describes a pointer.
 * @throws {Error} When the handle's memory may hold a pointer or a GType, or the field lies outside it.
 */
const read = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    valueField(descriptor).read(handle, offset);

/**
 * Writes `value` into the field described by `descriptor` at `offset` bytes into `handle`'s memory,
 * under the same conditions as {@link read}.
 *
 * @param handle The memory to write to.
 * @param descriptor A number, boolean, enum or flags descriptor, or an inline record descriptor marked `isValueSafe`.
 * @param offset Byte offset of the field.
 * @param value The value to encode.
 * @throws {TypeError} When the descriptor describes a pointer.
 * @throws {Error} When the handle's memory may hold a pointer or a GType, or the field lies outside it.
 */
const write = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number, value: unknown): void => {
    valueField(descriptor).write(handle, offset, value);
};

/**
 * Reads a field of any descriptor kind, including pointers, for an accessor whose offset and
 * descriptor come from the GIR or from GTKX's own layouts.
 */
const readPointerField = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    pointerFieldAt(descriptor).read(handle, offset);

/** Writes a field of any descriptor kind, the counterpart of {@link readPointerField}. */
const writePointerField = (
    handle: ExternalObject<Handle>,
    descriptor: Descriptor,
    offset: number,
    value: unknown,
): void => {
    pointerFieldAt(descriptor).write(handle, offset, value);
};

const recordFields = new WeakMap<readonly RecordField[], CompiledRecordFields>();

const compileRecordFields = (fields: readonly RecordField[]): CompiledRecordFields => {
    const compiledFields = fields.map(({ descriptor, offset }) => ({
        descriptor,
        offset,
        plan: compileDescriptor(descriptor),
    }));

    return {
        encoders: compiledFields.map(
            ({ descriptor, plan }) =>
                (value: unknown) =>
                    plan.encode(toNative(descriptor, value)),
        ),
        compiled: compileFields(compiledFields.map(({ offset, plan }) => ({ descriptor: plan.compiled, offset }))),
    };
};

/**
 * Allocates a record as `alloc` does and writes each of `values` that is not undefined into the field at the same index
 * of `fields`, in the same native call.
 */
const allocRecord = (
    fields: readonly RecordField[],
    values: readonly unknown[],
    size: number,
    gtype?: bigint,
    holdsPointers?: boolean,
    recordType?: bigint | string,
): ExternalObject<Handle> => {
    if (values.every((value) => value === undefined)) {
        return alloc(size, gtype, holdsPointers, recordType);
    }

    const { encoders, compiled } = recordFields.getOrInsertComputed(fields, compileRecordFields);

    return withTextScope(() =>
        allocWithFields(
            compiled,
            encoders.map((encode, index) => {
                const value = values[index];

                return value === undefined ? undefined : encode(value);
            }),
            size,
            gtype,
            holdsPointers,
            recordType,
        ),
    );
};

export {
    allocRecord,
    read,
    write,
    field,
    type Field,
    fieldAt,
    fixedArrayEntries,
    pointerFieldAt,
    readPointerField,
    type StridedField,
    writePointerField,
};
