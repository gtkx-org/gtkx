import type { ParseContext } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { CONSTRUCTOR_METHODS } from "./constructor-methods.js";
import { collectFields, type GirField } from "./field.js";
import { EXTERNAL_RECORD_FREE_FUNCTIONS } from "./external-namespaces.js";
import { functionFromNode, type GirFunction, methodAsConstructor, methodFromNode } from "./function.js";
import { attr, getChildren, GIR_CONSTRUCTOR_TAG, isAttrTrue, type RawNode } from "./parse.js";

type GirRecord = {
    isVtable: boolean;
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cType: string | undefined;
    glibTypeName: string | undefined;
    glibGetType: string | undefined;
    copyFunc: string | undefined;
    freeFunc: string | undefined;
    disguised: boolean;
    opaque: boolean;
    pointer: boolean;
    introspectable: boolean;
    fields: GirField[];
    methods: GirFunction[];
    constructors: GirFunction[];
    functions: GirFunction[];
    isUnion: boolean;
};

/**
 * Whether a method releases the record it is called on with everything the record owns, as `gst_rtsp_transport_free`
 * does. A record without a GType whose GIR names no free function is released through it.
 */
const isFreeMethod = (method: GirFunction): boolean =>
    method.name === "free" && method.introspectable && method.parameters.length === 0;

const recordFromNode = (node: RawNode, isVtable: boolean, isUnion: boolean, context: ParseContext): GirRecord => {
    const cType = attr(node, "c:type");
    const name = attr(node, "name") ?? attr(node, "glib:name") ?? "";
    const glibGetType = attr(node, "glib:get-type");
    const declaredMethods = getChildren(node, "method").map((method) => methodFromNode(method, name, context));
    const freeFunc =
        attr(node, "free-function") ??
        EXTERNAL_RECORD_FREE_FUNCTIONS.get(cType ?? "") ??
        (glibGetType === undefined ? declaredMethods.find(isFreeMethod)?.cIdentifier : undefined);
    const methods = declaredMethods.filter((method) => freeFunc === undefined || method.cIdentifier !== freeFunc);
    const fields = collectFields(node, context, cType);

    if (attr(node, "c:type") === "GString") {
        for (const field of fields) {
            field.writable = false;
        }
    }

    return {
        isVtable,
        ...documentedFromNode(node),
        name,
        cType,
        glibTypeName: attr(node, "glib:type-name"),
        glibGetType,
        copyFunc: attr(node, "copy-function"),
        freeFunc,
        disguised: isAttrTrue(node, "disguised"),
        opaque: isAttrTrue(node, "opaque"),
        pointer: isAttrTrue(node, "pointer"),
        introspectable: isAttrTrue(node, "introspectable", true),
        fields,
        methods,
        constructors: [
            ...getChildren(node, GIR_CONSTRUCTOR_TAG).map((ctor) => functionFromNode(ctor, context)),
            ...methods.filter((method) => CONSTRUCTOR_METHODS.has(method.cIdentifier ?? "")).map(methodAsConstructor),
        ],
        functions: getChildren(node, "function").map((fn) => functionFromNode(fn, context)),
        isUnion,
    };
};

const isVtableRecord = (node: RawNode): boolean => attr(node, "glib:is-gtype-struct-for") !== undefined;

const INTERN_GTYPE = "intern";

const isInternRecord = (record: GirRecord): boolean => record.glibGetType === INTERN_GTYPE;

const isBoxedRecord = (record: GirRecord): record is GirRecord & { glibGetType: string } =>
    record.glibGetType !== undefined && !isInternRecord(record);

const isRefCountedRecord = (record: GirRecord): boolean => record.methods.some((method) => method.name === "ref");

/** Whether a record is GLib's `GError`, which GTKX binds as a JavaScript `Error`. */
const isGErrorRecord = (namespaceName: string, record: GirRecord): boolean =>
    namespaceName === "GLib" && record.glibGetType === "g_error_get_type";

/**
 * The name a plain record's values carry, by which a parameter of another record refuses them: its C type, or its
 * qualified name when GIR gives none.
 */
const plainRecordTypeName = (namespaceName: string, record: GirRecord): string =>
    record.cType ?? `${namespaceName}.${record.name}`;

export {
    recordFromNode,
    isVtableRecord,
    isBoxedRecord,
    plainRecordTypeName,
    isGErrorRecord,
    isInternRecord,
    isRefCountedRecord,
    type GirRecord,
};
