import { escapeIdentifierStart } from "@gtkx/utils";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { HIDDEN_SYMBOLS } from "./hidden-symbols.js";
import { attr, getChildren, isAttrTrue, type RawNode } from "./parse.js";

type EnumMember = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    value: string;
    cIdentifier: string | undefined;
};

type EnumKind = "enumeration" | "bitfield";

type GirEnum = {
    kind: EnumKind;
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cType: string | undefined;
    glibTypeName: string | undefined;
    glibGetType: string | undefined;
    errorDomain: string | undefined;
    introspectable: boolean;
    members: EnumMember[];
    hiddenMembers: EnumMember[];
};

const enumMemberFromNode = (node: RawNode): EnumMember => ({
    ...documentedFromNode(node),
    value: attr(node, "value") ?? "0",
    cIdentifier: attr(node, "c:identifier"),
});

const isHiddenMember = ({ cIdentifier }: EnumMember): boolean =>
    cIdentifier !== undefined && HIDDEN_SYMBOLS.has(cIdentifier);

const enumFromNode = (node: RawNode, kind: EnumKind): GirEnum => {
    const members = getChildren(node, "member").map(enumMemberFromNode);

    return {
        kind,
        ...documentedFromNode(node),
        cType: attr(node, "c:type"),
        glibTypeName: attr(node, "glib:type-name"),
        glibGetType: attr(node, "glib:get-type"),
        errorDomain: attr(node, "glib:error-domain"),
        introspectable: isAttrTrue(node, "introspectable", true),
        members: members.filter((member) => !isHiddenMember(member)),
        hiddenMembers: members.filter(isHiddenMember),
    };
};

const enumMemberKey = (name: string): string => escapeIdentifierStart(name.toUpperCase().replaceAll("-", "_"));

export { enumFromNode, enumMemberKey, type EnumMember, type GirEnum };
