import type { GirField } from "../../gir/field.js";
import type { GirFunction } from "../../gir/function.js";
import type { PrimitiveCategory } from "../../gir/primitives.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { type GirRecord, isBoxedRecord } from "../../gir/record.js";
import { cTypePointerDepth } from "../../analysis/type-shape.js";

type ValueMarshalContext = Pick<ModuleContext, "library">;
type Scope = { context: ValueMarshalContext; seen: Set<string>; requiresWritableFields: boolean };

const POINTER_CATEGORIES: Set<PrimitiveCategory> = new Set<PrimitiveCategory>(["string", "pointer", "gtype"]);

const recordKey = (namespaceName: string, record: GirRecord): string => `${namespaceName}.${record.name}`;

const hasOwnCopySemantics = (record: GirRecord): boolean =>
    isBoxedRecord(record) || (record.copyFunc !== undefined && record.freeFunc !== undefined);

const isOpaqueRecord = (record: GirRecord): boolean => record.opaque || record.disguised;

const isValueSafeArray = (scope: Scope, type: Extract<GirType, { kind: "carray" }>): boolean =>
    type.fixedSize !== undefined &&
    type.arrayCType?.endsWith("*") !== true &&
    isValueSafeRef(scope, type.element, type.elementCType);

const isValueSafeAlias = (scope: Scope, type: Extract<GirType, { kind: "alias" }>): boolean =>
    isValueSafeRef(scope, type.value.target, type.value.targetCType);

function isValueSafeType(scope: Scope, type: GirType): boolean {
    switch (type.kind) {
        case "primitive": {
            return !POINTER_CATEGORIES.has(type.category);
        }
        case "enum": {
            return true;
        }
        case "record": {
            return isValueSafeRecord(scope, type.namespace.name, type.value);
        }
        case "carray": {
            return isValueSafeArray(scope, type);
        }
        case "alias": {
            return isValueSafeAlias(scope, type);
        }
        case "callback":
        case "class":
        case "hashtable":
        case "interface":
        case "list":
        case "varargs": {
            return false;
        }
    }
}

function isValueSafeRef(scope: Scope, ref: TypeId | undefined, cType: string | undefined): boolean {
    if (ref === undefined || cTypePointerDepth(cType) > 0) {
        return false;
    }

    const type = scope.context.library.typeFor(ref);

    return type !== undefined && isValueSafeType(scope, type);
}

const isValueSafeField = (scope: Scope, field: GirField): boolean =>
    field.inlineMembers?.every((member) => isValueSafeField(scope, member)) ??
    ((!scope.requiresWritableFields || (field.introspectable && !field.private && field.writable)) &&
        isValueSafeRef(scope, field.type, field.cType));

function isValueSafeRecord(scope: Scope, namespaceName: string, record: GirRecord): boolean {
    const key = recordKey(namespaceName, record);

    if (scope.seen.has(key) || record.fields.length === 0) {
        return false;
    }

    scope.seen.add(key);
    const isSafe = record.fields.every((field) => isValueSafeField(scope, field));
    scope.seen.delete(key);

    return isSafe;
}

const isValueMarshalable = (context: ValueMarshalContext, namespaceName: string, record: GirRecord): boolean =>
    isValueSafeRecord({ context, seen: new Set<string>(), requiresWritableFields: false }, namespaceName, record);

/** Whether every bit pattern of a field is a value of its type, so that reading the field follows no pointer. */
const holdsOnlyValues = (context: ValueMarshalContext, field: GirField): boolean =>
    isValueSafeField({ context, seen: new Set<string>(), requiresWritableFields: false }, field);

const isFieldInitializable = (context: ValueMarshalContext, namespaceName: string, record: GirRecord): boolean =>
    isValueSafeRecord({ context, seen: new Set<string>(), requiresWritableFields: true }, namespaceName, record);

const hasBoxedZeroInitialization = (namespaceName: string, record: GirRecord): boolean =>
    namespaceName === "GObject" && record.name === "Value" && isBoxedRecord(record);

const defaultRecordConstructor = (
    context: ValueMarshalContext,
    namespaceName: string,
    record: GirRecord,
): GirFunction | undefined =>
    record.constructors.find((constructor) => {
        const result = constructor.returnValue;
        const name = result.type === undefined ? undefined : context.library.nameFor(result.type);

        return (
            constructor.name === "new" &&
            constructor.introspectable &&
            constructor.cIdentifier !== undefined &&
            constructor.movedTo === undefined &&
            constructor.shadowedBy === undefined &&
            !constructor.throws &&
            constructor.parameters.length === 0 &&
            result.transferOwnership === "full" &&
            !result.nullable &&
            !result.skip &&
            name?.namespaceName === namespaceName &&
            name.typeName === record.name
        );
    });

const isRefCountedRecord = (record: GirRecord): boolean =>
    [...record.methods, ...record.functions].some((callable) => callable.name === "ref");

/**
 * Whether `new` can allocate the record zero-filled, as GJS (`gi/boxed.cpp`) allocates a struct, not a union, that has
 * no constructor, when the struct holds no pointer: a zero-filled struct then has no `NULL` pointer for a method to
 * follow and nothing in which to keep memory that JavaScript owns. A record with its own copy semantics or a reference
 * count has its memory managed by its library.
 */
const isZeroFillable = (context: ValueMarshalContext, namespaceName: string, record: GirRecord): boolean =>
    !record.isUnion &&
    !hasOwnCopySemantics(record) &&
    !isRefCountedRecord(record) &&
    isValueMarshalable(context, namespaceName, record);

const isConstructibleRecord = (context: ValueMarshalContext, namespaceName: string, record: GirRecord): boolean =>
    !isOpaqueRecord(record) &&
    (isFieldInitializable(context, namespaceName, record) ||
        isZeroFillable(context, namespaceName, record) ||
        hasBoxedZeroInitialization(namespaceName, record) ||
        (hasOwnCopySemantics(record) && defaultRecordConstructor(context, namespaceName, record) !== undefined));

export {
    defaultRecordConstructor,
    hasBoxedZeroInitialization,
    hasOwnCopySemantics,
    holdsOnlyValues,
    isConstructibleRecord,
    isValueMarshalable,
};
