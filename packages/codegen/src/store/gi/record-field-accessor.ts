import { toCamelIdentifier } from "@gtkx/utils";
import type { GirAnnotations } from "../../gir/annotations.js";
import type { GirField } from "../../gir/field.js";
import { namespaceDirectory } from "../../gir/namespace.js";
import type { PrimitiveCategory } from "../../gir/primitives.js";
import { type GirRecord, isGErrorRecord, isRefCountedRecord } from "../../gir/record.js";
import type { FieldSlot } from "../../gir/size.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { hasCallbackType } from "../../analysis/callback-shape.js";
import { isReadonlyResult, renderDescriptor, storesBareAddress } from "../../analysis/descriptor-render.js";
import { hasUnsupportedHashTableSlot } from "../../analysis/hash-table-admission.js";
import { isHandleBehindPointers } from "../../analysis/scalar-pointer.js";
import { renderParameterTsType, renderReceivedTsType, renderTsType } from "../../analysis/ts-type.js";
import {
    hasPrimitivePointer,
    hasScalarPointer,
    hasInstancelessClass,
    hasUnknownLengthArray,
    isByteSequence,
    isScalarRef,
    isUnboundedArray,
    primitiveCategoryThroughAliases,
} from "../../analysis/type-shape.js";
import { indent, renderBlock } from "../../writer/emit.js";
import { getDoc } from "./doc-spec.js";
import { writableSharedFields } from "./overrides.js";
import {
    bitMask,
    computeRecordFieldSlots,
    inlineArrayStride,
    mergeBitfield,
    type RecordFieldSlot,
} from "./record-layout.js";
import { wrapReturnValue } from "./return-wrap.js";
import { isValueMarshalable } from "./value-marshalable.js";

type FieldWriteSpec = {
    descriptor: string;
    slot: FieldSlot;
    targetExpr: string;
    valueExpr: string;
};

type AdmittedField = {
    field: GirField & { type: TypeId };
    jsName: string;
};

type AccessibleField = AdmittedField & {
    isSettable: boolean;
    isNullable: boolean;
    /** The field points to a record its library declares `const`, which the getter returns as a read-only view. */
    isReadonly: boolean;
};

/** The record or fundamental instance a field belongs to. */
type FieldOwner = {
    fields: GirField[];
    /** Whether every holder of an instance, and the library, shares it through a reference count. */
    isRefCounted: boolean;
    /** The fields of a reference-counted owner that its library documents as the caller's to set. */
    writableFields: readonly string[];
    /** The pointer fields the owner's JavaScript base class declares never `null`, such as an `Error`'s `message`. */
    nonNullFields: readonly string[];
};

type RecordFieldEntry = {
    jsName: string;
    tsType: string;
    isWritable: boolean;
    doc: string | undefined;
    annotations: GirAnnotations;
};

type InlineFieldVisit = {
    jsName: string;
    descriptor: string;
    offset: number;
    slot: FieldSlot;
    type: TypeId;
};

type InlineFieldVisitors = {
    leaf: (visit: InlineFieldVisit) => void;
    nested: (jsName: string, nested: GirField[], offset: number) => void;
};

type ElementWriteOptions = {
    fields: GirField[];
    baseOffset: number;
    valuePath: string;
    out: string[];
};

type StructArrayTarget = {
    field: GirField;
    jsName: string;
    slot: FieldSlot;
    siblingFields: GirField[];
};

type StructArrayAccessorOptions = {
    context: ModuleContext;
    jsName: string;
    readType: string;
    writeType: string;
    offset: number;
    lengthOffset: number;
    elementSize: number;
    elementFields: GirField[];
};

type StructArrayResolution = {
    fieldType: TypeId;
    elementFields: GirField[];
    lengthOffset: number;
    elementSize: number;
};

type StructArrayElements = {
    arrayType: Extract<GirType, { kind: "carray" }>;
    elementFields: GirField[];
};

type AccessorOptions = {
    context: ModuleContext;
    jsName: string;
    readType: string;
    writeType: string;
    descriptor: string;
    slot: FieldSlot;
    fieldType: TypeId;
    isNullable: boolean;
    isReadonly: boolean;
};

type InlineArrayResolution = {
    element: TypeId;
    count: number;
    stride: number;
    isTypedByteArray: boolean;
};

type InlineArrayAccessorOptions = {
    context: ModuleContext;
    jsName: string;
    readType: string;
    writeType: string;
    descriptor: string;
    offset: number;
    resolution: InlineArrayResolution;
};

const embeddedRecordType = (
    context: ModuleContext,
    field: GirField,
): Extract<GirType, { kind: "record" }> | undefined => {
    if (field.cType?.endsWith("*") === true || field.type === undefined) {
        return undefined;
    }

    const type = context.library.typeFor(field.type);

    return type?.kind === "record" ? type : undefined;
};

const isViewableRecord = (record: GirRecord): boolean =>
    !record.isVtable && !record.opaque && !record.disguised && record.fields.length > 0;

/**
 * Whether a field embeds by value a record or union that holds pointers. Like GJS (`gi/boxed.cpp`), GTKX reads
 * such a field as a view into the parent's memory that keeps the parent alive. The field itself cannot be
 * assigned: copying the bytes would alias pointers the parent already owns.
 */
const isEmbeddedPointerRecordField = (context: ModuleContext, field: GirField): boolean => {
    const type = embeddedRecordType(context, field);

    return type !== undefined && !isValueMarshalable(context, type.namespace.name, type.value);
};

const isMarshalableField = (context: ModuleContext, field: GirField): boolean => {
    const type = embeddedRecordType(context, field);

    return (
        type === undefined ||
        isValueMarshalable(context, type.namespace.name, type.value) ||
        isViewableRecord(type.value)
    );
};

const isVisibleField = (field: GirField): field is GirField & { type: TypeId } =>
    field.introspectable && !field.private && field.type !== undefined;

const isPublicField = (context: ModuleContext, field: GirField): field is GirField & { type: TypeId } =>
    isVisibleField(field) &&
    !hasUnsupportedHashTableSlot(context.library, field.type) &&
    !hasCallbackType(context.library, field.type) &&
    !hasPrimitivePointer(context.library, field.type) &&
    !hasUnknownLengthArray(context.library, field.type) &&
    !hasInstancelessClass(context.library, field.type) &&
    !hasScalarPointer(context.library, field.type, field.cType) &&
    !isHandleBehindPointers(context.library, field.type, field.cType);

const isEmittableField = (context: ModuleContext, field: GirField): field is GirField & { type: TypeId } =>
    isPublicField(context, field) && isMarshalableField(context, field);

/**
 * The runtime's internal field reader. Generated accessors take their offsets and descriptors from the GIR, so they
 * reach every field through it, including those of records whose layout holds pointers, which the public `read`
 * refuses.
 */
const fieldReader = (context: ModuleContext): string => {
    context.addRuntimeInternalImport("readPointerField");

    return "readPointerField";
};

/** The runtime's internal field writer, the counterpart of {@link fieldReader}. */
const fieldWriter = (context: ModuleContext): string => {
    context.addRuntimeInternalImport("writePointerField");

    return "writePointerField";
};

const emitFieldWrite = (context: ModuleContext, spec: FieldWriteSpec): string => {
    const { descriptor, slot, targetExpr, valueExpr } = spec;
    const write = fieldWriter(context);

    if (slot.bitWidth === undefined) {
        context.addRuntimeInternalImport("toNative");

        return (
            `${write}(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}, ` +
            `toNative(${descriptor}, ${valueExpr}));`
        );
    }

    const merged = mergeBitfield(
        `(${fieldReader(context)}(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}) as number)`,
        valueExpr,
        bitMask(slot.bitWidth),
        slot.bitOffset ?? 0,
    );

    return `${write}(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}, ${merged});`;
};

const admitField = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
): AdmittedField | undefined => {
    const { field } = slot;

    if (!field.readable && !field.writable) {
        return undefined;
    }

    if (!isEmittableField(context, field)) {
        return undefined;
    }

    const jsName = toCamelIdentifier(field.name);

    if (claimedNames.has(jsName)) {
        return undefined;
    }

    if (jsName === "constructor") {
        return undefined;
    }

    return { field, jsName };
};

const isNullTerminatedArrayField = (context: ModuleContext, ref: TypeId): boolean => {
    const type = context.library.typeFor(ref);

    return type?.kind === "carray" && isUnboundedArray(type) && type.elementCType?.endsWith("*") === true;
};

const isAccessibleFieldType = (context: ModuleContext, ref: TypeId): boolean =>
    isAccessorEligibleType(context, ref) || isNullTerminatedArrayField(context, ref);

const isStorableFieldType = (context: ModuleContext, ref: TypeId): boolean => {
    const kind = context.library.typeFor(ref)?.kind;

    return (
        kind !== "carray" &&
        kind !== "list" &&
        kind !== "hashtable" &&
        primitiveCategoryThroughAliases(context.library, ref) !== "string" &&
        !storesBareAddress(context, ref)
    );
};

const hasStorableLeaves = (context: ModuleContext, fields: GirField[]): boolean => {
    let isStorable = true;

    visitInlineStructFields(context, fields, 0, {
        leaf: ({ type }) => {
            isStorable &&= isStorableFieldType(context, type);
        },
        nested: (_jsName, nested) => {
            isStorable &&= hasStorableLeaves(context, nested);
        },
    });

    return isStorable;
};

const hasArrayAccessor = (context: ModuleContext, target: StructArrayTarget): boolean =>
    resolveInlineArray(context, target) !== undefined || resolveStructArray(context, target) !== undefined;

const hasStorableElements = (context: ModuleContext, target: StructArrayTarget): boolean => {
    const elementFields = resolveStructArray(context, target)?.elementFields;

    return elementFields === undefined || hasStorableLeaves(context, elementFields);
};

const recordFieldOwner = (context: ModuleContext, record: GirRecord): FieldOwner => ({
    fields: record.fields,
    isRefCounted: isRefCountedRecord(record),
    writableFields: writableSharedFields(namespaceDirectory(context.namespace), record.name),
    nonNullFields: isGErrorRecord(context.namespace.name, record) ? ["message"] : [],
});

/**
 * Whether a field holds bookkeeping that the library relies on and a write could break: every field of a
 * reference-counted instance, which all its holders share and whose count GIR does not locate among its fields, save
 * those its library documents as the caller's to set, and the count of an array the owner points to.
 */
const isBookkeepingField = (context: ModuleContext, owner: FieldOwner, field: GirField): boolean =>
    (owner.isRefCounted && !owner.writableFields.includes(field.name)) ||
    sizesPointerArray(context, field, owner.fields);

const admitAccessibleField = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    owner: FieldOwner,
): AccessibleField | undefined => {
    const admitted = admitField(context, slot, claimedNames);

    if (admitted === undefined) {
        return undefined;
    }

    const { field, jsName } = admitted;
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields: owner.fields };
    const hasArray = hasArrayAccessor(context, target);
    const hasAccessor = hasArray || isAccessibleFieldType(context, field.type);
    const isSettable =
        field.writable &&
        !isEmbeddedPointerRecordField(context, field) &&
        !isBookkeepingField(context, owner, field) &&
        (hasArray ? hasStorableElements(context, target) : isStorableFieldType(context, field.type));
    const isNullable = !hasArray && isNullableField(context, owner, field);
    const isReadonly = isReadonlyResult(context, { ...field, transferOwnership: "none" });

    return hasAccessor ? { ...admitted, isSettable, isNullable, isReadonly } : undefined;
};

const resolveRecordFieldEntry = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    owner: FieldOwner,
): RecordFieldEntry | undefined => {
    const admitted = admitAccessibleField(context, slot, claimedNames, owner);

    if (admitted === undefined) {
        return undefined;
    }

    return {
        jsName: admitted.jsName,
        tsType: renderReceivedTsType(context, admitted.field.type, admitted),
        isWritable: admitted.isSettable,
        doc: admitted.field.doc,
        annotations: admitted.field.annotations,
    };
};

const renderRecordFieldAccessor = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    owner: FieldOwner,
): string | undefined => {
    const admitted = admitAccessibleField(context, slot, claimedNames, owner);

    if (admitted === undefined) {
        return undefined;
    }

    const { field, jsName, isSettable, isNullable, isReadonly } = admitted;
    const doc = getDoc(context.docLinks, field);
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields: owner.fields };
    const arrayAccessor =
        renderInlineArrayAccessor(context, target, isSettable) ??
        renderStructArrayAccessor(context, target, isSettable);

    if (arrayAccessor !== undefined) {
        return `${doc}${arrayAccessor}`;
    }

    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, field.type, "none", {
            isInline: isInlineField(context, field),
            isReceived: true,
            isReadonly,
        }),
    );

    const readType = renderReceivedTsType(context, field.type, admitted);
    const writeType = renderParameterTsType(context, field.type, { isNullable, isValueWidened: false });

    const accessorOptions: AccessorOptions = {
        context,
        jsName,
        readType,
        writeType,
        descriptor,
        slot: slot.slot,
        fieldType: field.type,
        isNullable,
        isReadonly,
    };

    const blocks: string[] = [getterBlock(accessorOptions)];

    if (admitted.isSettable) {
        blocks.push(setterBlock(accessorOptions));
    }

    return `${doc}${blocks.join("\n\n")}`;
};

const isAccessorEligibleType = (context: ModuleContext, ref: TypeId): boolean => {
    const type = context.library.typeFor(ref);

    if (type === undefined) {
        return true;
    }

    switch (type.kind) {
        case "primitive": {
            return type.category !== "void" && type.category !== "unichar";
        }
        case "class":
        case "interface":
        case "record":
        case "enum":
        case "alias": {
            return true;
        }
        case "carray": {
            return type.fixedSize !== undefined && type.arrayCType?.endsWith("*") === true;
        }
        case "callback":
        case "list":
        case "hashtable":
        case "varargs": {
            return false;
        }
    }
};

const isInlineField = (context: ModuleContext, field: GirField): boolean =>
    field.type !== undefined && resolveInlineStructFields(context, field.type, field.cType) !== undefined;

/**
 * Whether a field can hold `NULL`, which its accessors read and write as `null`. GIR records no nullability for fields,
 * so every field that holds a pointer can, save those the owner's JavaScript base class declares never `null`.
 */
const isNullableField = (context: ModuleContext, owner: FieldOwner, field: GirField & { type: TypeId }): boolean =>
    !isScalarRef(context.library, field.type) &&
    !isInlineField(context, field) &&
    !owner.nonNullFields.includes(field.name);

const resolveInlineStructFields = (
    context: ModuleContext,
    ref: TypeId | undefined,
    occurrenceCType: string | undefined,
): GirField[] | undefined => {
    if (ref === undefined) {
        return undefined;
    }

    if (occurrenceCType?.endsWith("*") === true) {
        return undefined;
    }

    const type = context.library.typeFor(ref);

    if (type?.kind !== "record") {
        return undefined;
    }

    if (type.value.cType?.endsWith("*") === true) {
        return undefined;
    }

    if (type.value.fields.length === 0) {
        return undefined;
    }

    return type.value.fields;
};

const isInlineScalarCategory = (category: PrimitiveCategory, isBehindPointer: boolean): boolean => {
    if (category === "pointer") {
        return true;
    }

    return !isBehindPointer && category !== "void" && category !== "unichar" && category !== "string";
};

const isInlineArrayElement = (context: ModuleContext, ref: TypeId | undefined, cType: string | undefined): boolean => {
    const type = ref === undefined ? undefined : context.library.typeFor(ref);

    if (type === undefined) {
        return false;
    }

    const isBehindPointer = cType?.endsWith("*") === true;

    switch (type.kind) {
        case "primitive": {
            return isInlineScalarCategory(type.category, isBehindPointer);
        }
        case "enum": {
            return !isBehindPointer;
        }
        case "record": {
            return (
                resolveInlineStructFields(context, ref, cType) !== undefined &&
                isValueMarshalable(context, type.namespace.name, type.value)
            );
        }
        case "alias": {
            return isInlineArrayElement(context, type.value.target, cType ?? type.value.targetCType);
        }
        case "callback":
        case "carray":
        case "class":
        case "hashtable":
        case "interface":
        case "list":
        case "varargs": {
            return false;
        }
    }
};

const inlineArrayType = (
    context: ModuleContext,
    target: StructArrayTarget,
): Extract<GirType, { kind: "carray" }> | undefined => {
    const { field, slot } = target;

    if (field.type === undefined || slot.bitWidth !== undefined) {
        return undefined;
    }

    const type = context.library.typeFor(field.type);

    if (type?.kind !== "carray" || type.fixedSize === undefined) {
        return undefined;
    }

    return type.arrayCType?.endsWith("*") === true ? undefined : type;
};

const resolveInlineArray = (context: ModuleContext, target: StructArrayTarget): InlineArrayResolution | undefined => {
    const type = inlineArrayType(context, target);

    if (type?.fixedSize === undefined || !isInlineArrayElement(context, type.element, type.elementCType)) {
        return undefined;
    }

    const stride = inlineArrayStride(context, type);

    if (stride === 0) {
        return undefined;
    }

    return {
        element: type.element,
        count: type.fixedSize,
        stride,
        isTypedByteArray: isByteSequence(context.library, type),
    };
};

const arrayLengthField = (
    arrayRef: Extract<GirType, { kind: "carray" }>,
    siblingFields: GirField[],
): GirField | undefined =>
    arrayRef.fixedSize === undefined && arrayRef.lengthParameterIndex !== undefined
        ? siblingFields.filter((field) => !field.private)[arrayRef.lengthParameterIndex]
        : undefined;

const COUNT_FIELD_NAME = /^(?:n|num)_(?<counted>.+)$/u;

const sizesPointerArray = (context: ModuleContext, field: GirField, siblingFields: GirField[]): boolean => {
    const counted = COUNT_FIELD_NAME.exec(field.name)?.groups?.counted;

    return siblingFields.some((sibling) => {
        const type = sibling.type === undefined ? undefined : context.library.typeFor(sibling.type);

        return (
            (type?.kind === "carray" && arrayLengthField(type, siblingFields) === field) ||
            (sibling.name === counted && sibling.cType?.trim().endsWith("*") === true)
        );
    });
};

const visitInlineStructSlot = (
    context: ModuleContext,
    entry: RecordFieldSlot,
    baseOffset: number,
    visitors: InlineFieldVisitors,
): void => {
    const { field, slot } = entry;

    if (!isPublicField(context, field)) {
        return;
    }

    const jsName = toCamelIdentifier(field.name);
    const offset = baseOffset + slot.byteOffset;
    const nested = resolveInlineStructFields(context, field.type, field.cType);

    if (nested !== undefined) {
        visitors.nested(jsName, nested, offset);

        return;
    }

    if (!isAccessorEligibleType(context, field.type)) {
        return;
    }

    const descriptor = context.hoistDescriptor(renderDescriptor(context, field.type, "none", { isReceived: true }));
    visitors.leaf({ jsName, descriptor, offset, slot, type: field.type });
};

const visitInlineStructFields = (
    context: ModuleContext,
    fields: GirField[],
    baseOffset: number,
    visitors: InlineFieldVisitors,
): void => {
    const { slots } = computeRecordFieldSlots(context, fields);

    for (const entry of slots) {
        visitInlineStructSlot(context, entry, baseOffset, visitors);
    }
};

const inlineLeafCount = (context: ModuleContext, fields: GirField[]): number => {
    let count = 0;

    visitInlineStructFields(context, fields, 0, {
        leaf: () => {
            count += 1;
        },
        nested: (_jsName, nested) => {
            count += inlineLeafCount(context, nested);
        },
    });

    return count;
};

const elementAccessExpr = (reader: string, descriptor: string, offset: number): string =>
    `${reader}(__array, ${descriptor}, __base + ${String(offset)})`;

const renderElementReadEntry = (context: ModuleContext, visit: InlineFieldVisit): string => {
    const { jsName, descriptor, offset, slot, type } = visit;
    const access = elementAccessExpr(fieldReader(context), descriptor, offset);

    if (slot.bitWidth === undefined) {
        return `${jsName}: ${access} as ${renderTsType(context, type, false)}`;
    }

    const shift = slot.bitOffset ?? 0;

    return `${jsName}: (((${access} as number) >>> ${String(shift)}) & ${String(bitMask(slot.bitWidth))})`;
};

const renderElementReadObject = (context: ModuleContext, fields: GirField[], baseOffset: number): string => {
    const entries: string[] = [];

    visitInlineStructFields(context, fields, baseOffset, {
        leaf: (visit) => {
            entries.push(renderElementReadEntry(context, visit));
        },
        nested: (jsName, nested, offset) => {
            entries.push(`${jsName}: ${renderElementReadObject(context, nested, offset)}`);
        },
    });

    return `{ ${entries.join(", ")} }`;
};

const renderElementWriteStatement = (context: ModuleContext, visit: InlineFieldVisit, valuePath: string): string => {
    const { jsName, descriptor, offset, slot } = visit;
    const valueExpr = `${valuePath}.${jsName}`;

    const write = fieldWriter(context);

    if (slot.bitWidth === undefined) {
        return `${write}(__array, ${descriptor}, __base + ${String(offset)}, ${valueExpr});`;
    }

    const merged = mergeBitfield(
        `(${elementAccessExpr(fieldReader(context), descriptor, offset)} as number)`,
        valueExpr,
        bitMask(slot.bitWidth),
        slot.bitOffset ?? 0,
    );

    return `${write}(__array, ${descriptor}, __base + ${String(offset)}, ${merged});`;
};

const appendElementWriteStatements = (context: ModuleContext, options: ElementWriteOptions): void => {
    const { fields, baseOffset, valuePath, out } = options;

    visitInlineStructFields(context, fields, baseOffset, {
        leaf: (visit) => {
            out.push(renderElementWriteStatement(context, visit, valuePath));
        },
        nested: (jsName, nested, offset) => {
            appendElementWriteStatements(context, {
                fields: nested,
                baseOffset: offset,
                valuePath: `${valuePath}.${jsName}`,
                out,
            });
        },
    });
};

const countedArrayStatement = (context: ModuleContext, options: StructArrayAccessorOptions): string => {
    context.addRuntimeInternalImport("readCountedArray");

    const args = [options.offset, options.lengthOffset, options.elementSize].map(String).join(", ");

    return `const { length: __length, data: __array } = readCountedArray(getHandle(this), ${args});`;
};

const structArrayGetterBlock = (options: StructArrayAccessorOptions): string => {
    const { context, jsName, readType, elementSize, elementFields } = options;
    const element = renderElementReadObject(context, elementFields, 0);
    const loop = [`const __base = __index * ${String(elementSize)};`, `__result.push(${element});`].join("\n");

    const body = [
        countedArrayStatement(context, options),
        `const __result: ${readType} = [];`,
        "for (let __index = 0; __index < __length; __index++) {",
        indent(loop, 1),
        "}",
        "return __result;",
    ].join("\n");

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

const structArraySetterStatements = (context: ModuleContext, options: StructArrayAccessorOptions): string => {
    const { elementSize, elementFields } = options;
    const writes: string[] = [];

    appendElementWriteStatements(context, {
        fields: elementFields,
        baseOffset: 0,
        valuePath: "__element",
        out: writes,
    });

    const loop = [`const __base = __index * ${String(elementSize)};`, ...writes].join("\n");

    return [
        countedArrayStatement(context, options),
        "for (const [__index, __element] of fixedArrayEntries(__value, __length)) {",
        indent(loop, 1),
        "}",
    ].join("\n");
};

const structArraySetterBlock = (options: StructArrayAccessorOptions): string =>
    renderBlock(
        `set ${options.jsName}(__value: ${options.writeType})`,
        structArraySetterStatements(options.context, options),
    );

const isPlainDataRecord = (record: GirRecord): boolean =>
    record.glibGetType === undefined &&
    record.constructors.length === 0 &&
    record.functions.length === 0 &&
    record.methods.length === 0;

const resolveStructArrayElements = (context: ModuleContext, fieldType: TypeId): StructArrayElements | undefined => {
    const arrayType = context.library.typeFor(fieldType);

    if (arrayType?.kind !== "carray") {
        return undefined;
    }

    const elementType = context.library.typeFor(arrayType.element);

    if (elementType?.kind === "record" && !isPlainDataRecord(elementType.value)) {
        return undefined;
    }

    const elementFields = resolveInlineStructFields(context, arrayType.element, arrayType.elementCType);

    if (elementFields === undefined) {
        return undefined;
    }

    return { arrayType, elementFields };
};

const COUNT_CATEGORIES: Set<PrimitiveCategory | undefined> = new Set<PrimitiveCategory | undefined>([
    "int32",
    "uint32",
]);

/** The byte offset of the 32-bit field a record stores an array's element count in. */
const arrayLengthOffset = (
    context: ModuleContext,
    arrayRef: Extract<GirType, { kind: "carray" }>,
    siblingFields: GirField[],
): number | undefined => {
    const lengthField = arrayLengthField(arrayRef, siblingFields);

    if (
        lengthField?.type === undefined ||
        !COUNT_CATEGORIES.has(primitiveCategoryThroughAliases(context.library, lengthField.type))
    ) {
        return undefined;
    }

    const entry = computeRecordFieldSlots(context, siblingFields).slots.find(({ field }) => field === lengthField);

    return entry?.slot.bitWidth === undefined ? entry?.slot.byteOffset : undefined;
};

const resolveStructArrayShape = (
    context: ModuleContext,
    elements: StructArrayElements,
    siblingFields: GirField[],
): { lengthOffset: number; elementSize: number } | undefined => {
    const lengthOffset = arrayLengthOffset(context, elements.arrayType, siblingFields);

    if (lengthOffset === undefined) {
        return undefined;
    }

    const elementSize = computeRecordFieldSlots(context, elements.elementFields).size;

    if (elementSize === 0) {
        return undefined;
    }

    return { lengthOffset, elementSize };
};

const resolveStructArray = (context: ModuleContext, target: StructArrayTarget): StructArrayResolution | undefined => {
    const { field, slot, siblingFields } = target;

    if (field.type === undefined || slot.bitWidth !== undefined) {
        return undefined;
    }

    const elements = resolveStructArrayElements(context, field.type);

    if (elements === undefined) {
        return undefined;
    }

    const shape = resolveStructArrayShape(context, elements, siblingFields);

    if (shape === undefined || inlineLeafCount(context, elements.elementFields) === 0) {
        return undefined;
    }

    return {
        fieldType: field.type,
        elementFields: elements.elementFields,
        lengthOffset: shape.lengthOffset,
        elementSize: shape.elementSize,
    };
};

const inlineArrayElementOffset = (options: InlineArrayAccessorOptions): string =>
    `${String(options.offset)} + __index * ${String(options.resolution.stride)}`;

const inlineArrayGetterBlock = (options: InlineArrayAccessorOptions): string => {
    const { context, jsName, readType, descriptor, resolution } = options;
    const container = resolution.isTypedByteArray ? `new Uint8Array(${String(resolution.count)})` : "[]";

    const element = wrapReturnValue(context, {
        ref: resolution.element,
        isNullable: false,
        valueExpression: `${fieldReader(context)}(getHandle(this), ${descriptor}, ${inlineArrayElementOffset(options)})`,
    });

    const body = [
        `const __result: ${readType} = ${container};`,
        `for (let __index = 0; __index < ${String(resolution.count)}; __index++) {`,
        indent(`__result[__index] = ${element};`, 1),
        "}",
        "return __result;",
    ].join("\n");

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

const inlineArraySetterBlock = (options: InlineArrayAccessorOptions): string => {
    const { context, jsName, writeType, descriptor, resolution } = options;
    const count = String(resolution.count);

    const write =
        `${fieldWriter(context)}(getHandle(this), ${descriptor}, ${inlineArrayElementOffset(options)}, ` +
        `toNative(${descriptor}, __element));`;

    const body = [
        `for (const [__index, __element] of fixedArrayEntries(__value, ${count})) {`,
        indent(write, 1),
        "}",
    ].join("\n");

    return renderBlock(`set ${jsName}(__value: ${writeType})`, body);
};

const BIGINT_VIEW_NUMBER_CATEGORIES: Set<PrimitiveCategory | undefined> = new Set(["int64", "uint64"]);

const canWriteTypedArrayView = (context: ModuleContext, element: TypeId): boolean =>
    !BIGINT_VIEW_NUMBER_CATEGORIES.has(primitiveCategoryThroughAliases(context.library, element));

const renderInlineArrayAccessor = (
    context: ModuleContext,
    target: StructArrayTarget,
    isSettable: boolean,
): string | undefined => {
    const resolution = resolveInlineArray(context, target);

    if (resolution === undefined) {
        return undefined;
    }

    const { field, jsName, slot } = target;
    context.addRuntimeInternalImport("getHandle");
    context.addRuntimeInternalImport("t");

    const options: InlineArrayAccessorOptions = {
        context,
        jsName,
        readType: renderTsType(context, field.type, false),
        writeType: renderParameterTsType(context, field.type, {
            isValueWidened: false,
            canAcceptTypedArrayViews: canWriteTypedArrayView(context, resolution.element),
        }),
        descriptor: context.hoistDescriptor(
            renderDescriptor(context, resolution.element, "none", { isInline: true, isReceived: true }),
        ),
        offset: slot.byteOffset,
        resolution,
    };

    const blocks: string[] = [];

    if (field.readable) {
        blocks.push(inlineArrayGetterBlock(options));
    }

    if (isSettable) {
        context.addRuntimeInternalImport("fixedArrayEntries");
        context.addRuntimeInternalImport("toNative");
        blocks.push(inlineArraySetterBlock(options));
    }

    return blocks.length === 0 ? undefined : blocks.join("\n\n");
};

const renderStructArrayAccessor = (
    context: ModuleContext,
    target: StructArrayTarget,
    isSettable: boolean,
): string | undefined => {
    const resolution = resolveStructArray(context, target);

    if (resolution === undefined) {
        return undefined;
    }

    const { field, jsName, slot } = target;
    const { fieldType, elementFields, lengthOffset, elementSize } = resolution;
    context.addRuntimeInternalImport("getHandle");

    const options: StructArrayAccessorOptions = {
        context,
        jsName,
        readType: renderTsType(context, fieldType, false),
        writeType: renderParameterTsType(context, fieldType, { isValueWidened: false }),
        offset: slot.byteOffset,
        lengthOffset,
        elementSize,
        elementFields,
    };

    const blocks: string[] = [];

    if (field.readable) {
        blocks.push(structArrayGetterBlock(options));
    }

    if (isSettable) {
        context.addRuntimeInternalImport("fixedArrayEntries");
        blocks.push(structArraySetterBlock(options));
    }

    return blocks.length === 0 ? undefined : blocks.join("\n\n");
};

const getterBlock = (options: AccessorOptions): string => {
    const { context, jsName, readType, descriptor, slot, fieldType, isNullable, isReadonly } = options;
    const read = fieldReader(context);
    context.addRuntimeInternalImport("getHandle");

    if (slot.bitWidth === undefined) {
        const valueExpression = `${read}(getHandle(this), ${descriptor}, ${String(slot.byteOffset)})`;

        const wrapped = wrapReturnValue(context, {
            ref: fieldType,
            isNullable,
            isReadonly,
            valueExpression,
        });

        const body = `return ${wrapped};`;

        return renderBlock(`get ${jsName}(): ${readType}`, body);
    }

    const mask = bitMask(slot.bitWidth);
    const shift = slot.bitOffset ?? 0;
    const readUnit = `const __unit = ${read}(getHandle(this), ${descriptor}, ${String(slot.byteOffset)}) as number;`;
    const body = `${readUnit}\nreturn (((__unit >>> ${String(shift)}) & ${String(mask)}) >>> 0) as ${readType};`;

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

const setterBlock = (options: AccessorOptions): string => {
    const { context, descriptor, slot } = options;
    context.addRuntimeInternalImport("getHandle");

    return renderBlock(
        `set ${options.jsName}(value: ${options.writeType})`,
        emitFieldWrite(context, { descriptor, slot, targetExpr: "getHandle(this)", valueExpr: "value" }),
    );
};

export {
    type FieldOwner,
    isBookkeepingField,
    isEmbeddedPointerRecordField,
    isEmittableField,
    isInlineField,
    isNullableField,
    isPublicField,
    isStorableFieldType,
    isVisibleField,
    emitFieldWrite,
    recordFieldOwner,
    resolveRecordFieldEntry,
    renderRecordFieldAccessor,
};
