import type { Descriptor } from "./descriptor-types.js";
import { toNative } from "./native-value.js";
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
import { compileDescriptor } from "./scalar-plan.js";
import { withTextScope } from "./text.js";

type Field = {
    read: (handle: ExternalObject<Handle>) => unknown;
    write: (handle: ExternalObject<Handle>, value: unknown) => void;
};

type StridedField = {
    read: (handle: ExternalObject<Handle>, offset: number) => unknown;
    write: (handle: ExternalObject<Handle>, offset: number, value: unknown) => void;
};

type RecordField = { readonly descriptor: Descriptor; readonly offset: number };

type RecordLayout = {
    readonly fields: readonly RecordField[];
    readonly size: number;
    readonly holdsPointers?: boolean;
};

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

const ANY_MEMORY: FieldAccess = { read: readField, write: writeField };
const VALUE_MEMORY: FieldAccess = { read: readValueField, write: writeValueField };
const valueFields = new WeakMap<Descriptor, StridedField>();
const pointerFields = new WeakMap<Descriptor, StridedField>();
const recordFields = new WeakMap<readonly RecordField[], CompiledRecordFields>();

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
const fieldAt = (descriptor: Descriptor): StridedField => compileValueField(valueDescriptor(descriptor));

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

const valueField = (descriptor: Descriptor): StridedField =>
    valueFields.getOrInsertComputed(valueDescriptor(descriptor), compileValueField);

const pointerFieldAt = (descriptor: Descriptor): StridedField =>
    pointerFields.getOrInsertComputed(descriptor, compilePointerField);

const read = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    valueField(descriptor).read(handle, offset);

const write = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number, value: unknown): void => {
    valueField(descriptor).write(handle, offset, value);
};

const readPointerField = (handle: ExternalObject<Handle>, descriptor: Descriptor, offset: number): unknown =>
    pointerFieldAt(descriptor).read(handle, offset);

const writePointerField = (
    handle: ExternalObject<Handle>,
    descriptor: Descriptor,
    offset: number,
    value: unknown,
): void => {
    pointerFieldAt(descriptor).write(handle, offset, value);
};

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

const allocRecord = (
    { fields, size, holdsPointers }: RecordLayout,
    values: readonly unknown[],
    gtype?: bigint,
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
