import { sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import { type GirRecord, isBoxedRecord, isGErrorRecord } from "../../gir/record.js";
import type { ModuleContext } from "../../writer/context.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { indentMembers, privateName } from "../../writer/emit.js";
import { type Callables, dedupeCallables, generateBindings, renderPlainTypeMembers } from "./callables.js";
import { isBorrowedMiniObject, recordExpression } from "../../analysis/descriptor-render.js";
import { isAdmittedRecord } from "../../analysis/record-admission.js";
import { getDoc } from "./doc-spec.js";
import { declareFoldedClass } from "./folded.js";
import { renderSourceGtype } from "./gtype-binding.js";
import {
    delegatedRecordConstructor,
    type RecordConstructor,
    renderRecordConstructor,
    renderRecordConstructorPropsInterface,
} from "./record-constructor.js";
import { findEmbeddedRecordName, recordFieldOwner, renderRecordFieldAccessor } from "./record-field-accessor.js";
import { computeRecordFieldSlots, recordInlineSize } from "./record-layout.js";
import { appendWrapperClassRegistration } from "./registration.js";
import { isConstructibleRecord } from "./value-marshalable.js";

type FoldedRecordOptions = {
    record: GirRecord;
    className: string;
    doc: string;
    modifier: string;
    heritage: string;
    body: string;
    gtypeExpr: string;
    recordConstructor: RecordConstructor;
};

/** The getter that names a `GLib.Error` in messages and stack traces, as `name` does for other JavaScript errors. */
const ERROR_NAME_GETTER =
    '/** Always `"GLib.Error"`, the name that messages and stack traces give the error. */\n' +
    'get name(): string {\n    return "GLib.Error";\n}';

const isTypeInstanceRecord = (context: ModuleContext, record: GirRecord): boolean =>
    context.namespace.name === "GObject" && record.name === "TypeInstance";

const recordHeritage = (context: ModuleContext, isErrorSubclass: boolean): string => {
    if (!isErrorSubclass) {
        return "";
    }

    const base = context.hoistBaseRef("globalThis.Error");

    return ` extends ${base}`;
};

const recordModifier = (context: ModuleContext, record: GirRecord, isConstructible: boolean): string =>
    isConstructible || delegatedRecordConstructor(context, context.namespace.name, record) !== undefined
        ? ""
        : "abstract ";

/**
 * The descriptor a boxed record's class registers, so a value converted from a `GValue` carries the record's size, and
 * a signal handler borrows the record where a callback would.
 */
const registeredDescriptor = (context: ModuleContext, record: GirRecord): string | undefined => {
    if (!isBoxedRecord(record) || recordInlineSize(context, record) === undefined) {
        return undefined;
    }

    context.addRuntimeInternalImport("t");
    const resolved = { kind: "record", namespace: context.namespace, value: record } as const;

    return recordExpression(context, resolved, "borrowed", {
        isWritableWhenUnique: isBorrowedMiniObject(context, resolved, "callback"),
    });
};

const declareFoldedRecord = (context: ModuleContext, options: FoldedRecordOptions): void => {
    const { record, className, doc, modifier, heritage, body, gtypeExpr, recordConstructor } = options;
    const localName = privateName(className);

    appendWrapperClassRegistration(context, {
        className: localName,
        gtypeExpr,
        descriptor: registeredDescriptor(context, record),
    });

    declareFoldedClass({
        context,
        className,
        doc,
        owner: record.name,
        localDeclaration: `${modifier}class ${localName}${heritage} {\n${body}\n}`,
        registrations: context.takeRegistrations(),
        hasInstanceInterface: true,
        constructorDoc: modifier === "" ? recordConstructor.doc : undefined,
        constructorParameters: recordConstructor.parameters,
    });
};

const generateRecord = (context: ModuleContext, record: GirRecord): void => {
    if (!isEmittableEntity(record) || !isAdmittedRecord(context.library, record)) {
        return;
    }

    const className = sanitizeTypeIdentifier(record.name);
    const isErrorSubclass = isGErrorRecord(context.namespace.name, record);

    const callables: Callables = {
        constructors: dedupeCallables(record.constructors),
        functions: dedupeCallables(record.functions),
        methods: dedupeCallables(record.methods),
    };

    generateBindings(context, callables);
    const { members, embedded, recordConstructor } = renderRecordMembers(context, record, className, callables);
    const body = indentMembers(members);
    const heritage = recordHeritage(context, isErrorSubclass);
    const doc = getDoc(context.docLinks, record);
    const isConstructible = isConstructibleRecord(context, context.namespace.name, record);
    const modifier = recordModifier(context, record, isConstructible);
    const gtypeExpr = renderSourceGtype(context, record);

    if (gtypeExpr === undefined) {
        context.declare({
            name: className,
            code:
                `${doc}export ${modifier}class ${className}${heritage} {\n${body}\n}\n\n` +
                `export type { ${className} as ${privateName(className)} };`,
            owner: record.name,
        });
    } else {
        declareFoldedRecord(context, {
            record,
            className,
            doc,
            modifier,
            heritage,
            body,
            gtypeExpr,
            recordConstructor,
        });
    }

    if (embedded.length > 0) {
        context.addRuntimeInternalImport("embeddedRecords");
        context.declare({
            name: className,
            code: `export interface ${className} {\n    readonly [embeddedRecords]?: ${embedded.join(" | ")};\n}`,
        });
    }

    if (isConstructible) {
        context.declare({
            name: `${className}ConstructorProps`,
            code: renderRecordConstructorPropsInterface(context, record, className),
        });
    }
};

const renderRecordMembers = (
    context: ModuleContext,
    record: GirRecord,
    className: string,
    callables: Callables,
): { members: string[]; embedded: string[]; recordConstructor: RecordConstructor } => {
    const isErrorSubclass = isGErrorRecord(context.namespace.name, record);

    const { members, claimedNames } = renderPlainTypeMembers({
        context,
        className,
        callables,
        hasGtype: record.glibGetType !== undefined,
    });

    const recordConstructor = renderRecordConstructor(context, { record, className, callables, isErrorSubclass });
    members.unshift(`${recordConstructor.doc}${recordConstructor.member}`);

    if (isTypeInstanceRecord(context, record)) {
        members.unshift("declare private __typeInstance: void;");
    }

    const { slots } = computeRecordFieldSlots(context, record.fields, record.isUnion);
    const owner = recordFieldOwner(context, record);
    const embedded: string[] = [];

    for (const slot of slots) {
        const block = renderRecordFieldAccessor(context, slot, claimedNames, owner);
        const accessor = findEmbeddedRecordName(context, slot, claimedNames, owner);

        if (block !== undefined) {
            members.push(block);
        }

        if (accessor !== undefined) {
            embedded.push(sourceStringLiteral(accessor));
        }
    }

    if (isErrorSubclass) {
        members.push(ERROR_NAME_GETTER);
    }

    return { members, embedded, recordConstructor };
};

export { ERROR_NAME_GETTER, generateRecord };
