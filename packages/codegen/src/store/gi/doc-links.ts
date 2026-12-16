import { kebabCase, sanitizeTypeIdentifier, toCamelIdentifier } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import type { GirRecord } from "../../gir/record.js";
import type { EntityType, GirType } from "../../gir/type.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { isAdmittedRecord } from "../../analysis/record-admission.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { manualFor } from "../../gir/manuals.js";
import { type GirNamespace, getSharedLibrary } from "../../gir/namespace.js";
import { ModuleContext } from "../../writer/context.js";
import { constructorMemberName, getEmittableCIdentifier } from "./callables.js";
import { isEmittableNamespaceFunction, namespaceFunctionExportName } from "./function.js";
import { vfuncMemberKey } from "./vtable.js";

type OwnerType = Extract<EntityType, { kind: "class" | "interface" | "record" | "enum" }>;

type LinkScope = {
    library: Library;
    namespace: GirNamespace;
    contexts: Map<GirNamespace, ModuleContext>;
};

const docLinksByNamespace: WeakMap<GirNamespace, DocLinks> = new WeakMap();
const contextsByLibrary: WeakMap<Library, Map<GirNamespace, ModuleContext>> = new WeakMap();

const contextFor = (scope: LinkScope, namespace: GirNamespace): ModuleContext => {
    const existing = scope.contexts.get(namespace);

    if (existing !== undefined) {
        return existing;
    }

    const context = new ModuleContext(namespace, scope.library);
    scope.contexts.set(namespace, context);

    return context;
};

const GET_TYPE_SUFFIX = /_get_type$/;
const LOWERCASE_LETTER = /[a-z]/;

/** The C symbol a link names after the symbol prefix of its owner, which spells a macro in capitals. */
const cSymbol = (prefix: string | undefined, member: string): string => {
    const symbol = prefix === undefined ? member : `${prefix}_${member}`;

    return LOWERCASE_LETTER.test(member) ? symbol : symbol.toUpperCase();
};

/** The shortest symbol prefix of a namespace, which GIR lists last, such as `g` for GLib. */
const namespacePrefix = (namespace: GirNamespace): string | undefined => namespace.cSymbolPrefixes.at(-1);

const ownerPrefix = (owner: OwnerType): string =>
    owner.value.glibGetType?.replace(GET_TYPE_SUFFIX, "") ??
    cSymbol(namespacePrefix(owner.namespace), kebabCase(owner.value.name).replaceAll("-", "_"));

const qualifiedOwnerName = (owner: OwnerType): string =>
    `${owner.namespace.name}.${sanitizeTypeIdentifier(owner.value.name)}`;

const isOwnerType = (type: GirType | undefined): type is OwnerType =>
    type?.kind === "class" || type?.kind === "interface" || type?.kind === "record" || type?.kind === "enum";

/**
 * The type a link names: in the namespace the link names or the documentation belongs to, and otherwise in any
 * namespace, since documentation can mention a type of a namespace it includes without naming that namespace.
 */
const resolveOwner = (scope: LinkScope, namespace: GirNamespace, name: string): OwnerType | undefined => {
    for (const candidate of [namespace, ...scope.library.namespaces.values()]) {
        const type = scope.library.resolveType(candidate.name, `${candidate.name}.${name}`);

        if (isOwnerType(type)) {
            return type;
        }
    }

    return undefined;
};

const isEmittedOwner = (library: Library, owner: OwnerType): boolean =>
    isEmittableEntity(owner.value) && (owner.kind !== "record" || isAdmittedRecord(library, owner.value));

const namespaceFunctionName = (scope: LinkScope, namespace: GirNamespace, fn: GirFunction): string | undefined => {
    const { cIdentifier } = fn;

    if (
        cIdentifier === undefined ||
        getSharedLibrary(namespace) === undefined ||
        !isEmittableNamespaceFunction(contextFor(scope, namespace), fn)
    ) {
        return undefined;
    }

    return `${namespace.name}.${namespaceFunctionExportName(cIdentifier, fn.name, namespace.cSymbolPrefixes)}`;
};

const memberName = (scope: LinkScope, owner: OwnerType, callable: GirFunction): string | undefined => {
    const name = constructorMemberName(callable.name);

    if (
        name === undefined ||
        !isEmittedOwner(scope.library, owner) ||
        getEmittableCIdentifier(contextFor(scope, owner.namespace), callable) === undefined
    ) {
        return undefined;
    }

    return `${qualifiedOwnerName(owner)}.${name}`;
};

/** The function GIR moves onto an enumeration or error domain, which GTKX binds as one of its statics too. */
const movedFunctionName = (scope: LinkScope, owner: OwnerType, member: string): string | undefined => {
    const fn = owner.namespace.functions.find((candidate) => candidate.movedTo === `${owner.value.name}.${member}`);

    if (fn === undefined) {
        return undefined;
    }

    return namespaceFunctionName(scope, owner.namespace, fn) === undefined
        ? fn.cIdentifier
        : `${qualifiedOwnerName(owner)}.${toCamelIdentifier(member)}`;
};

/**
 * The callable a link names: by its GIR name, preferring the callable that shadows another under that name, which
 * GTKX binds, and otherwise by the C symbol the link spells, which a shadowing callable keeps.
 */
const findCallable = (callables: GirFunction[], name: string, cName: string): GirFunction | undefined => {
    const named = callables.filter((candidate) => candidate.name === name);

    return (
        named.find((candidate) => candidate.shadowedBy === undefined) ??
        named[0] ??
        callables.find((candidate) => candidate.cIdentifier === cName)
    );
};

const ownerCallables = ({ constructors, functions, methods }: GirClass | GirRecord, kind: string): GirFunction[] => {
    if (kind === "ctor") {
        return constructors;
    }

    return kind === "method" ? methods : [...functions, ...constructors];
};

const ownerMemberName = (scope: LinkScope, owner: OwnerType, kind: string, member: string): string | undefined => {
    if (owner.kind === "enum") {
        return movedFunctionName(scope, owner, member);
    }

    const callable = findCallable(ownerCallables(owner.value, kind), member, cSymbol(ownerPrefix(owner), member));

    return callable === undefined ? undefined : (memberName(scope, owner, callable) ?? callable.cIdentifier);
};

/** The `vfunc` member that overrides a virtual method, or the C type struct field that holds it. */
const vfuncName = (
    scope: LinkScope,
    owner: Extract<OwnerType, { kind: "class" | "interface" }>,
    vfunc: string,
): string => {
    const { library } = scope;
    const key = isEmittedOwner(library, owner)
        ? vfuncMemberKey(contextFor(scope, owner.namespace), owner.namespace.name, owner.value, vfunc)
        : undefined;

    if (key !== undefined) {
        return `${qualifiedOwnerName(owner)}.${key}`;
    }

    const { glibTypeStruct } = owner.value;
    const typeStruct =
        glibTypeStruct === undefined ? undefined : library.resolveType(owner.namespace.name, glibTypeStruct);

    return `${typeStruct?.kind === "record" ? typeStruct.value.cType : owner.value.cType}.${vfunc}`;
};

const memberLink = (scope: LinkScope, namespace: GirNamespace, kind: string, path: [string, string]): string => {
    const [typeName, member] = path;
    const owner = resolveOwner(scope, namespace, typeName);

    if (owner === undefined) {
        return path.join(".");
    }

    if (kind === "vfunc") {
        return owner.kind === "class" || owner.kind === "interface" ? vfuncName(scope, owner, member) : path.join(".");
    }

    return ownerMemberName(scope, owner, kind, member) ?? cSymbol(ownerPrefix(owner), member);
};

const functionLink = (scope: LinkScope, namespace: GirNamespace, name: string): string => {
    const fn = findCallable(namespace.functions, name, cSymbol(namespacePrefix(namespace), name));

    return (
        (fn === undefined ? undefined : namespaceFunctionName(scope, namespace, fn)) ??
        fn?.cIdentifier ??
        cSymbol(namespacePrefix(namespace), name)
    );
};

const callableLink = (scope: LinkScope, kind: string, target: string): string => {
    const segments = target.split(".");
    const [first = "", ...rest] = segments;
    const named = scope.library.namespaces.get(first);
    const isQualified = named !== undefined && rest.length > (kind === "func" ? 0 : 1);
    const namespace = named !== undefined && isQualified ? named : scope.namespace;
    const [head, member, ...extra] = isQualified ? rest : segments;

    if (head === undefined || extra.length > 0) {
        return target;
    }

    return member === undefined
        ? functionLink(scope, namespace, head)
        : memberLink(scope, namespace, kind, [head, member]);
};

/** The generated member a C identifier names, or the identifier itself when the bindings declare none. */
const identifierLink = (scope: LinkScope, identifier: string): string => {
    for (const namespace of scope.library.namespaces.values()) {
        const fn = namespace.functions.find((candidate) => candidate.cIdentifier === identifier);

        if (fn !== undefined) {
            return namespaceFunctionName(scope, namespace, fn) ?? identifier;
        }

        for (const type of [...namespace.classes, ...namespace.interfaces, ...namespace.records]) {
            const callable = [...type.constructors, ...type.functions, ...type.methods].find(
                (candidate) => candidate.cIdentifier === identifier,
            );
            const owner = callable === undefined ? undefined : resolveOwner(scope, namespace, type.name);

            if (callable !== undefined && owner !== undefined) {
                return memberName(scope, owner, callable) ?? identifier;
            }
        }
    }

    return identifier;
};

/**
 * How the documentation of a namespace renders its links: a callable by the name the bindings give it when they
 * generate it and otherwise by its C name, and a relative link or image by the page or image of the library's manual
 * it points to.
 */
const docLinksFor = (library: Library, namespace: GirNamespace): DocLinks => {
    const existing = docLinksByNamespace.get(namespace);

    if (existing !== undefined) {
        return existing;
    }

    let contexts = contextsByLibrary.get(library);

    if (contexts === undefined) {
        contexts = new Map();
        contextsByLibrary.set(library, contexts);
    }

    const scope: LinkScope = { library, namespace, contexts };
    const links: DocLinks = {
        callable: (kind, target) => (kind === "id" ? identifierLink(scope, target) : callableLink(scope, kind, target)),
        manual: manualFor(namespace),
    };
    docLinksByNamespace.set(namespace, links);

    return links;
};

export { docLinksFor };
