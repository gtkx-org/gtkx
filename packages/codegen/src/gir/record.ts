import type { ParseContext } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { collectFields, type GirField } from "./field.js";
import { EXTERNAL_RECORD_FREE_FUNCTIONS } from "./external-namespaces.js";
import { functionFromNode, type GirFunction, methodFromNode } from "./function.js";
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
    introspectable: boolean;
    fields: GirField[];
    methods: GirFunction[];
    constructors: GirFunction[];
    functions: GirFunction[];
    isUnion: boolean;
};

const recordFromNode = (node: RawNode, isVtable: boolean, isUnion: boolean, context: ParseContext): GirRecord => {
    const cType = attr(node, "c:type");
    const name = attr(node, "name") ?? attr(node, "glib:name") ?? "";
    const freeFunc = attr(node, "free-function") ?? EXTERNAL_RECORD_FREE_FUNCTIONS.get(cType ?? "");
    const methods = getChildren(node, "method")
        .map((method) => methodFromNode(method, name, context))
        .filter((method) => freeFunc === undefined || method.cIdentifier !== freeFunc);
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
        glibGetType: attr(node, "glib:get-type"),
        copyFunc: attr(node, "copy-function"),
        freeFunc,
        disguised: isAttrTrue(node, "disguised"),
        opaque: isAttrTrue(node, "opaque"),
        introspectable: isAttrTrue(node, "introspectable", true),
        fields,
        methods,
        constructors: getChildren(node, GIR_CONSTRUCTOR_TAG).map((ctor) => functionFromNode(ctor, context)),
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

export {
    recordFromNode,
    isVtableRecord,
    isBoxedRecord,
    isGErrorRecord,
    isInternRecord,
    isRefCountedRecord,
    type GirRecord,
};
