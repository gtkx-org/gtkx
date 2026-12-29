import { kebabCase, sanitizeIdentifier, sanitizeTypeIdentifier, toCamelIdentifier } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import type { GirRecord } from "../../gir/record.js";
import type { EntityType, GirType } from "../../gir/type.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { isEmittableAlias } from "../../analysis/alias-admission.js";
import { isSupportedCallback } from "../../analysis/callback-shape.js";
import { isAdmittedRecord } from "../../analysis/record-admission.js";
import { isEmittableSignal } from "../../analysis/signal-admission.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { enumMemberKey } from "../../gir/enum.js";
import { manualFor } from "../../gir/manuals.js";
import { type GirNamespace, getSharedLibrary } from "../../gir/namespace.js";
import { splitOptionalNamespace } from "../../gir/type-ref.js";
import { ModuleContext } from "../../writer/context.js";
import { signalHandlerName } from "../jsx/intrinsic-elements.js";
import { constructorMemberName, getEmittableCIdentifier } from "./callables.js";
import { isEmittableConstant } from "./constant.js";
import { isEmittableNamespaceFunction, namespaceFunctionExportName } from "./function.js";
import { vfuncMemberKey } from "./vtable.js";

type OwnerType = Extract<EntityType, { kind: "class" | "interface" | "record" | "enum" }>;
type NameFinder = () => string | undefined;
type SymbolEntry = [cName: string | undefined, findName: NameFinder];

type LibraryScope = {
    library: Library;
    contexts: Map<GirNamespace, ModuleContext>;
};

type LinkScope = LibraryScope & {
    namespace: GirNamespace;
    symbols: Map<string, NameFinder[]>;
};

const REPLACEMENTS: Map<string, string> = new Map([["gdk_texture_download", "gdk_texture_downloader_download_bytes"]]);
const scopeByLibrary: WeakMap<Library, Omit<LinkScope, "namespace">> = new WeakMap();
const GET_TYPE_SUFFIX = /_get_type$/;
const LOWERCASE_LETTER = /[a-z]/;

const contextFor = (scope: LibraryScope, namespace: GirNamespace): ModuleContext => {
    const existing = scope.contexts.get(namespace);

    if (existing !== undefined) {
        return existing;
    }

    const context = new ModuleContext(namespace, scope.library);
    scope.contexts.set(namespace, context);

    return context;
};

const cSymbol = (prefix: string | undefined, member: string): string => {
    const symbol = prefix === undefined ? member : `${prefix}_${member}`;

    return LOWERCASE_LETTER.test(member) ? symbol : symbol.toUpperCase();
};

const namespacePrefix = (namespace: GirNamespace): string | undefined => namespace.cSymbolPrefixes.at(-1);

const ownerPrefix = (owner: OwnerType): string =>
    owner.value.glibGetType?.replace(GET_TYPE_SUFFIX, "") ??
    cSymbol(namespacePrefix(owner.namespace), kebabCase(owner.value.name).replaceAll("-", "_"));

const qualifiedOwnerName = (owner: OwnerType): string =>
    `${owner.namespace.name}.${sanitizeTypeIdentifier(owner.value.name)}`;

const isOwnerType = (type: GirType | undefined): type is OwnerType =>
    type?.kind === "class" || type?.kind === "interface" || type?.kind === "record" || type?.kind === "enum";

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

const namespaceFunctionName = (scope: LibraryScope, namespace: GirNamespace, fn: GirFunction): string | undefined => {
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

const memberName = (scope: LibraryScope, owner: OwnerType, callable: GirFunction): string | undefined => {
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

const movedFunctionName = (scope: LinkScope, owner: OwnerType, member: string): string | undefined => {
    const fn = owner.namespace.functions.find((candidate) => candidate.movedTo === `${owner.value.name}.${member}`);

    if (fn === undefined) {
        return undefined;
    }

    return namespaceFunctionName(scope, owner.namespace, fn) === undefined
        ? fn.cIdentifier
        : `${qualifiedOwnerName(owner)}.${toCamelIdentifier(member)}`;
};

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

const boundCallable = (callables: GirFunction[], callable: GirFunction): GirFunction =>
    callable.shadowedBy === undefined
        ? callable
        : (callables.find(({ name, shadowedBy }) => name === callable.name && shadowedBy === undefined) ?? callable);

const ownerTypes = (namespace: GirNamespace): OwnerType[] => [
    ...namespace.classes.map<OwnerType>((value) => ({ kind: "class", namespace, value })),
    ...namespace.interfaces.map<OwnerType>((value) => ({ kind: "interface", namespace, value })),
    ...namespace.records.map<OwnerType>((value) => ({ kind: "record", namespace, value })),
    ...namespace.enums.map<OwnerType>((value) => ({ kind: "enum", namespace, value })),
];

const nameIf = (isDeclared: boolean, namespace: GirNamespace, name: string): string | undefined =>
    isDeclared ? `${namespace.name}.${name}` : undefined;

const functionEntries = (scope: LibraryScope, namespace: GirNamespace): SymbolEntry[] =>
    namespace.functions.map((fn) => [
        fn.cIdentifier,
        () => namespaceFunctionName(scope, namespace, boundCallable(namespace.functions, fn)),
    ]);

const enumMemberEntries = (
    { library }: LibraryScope,
    owner: Extract<OwnerType, { kind: "enum" }>,
    typeName: string,
): SymbolEntry[] =>
    owner.value.members.map(({ cIdentifier, name }) => [
        cIdentifier,
        () => nameIf(isEmittedOwner(library, owner), owner.namespace, `${typeName}.${enumMemberKey(name)}`),
    ]);

const callableEntries = (scope: LibraryScope, owner: Exclude<OwnerType, { kind: "enum" }>): SymbolEntry[] =>
    [owner.value.constructors, owner.value.functions, owner.value.methods].flatMap((callables) =>
        callables.map<SymbolEntry>((callable) => [
            callable.cIdentifier,
            () => memberName(scope, owner, boundCallable(callables, callable)),
        ]),
    );

const ownerEntries = (scope: LibraryScope, owner: OwnerType): SymbolEntry[] => {
    const typeName = sanitizeTypeIdentifier(owner.value.name);

    return [
        [owner.value.cType, () => nameIf(isEmittedOwner(scope.library, owner), owner.namespace, typeName)],
        ...(owner.kind === "enum" ? enumMemberEntries(scope, owner, typeName) : callableEntries(scope, owner)),
    ];
};

const declarationEntries = ({ library }: LibraryScope, namespace: GirNamespace): SymbolEntry[] => [
    ...namespace.callbacks.map<SymbolEntry>((callback) => [
        callback.cType,
        () =>
            nameIf(
                isEmittableEntity(callback) && isSupportedCallback(library, callback),
                namespace,
                sanitizeTypeIdentifier(callback.name),
            ),
    ]),
    ...namespace.aliases.map<SymbolEntry>((alias) => [
        alias.cType,
        () => nameIf(isEmittableAlias(library, alias), namespace, sanitizeTypeIdentifier(alias.name)),
    ]),
    ...namespace.constants.map<SymbolEntry>((constant) => [
        constant.cIdentifier,
        () => nameIf(isEmittableConstant(library, constant), namespace, sanitizeIdentifier(constant.name)),
    ]),
];

const namespaceEntries = (scope: LibraryScope, namespace: GirNamespace): SymbolEntry[] => [
    ...functionEntries(scope, namespace),
    ...ownerTypes(namespace).flatMap((owner) => ownerEntries(scope, owner)),
    ...declarationEntries(scope, namespace),
];

const indexSymbols = (scope: LibraryScope): Map<string, NameFinder[]> => {
    const symbols: Map<string, NameFinder[]> = new Map();

    for (const namespace of scope.library.namespaces.values()) {
        for (const [cName, findName] of namespaceEntries(scope, namespace)) {
            if (cName !== undefined) {
                symbols.set(cName, [...(symbols.get(cName) ?? []), findName]);
            }
        }
    }

    return symbols;
};

const findSymbolName = (scope: LinkScope, cName: string): string | undefined => {
    for (const findName of scope.symbols.get(REPLACEMENTS.get(cName) ?? cName) ?? []) {
        const name = findName();

        if (name !== undefined) {
            return name;
        }
    }

    return undefined;
};

const libraryScopeFor = (library: Library): Omit<LinkScope, "namespace"> => {
    const existing = scopeByLibrary.get(library);

    if (existing !== undefined) {
        return existing;
    }

    const contexts: Map<GirNamespace, ModuleContext> = new Map();
    const scope = { library, contexts, symbols: indexSymbols({ library, contexts }) };
    scopeByLibrary.set(library, scope);

    return scope;
};

const findSignalProp = (scope: LinkScope, owner: string, signal: string): string | undefined => {
    const [namespaceName, name] = splitOptionalNamespace(owner);
    const named = namespaceName === undefined ? undefined : scope.library.namespaces.get(namespaceName);
    const type = resolveOwner(scope, named ?? scope.namespace, name);
    const prop = signalHandlerName(signal);

    return (type?.kind === "class" || type?.kind === "interface") &&
        type.value.signals.some(
            (candidate) => signalHandlerName(candidate.name) === prop && isEmittableSignal(scope.library, candidate),
        )
        ? `${owner}.${prop}`
        : undefined;
};

const docLinksFor = (library: Library, namespace: GirNamespace): DocLinks => {
    const scope: LinkScope = { ...libraryScopeFor(library), namespace };

    return {
        callable: (kind, target) => {
            const name = kind === "id" ? target : callableLink(scope, kind, target);

            return findSymbolName(scope, name) ?? name;
        },
        symbol: (cName) => findSymbolName(scope, cName),
        signal: (owner, signal) => `${owner}::${signal}`,
        manual: manualFor(namespace),
    };
};

const elementDocLinksFor = (library: Library, namespace: GirNamespace): DocLinks => {
    const scope: LinkScope = { ...libraryScopeFor(library), namespace };
    const links = docLinksFor(library, namespace);

    return { ...links, signal: (owner, signal) => findSignalProp(scope, owner, signal) ?? links.signal(owner, signal) };
};

export { docLinksFor, elementDocLinksFor };
