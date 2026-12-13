import { sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GirAnnotations } from "../../gir/annotations.js";
import type { GirEnum } from "../../gir/enum.js";
import type { GirField } from "../../gir/field.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import { type GirNamespace, namespaceDirectory } from "../../gir/namespace.js";
import type { PrimitiveCategory } from "../../gir/primitives.js";
import { type GirRecord, isGErrorRecord, isRefCountedRecord } from "../../gir/record.js";
import type { FieldSlot } from "../../gir/size.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { hasCallbackType } from "../../analysis/callback-shape.js";
import { isConstRecordPosition, isReadonlyResult, renderDescriptor } from "../../analysis/descriptor-render.js";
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
    underlyingType,
} from "../../analysis/type-shape.js";
import { renderJsDoc } from "../../writer/doc.js";
import { indent, renderBlock } from "../../writer/emit.js";
import { annotationSpec } from "./doc-spec.js";
import { unionMemberTags, writableSharedFields } from "./overrides.js";
import {
    bitMask,
    computeRecordFieldSlots,
    inlineArrayStride,
    mergeBitfield,
    type RecordFieldSlot,
} from "./record-layout.js";
import { wrapReturnValue } from "./return-wrap.js";
import { holdsOnlyValues, isValueMarshalable } from "./value-marshalable.js";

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
    /**
     * The getter returns a read-only view: a record the field points to, which GTKX reads in place, in memory its
     * library keeps. A record embedded by value is as writable as its owner.
     */
    isReadonly: boolean;
    /** The tag values under which the getter reads a union's member; under any other, it throws. */
    tagSelection: TagSelection | undefined;
};

/** The values of a union's tag that select one of its members. */
type TagSelection = {
    tagName: string;
    tagType: TypeId;
    values: readonly string[];
};

/**
 * When a union's member that holds a pointer holds what its library put there: whichever member the union holds, or
 * only while the union's tag selects it.
 */
type MemberSelection = "always" | TagSelection;

/** The record or fundamental instance a field belongs to. */
type FieldOwner = {
    fields: GirField[];
    /** Whether every holder of an instance, and the library, shares it through a reference count. */
    isRefCounted: boolean;
    /** The fields of a reference-counted owner that its library documents as the caller's to set. */
    writableFields: readonly string[];
    /** The pointer fields the owner's JavaScript base class declares never `null`, such as an `Error`'s `message`. */
    nonNullFields: readonly string[];
    /** Whether a call releases the owner, or fills it only when it succeeds, as a mapping is unmapped. */
    isCallState: boolean;
    /**
     * Whether the owner is the class struct of a class, whose fields a subclass sets in its `classInit`, as C sets
     * `GstTagDemuxClass.min_start_size` in `class_init`, though GIR marks none writable.
     */
    isClassStruct: boolean;
    /** The field that tells which member of a union the owner is or belongs to. */
    tagField: string | undefined;
    /**
     * For a union, the members that hold a pointer and stay readable, by name, with when each is; `undefined` for any
     * other owner. A union's member that holds a pointer and is not listed has no getter.
     */
    readableMembers: ReadonlyMap<string, MemberSelection> | undefined;
};

type RecordFieldEntry = {
    jsName: string;
    tsType: string;
    isWritable: boolean;
    doc: string | undefined;
    annotations: GirAnnotations;
    /** When the getter throws: for a union's member that reads only while the tag selects it. */
    throws: string | undefined;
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
    isConst: boolean;
    tagSelection: TagSelection | undefined;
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

type CountedArrayResolution = {
    element: TypeId;
    lengthOffset: number;
    stride: number;
    isTypedByteArray: boolean;
};

type CountedArrayShape = Pick<StructArrayAccessorOptions, "offset" | "lengthOffset" | "elementSize">;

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

/**
 * Whether a value holds an address: a pointer to a record, or to an object, interface or fundamental instance. GIR
 * does not say whether a record owns what such a field points to, nor whether its library releases or replaces it, so
 * no write through or into the field can keep ownership balanced, and GJS refuses such writes too.
 */
const holdsAddress = (context: ModuleContext, ref: TypeId, isPointer: boolean): boolean => {
    const type = underlyingType(context.library, ref);

    return (
        type === undefined ||
        type.kind === "class" ||
        type.kind === "interface" ||
        (type.kind === "record" && isPointer)
    );
};

const isStorableType = (context: ModuleContext, ref: TypeId, isPointer: boolean): boolean => {
    const kind = context.library.typeFor(ref)?.kind;

    return (
        kind !== "carray" &&
        kind !== "list" &&
        kind !== "hashtable" &&
        primitiveCategoryThroughAliases(context.library, ref) !== "string" &&
        !holdsAddress(context, ref, isPointer)
    );
};

const isStorableField = (context: ModuleContext, field: GirField & { type: TypeId }): boolean =>
    isStorableType(context, field.type, field.cType?.endsWith("*") === true);

const hasStorableLeaves = (context: ModuleContext, fields: GirField[]): boolean => {
    let isStorable = true;

    visitInlineStructFields(context, fields, 0, {
        leaf: ({ type }) => {
            isStorable &&= isStorableType(context, type, true);
        },
        nested: (_jsName, nested) => {
            isStorable &&= hasStorableLeaves(context, nested);
        },
    });

    return isStorable;
};

const hasArrayAccessor = (context: ModuleContext, target: StructArrayTarget): boolean =>
    resolveInlineArray(context, target) !== undefined ||
    resolveStructArray(context, target) !== undefined ||
    resolveCountedArray(context, target) !== undefined;

const hasStorableElements = (context: ModuleContext, target: StructArrayTarget): boolean => {
    const elementFields = resolveStructArray(context, target)?.elementFields;

    return elementFields === undefined
        ? resolveInlineArray(context, target) !== undefined
        : hasStorableLeaves(context, elementFields);
};

const callStateRecordsByLibrary: WeakMap<Library, ReadonlySet<GirRecord>> = new WeakMap();

const getCallables = (namespace: GirNamespace): GirFunction[] => [
    ...namespace.functions,
    ...[...namespace.classes, ...namespace.interfaces, ...namespace.records].flatMap((owner) => [
        ...owner.methods,
        ...owner.functions,
    ]),
];

const collectCallStateRecords = (library: Library): ReadonlySet<GirRecord> => {
    const records: Set<GirRecord> = new Set();

    for (const namespace of library.namespaces.values()) {
        for (const callable of getCallables(namespace)) {
            for (const parameter of [callable.instance, ...callable.parameters]) {
                const type = parameter === undefined ? undefined : underlyingType(library, parameter.type);

                if (
                    type?.kind === "record" &&
                    (parameter?.isReleased === true || parameter?.isReleasedOnFailure === true)
                ) {
                    records.add(type.value);
                }
            }
        }
    }

    return records;
};

/** The records a call releases, or fills only when it succeeds, as `Gst.Buffer.unmap` releases a `Gst.MapInfo`. */
const callStateRecordsFor = (library: Library): ReadonlySet<GirRecord> =>
    callStateRecordsByLibrary.getOrInsertComputed(library, collectCallStateRecords);

const unionTagsByNamespace: WeakMap<GirNamespace, ReadonlyMap<GirRecord, string>> = new WeakMap();

/** The enum field a union starts with, when every member of the union starts with a field of the same enum. */
const findUnionTag = (context: ModuleContext, union: GirRecord): GirField | undefined => {
    const [tag, ...members] = union.fields;
    const tagType = tag?.type === undefined ? undefined : context.library.typeFor(tag.type);

    if (!union.isUnion || tagType?.kind !== "enum" || members.length === 0) {
        return undefined;
    }

    const isTagged = members.every((member) => {
        const [first] = embeddedRecordType(context, member)?.value.fields ?? [];
        const firstType = first?.type === undefined ? undefined : context.library.typeFor(first.type);

        return firstType?.kind === "enum" && firstType.value === tagType.value;
    });

    return isTagged ? tag : undefined;
};

const collectUnionTags = (context: ModuleContext): ReadonlyMap<GirRecord, string> => {
    const tags: Map<GirRecord, string> = new Map();

    for (const union of context.namespace.records) {
        const tag = findUnionTag(context, union);

        if (tag === undefined) {
            continue;
        }

        tags.set(union, tag.name);

        for (const member of union.fields.slice(1)) {
            const record = embeddedRecordType(context, member)?.value;
            const first = record?.fields[0];

            if (record !== undefined && first !== undefined) {
                tags.set(record, first.name);
            }
        }
    }

    return tags;
};

/** The field that tells which member of a union a record is, or belongs to as one of the union's members. */
const unionTagFieldFor = (context: ModuleContext, record: GirRecord): string | undefined =>
    unionTagsByNamespace.getOrInsertComputed(context.namespace, () => collectUnionTags(context)).get(record);

const embeddedFieldsFor = (context: ModuleContext, member: GirField): GirField[] =>
    embeddedRecordType(context, member)?.value.fields ?? [];

/** Whether every member of a union begins with the fields of this one, which then holds whatever the union holds. */
const isLeadingMember = (context: ModuleContext, member: GirField, members: GirField[]): boolean => {
    const leading = embeddedFieldsFor(context, member);

    return (
        leading.length > 0 &&
        members.every((other) => {
            const fields = embeddedFieldsFor(context, other);

            return leading.every((field, index) => {
                const counterpart = fields[index];

                return field.name === counterpart?.name && field.cType === counterpart.cType;
            });
        })
    );
};

const tagValuesFor = (tagEnum: GirEnum, names: readonly string[]): string[] =>
    names.map((name) => {
        const member = tagEnum.members.find((candidate) => candidate.name === name);

        if (member === undefined) {
            throw new Error(`The union tag ${tagEnum.name} has no member '${name}'`);
        }

        return member.value;
    });

/**
 * The members of a tagged union that hold a pointer and stay readable: those every member begins with, and those
 * {@link unionMemberTags} ties to the tag values that select them. A union without a tag has none.
 */
const readableMembersFor = (context: ModuleContext, union: GirRecord): ReadonlyMap<string, MemberSelection> => {
    const tag = findUnionTag(context, union);
    const tagType = tag?.type;
    const tagEnum = tagType === undefined ? undefined : context.library.typeFor(tagType);

    if (tag === undefined || tagType === undefined || tagEnum?.kind !== "enum") {
        return new Map();
    }

    const members = union.fields.slice(1);
    const selections = unionMemberTags(namespaceDirectory(context.namespace), union.name);

    return new Map(
        members.flatMap((member): [string, MemberSelection][] => {
            if (isLeadingMember(context, member, members)) {
                return [[member.name, "always"]];
            }

            const names = selections[member.name];

            return names === undefined
                ? []
                : [[member.name, { tagName: tag.name, tagType, values: tagValuesFor(tagEnum.value, names) }]];
        }),
    );
};

const recordFieldOwner = (context: ModuleContext, record: GirRecord): FieldOwner => ({
    fields: record.fields,
    isRefCounted: isRefCountedRecord(record),
    writableFields: writableSharedFields(namespaceDirectory(context.namespace), record.name),
    nonNullFields: isGErrorRecord(context.namespace.name, record) ? ["message"] : [],
    isCallState: callStateRecordsFor(context.library).has(record),
    isClassStruct: context.namespace.classes.some((klass) => klass.glibTypeStruct === record.name),
    tagField: unionTagFieldFor(context, record),
    readableMembers: record.isUnion ? readableMembersFor(context, record) : undefined,
});

/**
 * When a read of a field follows only what its library put there: always for a record's field, and for a union's
 * member that holds only values, which any bit pattern represents; for a union's member that holds a pointer, only as
 * {@link FieldOwner.readableMembers} lists, and never when it does not.
 */
const memberSelectionFor = (context: ModuleContext, owner: FieldOwner, field: GirField): MemberSelection | undefined =>
    owner.readableMembers === undefined || holdsOnlyValues(context, field)
        ? "always"
        : owner.readableMembers.get(field.name);

/**
 * Whether a field holds bookkeeping that the library relies on and a write could break: every field of a record a
 * call releases or fills only when it succeeds, such as a mapping, which that call reads back; the tag of a union and
 * of each of its members, which the union's free function trusts; every field of a reference-counted instance, which
 * all its holders share and whose count GIR does not locate among its fields, save those its library documents as the
 * caller's to set; and the count of an array or list the owner points to, such as `GstElementClass.numpadtemplates`.
 */
const isBookkeepingField = (context: ModuleContext, owner: FieldOwner, field: GirField): boolean =>
    owner.isCallState ||
    field.name === owner.tagField ||
    (owner.isRefCounted && !owner.writableFields.includes(field.name)) ||
    sizesPointerArray(context, field, owner.fields);

const admitAccessibleField = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    owner: FieldOwner,
): AccessibleField | undefined => {
    const admitted = admitField(context, slot, claimedNames);
    const selection = admitted === undefined ? undefined : memberSelectionFor(context, owner, admitted.field);

    if (admitted === undefined || selection === undefined) {
        return undefined;
    }

    const { field, jsName } = admitted;
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields: owner.fields };
    const hasArray = hasArrayAccessor(context, target);
    const hasAccessor = hasArray || isAccessibleFieldType(context, field.type);
    const isSettable =
        (field.writable || owner.isClassStruct) &&
        !isEmbeddedPointerRecordField(context, field) &&
        !isBookkeepingField(context, owner, field) &&
        (hasArray ? hasStorableElements(context, target) : isStorableField(context, field));
    const isNullable = !hasArray && isNullableField(context, owner, field);
    const isReadonly =
        !isInlineField(context, field) && isReadonlyResult(context, { ...field, transferOwnership: "none" });

    const tagSelection = selection === "always" ? undefined : selection;

    return hasAccessor ? { ...admitted, isSettable, isNullable, isReadonly, tagSelection } : undefined;
};

const throwsNoteFor = (selection: TagSelection | undefined): string | undefined =>
    selection === undefined ? undefined : `When \`${toCamelIdentifier(selection.tagName)}\` selects another member.`;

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
        throws: throwsNoteFor(admitted.tagSelection),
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

    const { field, jsName, isSettable, isNullable, isReadonly, tagSelection } = admitted;
    const doc = renderJsDoc(field.doc, undefined, {
        ...annotationSpec(context.docLinks, field.annotations),
        throws: throwsNoteFor(tagSelection),
    });
    const target: StructArrayTarget = { field, jsName, slot: slot.slot, siblingFields: owner.fields };
    const arrayAccessor =
        renderInlineArrayAccessor(context, target, isSettable) ??
        renderStructArrayAccessor(context, target, isSettable) ??
        renderCountedArrayAccessor(context, target);

    if (arrayAccessor !== undefined) {
        return `${doc}${arrayAccessor}`;
    }

    const isConst = isConstRecordPosition(context, { ...field, transferOwnership: "none" });
    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, field.type, "none", {
            isInline: isInlineField(context, field),
            isReceived: true,
            isConst,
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
        isConst,
        tagSelection,
    };

    const blocks: string[] = [getterBlock(accessorOptions)];

    if (admitted.isSettable) {
        blocks.push(setterBlock(accessorOptions));
    }

    return `${doc}${blocks.join("\n\n")}`;
};

/**
 * The name of a field's accessor when it reads a record the owner embeds by value, or an array of them, as views of
 * the owner's memory, which are read-only whenever the owner is.
 */
const findEmbeddedRecordName = (
    context: ModuleContext,
    slot: RecordFieldSlot,
    claimedNames: Set<string>,
    owner: FieldOwner,
): string | undefined => {
    const admitted = admitAccessibleField(context, slot, claimedNames, owner);

    if (admitted === undefined) {
        return undefined;
    }

    const { field, jsName } = admitted;
    const inlineArray = resolveInlineArray(context, { field, jsName, slot: slot.slot, siblingFields: owner.fields });
    const isEmbedded = inlineArray === undefined ? isInlineField(context, field) : field.readable;
    const element = inlineArray === undefined ? field.type : inlineArray.element;

    return isEmbedded && underlyingType(context.library, element)?.kind === "record" ? jsName : undefined;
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

const COUNT_FIELD_NAME = /^(?:n_|num_?)(?<counted>.+)$/u;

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

const countedArrayStatement = (context: ModuleContext, shape: CountedArrayShape): string => {
    context.addRuntimeInternalImport("readCountedArray");

    const args = [shape.offset, shape.lengthOffset, shape.elementSize].map(String).join(", ");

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

/**
 * An array of values that the record points to, with the element count another of its fields stores, such as a
 * `GObject.SignalQuery`'s `param_types`. It is only read, since the array may be memory its library keeps.
 */
const resolveCountedArray = (context: ModuleContext, target: StructArrayTarget): CountedArrayResolution | undefined => {
    const { field, slot, siblingFields } = target;
    const type =
        field.type === undefined || slot.bitWidth !== undefined || !field.readable
            ? undefined
            : context.library.typeFor(field.type);

    if (type?.kind !== "carray" || !isInlineArrayElement(context, type.element, type.elementCType)) {
        return undefined;
    }

    const lengthOffset = arrayLengthOffset(context, type, siblingFields);
    const stride = inlineArrayStride(context, type);

    return lengthOffset === undefined || stride === 0
        ? undefined
        : { element: type.element, lengthOffset, stride, isTypedByteArray: isByteSequence(context.library, type) };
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

const renderCountedArrayAccessor = (context: ModuleContext, target: StructArrayTarget): string | undefined => {
    const resolution = resolveCountedArray(context, target);

    if (resolution === undefined) {
        return undefined;
    }

    const { field, jsName, slot } = target;
    const { element, lengthOffset, stride, isTypedByteArray } = resolution;
    const readType = renderTsType(context, field.type, false);
    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, element, "none", { isInline: true, isReceived: true }),
    );
    const value = wrapReturnValue(context, {
        ref: element,
        isNullable: false,
        valueExpression: `${fieldReader(context)}(__array, ${descriptor}, __index * ${String(stride)})`,
    });
    context.addRuntimeInternalImport("getHandle");

    const body = [
        countedArrayStatement(context, { offset: slot.byteOffset, lengthOffset, elementSize: stride }),
        `const __result: ${readType} = ${isTypedByteArray ? "new Uint8Array(__length)" : "[]"};`,
        "for (let __index = 0; __index < __length; __index++) {",
        indent(`__result[__index] = ${value};`, 1),
        "}",
        "return __result;",
    ].join("\n");

    return renderBlock(`get ${jsName}(): ${readType}`, body);
};

/** Throws unless the union's tag, which lies at offset 0 as every member of a union does, selects the member. */
const tagCheckStatement = (context: ModuleContext, jsName: string, selection: TagSelection): string => {
    const tagName = toCamelIdentifier(selection.tagName);
    const descriptor = context.hoistDescriptor(
        renderDescriptor(context, selection.tagType, "none", { isReceived: true }),
    );
    const tag = `${fieldReader(context)}(getHandle(this), ${descriptor}, 0) as number`;
    const message = sourceStringLiteral(`Cannot read ${jsName} while ${tagName} selects another member`);

    return renderBlock(
        `if (![${selection.values.join(", ")}].includes(${tag}))`,
        `throw new globalThis.Error(${message});`,
    );
};

const getterBlock = (options: AccessorOptions): string => {
    const { context, jsName, readType, descriptor, slot, fieldType, isNullable, isReadonly, isConst, tagSelection } =
        options;
    const read = fieldReader(context);
    context.addRuntimeInternalImport("getHandle");

    if (slot.bitWidth === undefined) {
        const valueExpression = `${read}(getHandle(this), ${descriptor}, ${String(slot.byteOffset)})`;

        const wrapped = wrapReturnValue(context, {
            ref: fieldType,
            isNullable,
            isReadonly,
            isConst,
            valueExpression,
        });

        const check = tagSelection === undefined ? [] : [tagCheckStatement(context, jsName, tagSelection)];
        const body = [...check, `return ${wrapped};`].join("\n");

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
    findEmbeddedRecordName,
    isBookkeepingField,
    isEmbeddedPointerRecordField,
    isEmittableField,
    isInlineField,
    isNullableField,
    isPublicField,
    isStorableField,
    isVisibleField,
    emitFieldWrite,
    recordFieldOwner,
    resolveRecordFieldEntry,
    renderRecordFieldAccessor,
};
