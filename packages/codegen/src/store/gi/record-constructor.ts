import { sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GirField } from "../../gir/field.js";
import type { GirFunction } from "../../gir/function.js";
import { type GirRecord, isBoxedRecord, plainRecordTypeName } from "../../gir/record.js";
import type { TypeId } from "../../gir/type-id.js";
import type { ModuleContext } from "../../writer/context.js";
import { renderDescriptor } from "../../analysis/descriptor-render.js";
import { inputParameters, parameterIdentifier } from "../../analysis/param-structure.js";
import { renderParameterTsType } from "../../analysis/ts-type.js";
import { renderJsDoc } from "../../writer/doc.js";
import { renderBlock, renderBracedOrEmpty } from "../../writer/emit.js";
import { callableNote, callableSpec } from "./callable-doc.js";
import {
    constructorMemberName,
    dedupeCallables,
    getEmittableCIdentifier,
    isEmittableCallable,
    matchStaticFinishFunction,
} from "./callables.js";
import { constructorPropsRef, renderConstructorPropsDoc, renderPropsConstructorDoc } from "./constructor-props.js";
import { getDoc } from "./doc-spec.js";
import { nativeBindingName } from "./function.js";
import { renderMethodSignature, returnedOutParameters } from "./method.js";
import {
    emitFieldWrite,
    type FieldOwner,
    isBookkeepingField,
    isEmbeddedPointerRecordField,
    isEmittableField,
    isInlineField,
    isNullableField,
    isPublicField,
    isStorableField,
    isVisibleField,
    recordFieldOwner,
} from "./record-field-accessor.js";
import { computeRecordFieldSlots, type RecordFieldSlot } from "./record-layout.js";
import {
    defaultRecordConstructor,
    hasBoxedZeroInitialization,
    hasOwnCopySemantics,
    isConstructibleRecord,
    isValueMarshalable,
} from "./value-marshalable.js";

type WritableFieldSlot = RecordFieldSlot & { field: GirField & { type: TypeId } };

type RecordConstructorSpec = {
    record: GirRecord;
    className: string;
    isErrorSubclass: boolean;
};

/**
 * A record's constructor member, and the JSDoc that the record's exported constant repeats. A constructor whose JSDoc
 * documents its parameters gives them too, for the constant's construct signature to declare by name.
 */
type RecordConstructor = { doc: string; member: string; parameters?: string };

const isWritableFieldSlot = (
    context: ModuleContext,
    owner: FieldOwner,
    entry: RecordFieldSlot,
): entry is WritableFieldSlot =>
    entry.field.writable &&
    isEmittableField(context, entry.field) &&
    !isEmbeddedPointerRecordField(context, entry.field) &&
    !isBookkeepingField(context, owner, entry.field) &&
    isStorableField(context, entry.field);

const renderRecordConstructorProp = (
    context: ModuleContext,
    owner: FieldOwner,
    entry: RecordFieldSlot,
): string | undefined => {
    const { field } = entry;

    if (!field.writable || !isVisibleField(field)) {
        return undefined;
    }

    const name = toCamelIdentifier(field.name);

    if (!isPublicField(context, field)) {
        return `${name}?: never;`;
    }

    if (!isWritableFieldSlot(context, owner, entry)) {
        return undefined;
    }

    const type = renderParameterTsType(context, field.type, {
        isNullable: isNullableField(context, owner, field),
        isValueWidened: false,
        canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
    });

    return `${getDoc(context.docLinks, field)}${name}?: ${type};`;
};

const renderRecordConstructorPropsInterface = (
    context: ModuleContext,
    record: GirRecord,
    className: string,
): string => {
    const head = `export interface ${className}ConstructorProps`;
    const { slots } = computeRecordFieldSlots(context, record.fields, record.isUnion);
    const owner = recordFieldOwner(context, record);
    const lines = slots
        .map((entry) => renderRecordConstructorProp(context, owner, entry))
        .filter((line) => line !== undefined);

    return `${renderConstructorPropsDoc(context, className, "fields")}${renderBracedOrEmpty(head, lines.join("\n"))}`;
};

const returnsRecord = (
    context: ModuleContext,
    namespaceName: string,
    record: GirRecord,
    callable: GirFunction,
): boolean => {
    const ref = callable.returnValue.type;
    const name = ref === undefined ? undefined : context.library.nameFor(ref);

    return name?.namespaceName === namespaceName && name.typeName === record.name;
};

const renderStaticCall = (context: ModuleContext, callable: GirFunction, name: string): string => {
    const args = inputParameters(context.library, callable).map(({ parameter, index }) =>
        parameterIdentifier(parameter, index),
    );

    return `${name}(${args.join(", ")})`;
};

const isDelegableConstructor = (
    context: ModuleContext,
    namespaceName: string,
    record: GirRecord,
    callable: GirFunction,
): boolean =>
    constructorMemberName(callable.name) === "new" &&
    isEmittableCallable(context, callable) &&
    returnsRecord(context, namespaceName, record, callable) &&
    returnedOutParameters(context, callable).length === 0 &&
    matchStaticFinishFunction(context, callable, [...record.constructors, ...record.functions]) === undefined;

/**
 * The `new` constructor that `new Record(...)` delegates to, following GJS (`gi/boxed.cpp`): a boxed record
 * that GTKX cannot build itself calls its zero-argument constructor when it has one, and otherwise its `new`
 * constructor with the given arguments unless it can be allocated directly.
 */
const delegatedRecordConstructor = (
    context: ModuleContext,
    namespaceName: string,
    record: GirRecord,
): GirFunction | undefined => {
    if (isConstructibleRecord(context, namespaceName, record) || !hasOwnCopySemantics(record)) {
        return undefined;
    }

    const constructors = dedupeCallables(record.constructors).filter((callable) => callable.introspectable);
    const candidate =
        constructors.find((callable) => callable.parameters.length === 0) ??
        (isValueMarshalable(context, namespaceName, record)
            ? undefined
            : constructors.find((callable) => callable.name === "new"));

    return candidate !== undefined && isDelegableConstructor(context, namespaceName, record, candidate)
        ? candidate
        : undefined;
};

const renderDelegatingConstructor = (
    context: ModuleContext,
    spec: RecordConstructorSpec,
    callable: GirFunction,
): RecordConstructor => {
    const parameters = renderMethodSignature(context, callable);
    const header = `constructor(${parameters})`;
    const call = `${spec.className}.${renderStaticCall(context, callable, "new")}`;
    const superCall = spec.isErrorSubclass ? ["super();"] : [];
    const qualified = `${context.namespace.name}.${spec.className}`;
    const nullMessage = sourceStringLiteral(`Cannot construct ${qualified}: ${qualified}.new returned null.`);
    const statements = callable.returnValue.nullable
        ? [
              `const __instance = ${call};`,
              renderBlock("if (__instance === null)", `throw new globalThis.Error(${nullMessage});`),
              "return __instance;",
          ]
        : [`return ${call};`];

    const delegation = `\`new ${qualified}(...)\` calls \`${qualified}.new(...)\` with the same arguments.`;
    const note = [delegation, callableNote(context, callable, undefined)].filter((text) => text !== undefined);
    const doc = renderJsDoc(callable.doc, note.join("\n\n"), {
        ...callableSpec(context, callable, {}),
        returns: undefined,
    });

    return { doc, member: renderBlock(header, [...superCall, ...statements].join("\n")), parameters };
};

const defaultConstructorCall = (context: ModuleContext, spec: RecordConstructorSpec): string | undefined => {
    const constructor = defaultRecordConstructor(context, context.namespace.name, spec.record);
    const cIdentifier = constructor === undefined ? undefined : getEmittableCIdentifier(context, constructor);

    return cIdentifier === undefined ? undefined : `${nativeBindingName(cIdentifier)}()`;
};

const renderCreatingConstructorDoc = (context: ModuleContext, className: string): string =>
    renderJsDoc(undefined, `\`new ${context.namespace.name}.${className}()\` creates an instance.`, {
        links: context.docLinks,
    });

const renderEmptyConstructor = (
    context: ModuleContext,
    className: string,
    isErrorSubclass: boolean,
): RecordConstructor => {
    const header = `constructor(props: ${constructorPropsRef(context, className)} = {})`;
    const doc = renderCreatingConstructorDoc(context, className);

    return { doc, member: isErrorSubclass ? renderBlock(header, "super();") : `${header} {}` };
};

const renderFieldsConstructor = (
    context: ModuleContext,
    spec: RecordConstructorSpec,
    handle: string,
    writes: string[],
    hasFields = writes.length > 0,
): RecordConstructor => {
    const header = `constructor(props: ${constructorPropsRef(context, spec.className)} = {})`;
    const doc = hasFields
        ? renderPropsConstructorDoc(context, spec.className, "fields")
        : renderCreatingConstructorDoc(context, spec.className);
    const statements = [
        ...(spec.isErrorSubclass ? ["super();"] : []),
        `const __handle = ${handle};`,
        ...writes,
        "setHandle(this, __handle);",
    ];

    return { doc, member: renderBlock(header, statements.join("\n")) };
};

const renderFieldWrites = (context: ModuleContext, owner: FieldOwner, slots: RecordFieldSlot[]): string[] => {
    const statements: string[] = [];

    for (const entry of slots) {
        if (isWritableFieldSlot(context, owner, entry)) {
            statements.push(renderFieldWrite(context, entry));
        }
    }

    return statements;
};

const renderConstructedRecord = (
    context: ModuleContext,
    spec: RecordConstructorSpec,
    constructorCall: string,
    slots: RecordFieldSlot[],
): RecordConstructor => {
    context.addRuntimeInternalImport("getHandle");
    context.addRuntimeInternalImport("setHandle");

    return renderFieldsConstructor(
        context,
        spec,
        `getHandle(${constructorCall} as ${spec.className})`,
        renderFieldWrites(context, recordFieldOwner(context, spec.record), slots),
    );
};

const renderRecordConstructor = (
    context: ModuleContext,
    spec: RecordConstructorSpec,
): RecordConstructor | undefined => {
    const { record, className, isErrorSubclass } = spec;

    if (!isConstructibleRecord(context, context.namespace.name, record)) {
        const delegated = delegatedRecordConstructor(context, context.namespace.name, record);

        return delegated === undefined ? undefined : renderDelegatingConstructor(context, spec, delegated);
    }

    const { slots, size } = computeRecordFieldSlots(context, record.fields, record.isUnion);
    const constructorCall = defaultConstructorCall(context, spec);

    if (constructorCall !== undefined) {
        return renderConstructedRecord(context, spec, constructorCall, slots);
    }

    if (size === 0) {
        return renderEmptyConstructor(context, className, isErrorSubclass);
    }

    context.addRuntimeInternalImport("setHandle");

    const owner = recordFieldOwner(context, record);
    const writable = slots.filter((entry) => isWritableFieldSlot(context, owner, entry));
    const allocated = writable.filter((entry) => entry.slot.bitWidth === undefined);
    const bitfields = writable.filter((entry) => entry.slot.bitWidth !== undefined);

    return renderFieldsConstructor(
        context,
        spec,
        renderAllocation(context, record, size, allocated),
        bitfields.map((entry) => renderFieldWrite(context, entry)),
        writable.length > 0,
    );
};

/**
 * Allocates the record and writes the fields `entries` lists from the constructor's props in the same native call, or
 * allocates it alone when there are none.
 */
const renderAllocation = (
    context: ModuleContext,
    record: GirRecord,
    size: number,
    entries: WritableFieldSlot[],
): string => {
    const args = allocArgs(context, record, size).join(", ");

    if (entries.length === 0) {
        context.addRuntimeInternalImport("alloc");

        return `alloc(${args})`;
    }

    context.addRuntimeInternalImport("allocRecord");

    const fields = entries.map(
        (entry) => `{ descriptor: ${renderFieldDescriptor(context, entry)}, offset: ${String(entry.slot.byteOffset)} }`,
    );
    const values = entries.map((entry) => `props.${toCamelIdentifier(entry.field.name)}`);

    return `allocRecord(${context.hoistDescriptor(`[${fields.join(", ")}]`)}, [${values.join(", ")}], ${args})`;
};

const allocArgs = (context: ModuleContext, record: GirRecord, size: number): string[] => {
    if (hasBoxedZeroInitialization(context.namespace.name, record)) {
        return [String(size), "this.__type__"];
    }

    const recordType = isBoxedRecord(record)
        ? "this.__type__"
        : sourceStringLiteral(plainRecordTypeName(context.namespace.name, record));

    return [String(size), "undefined", "undefined", recordType];
};

const renderFieldDescriptor = (context: ModuleContext, entry: WritableFieldSlot): string =>
    context.hoistDescriptor(
        renderDescriptor(context, entry.field.type, "none", {
            isInline: isInlineField(context, entry.field),
        }),
    );

const renderFieldWrite = (context: ModuleContext, entry: WritableFieldSlot): string => {
    const descriptor = renderFieldDescriptor(context, entry);
    const name = toCamelIdentifier(entry.field.name);

    const write = emitFieldWrite(context, {
        descriptor,
        slot: entry.slot,
        targetExpr: "__handle",
        valueExpr: `props.${name}`,
    });

    return `if (props.${name} !== undefined) ${write}`;
};

export { type RecordConstructor, renderRecordConstructorPropsInterface, renderRecordConstructor };
