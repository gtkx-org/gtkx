import { escapeIdentifierStart } from "@gtkx/utils";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { HIDDEN_SYMBOLS } from "./hidden-symbols.js";
import { attr, getChildren, isAttrTrue, isNumericLiteral, type RawNode } from "./parse.js";

type EnumMember = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    value: string | undefined;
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

const isMiscounted = (value: string, index: number, kind: EnumKind): boolean => {
    if (!isNumericLiteral(value)) {
        return true;
    }

    const count = kind === "bitfield" ? Math.log2(Number(value)) : Number(value);

    return Number.isInteger(count) && count >= 0 && count < index;
};

const enumMemberFromNode = (node: RawNode, index: number, kind: EnumKind, isVala: boolean): EnumMember => {
    const value = attr(node, "value") ?? "0";

    return {
        ...documentedFromNode(node),
        value: isVala && isMiscounted(value, index, kind) ? undefined : value,
        cIdentifier: attr(node, "c:identifier"),
    };
};

const isHiddenMember = ({ cIdentifier }: EnumMember): boolean =>
    cIdentifier !== undefined && HIDDEN_SYMBOLS.has(cIdentifier);

const enumFromNode = (node: RawNode, kind: EnumKind, isVala: boolean): GirEnum => {
    const members = getChildren(node, "member").map((member, index) => enumMemberFromNode(member, index, kind, isVala));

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

const hasSignedValues = ({ kind, members }: GirEnum): boolean =>
    members.some(({ value }) => (value === undefined ? kind === "enumeration" : value.startsWith("-")));

export { enumFromNode, enumMemberKey, hasSignedValues, type EnumMember, type GirEnum };
