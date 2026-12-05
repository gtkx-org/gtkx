import { toCamelIdentifier } from "@gtkx/utils";
import type { GirAnnotations } from "../../gir/annotations.js";
import type { GirField } from "../../gir/field.js";
import type { PrimitiveCategory } from "../../gir/primitives.js";
import type { GirRecord } from "../../gir/record.js";
import type { FieldSlot } from "../../gir/size.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { hasCallbackType } from "../../analysis/callback-shape.js";
import { renderDescriptor } from "../../analysis/descriptor-render.js";
import { tStruct } from "../../analysis/descriptor.js";
import { hasUnsupportedHashTableSlot } from "../../analysis/hash-table-admission.js";
import { renderParameterTsType, renderTsType } from "../../analysis/ts-type.js";
import {
    hasPrimitivePointer,
    hasScalarPointer,
    hasUnknownLengthArray,
    isByteSequence,
    isUnboundedArray,
    primitiveCategoryThroughAliases,
} from "../../analysis/type-shape.js";
import { indent, renderBlock } from "../../writer/emit.js";
import { getDoc } from "./doc-spec.js";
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
    elementDescriptor: string;
    offset: number;
    lengthExpr: string;
    elementSize: number;
    elementFields: GirField[];
};

type StructArrayResolution = {
    fieldType: TypeId;
    elementFields: GirField[];
    lengthExpr: string;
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
    !hasScalarPointer(context.library, field.type, field.cType);

const isEmittableField = (context: ModuleContext, field: GirField): field is GirField & { type: TypeId } =>
    isPublicField(context, field) && isMarshalableField(context, field);

const emitFieldWrite = (context: ModuleContext, spec: FieldWriteSpec): string => {
    const { descriptor, slot, targetExpr, valueExpr } = spec;
    context.addRuntimeImport("write");

    if (slot.bitWidth === undefined) {
        context.addRuntimeImport("toNative");

        return (
            `write(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}, ` +
            `toNative(${descriptor}, ${valueExpr}));`
        );
    }

    context.addRuntimeImport("read");

    const merged = mergeBitfield(
        `(read(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}) as number)`,
        valueExpr,
        bitMask(slot.bitWidth),
        slot.bitOffset ?? 0,
    );

    return `write(${targetExpr}, ${descriptor}, ${String(slot.byteOffset)}, ${merged});`;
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

    return kind !== "carray" && kind !== "list" && kind !== "hashtable";
};

const hasArrayAccessor = (context: ModuleContext, target: StructArrayTarget): boolean =>
    resolveInlineArray(context, target) !== undefined || resolveStructArray(context, target) !== undefined;

const admitAccessibleField = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    siblingFields: GirField[],
): AccessibleField | undefined => {
    const admitted = admitField(context, slot, claimedNames);

    if (admitted === undefined) {
        return undefined;
    }

    const { field, jsName } = admitted;
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields };
    const hasArray = hasArrayAccessor(context, target);
    const hasAccessor = hasArray || isAccessibleFieldType(context, field.type);
    const isSettable =
        field.writable &&
        !isEmbeddedPointerRecordField(context, field) &&
        !sizesPointerArray(context, field, siblingFields) &&
        (hasArray || isStorableFieldType(context, field.type));

    return hasAccessor ? { ...admitted, isSettable } : undefined;
};

const resolveRecordFieldEntry = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    siblingFields: GirField[],
): RecordFieldEntry | undefined => {
    const admitted = admitAccessibleField(context, slot, claimedNames, siblingFields);

    if (admitted === undefined) {
        return undefined;
    }

    return {
        jsName: admitted.jsName,
        tsType: renderTsType(context, admitted.field.type),
        isWritable: admitted.isSettable,
        doc: admitted.field.doc,
        annotations: admitted.field.annotations,
    };
};

const renderRecordFieldAccessor = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    siblingFields: GirField[],
): string | undefined => {
    const admitted = admitAccessibleField(context, slot, claimedNames, siblingFields);

    if (admitted === undefined) {
        return undefined;
    }

    const { field, jsName } = admitted;
    const doc = getDoc(field);
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields };
    const arrayAccessor = renderInlineArrayAccessor(context, target) ?? renderStructArrayAccessor(context, target);

    if (arrayAccessor !== undefined) {
        return `${doc}${arrayAccessor}`;
    }

    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, field.type, "none", {
            isInline: isInlineField(context, field),
            isReceived: true,
            hasOwnedStorage: hasOwnedFieldStorage(field),
        }),
    );

    const readType = renderTsType(context, field.type);
    const writeType = renderParameterTsType(context, field.type, { isValueWidened: false });

    const accessorOptions: AccessorOptions = {
        context,
        jsName,
        readType,
        writeType,
        descriptor,
        slot: slot.slot,
        fieldType: field.type,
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

const hasOwnedFieldStorage = (field: GirField): boolean =>
    field.cType !== undefined && field.cType.includes("*") && !field.cType.trimStart().startsWith("const ");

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

const arrayLengthExpression = (
    arrayRef: Extract<GirType, { kind: "carray" }>,
    siblingFields: GirField[],
): string | undefined => {
    const lengthField = arrayLengthField(arrayRef, siblingFields);

    return lengthField === undefined ? undefined : `this.${toCamelIdentifier(lengthField.name)}`;
};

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

    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, field.type, "none", {
            isReceived: true,
            hasOwnedStorage: hasOwnedFieldStorage(field),
        }),
    );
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

const elementAccessExpr = (descriptor: string, offset: number): string =>
    `read(__array, ${descriptor}, __base + ${String(offset)})`;

const renderElementReadEntry = (context: ModuleContext, visit: InlineFieldVisit): string => {
    const { jsName, descriptor, offset, slot, type } = visit;
    const access = elementAccessExpr(descriptor, offset);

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

const renderElementWriteStatement = (visit: InlineFieldVisit, valuePath: string): string => {
    const { jsName, descriptor, offset, slot } = visit;
    const valueExpr = `${valuePath}.${jsName}`;

    if (slot.bitWidth === undefined) {
        return `write(__array, ${descriptor}, __base + ${String(offset)}, ${valueExpr});`;
    }

    const merged = mergeBitfield(
        `(${elementAccessExpr(descriptor, offset)} as number)`,
        valueExpr,
        bitMask(slot.bitWidth),
        slot.bitOffset ?? 0,
    );

    return `write(__array, ${descriptor}, __base + ${String(offset)}, ${merged});`;
};

const appendElementWriteStatements = (context: ModuleContext, options: ElementWriteOptions): void => {
    const { fields, baseOffset, valuePath, out } = options;

    visitInlineStructFields(context, fields, baseOffset, {
        leaf: (visit) => {
            out.push(renderElementWriteStatement(visit, valuePath));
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

const structArrayGetterBlock = (options: StructArrayAccessorOptions): string => {
    const { context, jsName, readType, elementDescriptor, offset, lengthExpr, elementSize, elementFields } = options;
    const element = renderElementReadObject(context, elementFields, 0);
    const loop = [`const __base = __index * ${String(elementSize)};`, `__result.push(${element});`].join("\n");
    const handleType = "ReturnType<typeof getHandle>";

    const body = [
        `const __array = read(getHandle(this), ${elementDescriptor}, ${String(offset)}) as ${handleType};`,
        `const __result: ${readType} = [];`,
        `for (let __index = 0; __index < ${lengthExpr}; __index++) {`,
        indent(loop, 1),
        "}",
        "return __result;",
    ].join("\n");

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

const structArraySetterStatements = (context: ModuleContext, options: StructArrayAccessorOptions): string => {
    const { elementDescriptor, offset, elementSize, elementFields, lengthExpr } = options;
    const writes: string[] = [];

    appendElementWriteStatements(context, {
        fields: elementFields,
        baseOffset: 0,
        valuePath: "__element",
        out: writes,
    });

    const loop = [`const __base = __index * ${String(elementSize)};`, ...writes].join("\n");

    return [
        `const __descriptor = ${elementDescriptor};`,
        `const __array = read(getHandle(this), __descriptor, ${String(offset)}) as ReturnType<typeof getHandle>;`,
        `for (const [__index, __element] of fixedArrayEntries(__value, ${lengthExpr})) {`,
        indent(loop, 1),
        "}",
        `write(getHandle(this), __descriptor, ${String(offset)}, __array);`,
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

const resolveStructArrayShape = (
    context: ModuleContext,
    elements: StructArrayElements,
    siblingFields: GirField[],
): { lengthExpr: string; elementSize: number } | undefined => {
    const lengthExpr = arrayLengthExpression(elements.arrayType, siblingFields);

    if (lengthExpr === undefined) {
        return undefined;
    }

    const elementSize = computeRecordFieldSlots(context, elements.elementFields).size;

    if (elementSize === 0) {
        return undefined;
    }

    return { lengthExpr, elementSize };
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
        lengthExpr: shape.lengthExpr,
        elementSize: shape.elementSize,
    };
};

const inlineArrayElementOffset = (options: InlineArrayAccessorOptions): string =>
    `${String(options.offset)} + __index * ${String(options.resolution.stride)}`;

const inlineArrayGetterBlock = (options: InlineArrayAccessorOptions): string => {
    const { context, jsName, readType, descriptor, resolution } = options;
    const container = resolution.isTypedByteArray ? `new ${readType}(${String(resolution.count)})` : "[]";

    const element = wrapReturnValue(context, {
        ref: resolution.element,
        isNullable: false,
        valueExpression: `read(getHandle(this), ${descriptor}, ${inlineArrayElementOffset(options)})`,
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
    const { jsName, writeType, descriptor, resolution } = options;
    const count = String(resolution.count);

    const write =
        `write(getHandle(this), ${descriptor}, ${inlineArrayElementOffset(options)}, ` +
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

const renderInlineArrayAccessor = (context: ModuleContext, target: StructArrayTarget): string | undefined => {
    const resolution = resolveInlineArray(context, target);

    if (resolution === undefined) {
        return undefined;
    }

    const { field, jsName, slot } = target;
    context.addRuntimeImport("read");
    context.addRuntimeImport("getHandle");
    context.addRuntimeImport("t");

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

    if (field.writable) {
        context.addRuntimeInternalImport("fixedArrayEntries");
        context.addRuntimeImport("write");
        context.addRuntimeImport("toNative");
        blocks.push(inlineArraySetterBlock(options));
    }

    return blocks.length === 0 ? undefined : blocks.join("\n\n");
};

const renderStructArrayAccessor = (context: ModuleContext, target: StructArrayTarget): string | undefined => {
    const resolution = resolveStructArray(context, target);

    if (resolution === undefined) {
        return undefined;
    }

    const { field, jsName, slot } = target;
    const { fieldType, elementFields, lengthExpr, elementSize } = resolution;
    context.addRuntimeImport("read");
    context.addRuntimeImport("getHandle");
    context.addRuntimeImport("t");

    const options: StructArrayAccessorOptions = {
        context,
        jsName,
        readType: renderTsType(context, fieldType, false),
        writeType: renderParameterTsType(context, fieldType, { isValueWidened: false }),
        elementDescriptor: tStruct("borrowed", {
            size: `${lengthExpr} * ${String(elementSize)}`,
            wrapperClass: undefined,
            isCallerAllocated: false,
        }),
        offset: slot.byteOffset,
        lengthExpr,
        elementSize,
        elementFields,
    };

    const blocks: string[] = [];

    if (field.readable) {
        blocks.push(structArrayGetterBlock(options));
    }

    if (field.writable) {
        context.addRuntimeInternalImport("fixedArrayEntries");
        context.addRuntimeImport("write");
        blocks.push(structArraySetterBlock(options));
    }

    return blocks.length === 0 ? undefined : blocks.join("\n\n");
};

const getterBlock = (options: AccessorOptions): string => {
    const { context, jsName, readType, descriptor, slot, fieldType } = options;
    context.addRuntimeImport("read");
    context.addRuntimeImport("getHandle");

    if (slot.bitWidth === undefined) {
        const valueExpression = `read(getHandle(this), ${descriptor}, ${String(slot.byteOffset)})`;

        const wrapped = wrapReturnValue(context, {
            ref: fieldType,
            isNullable: false,
            valueExpression,
        });

        const body = `return ${wrapped};`;

        return renderBlock(`get ${jsName}(): ${readType}`, body);
    }

    const mask = bitMask(slot.bitWidth);
    const shift = slot.bitOffset ?? 0;
    const readUnit = `const __unit = read(getHandle(this), ${descriptor}, ${String(slot.byteOffset)}) as number;`;
    const body = `${readUnit}\nreturn (((__unit >>> ${String(shift)}) & ${String(mask)}) >>> 0) as ${readType};`;

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

const setterBody = (context: ModuleContext, descriptor: string, slot: FieldSlot): string => {
    context.addRuntimeImport("getHandle");

    return emitFieldWrite(context, { descriptor, slot, targetExpr: "getHandle(this)", valueExpr: "value" });
};

const setterBlock = (options: AccessorOptions): string =>
    renderBlock(
        `set ${options.jsName}(value: ${options.writeType})`,
        setterBody(options.context, options.descriptor, options.slot),
    );

export {
    hasOwnedFieldStorage,
    isEmbeddedPointerRecordField,
    isEmittableField,
    isInlineField,
    isPublicField,
    isStorableFieldType,
    isVisibleField,
    emitFieldWrite,
    resolveRecordFieldEntry,
    renderRecordFieldAccessor,
};
