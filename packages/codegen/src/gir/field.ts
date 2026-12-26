import type { ParseContext, TypeId } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { HIDDEN_FIELDS } from "./hidden-symbols.js";
import { attr, getChild, getOrderedChildren, intAttr, isAttrTrue, type RawNode } from "./parse.js";
import { typeCTypeFromNode, typeRefFromNode } from "./type-ref.js";

type GirField = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    type: TypeId | undefined;
    cType: string | undefined;
    readable: boolean;
    writable: boolean;
    private: boolean;
    introspectable: boolean;
    bits: number | undefined;
    inlineMembers: GirField[] | undefined;
    isInlineUnion: boolean;
};

const fieldType = (node: RawNode, context: ParseContext, owner: string | undefined): TypeId | undefined => {
    const callback = getChild(node, "callback");

    return callback === undefined || owner === undefined
        ? typeRefFromNode(node, context)
        : context.addAnonymousCallback(callback, `${owner}.${attr(node, "name") ?? ""}`);
};

const fieldFromNode = (node: RawNode, context: ParseContext, owner: string | undefined): GirField => ({
    ...documentedFromNode(node),
    type: fieldType(node, context, owner),
    cType: typeCTypeFromNode(node),
    readable: isAttrTrue(node, "readable", true),
    writable: isAttrTrue(node, "writable", false),
    private: isAttrTrue(node, "private", false),
    introspectable:
        isAttrTrue(node, "introspectable", true) && !HIDDEN_FIELDS.has(`${owner ?? ""}.${attr(node, "name") ?? ""}`),
    bits: intAttr(node, "bits"),
    inlineMembers: undefined,
    isInlineUnion: false,
});

const anonymousMemberFromNode = (node: RawNode, isUnion: boolean, context: ParseContext): GirField => ({
    ...documentedFromNode(node),
    type: undefined,
    cType: undefined,
    readable: false,
    writable: false,
    private: true,
    introspectable: false,
    bits: undefined,
    inlineMembers: collectFields(node, context, undefined),
    isInlineUnion: isUnion,
});

/**
 * Parses the fields of a record or union. `owner`, the record's C type, identifies the parameters of its callback fields in
 * the override tables.
 */
const collectFields = (node: RawNode, context: ParseContext, owner: string | undefined): GirField[] =>
    getOrderedChildren(node, ["field", "union", "record"]).map(({ tag, node: child }) =>
        tag === "field"
            ? fieldFromNode(child, context, owner)
            : anonymousMemberFromNode(child, tag === "union", context),
    );

export { collectFields, type GirField };
