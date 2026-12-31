import { sanitizeTypeIdentifier } from "@gtkx/utils";
import type { ParseContext, TypeId } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { callbackFromNode, type GirCallback } from "./callback.js";
import { classFromNode, type GirClass } from "./class.js";
import { CONSTANT_TYPE_OVERRIDES } from "./constant-type-overrides.js";
import { enumFromNode, type GirEnum } from "./enum.js";
import { functionFromNode, type GirFunction, withPlainInstance } from "./function.js";
import { HIDDEN_SYMBOLS } from "./hidden-symbols.js";
import { PARAMETER_OPAQUE_HANDLE_OVERRIDES, RETURN_OPAQUE_HANDLE_OVERRIDES } from "./opaque-handle-overrides.js";
import { attr, getChildren, nameAttr, rawAttr, type RawNode } from "./parse.js";
import { type GirRecord, isVtableRecord, recordFromNode } from "./record.js";
import { splitOptionalNamespace, typeCTypeFromNode, typeRefFromNode } from "./type-ref.js";

type GirConstant = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cIdentifier: string | undefined;
    value: string;
    type: TypeId | undefined;
    cType: string | undefined;
};

type GirAlias = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cType: string | undefined;
    target: TypeId | undefined;
    targetCType: string | undefined;
};

type GirNamespace = {
    id: number;
    name: string;
    girFile: string;
    sharedLibrary: string | undefined;
    searchedTypelibs: string[] | undefined;
    cSymbolPrefixes: string[];
    includes: string[];
    classes: GirClass[];
    interfaces: GirClass[];
    records: GirRecord[];
    enums: GirEnum[];
    callbacks: GirCallback[];
    functions: GirFunction[];
    constants: GirConstant[];
    aliases: GirAlias[];
};

type NamespaceInclude = {
    name: string;
    version: string;
};

type NamespaceHeader = {
    name: string;
    girFile: string;
    sharedLibrary: string | undefined;
    cSymbolPrefixes: string[];
    includes: NamespaceInclude[];
    isVala: boolean;
    namespaceNode: RawNode;
};

/** What `valac` writes for the value of a constant that is an expression. */
const UNKNOWN_VALA_VALUE = "(null)";

const declaredNamesByNamespace: WeakMap<GirNamespace, ReadonlySet<string>> = new WeakMap();

const namespaceDirectory = (namespace: Pick<GirNamespace, "name">): string => namespace.name.toLowerCase();

const parseNamespaceHeader = ({ node, isVala }: { node: RawNode; isVala: boolean }, path: string): NamespaceHeader => {
    const includes = getChildren(node, "include").map<NamespaceInclude>((include) => ({
        name: nameAttr(include),
        version: attr(include, "version") ?? "",
    }));

    const namespaceNode = getChildren(node, "namespace")[0];

    if (namespaceNode === undefined) {
        throw new Error(`GIR file at ${path} has no <namespace> child in its <repository>`);
    }

    return {
        name: nameAttr(namespaceNode),
        girFile: path,
        sharedLibrary: attr(namespaceNode, "shared-library"),
        cSymbolPrefixes: splitPrefixes(attr(namespaceNode, "c:symbol-prefixes")),
        includes,
        isVala,
        namespaceNode,
    };
};

const createNamespaceShell = (
    header: NamespaceHeader,
    id: number,
    library: Pick<GirNamespace, "sharedLibrary" | "searchedTypelibs">,
): GirNamespace => ({
    id,
    name: header.name,
    girFile: header.girFile,
    ...library,
    cSymbolPrefixes: header.cSymbolPrefixes,
    includes: header.includes.map((include) => include.name),
    classes: [],
    interfaces: [],
    records: [],
    enums: [],
    callbacks: [],
    functions: [],
    constants: [],
    aliases: [],
});

const aliasFromNode = (node: RawNode, context: ParseContext): GirAlias => {
    const cType = attr(node, "c:type");

    return {
        ...documentedFromNode(node),
        cType,
        target: cType === "GType" ? context.addPrimitive("gtype") : typeRefFromNode(node, context),
        targetCType: typeCTypeFromNode(node),
    };
};

const opaqueHandleAliases = (namespace: string, context: ParseContext): GirAlias[] =>
    [...new Set([...RETURN_OPAQUE_HANDLE_OVERRIDES.values(), ...PARAMETER_OPAQUE_HANDLE_OVERRIDES.values()])]
        .map(splitOptionalNamespace)
        .filter(([owner]) => owner === namespace)
        .map(([, name]) =>
            aliasFromNode({ "@_name": name, type: { "@_name": "gpointer", "@_c:type": "gpointer" } }, context),
        );

const populateNamespaceBody = (shell: GirNamespace, namespaceNode: RawNode, context: ParseContext): void => {
    shell.classes = getChildren(namespaceNode, "class").map((klass) => classFromNode(klass, false, context));
    shell.interfaces = getChildren(namespaceNode, "interface").map((iface) => classFromNode(iface, true, context));
    shell.records = collectRecords(namespaceNode, context);
    shell.enums = collectEnums(namespaceNode, context);

    shell.callbacks = getChildren(namespaceNode, "callback").map((callback) =>
        callbackFromNode(callback, context, attr(callback, "c:type")),
    );

    shell.functions = getChildren(namespaceNode, "function").map((fn) =>
        functionFromNode(withPlainInstance(fn), context),
    );

    shell.constants = getChildren(namespaceNode, "constant")
        .filter(
            (constant) =>
                !HIDDEN_SYMBOLS.has(attr(constant, "c:type") ?? "") &&
                !(context.isVala && rawAttr(constant, "value") === UNKNOWN_VALA_VALUE),
        )
        .map((constant) => {
            const cIdentifier = attr(constant, "c:type");
            const typeOverride = CONSTANT_TYPE_OVERRIDES.get(cIdentifier ?? "");

            return {
                ...documentedFromNode(constant),
                cIdentifier,
                value: rawAttr(constant, "value") ?? "",
                type: typeOverride === undefined ? typeRefFromNode(constant, context) : context.findType(typeOverride),
                cType: typeCTypeFromNode(constant),
            };
        });

    shell.aliases = [
        ...getChildren(namespaceNode, "alias").map((alias) => aliasFromNode(alias, context)),
        ...opaqueHandleAliases(shell.name, context),
    ];
};

const splitPrefixes = (raw: string | undefined): string[] =>
    (raw ?? "").split(",").filter((prefix) => prefix.length > 0);

const collectRecords = (namespaceNode: RawNode, context: ParseContext): GirRecord[] => [
    ...getChildren(namespaceNode, "record").map((record) =>
        recordFromNode(record, isVtableRecord(record), false, context),
    ),
    ...getChildren(namespaceNode, "union").map((union) => recordFromNode(union, isVtableRecord(union), true, context)),
];

const collectEnums = (namespaceNode: RawNode, { isVala }: ParseContext): GirEnum[] => [
    ...getChildren(namespaceNode, "enumeration").map((enumeration) => enumFromNode(enumeration, "enumeration", isVala)),
    ...getChildren(namespaceNode, "bitfield").map((bitfield) => enumFromNode(bitfield, "bitfield", isVala)),
];

const getSharedLibrary = (namespace: GirNamespace): string | undefined => {
    if (namespace.searchedTypelibs !== undefined) {
        throw new Error(
            `Cannot bind ${namespace.name}: its GIR at ${namespace.girFile} has no shared-library attribute, and no ` +
                `typelib was found to name the library instead. Tried: ${namespace.searchedTypelibs.join(", ")}. ` +
                "Install the library's typelib, or copy the GIR into a directory listed first in `girPath` and add " +
                'shared-library="<the library\'s soname>" to its <namespace> element.',
        );
    }

    return namespace.sharedLibrary;
};

const getCallables = (namespace: GirNamespace): GirFunction[] => {
    const owners = [...namespace.classes, ...namespace.interfaces, ...namespace.records];

    return [
        ...namespace.functions,
        ...owners.flatMap((owner) => [...owner.constructors, ...owner.methods, ...owner.functions]),
    ];
};

const collectDeclaredNames = (namespace: GirNamespace): ReadonlySet<string> =>
    new Set(
        [
            ...namespace.classes,
            ...namespace.interfaces,
            ...namespace.records,
            ...namespace.enums,
            ...namespace.callbacks,
            ...namespace.aliases,
            ...namespace.constants,
        ].map((entry) => sanitizeTypeIdentifier(entry.name)),
    );

const declaredNames = (namespace: GirNamespace): ReadonlySet<string> =>
    declaredNamesByNamespace.getOrInsertComputed(namespace, collectDeclaredNames);

/** Reference to a global type from the module of a namespace, which can declare a type of the same name. */
const globalTypeRef = (namespace: GirNamespace, name: "Map" | "Promise" | "Record"): string =>
    declaredNames(namespace).has(name) ? `globalThis.${name}` : name;

export {
    declaredNames,
    globalTypeRef,
    getCallables,
    namespaceDirectory,
    parseNamespaceHeader,
    createNamespaceShell,
    populateNamespaceBody,
    getSharedLibrary,
    type GirConstant,
    type GirAlias,
    type GirNamespace,
    type NamespaceHeader,
};
